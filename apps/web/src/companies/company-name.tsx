// SPDX-License-Identifier: AGPL-3.0-only

// A company as a row of the picker and the switcher shows it (plan 2.5;
// login.md, section 5; app-shell.md): its initials, its name, its
// organisation number with the hyphen, and "Systemadministratör" where the
// person has an admin level there (D7). No other role: slice 2c gives the
// roles no screen word. A row that cannot be chosen now, as while the browser
// is offline, shows why on the same line as the number (rules.md, section
// 5), so the name keeps its room; the row carries the same text as its
// accessible description.

import type { CompanyChoice } from "@nortfox/client";
import { Initials } from "@nortfox/ui";
import { useTexts } from "../app/texts.tsx";

export function CompanyName({ choice, reason }: { readonly choice: CompanyChoice; readonly reason?: string | undefined }) {
  const { t } = useTexts();
  const { company, adminLevel } = choice;
  return (
    <>
      <Initials name={company.name} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="truncate font-medium">{company.name}</span>
        <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <span>{company.organizationNumber}</span>
          {adminLevel !== undefined && <span>{t("companies.system-administrator")}</span>}
          {reason !== undefined && <span aria-hidden>{reason}</span>}
        </span>
      </span>
    </>
  );
}
