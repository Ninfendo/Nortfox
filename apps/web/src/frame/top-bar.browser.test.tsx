// SPDX-License-Identifier: AGPL-3.0-only

// The top bar's place for slice 3r (issue #13, N1; plan 2.7, D28;
// docs/design/app-shell.md): at the right end, for the messages and the
// bell. In 2d it is empty and takes no width. Two 32 px icon buttons there,
// beside the toggle, the title and the logout that stands in for the user
// menu until it comes, give no horizontal page scroll at 360 px or at
// 1280 px.

import { sv, translator } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { Bell, MessageSquare } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { SESSION_IN_COMPANY, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

const client = () => fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])) });

/** Two icon buttons, as slice 3r will put in the place. Their names are a test's: any text of the catalogue. */
function TwoButtons() {
  return (
    <>
      <Button type="button" variant="ghost" size="icon" aria-label={t("app.name")}>
        <MessageSquare aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon" aria-label={t("frame.menu")}>
        <Bell aria-hidden />
      </Button>
    </>
  );
}

const place = () => document.querySelector<HTMLElement>("[data-slot=place]");

afterEach(async () => {
  await page.viewport(1280, 800);
});

describe("the top bar's place for 3r", () => {
  it("is at the right end of the top bar, empty, and takes no width (N1)", async () => {
    await renderApp(client(), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    const found = place();
    expect(found?.childElementCount).toBe(0);
    expect(found?.getBoundingClientRect().width).toBe(0);
    expect(found?.parentElement?.tagName).toBe("HEADER");
    expect(found?.parentElement?.lastElementChild).toBe(found);
  });

  it.each([360, 1280])("fits two icon buttons with no horizontal page scroll at %i px (N1)", async (width) => {
    await page.viewport(width, 740);
    await renderApp(client(), "/", { place: <TwoButtons /> });
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    const buttons = [...(place()?.querySelectorAll("button") ?? [])];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const box = button.getBoundingClientRect();
      expect(box.width).toBe(32);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(document.body.scrollWidth).toBeLessThanOrEqual(width);
    const bar = document.querySelector("header");
    expect(bar?.scrollWidth).toBeLessThanOrEqual(bar?.clientWidth ?? 0);
  });
});
