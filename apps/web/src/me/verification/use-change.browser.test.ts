// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { refusal } from "../../../test/fake-client.ts";
import { held } from "../../../test/held.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { useChange, type ChangeOptions } from "./use-change.ts";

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
const wrong = () => refusal(422, "verification-failed", "Made-up detail of verification-failed.", { pointer: "/verification/password" });

/** The hook on the write `send`, on a page whose data cache is `cache`. */
const hookOf = <I extends object, T>(send: (input: I, options: ChangeOptions) => Promise<T>, cache = new QueryClient()) =>
  renderHook(() => useChange<I, T>(send), { wrapper: ({ children }) => createElement(QueryClientProvider, { client: cache }, children) });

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
  it("gives its answer still, since the change is made, and no failure", async () => {
    for (const [settle, ended] of [
      [(answer: Answer) => { answer.resolve(SAVED); }, { done: true, answer: SAVED }],
      [(answer: Answer) => { answer.reject(wrong()); }, { done: false, failure: undefined }],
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
});

describe("a change that may be made though no answer came (issue #148)", () => {
  /** How many times getMe is asked for again, in the cache of the page. */
  const readsAgain = (cache: QueryClient) => {
    const asked = vi.spyOn(cache, "invalidateQueries");
    return () => asked.mock.calls.map(([filters]) => filters?.queryKey);
  };

  it.each([
    ["the server failed", refusal(500, "internal-error", "Made-up.")],
    ["the network dropped it", dropped()],
  ])("when the person gives up on it, by closing its view, getMe is read again, once: %s", async (_, failure) => {
    const { run, cache, unmount } = await changeOf(failure);
    const read = readsAgain(cache);
    await run(NAME);
    // While the view is open, "Försök igen" settles it, with the same key.
    expect(read()).toEqual([]);
    await unmount();
    expect(read()).toEqual([["me"]]);
  });

  it("a refusal of the next try settles nothing: the first may be made still", async () => {
    const { run, cache, unmount } = await changeOf(dropped(), refusal(429, "too-many-attempts", "Made-up."));
    const read = readsAgain(cache);
    await run(NAME);
    await run(NAME, true);
    await unmount();
    expect(read()).toEqual([["me"]]);
  });

  it("nothing is read again after a refusal alone, after an answer, or when nothing was sent", async () => {
    for (const answers of [[], [wrong()], [SAVED], [dropped(), SAVED]]) {
      const { run, cache, unmount } = await changeOf(...answers);
      const read = readsAgain(cache);
      for (const [index] of answers.entries()) {
        await run(NAME, index > 0);
      }
      await unmount();
      expect(read()).toEqual([]);
    }
  });

  it("a try that ends without an answer after its view has closed reads it again too, and a refused one does not", async () => {
    for (const [failure, reads] of [
      [dropped(), [["me"]]],
      [wrong(), []],
    ] as const) {
      const write = held<typeof SAVED>();
      const cache = new QueryClient();
      const read = readsAgain(cache);
      const hook = await hookOf<Named, typeof SAVED>((_, options) => write.call(options), cache);
      const outcome = hook.result.current.run(NAME);
      await expect.poll(() => write.keys).toHaveLength(1);
      await hook.unmount();
      expect(read()).toEqual([]);
      write.answer().reject(failure);
      expect(await outcome).toEqual({ done: false, failure: undefined });
      expect(read()).toEqual(reads);
    }
  });

  it("a change that the server still works on as its view closes is read again, once", async () => {
    holdTimers();
    const { cache, result, act, unmount } = await changeOf(inUse(), SAVED);
    const read = readsAgain(cache);
    await act(() => {
      void result.current.run(NAME);
    });
    await unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read()).toEqual([["me"]]);
  });
});
