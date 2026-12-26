// SPDX-License-Identifier: AGPL-3.0-only

// Every call of the web app goes through call() (plan 2.1, D18): a signal
// that gives up after 30 seconds, a 401 that signs the page out, and a
// failure of one of the kinds that rules.md section 5 tells apart. A write
// that takes a key keeps it, so "Försök igen" sends the same key. A call that
// the server counts for the session's idle time is told as it leaves and as
// it ends, for the idle warning (U1).

import { ApiError, type Problem } from "@nortfox/client";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { deferred, refusal } from "../../test/fake-client.ts";
import { CALL_TIMEOUT_MS, CallFailed, call, errorIdOf, failureOf, keyedWrite, onCounted, onSignedOut, signInLeaves, signedInOnPage, type CountedCall, type Failure } from "./call.ts";

/** A problem of the server's answer, made up. */
function problem(status: number, code: string, extra: Partial<Problem> = {}): Problem {
  return { type: "about:blank", title: "Made up", status, detail: `The made-up ${code}.`, code, ...extra };
}

/** What `run` failed with, as call() gives it. */
async function failedWith(run: () => Promise<unknown>): Promise<Failure> {
  try {
    await run();
  } catch (error) {
    if (error instanceof CallFailed) {
      return error.failure;
    }
    throw error;
  }
  throw new Error("expected the call to fail");
}

/** A send that answers only when its signal aborts, with the signal's reason. */
function hanging(seen: AbortSignal[] = []) {
  return ({ signal }: { readonly signal: AbortSignal }) => {
    seen.push(signal);
    return new Promise<never>((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(signal.reason as Error);
      });
    });
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("call", () => {
  it("gives the answer, and passes the send a signal", async () => {
    const seen: AbortSignal[] = [];
    const send = ({ signal }: { readonly signal: AbortSignal }) => {
      seen.push(signal);
      return Promise.resolve(42);
    };
    await expect(call(send)).resolves.toBe(42);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.aborted).toBe(false);
  });

  it("gives up after 30 seconds, and not before, as the timeout kind (D18)", async () => {
    vi.useFakeTimers();
    const seen: AbortSignal[] = [];
    const failed = failedWith(() => call(hanging(seen)));
    vi.advanceTimersByTime(CALL_TIMEOUT_MS - 1);
    expect(seen[0]?.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(CALL_TIMEOUT_MS).toBe(30_000);
    await expect(failed).resolves.toEqual({ kind: "timeout" });
  });

  it("lets the caller give up, which is no failure", async () => {
    const caller = new AbortController();
    const given = call(hanging(), { signal: caller.signal });
    caller.abort();
    await expect(given).rejects.toMatchObject({ name: "AbortError" });
    await expect(given).rejects.not.toBeInstanceOf(CallFailed);
  });

  it("signs the page out on a 401, and tells each listener until it stops listening (D32)", async () => {
    const heard = vi.fn();
    const stop = onSignedOut(heard);
    const answer = () => Promise.reject(new ApiError(401, "GET /v1/me answered 401 authentication-required.", problem(401, "authentication-required")));
    await expect(failedWith(() => call(answer))).resolves.toEqual({ kind: "signed-out" });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    await failedWith(() => call(answer));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("tells no listener of a 401 whose session is no longer the browser's as it comes, since a page has signed a person in itself meanwhile, by a write too, and fails as any 401 does", async () => {
    const heard = vi.fn();
    const stop = onSignedOut(heard);
    let signsIn = true;
    const answer = () => {
      if (signsIn) {
        signedInOnPage();
      }
      return Promise.reject(new ApiError(401, "POST /v1/auth/logout answered 401 authentication-required.", problem(401, "authentication-required")));
    };
    await expect(failedWith(() => call(answer))).resolves.toEqual({ kind: "signed-out" });
    const write = keyedWrite(answer);
    await expect(failedWith(write.run)).resolves.toEqual({ kind: "signed-out" });
    expect(heard).not.toHaveBeenCalled();
    // The next try of the same write begins after that sign-in: its 401 is of the session that lives.
    signsIn = false;
    await failedWith(write.run);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it("tells no listener of the 401 of a call that says itself that its session is not the browser's, as the logout of the page's idle end does, and fails as any 401 does (U1)", async () => {
    const heard = vi.fn();
    const stop = onSignedOut(heard);
    const live = vi.fn(() => false);
    const answer = () => Promise.reject(new ApiError(401, "POST /v1/auth/logout answered 401 authentication-required.", problem(401, "authentication-required")));
    await expect(failedWith(() => call(answer, { ofLiveSession: live }))).resolves.toEqual({ kind: "signed-out" });
    expect(live).toHaveBeenCalledTimes(1);
    expect(heard).not.toHaveBeenCalled();
    live.mockReturnValue(true);
    await failedWith(() => call(answer, { ofLiveSession: live }));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it("tells a 403 as the you-may-not kind, with its problem", async () => {
    const refused = problem(403, "permission-missing");
    await expect(failedWith(() => call(() => Promise.reject(new ApiError(403, "answered 403.", refused))))).resolves.toEqual({ kind: "not-allowed", problem: refused });
  });

  it("tells a refusal with problem details by its status and problem, 429 and 503 among them", async () => {
    for (const [status, code] of [
      [400, "invalid-request"],
      [422, "sign-in-failed"],
      [429, "too-many-attempts"],
      [503, "server-busy"],
    ] as const) {
      const refused = problem(status, code);
      await expect(failedWith(() => call(() => Promise.reject(new ApiError(status, "answered.", refused))))).resolves.toEqual({ kind: "refused", status, problem: refused });
    }
  });

  it("tells how many seconds a refusal's Retry-After gives, and nothing of it for one without (issue #153, section 9)", async () => {
    const busy = problem(503, "server-busy");
    await expect(failedWith(() => call(() => Promise.reject(refusal(503, "server-busy", busy.detail, {}, 5))))).resolves.toEqual({ kind: "refused", status: 503, problem: busy, retryAfterSeconds: 5 });
    await expect(failedWith(() => call(() => Promise.reject(refusal(503, "server-busy", busy.detail, {}, 0))))).resolves.toEqual({ kind: "refused", status: 503, problem: busy, retryAfterSeconds: 0 });
    await expect(failedWith(() => call(() => Promise.reject(refusal(503, "server-busy", busy.detail))))).resolves.toStrictEqual({ kind: "refused", status: 503, problem: busy });
  });

  it("tells no seconds for a failure of another kind, whatever its Retry-After: a proxy's 503 is the server-failed kind", async () => {
    await expect(failedWith(() => call(() => Promise.reject(new ApiError(503, "answered 503.", undefined, 5))))).resolves.toStrictEqual({ kind: "server-failed" });
    const refused = problem(403, "permission-missing");
    await expect(failedWith(() => call(() => Promise.reject(new ApiError(403, "answered 403.", refused, 5))))).resolves.toStrictEqual({ kind: "not-allowed", problem: refused });
  });

  it("tells a 500 as the server-failed kind, with its error id when the answer gave one (S2)", async () => {
    const errorId = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
    await expect(failedWith(() => call(() => Promise.reject(new ApiError(500, "answered 500.", problem(500, "internal-error", { errorId })))))).resolves.toEqual({
      kind: "server-failed",
      errorId,
    });
    await expect(failedWith(() => call(() => Promise.reject(new ApiError(500, "answered 500.", problem(500, "internal-error")))))).resolves.toEqual({ kind: "server-failed" });
  });

  it("tells an answer without problem details, such as a proxy's 502, as the server-failed kind", async () => {
    await expect(failedWith(() => call(() => Promise.reject(new ApiError(502, "answered 502."))))).resolves.toEqual({ kind: "server-failed" });
  });

  it("tells a network failure as the offline kind while the browser is offline, and as the server-failed kind while it is online", async () => {
    const lost = () => Promise.reject(new TypeError("Failed to fetch"));
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await expect(failedWith(() => call(lost))).resolves.toEqual({ kind: "offline" });
    online.mockReturnValue(true);
    await expect(failedWith(() => call(lost))).resolves.toEqual({ kind: "server-failed" });
  });

  it("lets any other error through", async () => {
    const odd = new RangeError("a bug");
    await expect(call(() => Promise.reject(odd))).rejects.toBe(odd);
  });
});

describe("the calls that count for the session's idle time (U1)", () => {
  /** Hears the calls until the test ends. */
  function counted(): CountedCall[] {
    const heard: CountedCall[] = [];
    onTestFinished(
      onCounted((step) => {
        heard.push(step);
      }),
    );
    return heard;
  }

  it("tells when a call left, and again, with the same time, once the server has answered it with success", async () => {
    vi.useFakeTimers({ now: 1_000 });
    const heard = counted();
    const answer = deferred<number>();
    const given = call(() => answer.promise);
    expect(heard).toEqual([{ at: 1_000, step: "left", signsIn: false }]);
    vi.setSystemTime(6_000);
    answer.resolve(42);
    await expect(given).resolves.toBe(42);
    expect(heard).toEqual([
      { at: 1_000, step: "left", signsIn: false },
      { at: 1_000, step: "answered", signsIn: false },
    ]);
  });

  it.each([true, false])("tells of a step of a sign-in, as it leaves, that its answer can set a new session's cookie, and with the answer whether it did: %s", async (made) => {
    const heard = counted();
    await call(() => Promise.resolve({ made }), { signsIn: (answer) => answer.made });
    expect(heard.map(({ step, signsIn }) => [step, signsIn])).toEqual([
      ["left", true],
      ["answered", made],
    ]);
  });

  it("tells of a step of a sign-in that failed that it made no session", async () => {
    const heard = counted();
    await call(() => Promise.reject(new TypeError("Failed to fetch")), { signsIn: () => true }).catch(() => undefined);
    expect(heard.map(({ step, signsIn }) => [step, signsIn])).toEqual([
      ["left", true],
      ["failed", false],
    ]);
  });

  it("tells of a sign-in that leaves by a navigation, which no call makes", () => {
    vi.useFakeTimers({ now: 1_000 });
    const heard = counted();
    signInLeaves();
    expect(heard).toEqual([{ at: 1_000, step: "left", signsIn: true }]);
  });

  it.each([
    ["a refusal", () => Promise.reject(new ApiError(422, "answered 422.", problem(422, "sign-in-failed")))],
    ["a 401", () => Promise.reject(new ApiError(401, "answered 401.", problem(401, "authentication-required")))],
    ["a 500", () => Promise.reject(new ApiError(500, "answered 500.", problem(500, "internal-error")))],
    ["a network failure", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a bug", () => Promise.reject(new RangeError("a bug"))],
  ])("tells %s as failed, never as answered", async (_name, send) => {
    vi.useFakeTimers({ now: 1_000 });
    const heard = counted();
    await call(send).catch(() => undefined);
    expect(heard).toEqual([
      { at: 1_000, step: "left", signsIn: false },
      { at: 1_000, step: "failed", signsIn: false },
    ]);
  });

  it("tells a call that timed out as failed, and one that its caller gave up", async () => {
    vi.useFakeTimers({ now: 1_000 });
    const heard = counted();
    const late = failedWith(() => call(hanging()));
    vi.advanceTimersByTime(CALL_TIMEOUT_MS);
    await late;
    const caller = new AbortController();
    const given = call(hanging(), { signal: caller.signal }).catch(() => undefined);
    caller.abort();
    await given;
    expect(heard.map(({ step }) => step)).toEqual(["left", "failed", "left", "failed"]);
  });

  it("tells nothing of a call made with {counts: false}, whatever its answer, and counts a write with a key", async () => {
    const heard = counted();
    await call(() => Promise.resolve(42), { counts: false });
    await call(() => Promise.reject(new TypeError("Failed to fetch")), { counts: false }).catch(() => undefined);
    expect(heard).toEqual([]);
    await keyedWrite(() => Promise.resolve(42)).run();
    expect(heard.map(({ step }) => step)).toEqual(["left", "answered"]);
  });

  it("tells a listener nothing once it has stopped listening", async () => {
    const heard = vi.fn();
    onCounted(heard)();
    await call(() => Promise.resolve(42));
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("failureOf", () => {
  it("gives a failed call's failure, and the server-failed kind for anything else", () => {
    expect(failureOf(new CallFailed({ kind: "timeout" }))).toEqual({ kind: "timeout" });
    expect(failureOf(new RangeError("a bug"))).toEqual({ kind: "server-failed" });
  });
});

describe("errorIdOf", () => {
  it("gives a server failure's error id, and nothing for any other failure", () => {
    expect(errorIdOf({ kind: "server-failed", errorId: "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b" })).toBe("0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b");
    expect(errorIdOf({ kind: "server-failed" })).toBeUndefined();
    expect(errorIdOf({ kind: "timeout" })).toBeUndefined();
  });
});

describe("keyedWrite", () => {
  it("sends one key, a uuid, with every try, so a retry keeps its key", async () => {
    const keys: string[] = [];
    const send = vi.fn(({ idempotencyKey }: { readonly idempotencyKey: string }) => {
      keys.push(idempotencyKey);
      return keys.length === 1 ? Promise.reject(new ApiError(500, "answered 500.", problem(500, "internal-error"))) : Promise.resolve("done");
    });
    const write = keyedWrite(send);
    await expect(failedWith(() => write.run())).resolves.toEqual({ kind: "server-failed" });
    await expect(write.run()).resolves.toBe("done");
    expect(keys).toEqual([write.key, write.key]);
    expect(write.key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(keyedWrite(send).key).not.toBe(write.key);
  });

  it("passes a signal that gives up after 30 seconds", async () => {
    const seen: AbortSignal[] = [];
    vi.useFakeTimers();
    const failed = failedWith(() => keyedWrite(hanging(seen)).run());
    vi.advanceTimersByTime(CALL_TIMEOUT_MS);
    await expect(failed).resolves.toEqual({ kind: "timeout" });
    expect(seen[0]?.aborted).toBe(true);
  });
});
