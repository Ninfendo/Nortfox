// SPDX-License-Identifier: AGPL-3.0-only

// One change of the person's NortFox ID, as a dialog, a row or a card sends
// it (docs/api.md, Writes and idempotency keys; plan 2.6, G8; issue #148).
//
// A change has one idempotency key, made when the person first sends it, and
// keeps it while it is the same change: a refused write stores no key, and
// after an answer that never came the same key brings the first answer in
// place of a second write. So "Försök igen", the right password after a
// wrong one and BankID after the password all send it again. A new value is
// a new change, with a new key. The hook compares the input without its
// passwords, its codes and its verification, which are no part of what the
// server compares either, and keeps none of them: the input lives only as
// long as its call. An answer ends the key, and so does a 409
// answer-shown-once: the same key would bring no new answer, so the next
// press starts a new change, whatever the input.
//
// While the server still works on an earlier call with the key it answers
// 409 idempotency-key-in-use. The hook then waits a second and sends the
// change again, at most five times, and after that the server has failed.
// Nothing goes once the view that holds the hook has closed: the person gave
// up on the change, and one that the server did not make must not be made by
// a try of the page's own. But the server may make it in a while, so the page
// reads the person's data again when the last of those tries would have gone.
//
// A try that got no answer, as when the network dropped it, may have made
// the change all the same. "Försök igen" settles it, with the same key. A
// person who gives up on it closes the view instead, and the page then reads
// the person's data again, so it shows what the server has. The answer that
// "Försök igen" then gets may be the first try's, from before a change that
// another tab has made since. So the page takes it, and reads the person's
// data again too, as after a choice of company that is tried again. It does
// so as well when another change got its answer while this one ran, as when
// the person closed a slow change's dialog and changed another row: each
// answer holds the whole person, and this one may be from before the other.
// The session does these reads (readPersonAgain, app/session.tsx), since it
// outlives the view, and the company that the page shows then.
//
// The state is the component's own. No change goes through TanStack Query's
// mutations, whose cache would keep the password.

import { useCallback, useEffect, useRef, useState } from "react";
import { call, failureAfter, failureOf, type Failure } from "../../api/call.ts";
import { useOnline } from "../../app/online.ts";
import { useSession } from "../../app/session.tsx";

/** The fields that prove who sends a change, which no key's change is known by. */
const PROOFS: ReadonlySet<string> = new Set(["password", "oldPassword", "newPassword", "code", "verification"]);

/** How long a change waits before it goes again while the server works on its key, and how many times it does. */
const WAIT_MS = 1000;
const MOST_RETRIES = 5;

/** What a change sends beside its input: the signal that gives up on it, and its idempotency key. */
export interface ChangeOptions {
  readonly signal: AbortSignal;
  readonly idempotencyKey: string;
}

/** How a try of a change ended: its answer, or why there is none. No failure is given when the view closed first, or when the same change ran already. */
export type Outcome<T> = { readonly done: true; readonly answer: T } | { readonly done: false; readonly failure: Failure | undefined };

export interface Change<I, T> {
  /** Sends the change; `again` from "Försök igen", whose failure stays shown while it runs. A change that runs takes no other. */
  readonly run: (input: I, again?: boolean) => Promise<Outcome<T>>;
  readonly busy: boolean;
  /** Whether the server still works on an earlier try, so the change waits to go again. */
  readonly waits: boolean;
  /** Why the last try gave no answer. */
  readonly failure: Failure | undefined;
  /** Whether the browser is online: a change needs it. */
  readonly online: boolean;
  /** Takes the failure away. The change keeps its key. */
  readonly clear: () => void;
  /** Ends the change, whatever became of it: its failure goes, and the next try takes a new key. */
  readonly reset: () => void;
}

/** A change that has not ended: what it changes, as text, its key, and whether a try with that key got no answer, so the next one may get an old one. */
interface Kept {
  readonly what: string;
  readonly key: string;
  unanswered: boolean;
}

const NOTHING = { done: false, failure: undefined } as const;

/** How many changes of the tab's have had their answer. */
let answers = 0;

/** What an input changes: the whole of it but the proofs. */
function whatOf(input: object): string {
  return JSON.stringify(input, (name, value: unknown) => (PROOFS.has(name) ? undefined : value));
}

/** The code of a 409's problem. */
function conflictOf(failure: Failure): string | undefined {
  return failure.kind === "refused" && failure.status === 409 ? failure.problem.code : undefined;
}

/** Whether the view that calls this has closed since: what it began may end after it. */
export function useClosed(): () => boolean {
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return useCallback(() => !open.current, []);
}

/** A change of the person's NortFox ID, which `send` sends with its key. */
export function useChange<I extends object, T>(send: (input: I, options: ChangeOptions) => Promise<T>): Change<I, T> {
  const { online, recheck } = useOnline();
  const [busy, setBusy] = useState(false);
  const [waits, setWaits] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const kept = useRef<Kept | undefined>(undefined);
  const running = useRef(false);
  const closed = useClosed();
  const { readPersonAgain } = useSession();
  // Whether a try got no answer, and none has come since: the change may be made.
  const unsure = useRef(false);
  const settle = useCallback(() => {
    if (unsure.current) {
      unsure.current = false;
      readPersonAgain();
    }
  }, [readPersonAgain]);
  // The view closes.
  useEffect(() => settle, [settle]);
  /** The view has closed while the server works on the change: the page reads the person again when the last of the tries that were left would have gone. */
  const readLater = (tries: number) => {
    setTimeout(readPersonAgain, tries * WAIT_MS);
  };

  const run = async (input: I, again = false): Promise<Outcome<T>> => {
    if (running.current) {
      return NOTHING;
    }
    const what = whatOf(input);
    const change: Kept = kept.current?.what === what ? kept.current : { what, key: crypto.randomUUID(), unanswered: false };
    kept.current = change;
    running.current = true;
    const before = answers;
    setBusy(true);
    if (!again) {
      setFailure(undefined);
    }
    try {
      for (let retries = 0; ; retries += 1) {
        try {
          const answer = await call(({ signal }) => send(input, { signal, idempotencyKey: change.key }));
          kept.current = undefined;
          unsure.current = false;
          setFailure(undefined);
          if (change.unanswered || answers !== before) {
            // In a timer, which comes once the caller has the answer and has put it in the cache: that ends a read which runs.
            setTimeout(readPersonAgain);
          }
          answers += 1;
          return { done: true, answer };
        } catch (error) {
          const failed = failureOf(error);
          const conflict = conflictOf(failed);
          const inUse = conflict === "idempotency-key-in-use";
          const left = MOST_RETRIES - retries;
          if (failed.kind !== "refused" || inUse) {
            unsure.current = true;
            change.unanswered = true;
          }
          if (closed()) {
            if (inUse && left > 0) {
              readLater(left);
            } else {
              settle();
            }
            return NOTHING;
          }
          if (!inUse || left === 0) {
            const shown: Failure = inUse ? { kind: "server-failed" } : failed;
            if (shown.kind === "offline") {
              recheck();
            }
            // A reset meanwhile has taken the change away, with what it would show.
            if (kept.current === change) {
              setFailure((before) => failureAfter(before, shown));
            }
            if (conflict === "answer-shown-once") {
              kept.current = undefined;
            }
            return { done: false, failure: shown };
          }
        }
        setWaits(true);
        await new Promise((resolve) => {
          setTimeout(resolve, WAIT_MS);
        });
        if (closed()) {
          readLater(MOST_RETRIES - retries - 1);
          return NOTHING;
        }
      }
    } finally {
      running.current = false;
      setBusy(false);
      setWaits(false);
    }
  };

  const clear = useCallback(() => {
    setFailure(undefined);
  }, []);
  const reset = useCallback(() => {
    kept.current = undefined;
    setFailure(undefined);
  }, []);
  return { run, busy, waits, failure, online, clear, reset };
}
