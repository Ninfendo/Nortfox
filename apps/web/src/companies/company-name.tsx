// SPDX-License-Identifier: AGPL-3.0-only

// A company as a row of the picker and the switcher shows it (plan 2.5;
// login.md, section 5; app-shell.md): its initials, its name, its
// organisation number with the hyphen, and "Systemadministratör" where the
// person has an admin level there (D7). No other role: slice 2c gives the
// roles no screen word.

import type { CompanyChoice } from "@nortfox/client";
import { Initials } from "@nortfox/ui";
import { useTexts } from "../app/texts.tsx";

export function CompanyName({ choice }: { readonly choice: CompanyChoice }) {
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
        </span>
      </span>
    </>
  );
}
