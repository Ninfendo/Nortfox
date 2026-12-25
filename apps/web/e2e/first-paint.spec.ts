// SPDX-License-Identifier: AGPL-3.0-only

// The page before its first script has run (docs/design/screens/login.md,
// section 1; D55), through Caddy: the look comes with the script, and until
// then the page is blank, in the browser's own light or dark. So a browser
// in dark mode shows no white page while the script loads, however long
// that takes. The test holds the script, reads the page's style and its
// first pixel, and then lets the script run: the look follows the same
// setting.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";

const { t } = translator("sv", sv);

/** The colour at the top left of the page, 0 to 255 in red, green and blue, as a screenshot of it shows. */
async function cornerOf(page: Page): Promise<number[]> {
  const shot = await page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 } });
  // A page of its own reads the picture, since the site's CSP takes no data: image.
  const reader = await page.context().newPage();
  const colour = await reader.evaluate(async (bytes) => {
    const picture = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context?.drawImage(picture, 0, 0);
    return [...(context?.getImageData(0, 0, 1, 1).data ?? [])].slice(0, 3);
  }, [...shot]);
  await reader.close();
  return colour;
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`in ${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test(`shows a blank page in the browser's own mode until the first script has run, and then the look in it (D55, ${scheme})`, async ({ page }) => {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(/\/assets\/index-[^/]+\.js$/u, async (route) => {
        await held;
        await route.continue();
      });
      await page.goto("/login", { waitUntil: "commit" });
      const root = page.locator("html");
      // The style sheet has come, and the script has not.
      await expect.poll(() => page.evaluate(() => document.styleSheets.length)).toBe(1);
      expect(await page.locator("#root").evaluate((element) => element.childElementCount)).toBe(0);
      await expect(root).toHaveCSS("color-scheme", "light dark");
      const blank = await cornerOf(page);
      for (const part of blank) {
        if (scheme === "dark") {
          expect(part).toBeLessThan(64);
        } else {
          expect(part).toBe(255);
        }
      }
      release();
      await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
      await expect(root).toHaveCSS("color-scheme", scheme);
    });
  });
}
