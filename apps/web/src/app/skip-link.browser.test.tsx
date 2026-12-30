// SPDX-License-Identifier: AGPL-3.0-only

// "Hoppa till innehållet", the first Tab stop of each page (docs/design/
// app-shell.md; WCAG 2.2, 2.4.1): with focus it shows whole with its ring, on
// a page outside the frame, in the frame and on Hantera NortFox ID, also in a
// narrow window with a large font in the browser, where its words take more
// than one line. That it is the first Tab stop is the pages' own tests'.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer } from "../../test/appearance-server.ts";
import { NO_LINKS, NO_METHODS, SIGNED_OUT } from "../../test/fake-client.ts";
import { cutSides } from "../../test/focus-ring.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

afterEach(async () => {
  await page.viewport(414, 896);
});

describe("Hoppa till innehållet", () => {
  it.each(
    (
      [
        ["the login page", "/", false],
        ["the frame", "/", true],
        ["Hantera NortFox ID", "/me", true],
      ] as const
    ).flatMap(([where, address, signedIn]) =>
      (
        [
          [320, 16],
          [320, 28],
          [320, 32],
          [360, 32],
        ] as const
      ).map(([width, font]) => ({ where, address, signedIn, width, font })),
    ),
  )("shows whole with its focus ring: $where, $width px, a font of $font px", async ({ address, signedIn, width, font }) => {
    onTestFinished(() => setDefaultFontSize(16));
    await setDefaultFontSize(font);
    await page.viewport(width, 740);
    const more = { getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) };
    await renderApp(appearanceServer(undefined, signedIn ? more : { ...more, getSession: () => Promise.reject(SIGNED_OUT()) }).client, address);
    await expect.element(page.getByRole("main")).toBeVisible();
    // A Tab first, so the page's focus is the keyboard's: the login page gives a field focus as it opens, and the next Tab stop is not the first.
    await userEvent.keyboard("{Tab}");
    const link = page.getByRole("link", { name: t("outside.skip") }).element();
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(getComputedStyle(link).position).toBe("absolute");
    expect(cutSides(link)).toEqual([]);
    expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);
  });
});
