// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with a row's action, under the row (login.md, section 5).
// A 401 shows nothing there: the session has ended, and the login page
// takes the page's place (D32). The picker's and the leave's tests show the
// other looks in place.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { RowFailure } from "./row-failure.tsx";

const { t } = translator("sv", sv);

describe("a row's failure", () => {
  it("shows nothing for a session that has ended", async () => {
    const shown = await render(
      <RowFailure failure={{ kind: "signed-out" }} failedText={t("companies.choose-failed")} refusalText={() => undefined} onRetry={() => undefined} />,
    );
    expect(shown.container.innerHTML).toBe("");
  });
});
