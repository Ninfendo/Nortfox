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
// them: the server has the call, and keeps the session. A call lasts 30
// seconds at the most. A tab that no one sees cannot know of such a call of
// the tab that the person looks at, so it ends half a minute later. Timers
// stop while the computer sleeps, and run late in a tab that no one sees.
// So the page looks at the clock every ten seconds, and when the tab is
// shown again before it reads the session (session.tsx): past the end, that
// read would keep a session that the page has to end. After an end whose
// logout failed, the server may hold the session for a moment yet, so a
// return reads nothing until the page has a session again.
//
// The dialog is a file of its own, since a dialog in the first file would
// take it over its budget. It loads ten seconds after the sign-in, when the
// page has its own files, so it is there when the server is not; and again
// when it is due, if it failed. Without it the end still comes.

import { useEffect, useRef, useState, type ComponentType } from "react";
import { CALL_TIMEOUT_MS, failureOf, keyedWrite, onCounted, onSignedOut } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { loadQuietly } from "./chunk-reload.tsx";
import type { IdleDialogProps } from "./idle-dialog.tsx";
import { useSession } from "./session.tsx";
import { openCallTimes } from "./tabs.ts";

const MINUTE_MS = 60_000;

/** How long before the page's end the dialog shows. */
const WARNS_BEFORE_MS = 2 * MINUTE_MS;

/** How often the page looks at the clock until the dialog is due, and how long after the sign-in the dialog's file loads. */
const LOOKS_EACH_MS = 10_000;

/** How much later than the others a tab that no one sees ends: longer than a call lasts. */
export const HIDDEN_ENDS_LATER_MS = CALL_TIMEOUT_MS + 1_000;

/** The page's waits for its next look at the clock, and for the dialog's file. A test replaces them, and moves its own clock. */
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
  const due = left !== undefined;
  const [file, setFile] = useState<{ readonly IdleDialog: ComponentType<IdleDialogProps> } | undefined>(undefined);
  // When the last call left that counts and that the server answered with success, in any tab.
  const last = useRef(0);
  // When each of this tab's counted calls left that have no answer yet.
  const running = useRef<number[]>([]);
  // Looks at the clock now, while there is a session.
  const look = useRef<(() => void) | undefined>(undefined);
  // The read of the tab's return, which waits for the look at the clock.
  const waiting = useRef<(() => void) | undefined>(undefined);
  // The page has ended the session, and does not know that the server has.
  const over = useRef(false);
  useEffect(() => {
    const move = (at: number) => {
      last.current = Math.max(last.current, at);
    };
    const times = openCallTimes((at) => {
      move(at);
      look.current?.();
    });
    const stops = [
      times.close,
      onCounted((at, step) => {
        if (step === "left") {
          running.current.push(at);
          return;
        }
        const its = running.current.indexOf(at);
        // A call that left before the page's clock started is none of these.
        if (its !== -1) {
          running.current.splice(its, 1);
        }
        if (step === "answered") {
          move(at);
          times.tell(at);
        }
        look.current?.();
      }),
      // The session has ended, so the page has nothing left to end.
      onSignedOut(() => {
        look.current = undefined;
      }),
      beforeReturn((read) => {
        if (look.current !== undefined) {
          waiting.current = read;
          look.current();
        } else if (!over.current) {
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
    over.current = false;
    let wait = 0;
    const again = (ms: number) => {
      wait = idleWait.start(() => look.current?.(), ms);
    };
    const end = () => {
      look.current = undefined;
      over.current = true;
      keyedWrite(
        (options) => client.logout(options),
        () => false,
      )
        .run()
        .then(
          () => {
            over.current = false;
            loggedOut();
          },
          (error: unknown) => {
            over.current &&= failureOf(error).kind !== "signed-out";
          },
        );
      ended();
    };
    look.current = () => {
      idleWait.stop(wait);
      const endsAt = last.current + (idleTimeout - 1) * MINUTE_MS;
      const ms = endsAt - Date.now();
      if (ms > 0) {
        const early = ms - WARNS_BEFORE_MS;
        setLeft(early > 0 ? undefined : Math.ceil(ms / 1_000));
        again(early > 0 ? Math.min(early, LOOKS_EACH_MS) : ms % 1_000 || 1_000);
        waiting.current?.();
        waiting.current = undefined;
        return;
      }
      setLeft(0);
      if (document.visibilityState === "hidden" && ms + HIDDEN_ENDS_LATER_MS > 0) {
        again(ms + HIDDEN_ENDS_LATER_MS);
      } else if (running.current.every((at) => at >= endsAt)) {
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
  useEffect(() => {
    if (!missing) {
      return undefined;
    }
    const wait = idleWait.start(
      () => {
        void loadQuietly(() => idleDialogFile.load()).then(setFile);
      },
      due ? 0 : LOOKS_EACH_MS,
    );
    return () => {
      idleWait.stop(wait);
    };
  }, [missing, due]);
  return signedIn && file !== undefined ? <file.IdleDialog left={left} onKeep={keep} /> : null;
}
