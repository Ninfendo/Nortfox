// SPDX-License-Identifier: AGPL-3.0-only

// Every call of the web app goes through call() (plan 2.1). It gives the
// call a signal that gives up after 30 seconds (D18), and turns what went
// wrong into one of the kinds that docs/design/rules.md section 5 tells
// apart. A 401 means the session has ended: the page signs out (D32), but
// for a call that began before a person signed in on a page of the tab,
// whose session that sign-in replaced (signedInOnPage), and for the logout
// of the page's idle end, whose page has signed out already (ofLiveSession).
// A write that takes an idempotency key gets one key, made once, so "Försök
// igen" sends the same key (keyedWrite). The writes before sign-in take no
// key, so their "Försök igen" is a new call. The server counts each request
// that carries the session's cookie for the session's idle time, but one of a
// public operation, which never reads the cookie. So call() tells the idle
// warning (app/idle.tsx) of each call, and a call of a public operation,
// such as getLoginMethods, is made with {counts: false} (plan 2.9, D53). A
// call whose answer can set a new session's cookie, each step of a sign-in,
// is made with {signsIn}, which tells from its answer whether it did: the
// warning's logout gives up as it leaves. A sign-in that leaves by a
// navigation tells of itself with signInLeaves.

import { ApiError, type Problem } from "@nortfox/client";

/** How long a call may take before the page gives up on it (D18). */
export const CALL_TIMEOUT_MS = 30_000;

/** Why a call gave no answer. */
export type Failure =
  /** 401: the session has ended, and the page has signed out. */
  | { readonly kind: "signed-out" }
  /** 403: the person may not, with the problem that names what is missing. */
  | { readonly kind: "not-allowed"; readonly problem: Problem }
  /** Any other refusal with problem details: a field, a rule, too many attempts, a busy server. A 429 and a 503 give how many seconds to wait, as their Retry-After says. */
  | { readonly kind: "refused"; readonly status: number; readonly problem: Problem; readonly retryAfterSeconds?: number }
  /** A 500, or an answer without problem details, such as a proxy's 502; or the network, while the browser is online. */
  | { readonly kind: "server-failed"; readonly errorId?: string }
  /** No answer within 30 seconds. */
  | { readonly kind: "timeout" }
  /** The network, while the browser is offline. */
  | { readonly kind: "offline" };

/** A call that gave no answer, and why. */
export class CallFailed extends Error {
  override readonly name = "CallFailed";
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(`The call failed: ${failure.kind}.`);
    this.failure = failure;
  }
}

/**
 * How many times a person has signed in on a page of this tab: on the login
 * page or the consent page, which tell the session at once (signedIn,
 * session.tsx), or on the invitation page, which accepts with the new
 * session first (signedInHere, person-actions.tsx). Such a sign-in replaces
 * the browser's session, and the tab reads the new one after it: until it
 * has, and after, what a call that began before says of the session is of
 * the one replaced. A 401, a read of the session, a choice of a company and
 * a logout each ask this one count (sessionOfNow; session.tsx,
 * person-actions.tsx).
 */
let ownSignIns = 0;

/** A person has signed in on a page: the browser's session is another one from now on, though the tab has not read it. */
export function signedInOnPage(): void {
  ownSignIns += 1;
}

/** For a call that begins now: a way to ask, as it ends, whether nobody has signed in on a page since, so that it speaks of the browser's session still. */
export function sessionOfNow(): () => boolean {
  const at = ownSignIns;
  return () => ownSignIns === at;
}

const signedOutListeners = new Set<() => void>();

/** Hears each 401 of a call whose session is the browser's still (call), until the function it gives back is called. */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => {
    signedOutListeners.delete(listener);
  };
}

/** What a call that the server counts for the session's idle time did: it left, the server answered it with success, or it gave no answer. */
export type CountedStep = "left" | "answered" | "failed";

/** A step of a call that the server counts for the session's idle time. */
export interface CountedCall {
  /** When the call left, on Date.now()'s clock. */
  readonly at: number;
  readonly step: CountedStep;
  /** As it leaves: whether its answer can set a new session's cookie. With the answer: whether it did. */
  readonly signsIn: boolean;
}

/** Hears a counted call, at each of its steps. */
export type CountedListener = (counted: CountedCall) => void;

const countedListeners = new Set<CountedListener>();

/** Hears each call that the server counts for the session's idle time, as it leaves and as it ends, until the function it gives back is called. */
export function onCounted(listener: CountedListener): () => void {
  countedListeners.add(listener);
  return () => {
    countedListeners.delete(listener);
  };
}

function tellCounted(counted: CountedCall): void {
  for (const listener of countedListeners) {
    listener(counted);
  }
}

/** Tells of a sign-in that leaves by a navigation, such as an OIDC provider's start, which no call() makes: call it before the browser goes. */
export function signInLeaves(): void {
  tellCounted({ at: Date.now(), step: "left", signsIn: true });
}

/** The failure of an ApiError, by its status and its problem details. */
function failureOfAnswer(error: ApiError): Failure {
  const { status, problem, retryAfterSeconds } = error;
  if (status === 401) {
    return { kind: "signed-out" };
  }
  if (problem === undefined || status === 500) {
    return problem?.errorId === undefined ? { kind: "server-failed" } : { kind: "server-failed", errorId: problem.errorId };
  }
  return status === 403 ? { kind: "not-allowed", problem } : { kind: "refused", status, problem, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
}

/**
 * Runs `send` with a signal that gives up after 30 seconds, or when the
 * caller's own signal aborts. Gives the answer, or throws CallFailed with
 * the kind of failure. The caller's own abort comes through as it is: the
 * caller gave up, so nothing failed. `ofLiveSession`, asked as a 401 comes,
 * says whether the call's session is the browser's still, so that the 401
 * signs the page out. Without it, it is, unless a person has signed in on a
 * page since the call began: the 401 is then of the session that this
 * sign-in replaced (sessionOfNow). `counts` is false for a call of a public
 * operation, which the server does not count for the session's idle time.
 * `signsIn` is given for a step of a sign-in, and says whether the answer
 * set a new session's cookie: one that asks for a code did not.
 */
export async function call<T>(
  send: (options: { readonly signal: AbortSignal }) => Promise<T>,
  options: { readonly signal?: AbortSignal; readonly ofLiveSession?: () => boolean; readonly counts?: boolean; readonly signsIn?: (answer: T) => boolean } = {},
): Promise<T> {
  const { ofLiveSession = sessionOfNow(), counts = true, signsIn } = options;
  const controller = new AbortController();
  // An object, so the check in catch reads what the timer wrote.
  const ended = { byTimeout: false };
  const timer = setTimeout(() => {
    ended.byTimeout = true;
    controller.abort();
  }, CALL_TIMEOUT_MS);
  const stop = () => {
    controller.abort(options.signal?.reason);
  };
  options.signal?.addEventListener("abort", stop);
  const at = Date.now();
  const tell = (step: CountedStep, signs: boolean) => {
    if (counts) {
      tellCounted({ at, step, signsIn: signs });
    }
  };
  tell("left", signsIn !== undefined);
  let step: CountedStep = "failed";
  let signedIn = false;
  try {
    const answer = await send({ signal: controller.signal });
    step = "answered";
    signedIn = signsIn?.(answer) ?? false;
    return answer;
  } catch (error) {
    if (ended.byTimeout) {
      throw new CallFailed({ kind: "timeout" });
    }
    if (error instanceof ApiError) {
      const failure = failureOfAnswer(error);
      if (failure.kind === "signed-out" && ofLiveSession()) {
        for (const listener of [...signedOutListeners]) {
          listener();
        }
      }
      throw new CallFailed(failure);
    }
    if (error instanceof TypeError) {
      throw new CallFailed(navigator.onLine ? { kind: "server-failed" } : { kind: "offline" });
    }
    throw error;
  } finally {
    tell(step, signedIn);
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
  }
}

/**
 * The failure of what a call threw: its kind, or the server-failed kind for
 * anything else, so a screen always has a look to show.
 */
export function failureOf(error: unknown): Failure {
  return error instanceof CallFailed ? error.failure : { kind: "server-failed" };
}

/**
 * The failure to show after a try that failed with `failure`, where `shown`
 * showed while it ran: a try that failed because the browser went offline has
 * no look of its own but the offline bar (docs/design/rules.md, section 5), so
 * what showed stays, with its "Försök igen" and the focus on it.
 */
export function failureAfter(shown: Failure | undefined, failure: Failure): Failure {
  return failure.kind === "offline" ? (shown ?? failure) : failure;
}

/** The error id of a failure: a 500's, when the answer gave one. */
export function errorIdOf(failure: Failure): string | undefined {
  return failure.kind === "server-failed" ? failure.errorId : undefined;
}

/** A write that takes an idempotency key: the key, and a run that sends it, the same with each try. */
export interface KeyedWrite<T> {
  readonly key: string;
  readonly run: () => Promise<T>;
}

/** A write whose key is made once, so a retry with "Försök igen" sends the same key and gets the first answer. */
export function keyedWrite<T>(send: (options: { readonly signal: AbortSignal; readonly idempotencyKey: string }) => Promise<T>): KeyedWrite<T> {
  const key = crypto.randomUUID();
  return { key, run: () => call(({ signal }) => send({ signal, idempotencyKey: key })) };
}
