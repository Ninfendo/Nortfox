// SPDX-License-Identifier: AGPL-3.0-only

// The server-failed look in light and in dark (rules.md, section 5; D55;
// WCAG 2.2, 1.4.3): its text and its buttons, "Försök igen" and "Kopiera
// fel-ID", hold 4.5:1 over the destructive tint in both modes of the
// default look, where it stands alone and in a form: in the frame, in
// Kortkommandon, on the company picker's page and on the login page. In
// dark an outline button's own fill would lower its text below that, so
// the look's outline buttons have none there. Its words keep inside it in
// a narrow window with a large font. The people and companies are made up.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { motionEnded, textContrast } from "../../test/contrast.ts";
import { NO_LINKS, NO_METHODS, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, fakeClient, refusal } from "../../test/fake-client.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { renderApp } from "../../test/render-app.tsx";
import { chooseInUserMenu } from "../../test/user-menu.ts";
import { wordsPast } from "../../test/words-past.ts";

const { t } = translator("sv", sv);

const ERROR_ID = "0c0ffee0-0000-4000-8000-0000000000e5";

const failed = () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"), { errorId: ERROR_ID }));

/** Waits for the default look in the mode of the browser's scheme. */
async function lookIn(scheme: "light" | "dark") {
  const root = document.documentElement;
  await expect.poll(() => root.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => root.classList.contains("dark")).toBe(scheme === "dark");
}

/** Each text of the look that shows `text` with its contrast, its buttons' among them, which must hold Kopiera fel-ID. */
async function contrastsOf(text: string): Promise<(readonly [string, number])[]> {
  const look = page.getByRole("alert").filter({ hasText: text });
  await expect.element(look.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
  await motionEnded();
  return [...look.element().querySelectorAll("button, p > span")].map((node) => [node.textContent, textContrast(node)] as const);
}

afterEach(async () => {
  await setColourScheme("light");
});

describe("the server-failed look", () => {
  it.each(["light", "dark"] as const)("holds 4.5:1 for its text and its buttons in the frame, in Kortkommandon, on the picker and on the login page, in %s", async (scheme) => {
    await setColourScheme(scheme);
    const inFrame = await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: failed, getMyAppearance: failed }), "/");
    await lookIn(scheme);
    const found: (readonly [string, number])[] = [...(await contrastsOf(t("frame.me-failed")))];
    await chooseInUserMenu(t("user-menu.shortcuts"));
    found.push(...(await contrastsOf(t("appearance.read-failed"))));
    await inFrame.shown.unmount();
    const picker = await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies: failed, listRecentCompanies: failed, logout: () => Promise.resolve() }), "/companies");
    found.push(...(await contrastsOf(t("companies.list-failed"))));
    await picker.shown.unmount();
    await renderApp(fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS), loginWithPassword: failed }), "/login");
    await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
    await page.getByLabelText(t("login.password"), { exact: true }).fill("made-up password of the test");
    await page.getByRole("button", { name: t("login.submit") }).click();
    found.push(...(await contrastsOf(t("outside.server-failed"))));
    // The frame's, Kortkommandon's, the picker's and the login page's: each a text and two buttons.
    expect(found.length).toBe(12);
    expect(found.filter(([, ratio]) => ratio < 4.5)).toEqual([]);
  });

  it("has no icon in a window under 12 rem wide, and breaks a word that is longer than its line, with each button's words inside it (#257)", async () => {
    onTestFinished(async () => {
      await setDefaultFontSize(16);
      await page.viewport(414, 896);
    });
    await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: failed, getMyAppearance: failed }), "/");
    const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    await expect.element(look).toBeVisible();
    const box = look.element();
    const inside = () => ({ icon: (box.querySelector("svg")?.getClientRects().length ?? 0) > 0, sideways: box.scrollWidth - box.clientWidth, wordsPast: wordsPast(box) });
    for (const [width, font, icon] of [
      [320, 16, true],
      [320, 24, true],
      [320, 32, false],
      [200, 32, false],
    ] as const) {
      await setDefaultFontSize(font);
      await page.viewport(width, 740);
      await expect.poll(() => ({ width: document.documentElement.clientWidth, ...inside() }), { message: `${String(width)} px, a font of ${String(font)} px` }).toEqual({ width, icon, sideways: 0, wordsPast: [] });
    }
  });
});
