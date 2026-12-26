// SPDX-License-Identifier: AGPL-3.0-only

// The warning before the idle sign-out (issue #13, U1; plan 2.9 and D53;
// docs/design/app-shell.md; WCAG 2.2.1). The server ends a session that has
// been idle for its idleTimeout, and notes a request at most once a minute,
// so it may count from up to a minute before the last one. The page counts
// from the start of the last call, in any of the browser's tabs, that counts
// (call()) and that the server answered with success, and ends a minute
// before its idleTimeout has passed: so never after the server's end. Two
// minutes before the page's end a dialog says so, on every page with a
// session, with the time left. "Fortsätt" calls getSession, which the server
// counts, and so does another tab's call: the dialog closes. At the end the
// page logs out, drops the cache, and does what a 401 does on the page that
// shows, which is mostly the login page (router.tsx), also when the logout
// fails. The other tabs hear of a logout that succeeded. Each tab has the
// same clock and ends by itself, so a 401, whose session had ended already,
// is told to none.
//
// The end waits for a counted call that left before it, "Fortsätt" among
// them, in this tab or in another: the server has the call, and keeps the
// session. So each tab tells the others of each step of its calls. A call
// lasts 30 seconds at the most, so one of a tab that was closed meanwhile
// holds the end no longer than that. The logout of the end can be slow too,
// and its answer clears the browser's cookie, whichever session it holds
// then. So it gives up as a sign-in leaves, in any tab, and once a tab has
// read or chosen a session, such as the one that an OIDC sign-in made: a
// tab tells the others the idle time of each.
//
// After an end whose logout failed or gave up, the server may hold the
// session yet, for an idle time after that logout at the most, since it
// counts one that it takes and then fails. A return that read it would bring
// the company back with no sign-in. So a return reads nothing before then,
// unless the browser has a session that lives: a sign-in has made one, or a
// tab has read or chosen one.
//
// Timers stop while the computer sleeps, and run late in a tab that no one
// sees. So the page looks at the clock every ten seconds, and when the tab
// is shown again before it reads the session (session.tsx): past the end,
// that read would keep a session that the page has to end. When someone, or
// the computer itself, sets its clock back, the times that the page keeps go
// back with it, or the end would come that much too late.
//
// The dialog is a file of its own, since a dialog in the first file would
// take it over its budget. It loads ten seconds after the sign-in, when the
// page has its own files, so it is there when the server is not; and if it
// failed, again when it is due, and each five seconds from then on. Without
// it the end still comes.

import { useEffect, useRef, useState, type ComponentType } from "react";
import { CALL_TIMEOUT_MS, call, failureOf, onCounted, onSignedOut, type CountedCall } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { loadQuietly } from "./chunk-reload.tsx";
import type { IdleDialogProps } from "./idle-dialog.tsx";
import { useSession } from "./session.tsx";
import { openCountedCalls } from "./tabs.ts";

const MINUTE_MS = 60_000;

/** How long before the page's end the dialog shows. */
const WARNS_BEFORE_MS = 2 * MINUTE_MS;

/** How often the page looks at the clock until the dialog is due, and how long after the sign-in the dialog's file loads. */
const LOOKS_EACH_MS = 10_000;

/** How often the dialog's file is asked for while the dialog is due and the file is missing, in seconds. */
const ASKS_EACH_S = 5;

/** How long after it left a call holds the end at the most: a little longer than it lasts. */
export const HOLDS_MS = CALL_TIMEOUT_MS + 1_000;

/** What the page knows of the calls that count, of all the browser's tabs, each time on Date.now()'s clock. */
interface Calls {
  /** When the last one left that the server answered with success. */
  last: number;
  /** When each one left whose end the page has not heard of. */
  running: readonly number[];
  /** After the page's end: when the server cannot hold the session any more, so a return may read it again. 0 once the server has ended it, or the browser has another. */
  over: number;
  /** The clock as the page read it last. */
  now: number;
}

/** Reads the clock. When it was set back, the times go back with it. */
function readClock(calls: Calls): number {
  const now = Date.now();
  const back = Math.max(calls.now - now, 0);
  calls.last -= back;
  calls.over -= back;
  calls.running = calls.running.map((at) => at - back);
  calls.now = now;
  return now;
}

/** The page's waits for its next look at the clock, for the dialog's file, and for the dialog to go after a press. A test replaces them, and moves its own clock. */
export const idleWait: { start: (end: () => void, ms: number) => number; stop: (wait: number) => void } = {
  start: (end, ms) => window.setTimeout(end, ms),
  stop: (wait) => {
    window.clearTimeout(wait);
  },
};

/** Where the dialog comes from: a code-split file. A test replaces `load`. */
export const idleDialogFile: { load: () => Promise<{ readonly IdleDialog: ComponentType<IdleDialogProps> }> } = {
  load: () => import("./idle-dialog.tsx"),
};

/** The page's idle clock, with its dialog and its sign-out: one for the page, above its routes. */
export function IdleWarning() {
  const client = useClient();
  const { state, keep, ended, loggedOut, beforeReturn } = useSession();
  const idleTimeout = state.status === "signed-in" ? state.session.idleTimeout : undefined;
  const signedIn = idleTimeout !== undefined;
  // The seconds left while the dialog is due.
  const [left, setLeft] = useState<number | undefined>(undefined);
  const [file, setFile] = useState<{ readonly IdleDialog: ComponentType<IdleDialogProps> } | undefined>(undefined);
  const calls = useRef<Calls>({ last: 0, running: [], over: 0, now: 0 });
  // Looks at the clock now, while there is a session.
  const look = useRef<(() => void) | undefined>(undefined);
  // The read of the tab's return, which waits for the look at the clock.
  const waiting = useRef<(() => void) | undefined>(undefined);
  // The logout of the page's end, which may still run.
  const logout = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    /** A step of a call, of this tab or another. */
    const heard = ({ at, step, signsIn }: CountedCall) => {
      const now = readClock(calls.current);
      const { running, last } = calls.current;
      if (step === "left") {
        calls.current.running = [...running, at];
        if (signsIn) {
          logout.current?.abort();
        }
        return;
      }
      const its = running.indexOf(at);
      calls.current.running = running.filter((_, index) => index !== its);
      if (step === "answered") {
        // A clock that was set back while the call ran: it left before now all the same.
        calls.current.last = Math.max(last, Math.min(at, now));
        if (signsIn) {
          calls.current.over = 0;
        }
      }
      look.current?.();
    };
    /** A tab, this one too, has read or chosen a session: after the page's end, it is another one, or one that another tab has kept. */
    const lives = () => {
      calls.current.over = 0;
      logout.current?.abort();
    };
    const others = openCountedCalls(heard, lives);
    const stops = [
      others.close,
      onCounted((counted) => {
        others.tell(counted);
        heard(counted);
      }),
      // The session has ended, so the page has nothing left to end.
      onSignedOut(() => {
        look.current = undefined;
      }),
      beforeReturn((read) => {
        if (look.current !== undefined) {
          waiting.current = read;
          look.current();
        } else if (readClock(calls.current) >= calls.current.over) {
          read();
        }
      }),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [beforeReturn]);
  useEffect(() => {
    if (idleTimeout === undefined) {
      return undefined;
    }
    let wait = 0;
    const again = (ms: number) => {
      wait = idleWait.start(() => look.current?.(), ms);
    };
    const end = () => {
      look.current = undefined;
      calls.current.over = Number.POSITIVE_INFINITY;
      logout.current = new AbortController();
      call((options) => client.logout({ ...options, idempotencyKey: crypto.randomUUID() }), { signal: logout.current.signal, ofLiveSession: () => false }).then(
        () => {
          calls.current.over = 0;
          loggedOut();
        },
        (error: unknown) => {
          const until = failureOf(error).kind === "signed-out" ? 0 : readClock(calls.current) + idleTimeout * MINUTE_MS;
          // 0 stays: the browser has another session already.
          calls.current.over = Math.min(calls.current.over, until);
        },
      );
      ended();
    };
    look.current = () => {
      idleWait.stop(wait);
      const now = readClock(calls.current);
      const endsAt = calls.current.last + (idleTimeout - 1) * MINUTE_MS;
      const ms = endsAt - now;
      if (ms > 0) {
        const early = ms - WARNS_BEFORE_MS;
        setLeft(early > 0 ? undefined : Math.ceil(ms / 1_000));
        again(early > 0 ? Math.min(early, LOOKS_EACH_MS) : ms % 1_000 || 1_000);
        waiting.current?.();
        waiting.current = undefined;
        return;
      }
      setLeft(0);
      if (calls.current.running.some((at) => at < endsAt && now - at <= HOLDS_MS)) {
        again(1_000);
      } else {
        end();
      }
    };
    look.current();
    return () => {
      idleWait.stop(wait);
      look.current = undefined;
      waiting.current = undefined;
      setLeft(undefined);
    };
  }, [idleTimeout, client, ended, loggedOut]);
  const missing = signedIn && file === undefined;
  // Another number each time that the file is asked for while the dialog is due.
  const ask = left === undefined ? undefined : Math.ceil(left / ASKS_EACH_S);
  useEffect(() => {
    if (!missing) {
      return undefined;
    }
    const wait = idleWait.start(
      () => {
        void loadQuietly(() => idleDialogFile.load()).then((loaded) => {
          setFile((had) => had ?? loaded);
        });
      },
      ask === undefined ? LOOKS_EACH_MS : 0,
    );
    return () => {
      idleWait.stop(wait);
    };
  }, [missing, ask]);
  return signedIn && file !== undefined ? <file.IdleDialog left={left} onKeep={keep} /> : null;
}
