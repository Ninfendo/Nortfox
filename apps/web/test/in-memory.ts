// SPDX-License-Identifier: AGPL-3.0-only

// What of a server's answers the tab still has in its memory, wherever it
// is kept: a cache, a module's own state or a function that waits. Weak
// references to each answer and its parts tell, once the browser has thrown
// away what nothing holds. Chromium does that when its DevTools protocol
// asks. The call that gives the answers is a plain function: one of vi.fn's
// keeps what it gave.

import { cdp } from "vitest/browser";
import "./still-press.ts";

/** A call that answers a copy of what `give` gives, a new one each time, and how many of its answers are in memory still. */
export function watched<T extends object>(give: () => T) {
  const given: (readonly WeakRef<object>[])[] = [];
  return {
    call: () => {
      const answer = structuredClone(give());
      const parts = Object.values(answer).filter((one): one is object => typeof one === "object" && one !== null);
      given.push([answer, ...parts].map((one) => new WeakRef(one)));
      return Promise.resolve(answer);
    },
    /** How many of the answers something holds still, whole or a part of one. */
    alive: async () => {
      await cdp().send("HeapProfiler.collectGarbage", {});
      return given.filter((refs) => refs.some((one) => one.deref() !== undefined)).length;
    },
  };
}

/**
 * The same for a call that the test answers when it likes, as for an answer
 * that comes after its view has closed. held.ts keeps the promise of its last
 * call, and so its answer. This one lets go of both as it answers.
 */
export function watchedLater<T extends object>(give: () => T) {
  const { call, alive } = watched(give);
  let waits: ((answer: Promise<T>) => void) | undefined;
  return {
    call: () =>
      new Promise<T>((resolve) => {
        waits = resolve;
      }),
    /** Answers the call that came last. */
    answer: () => {
      waits?.(call());
      waits = undefined;
    },
    alive,
  };
}
