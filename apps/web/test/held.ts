// SPDX-License-Identifier: AGPL-3.0-only

// A write whose every call the test answers, and the key that each call
// had, so a test can see what the page shows while the write runs, and that
// a try again sends the same key (D18).

import { deferred } from "./fake-client.ts";

/** The keys of a write's calls, and the answer of the call that came last. */
export interface Held<T> {
  readonly keys: string[];
  readonly call: (options: { readonly idempotencyKey: string }) => Promise<T>;
  readonly answer: () => ReturnType<typeof deferred<T>>;
}

/** A write whose every call the test answers. */
export function held<T>(): Held<T> {
  const keys: string[] = [];
  let answer = deferred<T>();
  return {
    keys,
    call: ({ idempotencyKey }) => {
      keys.push(idempotencyKey);
      answer = deferred<T>();
      return answer.promise;
    },
    answer: () => answer,
  };
}
