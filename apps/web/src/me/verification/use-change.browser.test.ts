// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, renderHook } from "vitest-browser-react";
import { SESSION, deferred, fakeClient, refusal } from "../../../test/fake-client.ts";
import { held } from "../../../test/held.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { CallFailed } from "../../api/call.ts";
import { ClientContext } from "../../api/client.ts";
import { SessionProvider } from "../../app/session.tsx";
import { useChange, useClosed, type ChangeOptions, type Heard } from "./use-change.ts";

const PASSWORD = "made-up-password-of-elin";
const SAVED = { saved: true } as const;

/** The input of a made-up change: the new name, and the password that verifies it. */
interface Named {
  readonly name: string;
  readonly password: string;
}

const NAME: Named = { name: "Elin Sten", password: PASSWORD };

/** The answer of a write that the test gives (held.ts). */
type Answer = ReturnType<ReturnType<typeof held<typeof SAVED>>["answer"]>;

const inUse = () => refusal(409, "idempotency-key-in-use", "Made-up detail of idempotency-key-in-use.");
const wrong = () => refusal(422, "verification-failed", "Made-up detail of verification-failed.", { pointer: "/verification" });

/** The reads of the session that the page has made, of which it makes the first as it loads. */
const getSession = vi.fn(() => Promise.resolve(SESSION));
const CLIENT = fakeClient({ getSession });

/** The hook on the write `send`, on a page whose data cache is `cache`; `had` gives what the page has as a change is sent, `onUnsure` hears of one that the person gave up on and that may be made, with whether it is the function that the view gave last, and `onRefused` hears each refusal. */
const hookOf = <I extends object, T, H = undefined>(send: (input: I, options: ChangeOptions) => Promise<T>, cache = new QueryClient(), had?: () => H, onUnsure?: (last: boolean) => void, onRefused?: Heard) => {
  const given: (() => void)[] = [];
  const tells = () => {
    const tell = () => {
      onUnsure?.(given.at(-1) === tell);
    };
    given.push(tell);
    return tell;
  };
  return renderHook(() => useChange<I, T, H>(send, had, onUnsure && tells(), onRefused), {
    wrapper: ({ children }) => createElement(ClientContext, { value: CLIENT }, createElement(SessionProvider, null, createElement(QueryClientProvider, { client: cache }, children))),
  });
};

/** The hook on a write that answers from `answers`, one for each call: a value, or an error to throw. It gives each call's input and key. */
async function changeOf<I extends object = Named>(...answers: readonly unknown[]) {
  const left = [...answers];
  const calls: { readonly input: I; readonly key: string }[] = [];
  const send = (input: I, { idempotencyKey: key }: { readonly idempotencyKey: string }) => {
    calls.push({ input, key });
    const answer = left.shift();
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  const cache = new QueryClient();
  const hook = await hookOf<I, unknown>(send, cache);
  /** Runs the change to its end, as a press of its button does. */
  const run = async (input: I, again?: boolean) => {
    let outcome: Awaited<ReturnType<typeof hook.result.current.run>> | undefined;
    await hook.act(async () => {
      outcome = await hook.result.current.run(input, again);
    });
    return outcome;
  };
  return { ...hook, run, cache, calls, keys: () => calls.map(({ key }) => key) };
}

/** The timers of the wait before a try again, in the test's hands. */
const holdTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  getSession.mockClear();
  window.dispatchEvent(new Event("online"));
});

describe("the key of a change", () => {
  it("one key per change: a try again after no answer sends the first one", async () => {
    const { run, keys } = await changeOf(refusal(500, "internal-error", "Made-up."), dropped(), SAVED);
    await run(NAME);
    await run(NAME, true);
    expect(await run(NAME, true)).toEqual({ done: true, answer: SAVED });
    expect(keys()).toHaveLength(3);
    expect(keys()[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys()).size).toBe(1);
  });

  it("a refused write keeps its key", async () => {
    const { run, calls, keys, result } = await changeOf(wrong(), SAVED);
    expect(await run({ ...NAME, password: "another-made-up-password" })).toMatchObject({ done: false, failure: { kind: "refused", problem: { code: "verification-failed" } } });
    expect(result.current.failure).toMatchObject({ kind: "refused", problem: { code: "verification-failed" } });
    await run(NAME);
    expect(calls.map(({ input }) => input.password)).toEqual(["another-made-up-password", PASSWORD]);
    expect(new Set(keys()).size).toBe(1);
  });

  it("a new value takes a new key", async () => {
    const { run, keys } = await changeOf(wrong(), wrong(), wrong());
    await run(NAME);
    await run({ ...NAME, name: "Elin Kilvant" });
    // The value before is a new change too: the server knows the key of the last one alone by its input.
    await run(NAME);
    expect(new Set(keys()).size).toBe(3);
  });

  it("a success ends the key, and the next run sends a new one with the same input", async () => {
    const { run, keys, result } = await changeOf(SAVED, SAVED);
    expect(await run(NAME)).toEqual({ done: true, answer: SAVED });
    expect(result.current).toMatchObject({ busy: false, waits: false, failure: undefined });
    await run(NAME);
    expect(new Set(keys()).size).toBe(2);
  });

  it("an answer that is shown once ends the key too, and any other refusal keeps it", async () => {
    const { run, keys } = await changeOf(refusal(409, "answer-shown-once", "Made-up."), refusal(409, "made-up-conflict", "Made-up."), SAVED);
    expect(await run(NAME)).toMatchObject({ done: false, failure: { problem: { code: "answer-shown-once" } } });
    await run(NAME);
    await run(NAME);
    const [first, second, third] = keys();
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });

  it("reset() ends the key and takes the failure away, and clear() takes the failure alone", async () => {
    const { run, keys, result, act } = await changeOf(wrong(), wrong(), SAVED);
    await run(NAME);
    await act(() => {
      result.current.clear();
    });
    expect(result.current.failure).toBeUndefined();
    await run(NAME);
    expect(result.current.failure).toBeDefined();
    await act(() => {
      result.current.reset();
    });
    expect(result.current.failure).toBeUndefined();
    await run(NAME);
    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it.each([
    ["is refused", (answer: Answer) => { answer.reject(wrong()); }, { done: false }],
    ["is saved", (answer: Answer) => { answer.resolve(SAVED); }, { done: true, answer: SAVED }],
  ] as const)("a reset while the change runs, which then %s, leaves the next one without its failure and its key", async (_, settle, ended) => {
    const write = held<typeof SAVED>();
    const hook = await hookOf<Named, typeof SAVED>((__, options) => write.call(options));
    const first = hook.result.current.run(NAME);
    await expect.poll(() => write.keys).toHaveLength(1);
    await hook.act(async () => {
      hook.result.current.reset();
      settle(write.answer());
      await first;
    });
    expect(await first).toMatchObject(ended);
    expect(hook.result.current).toMatchObject({ busy: false, failure: undefined });
    void hook.result.current.run(NAME);
    await expect.poll(() => new Set(write.keys).size).toBe(2);
  });
});

describe("what the page had as a change was sent", () => {
  /** A change whose tries end as `answers` say, one after the other, on a page that has "page 1" at the first try, "page 2" at the next one, and so on. Gives what the last one's outcome says that the page had. */
  async function hadAfter(...answers: readonly unknown[]) {
    let tries = 0;
    const left = [...answers];
    const hook = await hookOf<Named, unknown, string>(
      () => {
        const answer = left.shift();
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
      new QueryClient(),
      () => `page ${String(tries)}`,
    );
    let last: unknown;
    for (const [index] of answers.entries()) {
      tries = index + 1;
      await hook.act(async () => {
        last = await hook.result.current.run(NAME, index > 0);
      });
    }
    return last;
  }

  it("comes with the answer, from before the first try that may have made the change: a try after no answer may get that one's answer, and a refused one made nothing", async () => {
    expect(await hadAfter(SAVED)).toEqual({ done: true, answer: SAVED, had: "page 1" });
    expect(await hadAfter(dropped(), SAVED)).toEqual({ done: true, answer: SAVED, had: "page 1" });
    expect(await hadAfter(wrong(), SAVED)).toEqual({ done: true, answer: SAVED, had: "page 2" });
    expect(await hadAfter(wrong(), dropped(), wrong(), SAVED)).toEqual({ done: true, answer: SAVED, had: "page 2" });
  });
});

describe("what a change keeps", () => {
  it("it keeps no password or code to compare", async () => {
    const kept = vi.spyOn(JSON, "stringify");
    const { run, calls, keys } = await changeOf<object>(wrong(), wrong(), wrong(), wrong(), wrong(), wrong());
    const proofs = [
      { password: PASSWORD },
      { oldPassword: "made-up-old-password", newPassword: "made-up-new-password" },
      { code: "123457" },
      { verification: { password: "made-up-verification" } },
      { verification: { bankIdOrderId: "5f0a1c2e-3d4f-4a6b-8c7d-9e0f1a2b3c4d" } },
      { nested: { password: "made-up-nested-password" }, code: "123458" },
    ];
    for (const proof of proofs.slice(0, 5)) {
      await run({ name: "Elin Sten", ...proof });
    }
    // The same change in each: a new proof is no new value.
    expect(new Set(keys()).size).toBe(1);
    await run(proofs[5] as object);
    // What was compared holds the values, and none of the proofs.
    const compared = kept.mock.results.map(({ value }) => String(value)).filter((text) => text.includes("Elin Sten") || text.includes("nested"));
    expect(compared).toHaveLength(6);
    expect(compared.join()).not.toMatch(/made-up|12345|5f0a1c2e/);
    expect(calls[0]?.input).toEqual({ name: "Elin Sten", password: PASSWORD });
  });

  it("no entry in the mutation cache, and the password nowhere", async () => {
    const cache = new QueryClient();
    const hook = await hookOf<Named, unknown>(() => Promise.reject(wrong()), cache);
    await hook.act(async () => {
      await hook.result.current.run(NAME);
    });
    expect(hook.result.current.failure).toBeDefined();
    expect(cache.getMutationCache().getAll()).toEqual([]);
    expect(cache.getQueryCache().getAll()).toEqual([]);
    await expectNowhere(PASSWORD);
  });
});

describe("while a change runs", () => {
  it("is busy, sends nothing more, and a new try takes the last failure away unless it is Försök igen", async () => {
    const write = held<typeof SAVED>();
    const { result, act } = await hookOf<Named, typeof SAVED>((_, options) => write.call(options));
    await act(() => {
      void result.current.run(NAME);
    });
    expect(result.current).toMatchObject({ busy: true, failure: undefined });
    expect(await result.current.run(NAME)).toEqual({ done: false, failure: undefined });
    expect(write.keys).toHaveLength(1);
    await act(() => {
      write.answer().reject(refusal(500, "internal-error", "Made-up."));
    });
    await expect.poll(() => result.current).toMatchObject({ busy: false, failure: { kind: "server-failed" } });
    // "Försök igen": its look stays, with the focus on it.
    await act(() => {
      void result.current.run(NAME, true);
    });
    expect(result.current).toMatchObject({ busy: true, failure: { kind: "server-failed" } });
    await act(() => {
      write.answer().reject(refusal(500, "internal-error", "Made-up."));
    });
    await expect.poll(() => result.current.busy).toBe(false);
    await act(() => {
      void result.current.run(NAME);
    });
    expect(result.current).toMatchObject({ busy: true, failure: undefined });
    await act(() => {
      write.answer().resolve(SAVED);
    });
    await expect.poll(() => result.current.busy).toBe(false);
  });

  it("a try again that finds the browser offline keeps the look of the failure before, and says that it is offline", async () => {
    const { run, result, act } = await changeOf(refusal(500, "internal-error", "Made-up."), dropped(), dropped());
    await run(NAME);
    expect(result.current).toMatchObject({ online: true, failure: { kind: "server-failed" } });
    // The browser's event has not come: the failure tells it.
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await run(NAME, true)).toEqual({ done: false, failure: { kind: "offline" } });
    expect(result.current).toMatchObject({ online: false, failure: { kind: "server-failed" } });
    // A new try has no look but the offline bar's.
    await run(NAME);
    expect(result.current.failure).toEqual({ kind: "offline" });
    await act(() => {
      goOnline();
    });
    expect(result.current.online).toBe(true);
    await act(() => {
      goOffline();
    });
    expect(result.current.online).toBe(false);
  });
});

describe("a change whose key the server still works on", () => {
  it("idempotency-key-in-use waits a second and retries with the key", async () => {
    holdTimers();
    const { calls, keys, result, act } = await changeOf(inUse(), inUse(), SAVED);
    let outcome: unknown;
    await act(() => {
      void result.current.run(NAME).then((ended) => {
        outcome = ended;
      });
    });
    expect(calls).toHaveLength(1);
    expect(result.current).toMatchObject({ busy: true, waits: true, failure: undefined });
    await act(() => vi.advanceTimersByTimeAsync(999));
    expect(calls).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(calls).toHaveLength(2);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(outcome).toEqual({ done: true, answer: SAVED });
    expect(new Set(keys()).size).toBe(1);
    expect(calls.map(({ input }) => input)).toEqual([NAME, NAME, NAME]);
    expect(result.current).toMatchObject({ busy: false, waits: false, failure: undefined });
  });

  it("at most five times, and then the server has failed, and Försök igen sends the key again", async () => {
    holdTimers();
    const { calls, keys, result, act, run } = await changeOf(...Array.from({ length: 6 }, inUse), SAVED);
    await act(() => {
      void result.current.run(NAME);
    });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(calls).toHaveLength(6);
    expect(result.current).toMatchObject({ busy: false, waits: false, failure: { kind: "server-failed" } });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(calls).toHaveLength(6);
    expect(await run(NAME, true)).toEqual({ done: true, answer: SAVED });
    expect(new Set(keys()).size).toBe(1);
  });

  it("another failure of a try ends the wait", async () => {
    holdTimers();
    const { calls, result, act } = await changeOf(inUse(), wrong());
    await act(() => {
      void result.current.run(NAME);
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(calls).toHaveLength(2);
    expect(result.current).toMatchObject({ busy: false, waits: false, failure: { problem: { code: "verification-failed" } } });
  });

  it("sends nothing more once its view has closed", async () => {
    holdTimers();
    const { calls, result, act, unmount } = await changeOf(inUse(), SAVED);
    let outcome: unknown;
    await act(() => {
      void result.current.run(NAME).then((ended) => {
        outcome = ended;
      });
    });
    await unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(1);
    expect(outcome).toEqual({ done: false, failure: undefined });
  });
});

describe("a change that ends after its view has closed", () => {
  it("gives its answer still, since the change is made, and no failure, but says that a refused one is not made", async () => {
    for (const [settle, ended] of [
      [(answer: Answer) => { answer.resolve(SAVED); }, { done: true, answer: SAVED }],
      [(answer: Answer) => { answer.reject(wrong()); }, { done: false, failure: undefined, notMade: true }],
      [(answer: Answer) => { answer.reject(refusal(429, "too-many-attempts", "Made-up.")); }, { done: false, failure: undefined, notMade: true }],
      [(answer: Answer) => { answer.reject(dropped()); }, { done: false, failure: undefined }],
      [(answer: Answer) => { answer.reject(inUse()); }, { done: false, failure: undefined }],
    ] as const) {
      const write = held<typeof SAVED>();
      const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options));
      const outcome = hook.result.current.run(NAME);
      await expect.poll(() => write.keys).toHaveLength(1);
      await hook.unmount();
      settle(write.answer());
      expect(await outcome).toEqual(ended);
    }
  });

  it.each([
    { how: "after one with no answer, a 422 tells that neither was made", tries: [dropped()], last: wrong(), notMade: true },
    { how: "after one with no answer, a 429 tells nothing", tries: [dropped()], last: refusal(429, "too-many-attempts", "Made-up."), notMade: undefined },
    { how: "after one with no answer that a 422 settled, a 429 tells that none was made", tries: [dropped(), wrong()], last: refusal(429, "too-many-attempts", "Made-up."), notMade: true },
  ])("of a try again whose view has closed: $how", async ({ tries, last, notMade }) => {
    const write = held<typeof SAVED>();
    const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options));
    for (const [index, failure] of tries.entries()) {
      await hook.act(async () => {
        const outcome = hook.result.current.run(NAME, true);
        await expect.poll(() => write.keys).toHaveLength(index + 1);
        write.answer().reject(failure);
        await outcome;
      });
    }
    const outcome = hook.result.current.run(NAME, true);
    await expect.poll(() => write.keys).toHaveLength(tries.length + 1);
    await hook.unmount();
    write.answer().reject(last);
    expect(await outcome).toEqual({ done: false, failure: undefined, notMade });
    expect(new Set(write.keys).size).toBe(1);
  });

  it("says nothing of another change of its view that was refused, while the one before it may be made", async () => {
    const write = held<typeof SAVED>();
    const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options));
    await hook.act(async () => {
      const first = hook.result.current.run(NAME);
      await expect.poll(() => write.keys).toHaveLength(1);
      write.answer().reject(dropped());
      await first;
    });
    const outcome = hook.result.current.run({ ...NAME, name: "Vera Strand" });
    await expect.poll(() => write.keys).toHaveLength(2);
    await hook.unmount();
    write.answer().reject(wrong());
    expect(await outcome).toEqual({ done: false, failure: undefined });
    expect(new Set(write.keys).size).toBe(2);
  });
});

describe("a change that may be made though no answer came (issue #148)", () => {
  /** What the page has read again since it loaded: getMe, in its cache, and the session, whose person the top bar and the user menu show. */
  const readsAgain = () => {
    const asked = vi.spyOn(QueryClient.prototype, "invalidateQueries").mockClear();
    return () => ({ getMe: asked.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === "me").length, getSession: getSession.mock.calls.length - 1 });
  };
  const NOTHING_READ = { getMe: 0, getSession: 0 };
  const EACH_ONCE = { getMe: 1, getSession: 1 };
  const EACH_TWICE = { getMe: 2, getSession: 2 };
  /** Up to the second read after a change that got no answer, five seconds after the first one, and long past it. */
  async function expectOneMoreRead(read: () => typeof EACH_ONCE) {
    await vi.advanceTimersByTimeAsync(4990);
    expect(read()).toEqual(EACH_ONCE);
    await vi.advanceTimersByTimeAsync(20);
    expect(read()).toEqual(EACH_TWICE);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read()).toEqual(EACH_TWICE);
  }
  /** Time for a read that must not come. */
  const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

  it.each([
    ["the server failed", refusal(500, "internal-error", "Made-up.")],
    ["the network dropped it", dropped()],
    ["the network dropped it as the browser went offline", new CallFailed({ kind: "offline" })],
    ["none came within 30 seconds", new CallFailed({ kind: "timeout" })],
  ])("when the person gives up on it, by closing its view, getMe and the session are read again at once, and once more after five seconds, since the server may be done with it only then: %s", async (_, failure) => {
    holdTimers();
    const { run, unmount } = await changeOf(failure);
    const read = readsAgain();
    await run(NAME);
    // While the view is open, "Försök igen" settles it, with the same key.
    expect(read()).toEqual(NOTHING_READ);
    await unmount();
    expect(read()).toEqual(EACH_ONCE);
    await expectOneMoreRead(read);
  });

  it.each([
    [429, "too-many-attempts"],
    [503, "server-busy"],
    [422, "idempotency-key-reused"],
  ])("a %i %s to the next try settles nothing: the first may be made still", async (status, code) => {
    holdTimers();
    const { run, unmount, result } = await changeOf(dropped(), refusal(status, code, "Made-up."));
    const read = readsAgain();
    await run(NAME);
    await run(NAME, true);
    expect(result.current.unsure).toBe(true);
    await unmount();
    expect(read()).toEqual(EACH_ONCE);
  });

  it("a 422 to the next try tells that the first one made nothing: the server looks for the key's answer before it checks. So nothing is read again, and the caller hears nothing", async () => {
    const left = [dropped(), wrong()];
    const onUnsure = vi.fn();
    const hook = await hookOf<Named, unknown>(() => Promise.reject(left.shift() ?? new Error("One try too many.")), new QueryClient(), undefined, onUnsure);
    const read = readsAgain();
    const run = () => hook.act(async () => {
      await hook.result.current.run(NAME, true);
    });
    await run();
    expect(hook.result.current.unsure).toBe(true);
    await run();
    expect(hook.result.current.unsure).toBe(false);
    await hook.unmount();
    await aWhile();
    expect(onUnsure).not.toHaveBeenCalled();
    expect(read()).toEqual(NOTHING_READ);
  });

  it.each<readonly [string, (hook: Awaited<ReturnType<typeof changeOf<Named>>>) => Promise<unknown>]>([
    ["another value", ({ run }) => run({ ...NAME, name: "Elin Kilvant" })],
    ["a reset", ({ run, act, result }) => act(() => {
      result.current.reset();
    }).then(() => run(NAME))],
  ])("a 422 to a change with a key of its own, after %s, tells nothing of the one before it", async (_, another) => {
    holdTimers();
    const hook = await changeOf(dropped(), wrong());
    const read = readsAgain();
    await hook.run(NAME);
    await another(hook);
    expect(new Set(hook.keys()).size).toBe(2);
    expect(hook.result.current).toMatchObject({ unsure: true, failure: { problem: { code: "verification-failed" } } });
    await hook.unmount();
    expect(read()).toEqual(EACH_ONCE);
  });

  it("the view knows of it, from the try that got no answer until an answer has come, also when the failure's look has gone", async () => {
    const { run, act, result } = await changeOf(wrong(), dropped(), SAVED);
    await run(NAME);
    expect(result.current.unsure).toBe(false);
    await run(NAME);
    expect(result.current.unsure).toBe(true);
    await act(() => {
      result.current.reset();
    });
    expect(result.current).toMatchObject({ unsure: true, failure: undefined });
    await run(NAME);
    expect(result.current.unsure).toBe(false);
  });

  it.each([401, 403])("a %i made nothing", async (status) => {
    const { run, unmount, result } = await changeOf(refusal(status, status === 401 ? "authentication-required" : "permission-missing", "Made-up."));
    const read = readsAgain();
    await run(NAME);
    expect(result.current.unsure).toBe(false);
    await unmount();
    await aWhile();
    expect(read()).toEqual(NOTHING_READ);
  });

  it("nothing is read again after a refusal alone, after an answer to the first try or to another change's, or when nothing was sent", async () => {
    for (const answers of [[], [wrong()], [SAVED], [wrong(), SAVED]]) {
      const { run, unmount } = await changeOf(...answers);
      const read = readsAgain();
      for (const [index] of answers.entries()) {
        await run(NAME, index > 0);
      }
      await unmount();
      await aWhile();
      expect(read()).toEqual(NOTHING_READ);
      getSession.mockClear();
    }
  });

  it("the answer to a try after it may be the first try's, from before what another tab has changed since: both are read again once the page has taken it", async () => {
    const { run, act, result, unmount } = await changeOf(dropped(), SAVED);
    const read = readsAgain();
    await run(NAME);
    // Not before the caller has the answer, which it puts in the cache: that would cancel the read. `run` answers here only once React has settled, which may be later.
    let taken: unknown;
    await act(async () => {
      const outcome = await result.current.run(NAME, true);
      taken = { outcome, read: read() };
    });
    expect(taken).toEqual({ outcome: { done: true, answer: SAVED }, read: NOTHING_READ });
    await expect.poll(read).toEqual(EACH_ONCE);
    await unmount();
    await aWhile();
    expect(read()).toEqual(EACH_ONCE);
  });

  it("an answer that comes after another change's may be from before that change: both are read again once the page has taken it", async () => {
    const slow = held<typeof SAVED>();
    const first = await hookOf<Named, typeof SAVED>((_, options) => slow.call(options));
    const outcome = first.result.current.run(NAME);
    const { run } = await changeOf(SAVED);
    const read = readsAgain();
    // Each of the two hooks stands in a session of its own, which it has read.
    const loaded = read();
    await run({ ...NAME, name: "Elin Kilvant" });
    // The first answer is the server's own of that moment.
    expect(read()).toEqual(loaded);
    slow.answer().resolve(SAVED);
    expect(await outcome).toMatchObject({ done: true });
    expect(read()).toEqual(loaded);
    await expect.poll(read).toEqual({ getMe: loaded.getMe + 1, getSession: loaded.getSession + 1 });
  });

  it("an answer that comes after the page has read the person since the change was sent may be from before what it read: both are read again once the page has taken it", async () => {
    const slow = held<typeof SAVED>();
    const { result } = await hookOf<Named, typeof SAVED>((_, options) => slow.call(options));
    const read = readsAgain();
    const outcome = result.current.run(NAME);
    await expect.poll(() => slow.keys).toHaveLength(1);
    // The tab comes back, and reads what another tab has saved meanwhile.
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => read().getSession).toBe(1);
    await aWhile();
    const before = read();
    slow.answer().resolve(SAVED);
    expect(await outcome).toMatchObject({ done: true });
    expect(read()).toEqual(before);
    await expect.poll(read).toEqual({ getMe: before.getMe + 1, getSession: before.getSession + 1 });
  });

  it("another change's answer after it is the server's own of that moment, so nothing is read again", async () => {
    const { run, unmount } = await changeOf(dropped(), SAVED);
    const read = readsAgain();
    await run(NAME);
    await run({ ...NAME, name: "Elin Kilvant" });
    await unmount();
    await aWhile();
    expect(read()).toEqual(NOTHING_READ);
  });

  it("a try that ends without an answer after its view has closed reads it again too, at once and once more after five seconds, and a refused one does not", async () => {
    holdTimers();
    for (const [failure, reads, later, notMade] of [
      [dropped(), EACH_ONCE, EACH_TWICE, undefined],
      [inUse(), EACH_ONCE, EACH_TWICE, undefined],
      [wrong(), NOTHING_READ, NOTHING_READ, true],
    ] as const) {
      getSession.mockClear();
      const write = held<typeof SAVED>();
      const read = readsAgain();
      const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options));
      const outcome = hook.result.current.run(NAME);
      await expect.poll(() => write.keys).toHaveLength(1);
      await hook.unmount();
      expect(read()).toEqual(NOTHING_READ);
      write.answer().reject(failure);
      expect(await outcome).toEqual({ done: false, failure: undefined, notMade });
      expect(read()).toEqual(reads);
      await vi.advanceTimersByTimeAsync(4990);
      expect(read()).toEqual(reads);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(read()).toEqual(later);
      // The change itself does not go again: the person gave up on it.
      expect(write.keys).toHaveLength(1);
    }
  });

  it.each([
    { waited: 0, tries: 1, when: "at once" },
    { waited: 2500, tries: 3, when: "after two more tries" },
    { waited: 4500, tries: 5, when: "before the last try" },
  ])("a change that the server still works on as its view closes $when is read again at the close, and once more after five seconds: the server may be done then", async ({ waited, tries }) => {
    holdTimers();
    const { calls, result, act, unmount } = await changeOf(...Array.from({ length: 6 }, inUse));
    const read = readsAgain();
    await act(() => {
      void result.current.run(NAME);
    });
    await act(() => vi.advanceTimersByTimeAsync(waited));
    expect(calls).toHaveLength(tries);
    await unmount();
    expect(read()).toEqual(EACH_ONCE);
    await expectOneMoreRead(read);
    // The change itself does not go again: the person gave up on it.
    expect(calls).toHaveLength(tries);
  });

  it("a change that the server worked on through the last try is read again as its view closes, and once more after five seconds", async () => {
    holdTimers();
    const { result, act, unmount } = await changeOf(...Array.from({ length: 6 }, inUse));
    const read = readsAgain();
    await act(() => {
      void result.current.run(NAME);
    });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(result.current.failure).toEqual({ kind: "server-failed" });
    await unmount();
    expect(read()).toEqual(EACH_ONCE);
    await expectOneMoreRead(read);
  });

  it("the caller hears of it too, once, as the view closes, or as the change ends without an answer after that", async () => {
    for (const order of ["the change ends first", "the view closes first"]) {
      const write = held<typeof SAVED>();
      const onUnsure = vi.fn<(last: boolean) => void>();
      const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options), new QueryClient(), undefined, onUnsure);
      let outcome: Promise<unknown> | undefined;
      await hook.act(() => {
        outcome = hook.result.current.run(NAME);
      });
      const ends = () => hook.act(async () => {
        write.answer().reject(dropped());
        await outcome;
      });
      for (const step of order === "the change ends first" ? [ends, hook.unmount] : [hook.unmount, ends]) {
        // A view that draws itself again has not closed.
        expect(onUnsure).not.toHaveBeenCalled();
        await step();
      }
      expect(onUnsure.mock.calls).toEqual([[true]]);
    }
  });

  it.each([
    [422, "verification-failed"],
    [429, "too-many-attempts"],
  ])("the caller hears of it as the view closes, and not once more when a try again that ran then is refused: %i %s", async (status, code) => {
    const write = held<typeof SAVED>();
    const onUnsure = vi.fn();
    const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options), new QueryClient(), undefined, onUnsure);
    let outcome: Promise<unknown> | undefined;
    const sends = () => hook.act(() => {
      outcome = hook.result.current.run(NAME, true);
    });
    const ends = (error: Error) => hook.act(async () => {
      write.answer().reject(error);
      await outcome;
    });
    await sends();
    await ends(dropped());
    await sends();
    await hook.unmount();
    expect(onUnsure).toHaveBeenCalledTimes(1);
    await ends(refusal(status, code, "Made-up."));
    expect(onUnsure).toHaveBeenCalledTimes(1);
  });

  it("the caller hears nothing of a change that was refused or answered, or that was never sent", async () => {
    for (const settles of [(answer: Answer) => { answer.reject(wrong()); }, (answer: Answer) => { answer.resolve(SAVED); }, undefined]) {
      const write = held<typeof SAVED>();
      const onUnsure = vi.fn();
      const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options), new QueryClient(), undefined, onUnsure);
      if (settles !== undefined) {
        await hook.act(async () => {
          const outcome = hook.result.current.run(NAME);
          await Promise.resolve();
          settles(write.answer());
          await outcome;
        });
      }
      await hook.unmount();
      expect(onUnsure).not.toHaveBeenCalled();
    }
  });

  it("a try again whose view has closed as its answer comes reads both again after it too, since the answer may be the first try's", async () => {
    holdTimers();
    const write = held<typeof SAVED>();
    const read = readsAgain();
    const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options));
    await hook.act(async () => {
      const first = hook.result.current.run(NAME);
      await Promise.resolve();
      write.answer().reject(dropped());
      await first;
    });
    const second = hook.result.current.run(NAME, true);
    await expect.poll(() => write.keys).toHaveLength(2);
    // The person gives up on it: the page reads what the server has then.
    await hook.unmount();
    expect(read()).toEqual(EACH_ONCE);
    write.answer().resolve(SAVED);
    expect(await second).toEqual({ done: true, answer: SAVED });
    await vi.advanceTimersByTimeAsync(0);
    expect(read()).toEqual(EACH_TWICE);
  });
});

describe("a refusal that its caller hears first", () => {
  /** A change that the server answers with `answer`, whose caller reads something before the refusal shows, until the test ends that read. */
  async function heardFirst(answer: Error) {
    const heard: unknown[] = [];
    const read = deferred<undefined>();
    const hook = await hookOf<Named, typeof SAVED>(
      () => Promise.reject(answer),
      undefined,
      undefined,
      undefined,
      ({ code }, gone) => {
        heard.push([code, gone]);
        return gone ? undefined : read.promise;
      },
    );
    return { ...hook, heard, read };
  }

  it("the change is busy and shows nothing until what the caller waits for has ended", async () => {
    const { result, act, heard, read } = await heardFirst(wrong());
    let outcome: Promise<unknown> | undefined;
    await act(() => {
      outcome = result.current.run(NAME);
    });
    await expect.poll(() => heard).toEqual([["verification-failed", false]]);
    expect(result.current).toMatchObject({ busy: true, failure: undefined });
    await act(async () => {
      read.resolve(undefined);
      await outcome;
    });
    expect(result.current).toMatchObject({ busy: false, failure: { kind: "refused", problem: { code: "verification-failed" } } });
  });

  it("a view that closes meanwhile hears that the change is not made, with no failure to show", async () => {
    const { result, act, unmount, heard, read } = await heardFirst(wrong());
    let outcome: Promise<unknown> | undefined;
    await act(() => {
      outcome = result.current.run(NAME);
    });
    await expect.poll(() => heard.length).toBe(1);
    await unmount();
    read.resolve(undefined);
    expect(await outcome).toEqual({ done: false, failure: undefined, notMade: true });
  });

  it("a refusal that comes once the view has closed is heard too, as such", async () => {
    const answer = deferred<typeof SAVED>();
    const heard: unknown[] = [];
    const { result, act, unmount } = await hookOf<Named, typeof SAVED>(() => answer.promise, undefined, undefined, undefined, ({ code }, gone) => {
      heard.push([code, gone]);
      return undefined;
    });
    let outcome: Promise<unknown> | undefined;
    await act(() => {
      outcome = result.current.run(NAME);
    });
    await unmount();
    answer.reject(wrong());
    expect(await outcome).toEqual({ done: false, failure: undefined, notMade: true });
    expect(heard).toEqual([["verification-failed", true]]);
  });

  it.each([
    ["a server that failed", () => refusal(500, "internal-error", "Made-up.")],
    ["a call that got no answer", () => dropped()],
    ["the end of the session", () => refusal(401, "authentication-required", "Made-up.")],
  ])("%s is no refusal", async (_which, answer) => {
    const { result, act, heard } = await heardFirst(answer());
    await act(async () => {
      await result.current.run(NAME);
    });
    expect(heard).toEqual([]);
  });
});

describe("whether a view has closed", () => {
  it("it has from the moment that it leaves the page: an answer that comes right then may hold a secret", async () => {
    let closed: () => boolean = () => {
      throw new Error("The view has not shown.");
    };
    let hides: () => void = () => undefined;
    const View = () => {
      closed = useClosed();
      return createElement("hr");
    };
    const Place = () => {
      const [shows, setShows] = useState(true);
      hides = () => {
        setShows(false);
      };
      return createElement("div", { id: "place" }, shows && createElement(View));
    };
    const { container } = await render(createElement(Place));
    expect(closed()).toBe(false);
    /** What the view says of itself as soon as its line has gone, before anything else runs on the page. */
    const said = new Promise<boolean>((resolve) => {
      new MutationObserver((_, watcher) => {
        watcher.disconnect();
        resolve(closed());
      }).observe(container, { childList: true, subtree: true });
    });
    // As an answer does it, such as one that ends the session: in no press.
    setTimeout(hides);
    expect(await said).toBe(true);
    expect(container.querySelector("hr")).toBeNull();
  });
});
