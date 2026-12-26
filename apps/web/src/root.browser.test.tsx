// SPDX-License-Identifier: AGPL-3.0-only

// The look at start (D55; plan 2.4 and part 4's step 5; docs/design/
// screens/login.md, section 1): the root puts the default look on the page
// with the mode system, so the pages outside the frame, the login page and
// the company picker, follow the browser's dark setting. A dark scheme gives
// the default look's dark tokens and the dark class, a light one its light
// tokens, and a change of the scheme changes the look with no reload. The
// page's color-scheme follows the mode, so the browser draws its own parts,
// such as the scroll bars, in it. The
// style is Nova and the font Inter alone in both. The frame shows the
// person's look once it has been read (app/person-look.browser.test.tsx).

import { DEFAULT_APPEARANCE, resolveAppearance } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { setColourScheme } from "../test/colour-scheme.ts";
import { NO_LINKS, NO_METHODS, SIGNED_OUT, fakeClient } from "../test/fake-client.ts";
import { renderApp } from "../test/render-app.tsx";

const { t } = translator("sv", sv);

/** Each token of the default look in a mode, with -- before its name, as :root should hold it. */
function tokensOf(mode: "light" | "dark"): (readonly [string, string])[] {
  return Object.entries(resolveAppearance(DEFAULT_APPEARANCE)[mode].tokens).map(([name, value]) => [`--${name}`, value] as const);
}

const signedOut = () => fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) });

/** The look on :root: its style and dark classes, and whether every token of the mode is the default look's. */
async function expectLook(mode: "light" | "dark") {
  const root = document.documentElement;
  // The first look waits for its style file, which Tailwind compiles on its first load.
  await expect.poll(() => root.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => root.classList.contains("dark")).toBe(mode === "dark");
  expect([...root.classList].filter((name) => name.startsWith("style-") || name === "dark")).toEqual(mode === "dark" ? ["dark", "style-nova"] : ["style-nova"]);
  const tokens = tokensOf(mode);
  expect(tokens.length).toBeGreaterThan(20);
  for (const [name, value] of tokens) {
    expect(root.style.getPropertyValue(name), name).toBe(value);
  }
  expect([...document.querySelectorAll("link[data-nortfox-font]")].map((link) => link.getAttribute("data-nortfox-font"))).toEqual(["inter"]);
  // The browser draws its own parts, such as the scroll bars and a search field's clear button, in the look's mode.
  expect(getComputedStyle(root).colorScheme).toBe(mode);
}

describe("the look at start (D55)", () => {
  afterEach(async () => {
    await setColourScheme("light");
  });

  it.each(["light", "dark"] as const)("is the default look in the browser's %s mode", async (scheme) => {
    await setColourScheme(scheme);
    await renderApp(signedOut(), "/login");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    await expectLook(scheme);
    // The default look's two modes differ, so the test can tell them apart.
    expect(tokensOf("dark")).not.toEqual(tokensOf("light"));
  });

  it("follows a change of the browser's scheme with no reload", async () => {
    await setColourScheme("light");
    await renderApp(signedOut(), "/login");
    const button = page.getByRole("button", { name: t("login.submit") });
    await expect.element(button).toBeVisible();
    await expectLook("light");
    const shown = button.element();
    await setColourScheme("dark");
    await expectLook("dark");
    await setColourScheme("light");
    await expectLook("light");
    // The same page, not a new one.
    expect(button.element()).toBe(shown);
  });
});
