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
// browser went offline, so "Försök igen" keeps its place and its focus.
// The server may have taken a choice whose call got no answer: a timeout,
// the network or a 5xx. Its failure shows at once, and the session is read
// once behind it (session.tsx). When it works in the choice's company, the
// choice ends as if the answer had come, and its failure goes; else, and
// when the read fails, the failure stays (issue #208). A refusal, a 4xx,
// needs no read: the server did not take that request. But the 409 of a key
// whose first request still runs, as when "Försök igen" follows a timeout,
// counts as no answer. And no refusal says anything of an earlier try that got
// no answer: when that one still waits for a read, the refused one waits in its
// place. While a company's choice runs, its key is in flight, and the server would
// refuse a second request with it. So the mount of a list that made the choice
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
// have gone by then (companies-page.tsx). One rule says which earlier choices
// count for that, and until when (Started). So the order of the answers changes
// nothing, nor does a read of the session that answers before the page has
// drawn the move (session.tsx), and no failure turns up much later, when another
// tab chooses the company. The other kind's choice is left behind, and so are both when
// the tab moves on a page with no list, such as Hantera NortFox ID: no list that
// opens later shows them. When a third choice brings the move while the later
// choice still runs, the new mount takes its key over only once it has failed:
// meanwhile the key is in flight, so a choice of its company from the new mount
// starts with a key of its own. A later choice of the company that the move brings stays
// with the old mount: the tab works in that company. Any other move of the
// tab leaves it behind, as a new frame leaves the old one's. The tab's
// move out of the session, at a logout, at the end of the session or to
// the failed look, drops every kept choice, and an answer that a logout or
// an end dropped moves none. So does another tab's logout that this tab hears
// of, also when the person has signed in there again and this tab goes on in
// its company: no failure from before it shows, and no key from before it is
// sent again. A tab that does not hear of it keeps its choices until it reads
// that the session has ended. The picker's page drops more (companies-page.tsx):
// each kept choice of a company that the person leaves, or whose refusal, that
// the person is not in the company any more, is over (picker.tsx), and the
// failure of a choice whose place a leave from the same row takes. None of
// them comes back with a search or a move.

import type { Session } from "@nortfox/client";
import type { Translator } from "@nortfox/i18n";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { failureAfter, failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { personOf, useSession } from "../app/session.tsx";

/** The page's own words for a refusal of a row's action, by its code: "Du har inte längre tillgång till företaget." for company-not-available (login.md, section 5); undefined for the server's text. */
export function refusalTextOf(code: string, { t }: Translator): string | undefined {
  return code === "company-not-available" ? t("companies.not-available") : undefined;
}

/** Whether a call that failed so got no answer from which to tell if the server took the choice: a timeout, the network, a 5xx, an answer with no problem details, such as a proxy's, or the refusal of a key whose first request still runs. */
function isUnanswered(failure: Failure): boolean {
  return failure.kind !== "signed-out" && !("problem" in failure && failure.problem.status < 500 && failure.problem.code !== "idempotency-key-in-use");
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

/** The chooser of a list whose rows do more than choose: it can tell the tab what became of a kept choice (companies-page.tsx). */
export interface ChoiceKeeper extends Chooser {
  readonly change: ChangeKept;
  /** The mount of the list, as the choices that it shows know it. */
  readonly owner: object;
}

/** The kinds of list that choose a company: the switcher's, in the frame, and the picker's page. */
export type ChooserName = "switcher" | "picker";

const NAMES: readonly ChooserName[] = ["switcher", "picker"];

/**
 * A choice as the tab's later ones see it. When the tab moves to the company
 * of an earlier choice that counts, a later one's failure comes along. The rule:
 * an earlier choice counts while its call runs, and then until the tab next
 * learns where the session works: from a read once the choices have ended, or
 * from the answer of a later choice, which it takes. When that is its company,
 * the move is its own, this once. It ends sooner when the server refuses it,
 * and, if it got no answer, when the server answers another choice of its
 * company: the move is that one's then. After that it is over, so no failure
 * turns up much later.
 * One thing more: the server may take a choice with no answer late, after that
 * read. So it counts once more for a later choice that got no answer either, at
 * the read which that one waits for, until the tab has taken another choice.
 * For a later choice that was refused it does not: no read waits for that one,
 * and the move could as well be another tab's. So that refusal stays behind.
 */
interface Started {
  /** The company that the server may take by it. */
  readonly to: string;
  /** Whether the server may still take it late: its call got no answer, and the server has taken no later choice since. Not once the server has taken or refused it. None while the call runs. */
  late?: boolean;
  /** Whether it counts no more. */
  over?: boolean;
}

/** The choice of a kind of list that started last, as the tab keeps it. */
interface Kept {
  readonly choice: Choice;
  /** Whether another action of the person's has taken the place of its failure, also of one that is still to come. */
  readonly replaced: boolean;
  /** Its call with its key, which "Försök igen" sends again. */
  readonly keyed: KeyedWrite<Session>;
  readonly started: Started;
  /** The mount of the list that shows it. */
  readonly owner: object;
  /** The earlier choices that were live when this one started: a move of the tab to the company of one that counts is that one's. */
  readonly earlier: readonly Started[];
  /** Whether the tab moved to one of them, and the list that the move brings has not mounted yet: it takes the choice over, if it is of the same kind. */
  readonly carried: boolean;
}

/** The kept choice of each kind of list. */
type KeptChoices = Readonly<Partial<Record<ChooserName, Kept | undefined>>>;

/** The kept choices, with the choices that the server may take and the company, as the tab had them when these were last looked at. */
interface TabKept extends KeptChoices {
  readonly live: Set<Started>;
  readonly company: string | undefined;
}

/** Changes each kept choice that `which` names, through `update`, which gives none to drop it. */
type ChangeKept = (which: (one: Kept, name: ChooserName) => boolean, update: (one: Kept, name: ChooserName) => Kept | undefined) => void;

interface TabChoices {
  readonly kept: KeptChoices;
  /** The choices that the next one has before it, but for those that have had their move. A new one for each person and after each logout. */
  readonly live: Set<Started>;
  /** Keeps the choice that started last of a kind of list, made from the one before it. */
  readonly keep: (name: ChooserName, make: (was: Kept | undefined) => Kept) => void;
  readonly change: ChangeKept;
  /** A list of the kind has mounted, as `owner`, in a page that drew the choices as `drawn`: the first one after a move takes the carried choice of its kind over, and leaves the other kind's behind. Gives what ends the mount. */
  readonly mounted: (name: ChooserName, owner: object, drawn: KeptChoices) => () => void;
}

const ChoicesContext = createContext<TabChoices | undefined>(undefined);

/** Each kind of list's kept choice that `which` names, through `update`, in a new object. */
function eachKept(kept: TabKept, ...[which, update]: Parameters<ChangeKept>): TabKept {
  const next: { -readonly [Key in keyof TabKept]: TabKept[Key] } = { ...kept };
  for (const name of NAMES) {
    const one = kept[name];
    if (one !== undefined && which(one, name)) {
      next[name] = update(one, name);
    }
  }
  return next;
}

/**
 * The tab's choices of a company, above the routes. On each move of the
 * tab to another company, a kept choice is carried only when an earlier
 * choice that the server took brought the move, or may have, and only to the
 * list that the move brings. Another person, a move out of the session and
 * another tab's logout drop them all, as they drop what the lists showed.
 */
export function ChoicesProvider({ children }: { readonly children: ReactNode }) {
  const { state, logouts } = useSession();
  const company = state.status === "signed-in" ? state.session.company?.id : undefined;
  const live = useMemo(() => new Set<Started>(), [personOf(state), logouts]);
  // How many lists the page holds. The app stays at its address when the tab moves, or goes to Startsida, in the frame,
  // which has a list. So a move brings a list when the page held one. A page that held none has none after the move, or
  // is a picker's page whose file has never come, so no choice was made on one.
  const [lists, setLists] = useState(0);
  // React renders again at once with the new state, before the lists render. It may draw a move, as the picker's, in parts,
  // and let a choice end between two of them. It then forgets what this changed once the move shows, and the company with
  // it, since they are one state: so this is done again.
  const [kept, setKept] = useState<TabKept>({ live, company });
  if (kept.live !== live || kept.company !== company) {
    setKept((was) => ({
      ...(was.live === live &&
        eachKept(
          was,
          () => true,
          // A choice of the company that the tab moves to would show a failure where the tab works in it.
          (one) => ({ ...one, earlier: [], carried: lists > 0 && one.choice.companyId !== company && one.earlier.some(({ to, over }) => to === company && !over) }),
        )),
      live,
      company,
    }));
  }
  const keep = useCallback((name: ChooserName, make: (was: Kept | undefined) => Kept) => {
    setKept((was) => ({ ...was, [name]: make(was[name]) }));
  }, []);
  const change = useCallback<ChangeKept>((which, update) => {
    setKept((was) => eachKept(was, which, update));
  }, []);
  const mounted = useCallback(
    (name: ChooserName, owner: object, drawn: KeptChoices) => {
      setLists((was) => was + 1);
      // By what the page drew: React may have forgotten what the move changed (above), and does it again only after this.
      change(
        (_one, kind) => drawn[kind]?.carried === true,
        (one, kind) => ({ ...one, owner: kind === name ? owner : one.owner, earlier: [], carried: false }),
      );
      return () => {
        setLists((was) => was - 1);
      };
    },
    [change],
  );
  const value = useMemo(() => ({ kept, live, keep, change, mounted }), [kept, live, keep, change, mounted]);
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
  const { live, keep, change, mounted } = tab;
  const kept = tab.kept[name];
  // This mount of the list.
  const [owner] = useState(() => ({}));
  const shown = kept !== undefined && (kept.owner === owner || kept.carried) ? kept.choice : undefined;
  // The lists whose choice runs, the companies whose choice runs, and the write of each company with its key. All go with
  // the choices that the tab drops: one of them that still runs holds up no new choice, and gives it no key.
  const { lists, companies, writes } = useMemo(
    () => ({ lists: new Set<ChoiceList | undefined>(), companies: new Set<string>(), writes: new Map<string, KeyedWrite<Session>>() }),
    [live],
  );
  // The tab's own earlier choice moved it here: this mount takes the choice over, and its key for "Försök igen" once it
  // has failed. While it runs, its key is in flight, so a choice of its company from this mount takes a key of its own.
  useLayoutEffect(() => mounted(name, owner, tab.kept), [mounted, name, owner]);
  useLayoutEffect(() => {
    if (kept?.owner === owner && !kept.choice.running) {
      writes.set(kept.choice.companyId, kept.keyed);
    }
  }, [kept, owner, writes]);
  const choose = useCallback(
    (companyId: string, list?: ChoiceList, at?: string): boolean => {
      if (lists.has(list) || companies.has(companyId)) {
        return false;
      }
      lists.add(list);
      companies.add(companyId);
      const mine: Started = { to: companyId };
      const earlier = [...live];
      live.add(mine);
      const sent = writes.get(companyId);
      const write = sent ?? keyedWrite((options) => client.selectCompany({ companyId }, options));
      writes.set(companyId, write);
      keep(name, (was) => {
        // The same choice again, as "Försök igen" makes it: its failure stays while it runs.
        const failure = was?.owner === owner && was.choice.companyId === companyId && was.choice.at === at ? was.choice.failure : undefined;
        return { choice: { companyId, at, running: true, failure }, replaced: false, keyed: write, started: mine, owner, earlier, carried: false };
      });
      const started = choosing(companyId, sent !== undefined);
      const end = () => {
        lists.delete(list);
        companies.delete(companyId);
      };
      /** Only the state of the choice that started last shows. */
      const isMine = (one: Kept) => one.started === mine;
      /**
       * The session works, or has worked, in the company `found`. A read that says so, and an answer that the tab takes,
       * end `all` choices whose calls have ended, but for a move there now. An answer that the tab drops ends only those of
       * its company that got none. When this choice is the `last` one that the server took, a move there is this one's, and
       * not that of one with no answer; and it takes none of those late.
       */
      const settle = (found: string | undefined, last: boolean, all: boolean) => {
        for (const one of live) {
          if (one.late !== undefined && (all || (one.late && one.to === found))) {
            one.over ||= one.to !== found || (last && one.late);
            one.late &&= !last;
            // It has had its move. One that is over may stay: it counts for no choice.
            if (one.to === found) {
              live.delete(one);
            }
          }
        }
      };
      /** The server took the choice, as its answer says, or as a `read` of the session since its call ended says. */
      const taken = (session: Session, read: boolean) => {
        const current = started.current();
        writes.delete(companyId);
        change(isMine, () => undefined);
        settle(companyId, current || !read, current || read);
        if (current) {
          list?.chosen();
          onChosen(session);
        }
      };
      /** A read of the session has answered since the choice ended, with no answer or with one that the tab dropped. */
      const told = (session: Session) => {
        const found = session.company?.id;
        if (found === companyId) {
          taken(session, true);
        } else {
          // The server may have taken an earlier one late, which counts once more, for this one alone.
          change(isMine, (was) => ({ ...was, earlier: was.earlier.map((one) => (one.late && one.to === found ? { to: found } : one)) }));
          settle(found, false, true);
        }
      };
      write.run().then(
        (session) => {
          end();
          mine.late = false;
          taken(session, false);
          started.done(session, told, false);
        },
        (error: unknown) => {
          end();
          const failure = failureOf(error);
          const unanswered = isUnanswered(failure);
          mine.late = unanswered;
          mine.over = !unanswered;
          change(isMine, (was) => ({
            ...was,
            choice: { ...was.choice, running: false, failure: was.replaced ? undefined : failureAfter(was.choice.failure, failure) },
          }));
          started.done(undefined, told, unanswered);
        },
      );
      return true;
    },
    [client, onChosen, choosing, live, keep, change, name, owner, lists, companies, writes],
  );
  return { choice: shown, choose, change, owner };
}
