// SPDX-License-Identifier: AGPL-3.0-only

// "Koppla bort användaren" (issue #13, open point 3; plan 2.5 and D31;
// login.md, section 5): the row's menu, "Fler val för {företag}", holds it,
// and it calls leaveCompany at once, with a key and no confirmation. The
// membership ends, and only a new invitation lets the person back (slice
// 2c). Then the session is read: the server ended it if it worked in that
// company when the leave came, and the login page follows (session.tsx).
// One leave at a time; a leave that failed keeps its key, so "Försök igen"
// sends the same key, and its failure stays while it runs. While a leave
// runs, its row's menu button is busy, with a spinner in place of its icon.

import type { CompanySummary } from "@nortfox/client";
import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@nortfox/ui";
import { Ellipsis } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { failureAfter, failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { useOnline } from "../app/online.ts";
import { useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";

/** The leave in flight or the one that failed, by the row that the person left from. */
export interface Departure {
  readonly at: string;
  readonly running: boolean;
  /** Why it failed, also while it is tried again. */
  readonly failure?: Failure | undefined;
}

/**
 * Leaves a company, from the row `at`; `onLeft` gets the company once the
 * server has ended the membership, and the session is read. `leave` says
 * whether the leave started: none starts while another runs.
 */
export function useLeave(onLeft: (company: CompanySummary) => void): { readonly departure: Departure | undefined; readonly leave: (company: CompanySummary, at: string) => boolean } {
  const client = useClient();
  const { left } = useSession();
  const [departure, setDeparture] = useState<Departure | undefined>(undefined);
  const busy = useRef(false);
  const writes = useRef(new Map<string, KeyedWrite<void>>());
  const leave = useCallback(
    (company: CompanySummary, at: string): boolean => {
      if (busy.current) {
        return false;
      }
      busy.current = true;
      const write = writes.current.get(company.id) ?? keyedWrite((options) => client.leaveCompany({ companyId: company.id }, options));
      writes.current.set(company.id, write);
      setDeparture((was) => ({ at, running: true, failure: was?.at === at ? was.failure : undefined }));
      write.run().then(
        () => {
          busy.current = false;
          writes.current.delete(company.id);
          setDeparture(undefined);
          onLeft(company);
          left();
        },
        (error: unknown) => {
          busy.current = false;
          setDeparture((was) => ({ at, running: false, failure: failureAfter(was?.failure, failureOf(error)) }));
        },
      );
      return true;
    },
    [client, onLeft, left],
  );
  return { departure, leave };
}

export interface RowMenuProps {
  readonly company: CompanySummary;
  readonly onLeave: () => void;
  /** Whether the leave from this row runs. */
  readonly running: boolean;
  readonly tabIndex: number;
}

/** The row's menu at its far right, with "Koppla bort användaren". */
export function RowMenu({ company, onLeave, running, tabIndex }: RowMenuProps) {
  const { t } = useTexts();
  const { online } = useOnline();
  const reasonId = useId();
  return (
    <Menu>
      <MenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" busy={running} tabIndex={tabIndex} aria-label={t("companies.row-menu", { company: company.name })} />}>
        {!running && <Ellipsis aria-hidden />}
      </MenuTrigger>
      <MenuContent align="end" className="w-auto min-w-48">
        <MenuItem onClick={onLeave} disabled={!online} aria-describedby={online ? undefined : reasonId}>
          <span className="flex-1">{t("companies.leave")}</span>
          {!online && (
            <span aria-hidden className="ml-4 text-xs text-muted-foreground">
              {t("outside.needs-connection")}
            </span>
          )}
        </MenuItem>
        {!online && (
          <span id={reasonId} hidden>
            {t("outside.needs-connection")}
          </span>
        )}
      </MenuContent>
    </Menu>
  );
}
