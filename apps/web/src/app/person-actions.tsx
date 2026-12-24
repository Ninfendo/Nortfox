// SPDX-License-Identifier: AGPL-3.0-only

// The person's own actions in the frame, which the tab keeps above the
// routes that the router keys by the person and the company, as it keeps
// the switcher's choice (choose.tsx): "Logga ut från NortFox" and Språk's
// change of the language (user-menu.tsx). Both are the person's, in every
// company. A call that runs when the tab moves to another company, by its
// own switch, by another tab's or by a read on its return, ends in the frame
// that the move brings: a failure shows at the top of its content area, with
// "Försök igen" on the same key, and a change of the language is confirmed
// there; the logout's entry stays busy meanwhile. What ended before the move
// stays behind for good, as a new frame leaves the old one's, and the next
// try takes a new key. A change of the person, a logout among them, drops it
// all: a failure or a language that comes after one changes nothing. A
// logout that succeeds then still ends the browser's session, whoever's it
// is, since its answer clears the cookie that the tabs share.
// The language: a choice saves it with updateMe and a key, which "Försök
// igen" sends again. The new language's texts load before the session takes
// the answer, so the screen changes in one update. While a change runs, the
// menu shows the language chosen last: the same language again sends
// nothing more, and the other one is sent once the running change ends, with
// a key of its own, so the later choice wins. Another tab takes a change at
// its next read of the session (D41), which may bring a language of its own:
// a confirmation that names another language than the session's goes then,
// and so does a failed change to the session's language.

import type { Profile } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import type { Logout } from "./logout.tsx";
import { keyOf, useSession } from "./session.tsx";
import { textsOf } from "./texts.tsx";

/** A change of the language that failed: why, and a way to send it again with its key. */
export interface FailedChange {
  readonly failure: Failure;
  readonly retry: () => void;
}

/** A change of the language: its call, the language chosen while it runs, the change that failed, and the language it set last, which the frame confirms. */
export interface LanguageChange {
  readonly choose: (language: Language) => void;
  /** The language chosen last while a change runs, which the menu shows; undefined when none runs. */
  readonly chosen: Language | undefined;
  readonly failed: FailedChange | undefined;
  readonly confirmed: Language | undefined;
}

export interface PersonActions {
  readonly logout: Logout;
  readonly language: LanguageChange;
}

/** Something that ended, in the frame of the person and the company where it ended: no other frame shows it. */
interface Ended {
  readonly at: string;
}

interface LogoutState {
  readonly running: KeyedWrite<void> | undefined;
  readonly failed: (Ended & { readonly failure: Failure; readonly keyed: KeyedWrite<void> }) | undefined;
}

interface LanguageRun {
  readonly language: Language;
  readonly change: KeyedWrite<Profile>;
}

interface LanguageState {
  readonly running: LanguageRun | undefined;
  /** The other language, chosen while the change runs: it is sent once the change ends. */
  readonly queued: Language | undefined;
  readonly failed: (Ended & LanguageRun & { readonly failure: Failure }) | undefined;
  readonly confirmed: (Ended & { readonly language: Language }) | undefined;
}

const NO_LOGOUT: LogoutState = { running: undefined, failed: undefined };
const NO_CHANGE: LanguageState = { running: undefined, queued: undefined, failed: undefined, confirmed: undefined };

const PersonActionsContext = createContext<PersonActions | undefined>(undefined);

/** The person's logout and change of the language, kept above the routes. */
export function PersonActionsProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const { state, loggedOut, userChanged } = useSession();
  const here = state.status === "signed-in" ? keyOf(state.session) : "";
  const person = state.status === "signed-in" ? state.session.user.id : "";
  const current = state.status === "signed-in" ? state.session.user.language : undefined;
  const [logoutState, setLogoutState] = useState<LogoutState>(NO_LOGOUT);
  const [languageState, setLanguageState] = useState<LanguageState>(NO_CHANGE);
  // What the calls read when they end, set with the state: the page as the tab last showed it, and each action's state.
  const shownAt = useRef(here);
  const logoutNow = useRef(logoutState);
  const languageNow = useRef(languageState);
  // On a move, what ended before it goes, so it does not show again when the tab comes back.
  useLayoutEffect(() => {
    shownAt.current = here;
    logoutNow.current = { ...logoutNow.current, failed: undefined };
    languageNow.current = { ...languageNow.current, failed: undefined, confirmed: undefined };
    setLogoutState(logoutNow.current);
    setLanguageState(languageNow.current);
  }, [here]);
  // The session's language changed, by this tab's own change or another tab's: what it makes untrue goes.
  useLayoutEffect(() => {
    const { failed, confirmed } = languageNow.current;
    languageNow.current = {
      ...languageNow.current,
      failed: failed?.language === current ? undefined : failed,
      confirmed: confirmed?.language === current ? confirmed : undefined,
    };
    setLanguageState(languageNow.current);
  }, [current]);
  // A new person, or none: the calls that run end in nothing, and nothing of the last person's shows.
  useLayoutEffect(() => {
    logoutNow.current = NO_LOGOUT;
    languageNow.current = NO_CHANGE;
    setLogoutState(NO_LOGOUT);
    setLanguageState(NO_CHANGE);
  }, [person]);
  const actions = useMemo(() => {
    const setLogout = (next: LogoutState) => {
      logoutNow.current = next;
      setLogoutState(next);
    };
    const setLanguage = (next: LanguageState) => {
      languageNow.current = next;
      setLanguageState(next);
    };
    /** Logs out, with the key of the try that failed in this frame. */
    const logout = async (): Promise<void> => {
      const keyed = logoutNow.current.failed?.keyed ?? keyedWrite((options) => client.logout(options));
      setLogout({ running: keyed, failed: undefined });
      try {
        await keyed.run();
        loggedOut();
      } catch (error) {
        // A new person came meanwhile: the logout was another's.
        if (logoutNow.current.running === keyed) {
          setLogout({ running: undefined, failed: { at: shownAt.current, failure: failureOf(error), keyed } });
        }
      }
    };
    const start = (language: Language, kept: KeyedWrite<Profile> | undefined) => {
      const run: LanguageRun = { language, change: kept ?? keyedWrite((options) => client.updateMe({ language }, options)) };
      setLanguage({ ...NO_CHANGE, running: run, confirmed: languageNow.current.confirmed });
      void run.change
        .run()
        .then(async (profile) => {
          await textsOf(profile.user.language);
          return profile;
        })
        .then(
          (profile) => {
            const was = languageNow.current;
            // A new person came meanwhile: the answer was another's.
            if (was.running !== run) {
              return;
            }
            userChanged(profile.user);
            if (was.queued === undefined) {
              setLanguage({ ...NO_CHANGE, confirmed: { at: shownAt.current, language: profile.user.language } });
            } else {
              start(was.queued, undefined);
            }
          },
          (error: unknown) => {
            const was = languageNow.current;
            if (was.running !== run) {
              return;
            }
            if (was.queued === undefined) {
              setLanguage({ ...NO_CHANGE, failed: { ...run, at: shownAt.current, failure: failureOf(error) }, confirmed: was.confirmed });
            } else {
              start(was.queued, undefined);
            }
          },
        );
    };
    /** Chooses a language: at once, or once the change that runs has ended. */
    const choose = (language: Language) => {
      const { running, failed } = languageNow.current;
      if (running !== undefined) {
        // The same language as the running change: a second call would send its key while the first runs, which the server refuses.
        setLanguage({ ...languageNow.current, queued: language === running.language ? undefined : language });
        return;
      }
      start(language, failed?.language === language ? failed.change : undefined);
    };
    return { logout, choose };
  }, [client, loggedOut, userChanged]);
  const value = useMemo<PersonActions>(() => {
    const { failed } = logoutState;
    const change = languageState;
    const shownFailure = change.failed?.at === here && change.failed.language !== current ? change.failed : undefined;
    return {
      logout: { run: actions.logout, busy: logoutState.running !== undefined, failure: failed?.at === here ? failed.failure : undefined },
      language: {
        choose: actions.choose,
        chosen: change.running === undefined ? undefined : (change.queued ?? change.running.language),
        failed:
          shownFailure === undefined
            ? undefined
            : {
                failure: shownFailure.failure,
                retry: () => {
                  actions.choose(shownFailure.language);
                },
              },
        confirmed: change.confirmed?.at === here && change.confirmed.language === current ? change.confirmed.language : undefined,
      },
    };
  }, [actions, logoutState, languageState, here, current]);
  return <PersonActionsContext value={value}>{children}</PersonActionsContext>;
}

/** The person's logout and change of the language, as the frame shows them. */
export function usePersonActions(): PersonActions {
  const actions = useContext(PersonActionsContext);
  if (actions === undefined) {
    throw new Error("usePersonActions needs a PersonActionsProvider.");
  }
  return actions;
}
