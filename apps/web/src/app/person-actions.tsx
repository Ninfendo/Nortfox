// SPDX-License-Identifier: AGPL-3.0-only

// The person's own actions, which the tab keeps above the routes that the
// router keys by the person and the company, as it keeps the switcher's
// choice (choose.tsx): "Logga ut från NortFox" and Språk's change of the
// language (user-menu.tsx). Both are the person's, in every company. The
// frame, the company picker's page and Hantera NortFox ID (me/) show them,
// so a call that runs when the tab goes to the picker, to /me or to another
// company, by its own switch, by
// another tab's or by a read on its return, ends in the place that the move
// brings: a failure shows at the top of its content area, with "Försök
// igen", and a change of the language is confirmed there; the
// logout stays busy meanwhile. The pages that slice 2c's links open show the
// logout and its failure too (shared/outside-logout.tsx). What ended before a
// move to another company stays behind for good, as a new frame leaves the
// old one's, and the next try takes a new key. While "Försök igen" runs, its
// failure stays, busy, also over a move, and goes once the call succeeds. It
// stays too when that try fails because the browser went offline, whose own
// look is the offline bar's: "Försök igen" keeps its place and its focus,
// and its key. The confirmation of a change of the language shows in one
// place, the frame's, the picker's or Hantera NortFox ID's: it goes when the
// person moves to another. A change of the person, a logout among them, drops it all: a
// failure or a language that comes after one changes nothing. A logout that
// succeeds then still ends the browser's session, whoever's it is, since its
// answer clears the cookie that the tabs share. A logout that gets a 401
// found the session ended, as when the answer of the try before it was lost:
// the other tabs hear of it as of one that succeeds (D41). A session that
// could not be read is no change of the person: what runs then goes on, and
// what ends then shows once the session is read again.
// "Försök igen" of the logout sends the same key until the tab has taken the
// session anew since that try started, by a read, a choice of a company, a
// sign-in that a page made itself or a change of the language, and a new key
// after it (login.md, section 1). A move to the picker alone keeps the key.
// The person may have signed in anew meanwhile, in another tab:
// the server keeps each person's keys, so it would answer the old key with
// its first answer, and the new session would live on behind the login page.
// The invitation page signs a person in itself, and the tab reads that
// session only later (signedInHere). What the tab keeps of a failed logout
// goes at that sign-in, which replaced its session, and so does a change of
// the language, whose answer would bring the last person back. A logout
// that still runs
// keeps the button busy until it ends, or until the tab reads a session of
// another person than the one that it logs out, and its failure shows only
// when the same person has signed in. A 401 that it gets says nothing of
// the new session, whether or not the tab has read that one (issue #238):
// the page stays as it is,
// and the other tabs hear nothing. The logout of the new session is its
// person's: when the tab reads that person's session, the logout goes on,
// and its failure shows. A failure that has shown goes when the tab's first
// read of that session finds it in another company than the sign-in gave
// it, by a choice in another tab. One that came while the session could not
// be read has not shown to anyone yet, so it shows then too. A read that
// finds another person, or nobody, drops it. So does every read when the
// page could not tell whose session its sign-in made: no one sees a failure
// that may be another person's.
// The language: a choice saves it with updateMe and a key, which "Försök
// igen" sends again. The new language's texts load before the session takes
// the answer, so the screen changes in one update. It takes the language
// alone: a name may have been saved while the texts loaded, and the answer
// holds the one from before. While a change runs, the
// menu shows the language chosen last: the same language again sends
// nothing more, and the other one is sent once the running change ends, with
// a key of its own, so the later choice wins. Another tab takes a change at
// its next read of the session (D41), which may bring a language of its own:
// a confirmation that names another language than the session's goes then,
// and so does a failed change to the session's language.

import type { Profile, Session } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { failureAfter, failureOf, keyedWrite, sessionOfNow, signedInOnPage, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { keyOf, personOf, useSession, type SessionState } from "./session.tsx";
import { textsOf } from "./texts.tsx";

/** The logout: its call, whether it runs, and why it failed, for the button and the place that shows its failure. While it runs with a failure, "Försök igen" is what runs. */
export interface Logout {
  readonly run: () => Promise<void>;
  readonly busy: boolean;
  readonly failure: Failure | undefined;
}

/** A change of the language that failed: why, and a way to send it again with its key, which may run. */
export interface FailedChange {
  readonly failure: Failure;
  readonly retry: () => void;
  readonly retrying: boolean;
}

/** Where a page confirms a change of the language: the frame's content area, the company picker's page, or the pages of Hantera NortFox ID. */
export type LooksPlace = "frame" | "picker" | "profile";

/** A change of the language: its call, the language chosen while it runs, the change that failed, and the language it set last, which the page confirms (language-looks.tsx). */
export interface LanguageChange {
  readonly choose: (language: Language) => void;
  /** The language chosen last while a change runs, which the menu shows; undefined when none runs. */
  readonly chosen: Language | undefined;
  readonly failed: FailedChange | undefined;
  /** The language set last, and where its confirmation shows, once it shows. */
  readonly confirmed: { readonly language: Language; readonly place: LooksPlace | undefined } | undefined;
  /** A place that shows the looks has the confirmation: it keeps it, and one that another place has shown goes. */
  readonly shownAt: (place: LooksPlace) => void;
}

export interface PersonActions {
  readonly logout: Logout;
  readonly language: LanguageChange;
  /** A page has signed a person in itself, and the tab reads that session later: `whose` reads it for the page, which gets it, or none when it could not be read. */
  readonly signedInHere: (whose: () => Promise<Session>) => Promise<Session | undefined>;
}

/** Something that ended, at the person and the company where it ended, which no other company shows; undefined while the session could not be read, until it is. */
interface Ended {
  readonly at: string | undefined;
}

/** The browser's session as the tab knows it: a new one each time the tab takes the session anew, and one that a page's own sign-in made, which the tab has not read. */
interface Live {
  readonly read: boolean;
  /** Its person's id, "" with nobody signed in; undefined until the page has told whose session its sign-in made, and when it could not. */
  person: string | undefined;
  /** The person and the company of a session that a page's own sign-in made, once the page has told. */
  at?: string;
  /** What the tab had taken last of the session as such a sign-in replaced it: when that shows only after the sign-in, it says nothing of this one. */
  readonly replaced?: SessionState;
}

/** A logout's write, and the session that it was to end. */
interface LogoutRun {
  readonly keyed: KeyedWrite<void>;
  readonly of: Live;
}

interface LogoutState {
  readonly running: LogoutRun | undefined;
  /** The try that failed last, which stays while it is tried again; `unread` when the tab had not read the browser's session as it failed. */
  readonly failed: (Ended & LogoutRun & { readonly failure: Failure; readonly unread: boolean }) | undefined;
}

interface LanguageRun {
  readonly language: Language;
  readonly change: KeyedWrite<Profile>;
  /** Aborts once a new person has come: nobody waits for the texts of the language any more. */
  readonly wanted: AbortController;
}

interface LanguageState {
  readonly running: LanguageRun | undefined;
  /** The other language, chosen while the change runs: it is sent once the change ends. */
  readonly queued: Language | undefined;
  /** The change that failed last, which stays while it is sent again. */
  readonly failed: (Ended & LanguageRun & { readonly failure: Failure }) | undefined;
  /** The change that succeeded last, and the place that confirmed it, once it has. */
  readonly confirmed: (Ended & { readonly language: Language; readonly place: LooksPlace | undefined }) | undefined;
}

const NO_LOGOUT: LogoutState = { running: undefined, failed: undefined };
const NO_CHANGE: LanguageState = { running: undefined, queued: undefined, failed: undefined, confirmed: undefined };

/**
 * The failed logout that shows to `person` at `here`: one that failed there,
 * and one of that person's that goes along there, since it is tried again,
 * or since the tab had not read the session as it failed. One that failed
 * in another company stays behind. While the session is not known, it stays
 * as it is: a page that is kept hidden meanwhile keeps its message
 * (kept-page.tsx).
 */
function failedLogoutAt({ running, failed }: LogoutState, person: string | undefined, here: string | undefined): LogoutState["failed"] {
  return person === undefined || failed?.at === here || (failed?.of.person === person && (running !== undefined || failed.unread)) ? failed : undefined;
}

/**
 * What ended, as the tab comes to `here`: what ended there, or while the
 * session could not be read, and what is tried again, which goes along.
 * What ended in another company stays behind.
 */
function arrived<T extends Ended>(ended: T | undefined, here: string, triedAgain = false): T | undefined {
  return ended !== undefined && (triedAgain || ended.at === undefined || ended.at === here) ? { ...ended, at: here } : undefined;
}

/** What ended, where it shows: at `here` alone. */
function shownIn<T extends Ended>(ended: T | undefined, here: string | undefined): T | undefined {
  return ended?.at === here ? ended : undefined;
}

const PersonActionsContext = createContext<PersonActions | undefined>(undefined);

/** The person's logout and change of the language, kept above the routes. */
export function PersonActionsProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const { state, taken, loggedOut, languageChanged } = useSession();
  // The person, and the person and the company: "" with nobody signed in, and undefined while the session is not known.
  const person = personOf(state);
  const here = state.status === "signed-in" ? keyOf(state.session) : person;
  const session = state.status === "signed-in" ? state.session : undefined;
  const current = session?.user.language;
  const [logoutState, setLogoutState] = useState<LogoutState>(NO_LOGOUT);
  const [languageState, setLanguageState] = useState<LanguageState>(NO_CHANGE);
  // What the calls read when they end, set with the state: the page as the tab shows it, and each action's state.
  const shownAt = useRef(here);
  const live = useRef<Live>({ read: true, person });
  const logoutNow = useRef(logoutState);
  const languageNow = useRef(languageState);
  // The person whom the state is about.
  const personNow = useRef(person);
  const dropLanguage = useCallback(() => {
    languageNow.current.running?.wanted.abort();
    languageNow.current = NO_CHANGE;
    setLanguageState(NO_CHANGE);
  }, []);
  // The tab has taken the session anew, by a read for one: it is this person's, or nobody's, and the logout of another person's is over here.
  useLayoutEffect(() => {
    if (person === undefined || state === live.current.replaced) {
      return;
    }
    const made = live.current;
    live.current = { read: true, person };
    const theirs = <T extends LogoutRun>(run: T | undefined) => (run?.of.person === person ? run : undefined);
    const { running, failed } = logoutNow.current;
    // The first read of a session that a page's own sign-in made finds it in another company: a choice in another tab came first, and a failure that has shown stays behind, also an older logout's.
    const left = running === undefined && failed?.at !== undefined && made.at !== undefined && made.at !== here;
    logoutNow.current = { running: theirs(running), failed: left ? undefined : theirs(failed) };
    setLogoutState(logoutNow.current);
  }, [state, person, here]);
  // On a move, what ended before it goes, so it does not show again when the tab comes back. A session that the tab takes
  // with no move counts too: from then on, a logout that failed before the tab had read its session is at home there.
  useLayoutEffect(() => {
    shownAt.current = here;
    if (here === undefined) {
      return;
    }
    const out = logoutNow.current;
    const failed = failedLogoutAt(out, person, here);
    const change = languageNow.current;
    logoutNow.current = { ...out, failed: failed && { ...failed, at: here, unread: false } };
    languageNow.current = { ...change, failed: arrived(change.failed, here, change.running !== undefined), confirmed: arrived(change.confirmed, here) };
    setLogoutState(logoutNow.current);
    setLanguageState(languageNow.current);
  }, [state, here, person]);
  // The session's language changed, by this tab's own change or another tab's: what it makes untrue goes.
  useLayoutEffect(() => {
    if (current === undefined) {
      return;
    }
    const { failed, confirmed } = languageNow.current;
    languageNow.current = {
      ...languageNow.current,
      failed: failed?.language === current ? undefined : failed,
      confirmed: confirmed?.language === current ? confirmed : undefined,
    };
    setLanguageState(languageNow.current);
  }, [current]);
  // A new person, or none: a change of the language that runs ends in nothing, and nothing of the last person's shows.
  useLayoutEffect(() => {
    if (person === undefined || person === personNow.current) {
      return;
    }
    personNow.current = person;
    dropLanguage();
  }, [person, dropLanguage]);
  const actions = useMemo(() => {
    const setLogout = (next: LogoutState) => {
      logoutNow.current = next;
      setLogoutState(next);
    };
    const setLanguage = (next: LanguageState) => {
      languageNow.current = next;
      setLanguageState(next);
    };
    const signedInHere = async (whose: () => Promise<Session>): Promise<Session | undefined> => {
      signedInOnPage();
      const made: Live = { read: false, person: undefined, replaced: taken.current };
      live.current = made;
      setLogout({ ...logoutNow.current, failed: undefined });
      dropLanguage();
      try {
        const own = await whose();
        made.person = own.user.id;
        made.at = keyOf(own);
        return own;
      } catch {
        return undefined;
      }
    };
    /** Logs out, with the key of the try that failed here when the tab has not taken the session anew since; its failure stays while the logout runs. */
    const logout = async (): Promise<void> => {
      const { failed } = logoutNow.current;
      const of = live.current;
      const ofLiveSession = sessionOfNow();
      const run: LogoutRun = { keyed: failed?.of === of ? failed.keyed : keyedWrite((options) => client.logout(options)), of };
      setLogout({ running: run, failed });
      /** The logout's session has ended, and `wasLive` says whether it was the browser's. The tab's person may not change with it, so the logout ends here. */
      const out = (wasLive: boolean) => {
        if (wasLive) {
          loggedOut();
        }
        if (logoutNow.current.running === run) {
          setLogout(NO_LOGOUT);
        }
      };
      try {
        await run.keyed.run();
        out(true);
      } catch (error) {
        const failure = failureOf(error);
        if (failure.kind === "signed-out") {
          out(ofLiveSession());
        } else if (logoutNow.current.running === run) {
          // Else a new person came meanwhile: the logout was another's. So it was when another person, or one not known, has signed in on a page.
          const now = live.current;
          const theirs = run.of === now || (now.person !== undefined && run.of.person === now.person);
          const unread = !now.read || shownAt.current === undefined;
          setLogout({ running: undefined, failed: theirs ? { ...run, at: shownAt.current, unread, failure: failureAfter(logoutNow.current.failed?.failure, failure) } : undefined });
        }
      }
    };
    /** Sends a change of the language, with the key of the failed one that it tries again, if any, whose failure stays while it runs. */
    const start = (language: Language, again?: LanguageState["failed"]) => {
      const run: LanguageRun = { language, change: again?.change ?? keyedWrite((options) => client.updateMe({ language }, options)), wanted: new AbortController() };
      setLanguage({ running: run, queued: undefined, failed: again, confirmed: languageNow.current.confirmed });
      void run.change
        .run()
        .then(async (profile) => {
          await textsOf(profile.user.language, run.wanted.signal);
          return profile;
        })
        .then(
          (profile) => {
            const was = languageNow.current;
            // A new person came meanwhile: the answer was another's.
            if (was.running !== run) {
              return;
            }
            languageChanged(profile.user);
            if (was.queued === undefined) {
              setLanguage({ ...NO_CHANGE, confirmed: { at: shownAt.current, language: profile.user.language, place: undefined } });
            } else {
              start(was.queued);
            }
          },
          (error: unknown) => {
            const was = languageNow.current;
            if (was.running !== run) {
              return;
            }
            if (was.queued === undefined) {
              setLanguage({ ...NO_CHANGE, failed: { ...run, at: shownAt.current, failure: failureAfter(was.failed?.failure, failureOf(error)) }, confirmed: was.confirmed });
            } else {
              start(was.queued);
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
      start(language, failed?.language === language ? failed : undefined);
    };
    /** A place shows the confirmation, which stays there: one that another place showed goes, so it does not show again on the way back either. */
    const placed = (place: LooksPlace) => {
      const { confirmed } = languageNow.current;
      if (confirmed !== undefined && confirmed.place !== place) {
        setLanguage({ ...languageNow.current, confirmed: confirmed.place === undefined ? { ...confirmed, place } : undefined });
      }
    };
    return { logout, signedInHere, choose, placed };
  }, [client, taken, dropLanguage, loggedOut, languageChanged]);
  const value = useMemo<PersonActions>(() => {
    const change = languageState;
    const failed = shownIn(change.failed, here);
    const shownFailure = failed?.language === current ? undefined : failed;
    const confirmed = shownIn(change.confirmed, here);
    return {
      logout: { run: actions.logout, busy: logoutState.running !== undefined, failure: failedLogoutAt(logoutState, person, here)?.failure },
      signedInHere: actions.signedInHere,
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
                retrying: change.running !== undefined,
              },
        confirmed: confirmed?.language === current ? confirmed : undefined,
        shownAt: actions.placed,
      },
    };
  }, [actions, logoutState, languageState, person, here, current]);
  return <PersonActionsContext value={value}>{children}</PersonActionsContext>;
}

/** The person's logout and change of the language, as the frame and the company picker's page show them. */
export function usePersonActions(): PersonActions {
  const actions = useContext(PersonActionsContext);
  if (actions === undefined) {
    throw new Error("usePersonActions needs a PersonActionsProvider.");
  }
  return actions;
}
