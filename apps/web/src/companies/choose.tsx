// SPDX-License-Identifier: AGPL-3.0-only

// Choosing a company (plan 2.5): selectCompany with a key, whose answer is
// the session in the new company. The session takes it as it is, so the
// cache of the old company goes, with no second getSession (session.tsx).
// One choice at a time in a list. While it runs, the session reads nothing:
// its answer would be older than the choice, and news that comes meanwhile
// is read once the choice has ended (D41). A choice that starts while
// another runs, from the switcher opened again, wins: the earlier one's
// answer is dropped, and the session is read once both have ended, so the
// tab shows the company that the server took last. When the server took
// the earlier one, the other tabs hear of it too, and read the session. An
// answer that comes after the tab's own logout, or after the session
// ended, is dropped: the page stays on the login page, and no tab hears of
// it. A choice that failed keeps its key, so "Försök igen", or the same
// row again, sends the same key and gets the first answer (D18), which may
// be old by then, so the session is read after it. The choice's failure
// stays while it is tried again so, and when that try fails because the
// browser went offline, so "Försök igen" keeps its place and its focus. While a
// company's choice runs, its key is in flight, and the server would refuse a
// second request with it. So the mount of a list that made the choice
// chooses that company no second time meanwhile, and another mount, such as
// the one that a move brings, sends a key of its own.
// The tab keeps the choice that started last of each kind of list, the
// switcher's and the picker page's, above the routes, which the router
// keys by the person and the company (ChoicesProvider). A choice shows in
// the mount of the list that made it: the frame holds the switcher's, so a
// choice that ends after its popover closed keeps its failure and its key
// for the popover's next opening. When the server took the earlier of two
// choices, of another company, the session read after both moves the tab
// there, and the frame or the picker's page mounts anew. That mount, the
// first after the move, also when its file comes later, shows the later
// choice's failure when a list of its kind made the choice, and "Försök
// igen" sends its key. On the picker's page the row that the person used may
// have gone by then (companies-page.tsx). The other kind's choice is left
// behind, and so are both when the tab moves on a page with no list, such as
// Hantera NortFox ID: no list that opens later shows them. When a
// third choice brings the move while the later choice still runs, the new
// mount takes its key over only once it has failed: meanwhile the key is
// in flight, so a choice of its company from the new mount starts with a
// key of its own. A later choice of the company that the move brings stays
// with the old mount: the tab works in that company. Any other move of the
// tab leaves it behind, as a new frame leaves the old one's. The tab's
// move out of the session, at a logout, at the end of the session or to
// the failed look, drops every kept choice, and an answer that a logout or
// an end dropped moves none. The picker's page drops more (companies-page.tsx):
// each kept choice of a company that the person leaves, or whose refusal is
// over since the person is not in the company any more (picker.tsx), and the
// failure of a choice whose place a leave from the same row takes. None of
// them comes back with a search or a move.

import type { Session } from "@nortfox/client";
import type { Translator } from "@nortfox/i18n";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { failureAfter, failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { keyOf, useSession } from "../app/session.tsx";

/** The page's own words for a refusal of a row's action, by its code: "Du har inte längre tillgång till företaget." for company-not-available (login.md, section 5); undefined for the server's text. */
export function refusalTextOf(code: string, { t }: Translator): string | undefined {
  return code === "company-not-available" ? t("companies.not-available") : undefined;
}

/** The choice in flight or the one that failed, by its company. */
export interface Choice {
  readonly companyId: string;
  /** Where in its list the person made the choice, such as a row by its key: the row that runs, and where the picker shows its failure while the row is there. */
  readonly at?: string | undefined;
  readonly running: boolean;
  /** Why it failed, also while it is tried again; none once the failure of another action has taken its place. */
  readonly failure?: Failure | undefined;
}

/**
 * A list that chooses, such as one opening of the switcher's popover: one
 * choice at a time from it. `chosen` runs when the list's choice succeeded
 * and the session takes its answer, just before it does.
 */
export interface ChoiceList {
  readonly chosen: () => void;
}

/** The choice that started last, and the way to choose. */
export interface Chooser {
  readonly choice: Choice | undefined;
  /** Chooses a company from a list, the page's one list when none is given, at a place in it such as a row; says whether the choice started. */
  readonly choose: (companyId: string, list?: ChoiceList, at?: string) => boolean;
}

/** The chooser of a list whose rows do more than choose: it tells the tab what became of a kept choice. */
export interface ChoiceKeeper extends Chooser {
  /** Another action of the person's takes the place of `choice`'s failure, also of one that is still to come: `choice` stays, with no failure. */
  readonly replace: () => void;
  /** The person is not in the company any more: the tab keeps no choice of it, of any kind of list. */
  readonly forget: (companyId: string) => void;
}

/** The kinds of list that choose a company: the switcher's, in the frame, and the picker's page. */
export type ChooserName = "switcher" | "picker";

const NAMES: readonly ChooserName[] = ["switcher", "picker"];

/** The choice of a kind of list that started last, as the tab keeps it. */
interface Kept {
  readonly choice: Choice;
  /** Whether another action has taken the place of its failure (ChoiceKeeper.replace). */
  readonly replaced: boolean;
  /** Its call with its key, which "Försök igen" sends again. */
  readonly keyed: KeyedWrite<Session>;
  /** Its place among the tab's choices: a later choice has a higher number. */
  readonly number: number;
  /** The mount of the list that shows it. */
  readonly owner: object;
  /** The person and the company of each earlier choice that the server took after this one started, whose answer the tab dropped. */
  readonly moves: readonly string[];
  /** Whether the tab moved to one of them, and the list that the move brings has not mounted yet: it takes the choice over, if it is of the same kind. */
  readonly carried: boolean;
}

type KeptChoices = Readonly<Record<ChooserName, Kept | undefined>>;

interface TabChoices {
  readonly kept: KeptChoices;
  /** The number of a choice that starts. */
  readonly next: () => number;
  /** Keeps the choice that started last of a kind of list, made from the one before it. */
  readonly keep: (name: ChooserName, make: (was: Kept | undefined) => Kept) => void;
  /** Changes the kind's kept choice while it is the choice of this number: only the state of the choice that started last shows. */
  readonly change: (name: ChooserName, number: number, change: (kept: Kept) => Kept | undefined) => void;
  /** The server took the choice of this number, whose answer the tab dropped since a later choice started: the read after them may move the tab to its session. */
  readonly moved: (number: number, session: Session) => void;
  /** A list of the kind has mounted, as `owner`: the first one after a move takes the carried choice of its kind over, and leaves the other kind's behind. Gives what ends the mount. */
  readonly mounted: (name: ChooserName, owner: object) => () => void;
  /** Takes the failure of the choice that the mount `owner` shows away. */
  readonly replace: (owner: object) => void;
  readonly forget: (companyId: string) => void;
}

const NONE: KeptChoices = { switcher: undefined, picker: undefined };

const ChoicesContext = createContext<TabChoices | undefined>(undefined);

/** Each kind of list's kept choice that `which` names, through `update`, which gives none to drop it; the same object when it names none. */
function eachKept(kept: KeptChoices, which: (one: Kept) => boolean, update: (one: Kept, name: ChooserName) => Kept | undefined): KeptChoices {
  let next = kept;
  for (const name of NAMES) {
    const one = kept[name];
    if (one !== undefined && which(one)) {
      next = { ...next, [name]: update(one, name) };
    }
  }
  return next;
}

/**
 * The tab's choices of a company, above the routes. On each move of the
 * tab to another person or company, a kept choice is carried only when an
 * earlier choice that the server took brought the move, and only to the
 * list that the move brings. A move out of the session drops them all, as it
 * drops the lists that showed them.
 */
export function ChoicesProvider({ children }: { readonly children: ReactNode }) {
  const { state } = useSession();
  const here = state.status === "signed-in" ? keyOf(state.session) : "";
  const [kept, setKept] = useState<KeptChoices>(NONE);
  // How many lists the page holds. The app stays at its address when the tab moves, or goes to Startsida, in the frame,
  // which has a list. So a move brings a list when the page held one. A page that held none has none after the move, or
  // is a picker's page whose file has never come, so no choice was made on one.
  const [lists, setLists] = useState(0);
  // React renders again at once with the new state, before the lists render.
  const [seen, setSeen] = useState(here);
  if (seen !== here) {
    setSeen(here);
    setKept((was) =>
      here === ""
        ? NONE
        : eachKept(
            was,
            () => true,
            (one) => ({ ...one, moves: [], carried: lists > 0 && one.moves.includes(here) }),
          ),
    );
  }
  const count = useRef(0);
  const next = useCallback(() => {
    count.current += 1;
    return count.current;
  }, []);
  const keep = useCallback((name: ChooserName, make: (was: Kept | undefined) => Kept) => {
    setKept((was) => ({ ...was, [name]: make(was[name]) }));
  }, []);
  const change = useCallback((name: ChooserName, number: number, update: (one: Kept) => Kept | undefined) => {
    setKept((was) => {
      const one = was[name];
      return one?.number === number ? { ...was, [name]: update(one) } : was;
    });
  }, []);
  const moved = useCallback((number: number, session: Session) => {
    // The choices that started after it, of another company: the read may show one of them in the company that it moves
    // the tab to. A choice of that company would show a failure where the tab works in it.
    const key = keyOf(session);
    setKept((was) =>
      eachKept(
        was,
        (one) => one.number > number && one.choice.companyId !== session.company?.id,
        (one) => ({ ...one, moves: [...one.moves, key] }),
      ),
    );
  }, []);
  const mounted = useCallback((name: ChooserName, owner: object) => {
    setLists((was) => was + 1);
    setKept((was) =>
      eachKept(
        was,
        (one) => one.carried,
        (one, kind) => ({ ...one, owner: kind === name ? owner : one.owner, carried: false }),
      ),
    );
    return () => {
      setLists((was) => was - 1);
    };
  }, []);
  const replace = useCallback((owner: object) => {
    setKept((was) =>
      eachKept(
        was,
        (one) => one.owner === owner,
        (one) => ({ ...one, replaced: true, choice: { ...one.choice, failure: undefined } }),
      ),
    );
  }, []);
  const forget = useCallback((companyId: string) => {
    // A new object each time, also when no choice goes: React may hold an update that changes nothing in its queue, and
    // then loses what a move changes while it renders (above).
    setKept((was) => ({
      ...eachKept(
        was,
        (one) => one.choice.companyId === companyId,
        () => undefined,
      ),
    }));
  }, []);
  const value = useMemo(
    () => ({ kept, next, keep, change, moved, mounted, replace, forget }),
    [kept, next, keep, change, moved, mounted, replace, forget],
  );
  return <ChoicesContext value={value}>{children}</ChoicesContext>;
}

/**
 * Chooses a company from a list of the kind `name`; `onChosen` gets the
 * session that selectCompany answered. `choose` says whether the choice
 * started: none starts while another of the same list runs, or while a
 * choice of the company that this mount made runs. One that the tab carried
 * here may run meanwhile: the new choice has a key of its own then.
 * `choice` is the choice that started last in this mount of the list, or the
 * one the tab carried to it, and its failure.
 */
export function useChoose(name: ChooserName, onChosen: (session: Session) => void): ChoiceKeeper {
  const client = useClient();
  const { choosing } = useSession();
  const tab = useContext(ChoicesContext);
  if (tab === undefined) {
    throw new Error("useChoose needs a ChoicesProvider.");
  }
  const { next, keep, change, moved, mounted, replace: replaceOf, forget } = tab;
  const kept = tab.kept[name];
  // This mount of the list.
  const [owner] = useState(() => ({}));
  const shown = kept !== undefined && (kept.owner === owner || kept.carried) ? kept.choice : undefined;
  // The lists whose choice runs, and the companies whose choice runs.
  const lists = useRef(new Set<ChoiceList | undefined>());
  const companies = useRef(new Set<string>());
  const writes = useRef(new Map<string, KeyedWrite<Session>>());
  // The tab's own earlier choice moved it here: this mount takes the choice over, and its key for "Försök igen" once it
  // has failed. While it runs, its key is in flight, so a choice of its company from this mount takes a key of its own.
  useLayoutEffect(() => mounted(name, owner), [mounted, name, owner]);
  useLayoutEffect(() => {
    if (kept?.owner === owner && !kept.choice.running) {
      writes.current.set(kept.choice.companyId, kept.keyed);
    }
  }, [kept, owner]);
  const replace = useCallback(() => {
    replaceOf(owner);
  }, [replaceOf, owner]);
  const choose = useCallback(
    (companyId: string, list?: ChoiceList, at?: string): boolean => {
      if (lists.current.has(list) || companies.current.has(companyId)) {
        return false;
      }
      lists.current.add(list);
      companies.current.add(companyId);
      const number = next();
      const sent = writes.current.get(companyId);
      const write = sent ?? keyedWrite((options) => client.selectCompany({ companyId }, options));
      writes.current.set(companyId, write);
      keep(name, (was) => {
        // The same choice again, as "Försök igen" makes it: its failure stays while it runs.
        const failure = was?.owner === owner && was.choice.companyId === companyId && was.choice.at === at ? was.choice.failure : undefined;
        return { choice: { companyId, at, running: true, failure }, replaced: false, keyed: write, number, owner, moves: [], carried: false };
      });
      const started = choosing(sent !== undefined);
      const end = () => {
        lists.current.delete(list);
        companies.current.delete(companyId);
      };
      write.run().then(
        (session) => {
          end();
          writes.current.delete(companyId);
          change(name, number, () => undefined);
          if (started.current()) {
            list?.chosen();
            onChosen(session);
          } else if (started.later()) {
            moved(number, session);
          }
          started.done(session);
        },
        (error: unknown) => {
          end();
          change(name, number, (was) => ({
            ...was,
            choice: { ...was.choice, running: false, failure: was.replaced ? undefined : failureAfter(was.choice.failure, failureOf(error)) },
          }));
          started.done();
        },
      );
      return true;
    },
    [client, onChosen, choosing, next, keep, change, moved, name, owner],
  );
  return { choice: shown, choose, replace, forget };
}
