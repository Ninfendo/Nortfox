// SPDX-License-Identifier: AGPL-3.0-only

// The company picker's page, /companies (docs/design/screens/login.md,
// section 5), as a page of its own without the frame. Slice 2d's part 4
// brings its search and lists; until then it holds its heading, who is
// signed in, and the logout.

import type { Session } from "@nortfox/client";
import { LogoutButton } from "../app/logout.tsx";
import { OutsidePage } from "../app/outside.tsx";
import { texts } from "../texts.ts";

export function CompaniesPage({ session }: { readonly session: Session }) {
  const { user } = session;
  return (
    <OutsidePage>
      <h1 className="text-2xl font-semibold">{texts.t("companies.title")}</h1>
      <p className="text-muted-foreground">
        {user.name}, {user.email}
      </p>
      <LogoutButton />
    </OutsidePage>
  );
}
