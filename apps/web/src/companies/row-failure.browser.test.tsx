// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with a row's action, under the row (login.md, section 5).
// A 401 shows nothing there: the session has ended, and the login page
// takes the page's place (D32). A refusal shows the server's text, a 429
// and a 503 in the warning look, as the login page shows them (plan 2.1).
// The picker's and the leave's tests show the other looks in place.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { RowFailure } from "./row-failure.tsx";

const { t } = translator("sv", sv);

const problem = (status: number) => ({ type: "about:blank", title: "Made up", status, detail: `Made-up detail of ${String(status)}.`, code: "made-up" });

describe("a row's failure", () => {
  it.each([429, 503])("shows a %i with the server's text in the warning look", async (status) => {
    const shown = await render(
      <RowFailure failure={{ kind: "refused", status, problem: problem(status) }} failedText={t("companies.choose-failed")} refusalText={() => undefined} onRetry={() => undefined} />,
    );
    const look = shown.getByRole("alert");
    await expect.element(look).toHaveTextContent(`Made-up detail of ${String(status)}.`);
    await expect.element(look).toHaveAttribute("data-look", "warning");
  });

  it("shows another refusal with the server's text in the refusal look", async () => {
    const shown = await render(
      <RowFailure failure={{ kind: "refused", status: 422, problem: problem(422) }} failedText={t("companies.choose-failed")} refusalText={() => undefined} onRetry={() => undefined} />,
    );
    await expect.element(shown.getByRole("alert")).toHaveAttribute("data-look", "refusal");
  });

  it("shows nothing for a session that has ended", async () => {
    const shown = await render(
      <RowFailure failure={{ kind: "signed-out" }} failedText={t("companies.choose-failed")} refusalText={() => undefined} onRetry={() => undefined} />,
    );
    expect(shown.container.innerHTML).toBe("");
  });
});
