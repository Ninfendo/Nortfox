// SPDX-License-Identifier: AGPL-3.0-only

// The you-may-not look (docs/design/rules.md, section 5; plan D44): the
// card with its border and shield-x, what is blocked and what is needed,
// and no retry. A refusal of the person's own action is an alert; the look
// at an address the person may not open is not. The leave's test and the
// frame's test show it in place.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { NotAllowed } from "./not-allowed.tsx";

const { t } = translator("sv", sv);

describe("the you-may-not look", () => {
  it("is an alert for a refusal of the person's action, with its text and no button", async () => {
    await render(<NotAllowed alert>{t("problem.last-system-administrator")}</NotAllowed>);
    const look = page.getByRole("alert");
    await expect.element(look).toHaveTextContent(t("problem.last-system-administrator"));
    expect(look.element().getAttribute("data-look")).toBe("not-allowed");
    expect(look.element().querySelector("svg.lucide-shield-x")).not.toBeNull();
    expect(look.getByRole("button").elements()).toEqual([]);
  });

  it("is no alert by default, for the address of a page the person may not open", async () => {
    const shown = await render(<NotAllowed>{t("not-allowed.page", { page: t("start.title") })}</NotAllowed>);
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(shown.container.querySelector("[data-look=not-allowed]")?.textContent).toBe(t("not-allowed.page", { page: t("start.title") }));
  });
});
