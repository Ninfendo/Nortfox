// SPDX-License-Identifier: AGPL-3.0-only

// "Koppla bort användaren" (issue #13, open point 3; plan 2.5 and D31;
// login.md, section 5): the row's menu, "Fler val för {företag}", holds it,
// and it calls leaveCompany at once, with a key and no confirmation. The
// membership ends, and only a new invitation lets the person back (slice
// 2c). Then the session is read: the server ended it if it worked in that
// company when the leave came, and the login page follows (session.tsx).
// One leave at a time; a leave that failed keeps its key, so "Försök igen"
// sends the same key.

import type { CompanySummary } from "@nortfox/client";
import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@nortfox/ui";
import { Ellipsis } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { useOnline } from "../app/online.ts";
import { useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";

/** The leave in flight or the one that failed, by its company. */
export interface Departure {
  readonly companyId: string;
  readonly failure?: Failure;
}

/**
 * Leaves a company; `onLeft` gets the company once the server has ended
 * the membership, and the session is read. `leave` says whether the leave
 * started: none starts while another runs.
 */
export function useLeave(onLeft: (company: CompanySummary) => void): { readonly departure: Departure | undefined; readonly leave: (company: CompanySummary) => boolean } {
  const client = useClient();
  const { left } = useSession();
  const [departure, setDeparture] = useState<Departure | undefined>(undefined);
  const busy = useRef(false);
  const writes = useRef(new Map<string, KeyedWrite<void>>());
  const leave = useCallback(
    (company: CompanySummary): boolean => {
      if (busy.current) {
        return false;
      }
      busy.current = true;
      const write = writes.current.get(company.id) ?? keyedWrite((options) => client.leaveCompany({ companyId: company.id }, options));
      writes.current.set(company.id, write);
      setDeparture({ companyId: company.id });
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
          setDeparture({ companyId: company.id, failure: failureOf(error) });
        },
      );
      return true;
    },
    [client, onLeft, left],
  );
  return { departure, leave };
}

/** The row's menu at its far right, with "Koppla bort användaren". */
export function RowMenu({ company, onLeave, tabIndex }: { readonly company: CompanySummary; readonly onLeave: () => void; readonly tabIndex: number }) {
  const { t } = useTexts();
  const { online } = useOnline();
  const reasonId = useId();
  return (
    <Menu>
      <MenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" tabIndex={tabIndex} aria-label={t("companies.row-menu", { company: company.name })} />}>
        <Ellipsis aria-hidden />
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
