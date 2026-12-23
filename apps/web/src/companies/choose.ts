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
// it. A choice that failed keeps
// its key, so "Försök igen", or the same row again, sends the same key and
// gets the first answer (D18).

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
 * Chooses a company; `onChosen` gets the session that selectCompany
 * answered. `choose` says whether the choice started: none starts while
 * another of the list's runs.
 */
export function useChoose(onChosen: (session: Session) => void): { readonly choice: Choice | undefined; readonly choose: (companyId: string) => boolean } {
  const client = useClient();
  const { choosing } = useSession();
  const [choice, setChoice] = useState<Choice | undefined>(undefined);
  const busy = useRef(false);
  const writes = useRef(new Map<string, KeyedWrite<Session>>());
  const choose = useCallback(
    (companyId: string): boolean => {
      if (busy.current) {
        return false;
      }
      busy.current = true;
      const write = writes.current.get(companyId) ?? keyedWrite((options) => client.selectCompany({ companyId }, options));
      writes.current.set(companyId, write);
      setChoice({ companyId });
      const started = choosing();
      write.run().then(
        (session) => {
          busy.current = false;
          writes.current.delete(companyId);
          setChoice(undefined);
          if (started.current()) {
            onChosen(session);
          }
          started.done(true);
        },
        (error: unknown) => {
          busy.current = false;
          setChoice({ companyId, failure: failureOf(error) });
          started.done(false);
        },
      );
      return true;
    },
    [client, onChosen, choosing],
  );
  return { choice, choose };
}
