// SPDX-License-Identifier: AGPL-3.0-only

// Startsida, /, where a person lands after choosing a company (issue #13).
// Slice 2d's part 4 puts it in the frame, and slice 3r gives it its content;
// until then it holds its title and the logout.

import { LogoutButton } from "../app/logout.tsx";
import { OutsidePage } from "../app/outside.tsx";
import { texts } from "../texts.ts";

export function StartPage() {
  return (
    <OutsidePage>
      <h1 className="text-2xl font-semibold">{texts.t("start.title")}</h1>
      <LogoutButton />
    </OutsidePage>
  );
}
