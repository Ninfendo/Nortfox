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
// row again, sends the same key and gets the first answer (D18). The hook
// that chooses outlives the lists it serves: the frame keeps the
// switcher's, so a choice that ends after its popover closed keeps its
// failure and its key for the popover's next opening. While a company's
// choice runs, its key is in flight, and no list chooses that company
// again: the server would refuse a second request with the key.

import type { Session } from "@nortfox/client";
import { useCallback, useRef, useState } from "react";
import { failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { useSession } from "../app/session.tsx";
import { texts } from "../texts.ts";

/** The page's own words for a refusal of a row's action, by its code: "Du har inte längre tillgång till företaget." for company-not-available (login.md, section 5); undefined for the server's text. */
export function refusalTextOf(code: string): string | undefined {
  return code === "company-not-available" ? texts.t("companies.not-available") : undefined;
}

/** The choice in flight or the one that failed, by its company. */
export interface Choice {
  readonly companyId: string;
  readonly failure?: Failure;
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
  /** Chooses a company from a list, the page's one list when none is given; says whether the choice started. */
  readonly choose: (companyId: string, list?: ChoiceList) => boolean;
}

/**
 * Chooses a company; `onChosen` gets the session that selectCompany
 * answered. `choose` says whether the choice started: none starts while
 * another of the same list runs, or while the company's own choice runs.
 * `choice` is the choice that started last, and its failure.
 */
export function useChoose(onChosen: (session: Session) => void): Chooser {
  const client = useClient();
  const { choosing } = useSession();
  const [choice, setChoice] = useState<Choice | undefined>(undefined);
  // The lists whose choice runs, and the companies whose choice runs.
  const lists = useRef(new Set<ChoiceList | undefined>());
  const companies = useRef(new Set<string>());
  // Each choice that starts: only the last one's state shows.
  const starts = useRef(0);
  const writes = useRef(new Map<string, KeyedWrite<Session>>());
  const choose = useCallback(
    (companyId: string, list?: ChoiceList): boolean => {
      if (lists.current.has(list) || companies.current.has(companyId)) {
        return false;
      }
      lists.current.add(list);
      companies.current.add(companyId);
      starts.current += 1;
      const mine = starts.current;
      const write = writes.current.get(companyId) ?? keyedWrite((options) => client.selectCompany({ companyId }, options));
      writes.current.set(companyId, write);
      setChoice({ companyId });
      const started = choosing();
      const end = () => {
        lists.current.delete(list);
        companies.current.delete(companyId);
      };
      write.run().then(
        (session) => {
          end();
          writes.current.delete(companyId);
          if (mine === starts.current) {
            setChoice(undefined);
          }
          if (started.current()) {
            list?.chosen();
            onChosen(session);
          }
          started.done(true);
        },
        (error: unknown) => {
          end();
          if (mine === starts.current) {
            setChoice({ companyId, failure: failureOf(error) });
          }
          started.done(false);
        },
      );
      return true;
    },
    [client, onChosen, choosing],
  );
  return { choice, choose };
}
