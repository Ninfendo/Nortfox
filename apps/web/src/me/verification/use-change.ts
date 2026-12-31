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
// a try of the page's own.
//
// A try that got no answer, as when the network dropped it, may have made
// the change all the same, or the server may be at it still. "Försök igen"
// settles it, with the same key. A person who gives up on it closes the view
// instead, and the page then reads the person's data again, so it shows what
// the server has: at once, and once more after five seconds, since the
// server may have made the change only then. The caller of a change that no
// read shows, such as another authenticator app, or whose place shows no
// difference, such as the two-step choice, hears of it too, and says it in
// words. A view that stays, such as "Byt lösenord", asks `unsure`, which
// outlives the failure's look and the change's key.
//
// An answer settles it, and so does a 422 to the next try with the same key:
// the server looks for the key's answer before it checks the change, so it
// would have given that answer if the first try had made it. Not one that
// says that the key is another request's, and not a 409, a 429 or a 503,
// which come before the server has looked.
//
// An answer holds the whole person, and may be older than what the page
// shows. "Försök igen" may get the first try's answer, from before a change
// that another tab has made since. And while a slow change runs whose dialog
// the person closed, the page may take another change's answer, or read what
// another tab saved. So an answer comes with what the page `had` before the
// first try that may have made the change: what the page has got since is not
// the caller's to take back (personal/me-changes.ts). And when a try before
// it got no answer, or the page has heard anything of the person since then,
// the page reads the person's data again too, as after a choice of company
// that is tried again. The session does these reads, and counts what the page
// hears (readPersonAgain and personNews, app/session.tsx), since it outlives
// the view, and the company that the page shows then.
//
// A refusal that comes once the view has closed shows nowhere, and most
// callers say nothing of it: closing a dialog is giving up on its change.
// But a person may leave a form of a page while its change runs, and take it
// for made. So the caller of `run` hears that it is `notMade`, unless a try
// before it, of the same change or of another one of the view, may be made.
//
// The state is the component's own. No change goes through TanStack Query's
// mutations, whose cache would keep the password.

import type { Problem } from "@nortfox/client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, failureAfter, failureOf, type Failure } from "../../api/call.ts";
import { useOnline } from "../../app/online.ts";
import { useSession } from "../../app/session.tsx";

/** The fields that prove who sends a change, which no key's change is known by. */
const PROOFS: ReadonlySet<string> = new Set(["password", "oldPassword", "newPassword", "code", "verification"]);

/** How long a change waits before it goes again while the server works on its key, and how many times it does. */
const WAIT_MS = 1000;
const MOST_RETRIES = 5;
/** When the page reads the person a second time, after a change that got no answer and that the person gave up on: when a change in use would have gone for the last time. */
const READ_LATER_MS = MOST_RETRIES * WAIT_MS;

/** The kinds of a try that got no answer. A 401 and a 403 are answers, and made nothing. */
const UNANSWERED: ReadonlySet<Failure["kind"]> = new Set(["server-failed", "timeout", "offline"]);

/** Whether a try that ended with the failure may have made its change all the same. */
export function isUnanswered(failure: Failure | undefined): boolean {
  return failure !== undefined && UNANSWERED.has(failure.kind);
}

/** What a change sends beside its input: the signal that gives up on it, and its idempotency key. */
export interface ChangeOptions {
  readonly signal: AbortSignal;
  readonly idempotencyKey: string;
}

/** How a try of a change ended: its answer, with what the page had before the change, or why there is none. No failure is given when the view closed first, or when the same change ran already; `notMade` says that the view closed first, and that the change was then refused. */
export type Outcome<T, H = undefined> = { readonly done: true; readonly answer: T; readonly had: H } | { readonly done: false; readonly failure: Failure | undefined; readonly notMade?: boolean };

export interface Change<I, T, H = undefined> {
  /** Sends the change; `again` from "Försök igen", whose failure stays shown while it runs. A change that runs takes no other. */
  readonly run: (input: I, again?: boolean) => Promise<Outcome<T, H>>;
  readonly busy: boolean;
  /** Whether the server still works on an earlier try, so the change waits to go again. */
  readonly waits: boolean;
  /** Why the last try gave no answer. */
  readonly failure: Failure | undefined;
  /** Whether a change of the view's may be made though no answer came, and none has told since: also once its failure has gone, and it has ended. */
  readonly unsure: boolean;
  /** Whether the browser is online: a change needs it. */
  readonly online: boolean;
  /** Takes the failure away. The change keeps its key. */
  readonly clear: () => void;
  /** Ends the change, whatever became of it: its failure goes, and the next try takes a new key. */
  readonly reset: () => void;
}

/** Hears a refusal of the change before it shows; `gone` says that the view has closed, so that it never does. */
export type Heard = (problem: Problem, gone: boolean) => Promise<void> | undefined;

/** A change that has not ended, as its last try was sent. */
interface Kept<H> {
  /** What it changes, as text. */
  readonly what: string;
  readonly key: string;
  /** Whether a try with that key got no answer, so the next one may get an old one. */
  unanswered: boolean;
  /** What the page had, and how much it had heard of the person, before the first try that may have made the change. */
  readonly before: { readonly had: H; readonly news: number };
}

const NOTHING = { done: false, failure: undefined } as const;
const NOT_MADE = { ...NOTHING, notMade: true } as const;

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

/** Whether a refusal tells that an earlier try with the same key made nothing. */
function settles(failure: Failure): boolean {
  return failure.kind === "refused" && failure.status === 422 && failure.problem.code !== "idempotency-key-reused";
}

/** Whether the view that calls this has closed since: what it began may end after it. It has as soon as it leaves the page, so an answer that comes right then, which may hold a secret, finds it closed. */
export function useClosed(): () => boolean {
  const open = useRef(false);
  useLayoutEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return useCallback(() => !open.current, []);
}

/**
 * A change of the person's NortFox ID, which `send` sends with its key;
 * `had`, told what goes, gives what the page has of what the answer holds,
 * for a caller that puts the answer there; `onUnsure` hears that the person
 * gave up on the change after a try that got no answer, so it may be made;
 * `onRefused` hears each refusal, and whether the view had closed by then.
 * What it gives back is waited for: until it ends the change is busy, and
 * its refusal does not show. For a caller whose words of a refusal hold what
 * it must read first.
 */
export function useChange<I extends object, T, H = undefined>(send: (input: I, options: ChangeOptions) => Promise<T>, had?: (input: I) => H, onUnsure?: () => void, onRefused?: Heard): Change<I, T, H> {
  const { online, recheck } = useOnline();
  const [busy, setBusy] = useState(false);
  const [waits, setWaits] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const kept = useRef<Kept<H> | undefined>(undefined);
  const running = useRef(false);
  const closed = useClosed();
  const { readPersonAgain, personNews } = useSession();
  // The keys of the changes that may be made: a try got no answer, and none has told since.
  const open = useRef(new Set<string>());
  // Whether one of them came since the caller heard of it last.
  const untold = useRef(false);
  const [unsure, setUnsure] = useState(false);
  const tellsUnsure = useRef(onUnsure);
  useLayoutEffect(() => {
    tellsUnsure.current = onUnsure;
  });
  const settle = useCallback(() => {
    if (untold.current && open.current.size > 0) {
      untold.current = false;
      tellsUnsure.current?.();
      readPersonAgain();
      setTimeout(readPersonAgain, READ_LATER_MS);
    }
  }, [readPersonAgain]);
  // The view closes.
  useEffect(() => settle, [settle]);
  /** How much the page has heard of the person, the answers of the tab's changes among it. */
  const news = () => answers + personNews();

  const run = async (input: I, again = false): Promise<Outcome<T, H>> => {
    if (running.current) {
      return NOTHING;
    }
    const what = whatOf(input);
    const last = kept.current?.what === what ? kept.current : undefined;
    // Tries that were refused made nothing, so the answer is from after this moment, unless one of them got none.
    const before = last?.unanswered === true ? last.before : { had: had?.(input) as H, news: news() };
    const change: Kept<H> = { what, key: last?.key ?? crypto.randomUUID(), unanswered: last?.unanswered ?? false, before };
    kept.current = change;
    running.current = true;
    setBusy(true);
    if (!again) {
      setFailure(undefined);
    }
    try {
      for (let retries = 0; ; retries += 1) {
        try {
          const answer = await call(({ signal }) => send(input, { signal, idempotencyKey: change.key }));
          kept.current = undefined;
          open.current.clear();
          setUnsure(false);
          setFailure(undefined);
          if (change.unanswered || news() !== before.news) {
            // In a timer, which comes once the caller has the answer and has put it in the cache: that ends a read which runs.
            setTimeout(readPersonAgain);
          }
          answers += 1;
          return { done: true, answer, had: before.had };
        } catch (error) {
          const failed = failureOf(error);
          const conflict = conflictOf(failed);
          const inUse = conflict === "idempotency-key-in-use";
          const left = MOST_RETRIES - retries;
          if (isUnanswered(failed) || inUse) {
            open.current.add(change.key);
            untold.current = true;
            change.unanswered = true;
          } else if (settles(failed)) {
            open.current.delete(change.key);
          }
          setUnsure(open.current.size > 0);
          if (failed.kind === "refused") {
            await onRefused?.(failed.problem, closed());
          }
          if (closed()) {
            settle();
            return open.current.size > 0 ? NOTHING : NOT_MADE;
          }
          if (!inUse || left === 0) {
            const shown: Failure = inUse ? { kind: "server-failed" } : failed;
            if (shown.kind === "offline") {
              recheck();
            }
            // A reset meanwhile has taken the change away, with what it would show.
            if (kept.current === change) {
              setFailure((showed) => failureAfter(showed, shown));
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
  return { run, busy, waits, failure, unsure, online, clear, reset };
}
