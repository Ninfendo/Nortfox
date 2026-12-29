// SPDX-License-Identifier: AGPL-3.0-only

// What of a server's answers the tab still has in its memory, wherever it
// is kept: a cache, a module's own state or a function that waits. Weak
// references to each answer and its parts tell, once the browser has thrown
// away what nothing holds. Chromium does that when its DevTools protocol
// asks. The call that gives the answers is a plain function: one of vi.fn's
// keeps what it gave. No weak reference holds a text, such as a password that
// the person has typed, so a walk through what React keeps looks for it.

import { expect } from "vitest";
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

/** Whether something holds the object still, such as what a form sent. The test has the weak reference alone. */
export async function inMemory(ref: WeakRef<object>): Promise<boolean> {
  await cdp().send("HeapProfiler.collectGarbage", {});
  return ref.deref() !== undefined;
}

/**
 * Whether the tab's memory has the element still that `find` gives now, such
 * as a field with what was typed in it. The test keeps no reference of its
 * own: `find` gives it here and not in the test's function, and the test
 * says nothing of the element with `expect.element`, which keeps it until
 * the test ends. And while the element's dialog is open, Playwright looks for
 * nothing: it asks the browser for the heading that names the dialog, and the
 * browser then keeps that one with the dialog. userEvent.keyboard and clickAt
 * (still-press.ts) look for nothing.
 */
export function watchedElement(find: () => Element): () => Promise<boolean> {
  const ref = new WeakRef(find());
  return () => inMemory(ref);
}

/**
 * Where React keeps a text: the end of the way there from the root of its
 * tree, for up to five places. React has two copies of each part of the
 * page, the one that shows and the one from before, and this looks in both,
 * in their props and in their state. It follows no function: a made-up call
 * of the test's keeps what it got.
 */
export function heldByReact(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<unknown>([document, document.defaultView]);
  const left: (readonly [way: string, value: unknown])[] = [...document.querySelectorAll("*")].flatMap((element) => Object.entries(element).filter(([name]) => name.startsWith("__reactContainer$")));
  expect(left).not.toEqual([]);
  for (let next = left.pop(); next !== undefined && found.length < 5; next = left.pop()) {
    const [way, value] = next;
    if (typeof value === "string" && value.includes(text)) {
      found.push(way);
    } else if (typeof value === "object" && value !== null && !seen.has(value)) {
      seen.add(value);
      const parts = value instanceof Map || value instanceof Set ? [...value.entries()].flat().map((part, index) => [String(index), part] as const) : Object.entries(value);
      for (const [name, part] of parts) {
        left.push([`${way}.${name}`.slice(-120), part]);
      }
    }
  }
  return found;
}
