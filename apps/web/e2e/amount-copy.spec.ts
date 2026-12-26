// SPDX-License-Identifier: AGPL-3.0-only

// An amount copied from a screen (issue #13, F3; plan 2.3, D47; docs/design/
// rules.md, section 1), through Caddy, with the browser's own clipboard. A
// person marks each of Talformat's fixed examples, copies it with the
// keyboard, and both flavours of the clipboard, text/plain and text/html,
// hold what a spreadsheet set to the same language reads as a number: in
// space-comma the digits with no character between them, the gap only as
// CSS, and in comma-point the comma as a character. No screen of slice 2d
// has an amount to type, so the copy from an AmountField, and the paste into
// one, are packages/ui/src/amount-field.browser.test.tsx.

import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { examples, openPanel, shownAs, signInStylist } from "./support/switcher.ts";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

/** Marks the example at `at`, copies it with the keyboard, and reads the clipboard: its text, and its HTML with the text that it shows. */
async function copied(page: Page, at: number) {
  await examples(page)
    .nth(at)
    .evaluate((amount) => {
      getSelection()?.selectAllChildren(amount);
    });
  await page.keyboard.press("ControlOrMeta+c");
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type: string) => (item === undefined ? "" : (await item.getType(type)).text());
    const html = await read("text/html");
    return { plain: await read("text/plain"), html, shown: new DOMParser().parseFromString(html, "text/html").body.textContent.trim() };
  });
}

test("both clipboard flavours hold the digits with no character between them (F3)", async ({ page }) => {
  await signInStylist(page);
  await openPanel(page);
  expect(await shownAs(examples(page))).toEqual(["-1,234.50", "-1 234,50", "-1,234.50"]);
  const swedish = await copied(page, 1);
  expect(swedish.plain).toBe("-1234,50");
  expect(swedish.shown).toBe("-1234,50");
  // The gap is a margin, and no space of any kind stands between the digits, as a character or as an entity.
  expect(swedish.html).toMatch(/margin/u);
  expect(swedish.html).not.toMatch(/&(nbsp|thinsp|#)|[\u00A0\u2009\u202F]/u);
  const english = await copied(page, 2);
  expect(english.plain).toBe("-1,234.50");
  expect(english.shown).toBe("-1,234.50");
});
