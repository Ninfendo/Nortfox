// SPDX-License-Identifier: AGPL-3.0-only

// The fonts of the theme switcher (issue #13, I9; docs/design/theming.md,
// Typsnitt; rules.md, section 1, Tabular digits). A body font with no
// tabular digits, such as Raleway, gives the numbers Inter: the computed
// font of an amount in a table's cell is Inter, with digits of one width,
// and a note under Brödtext says so, with the font's name. The heading font
// is every heading's: the page's title, a dialog's and the panel's, and
// inherit is the body font. That each of the 26 fonts' files loads is
// e2e/appearance.spec.ts's.

import { FONTS } from "@nortfox/engine";
import { sv, translator, type TextKey } from "@nortfox/i18n";
import { Amount } from "@nortfox/ui";
import { beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import type { MenuItem } from "../frame/menu.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openPanel, option, panel, setting } from "../../test/switcher.ts";

const texts = translator("sv", sv);
const { t } = texts;
const NOTE = "saknar tabellsiffror. Belopp i kolumner visas i Inter.";

/** A page with a cell of amounts, as a list draws them. */
const MENU: readonly MenuItem[] = [{ id: "start", path: "/", label: "start.title", operation: null }];
const PAGES = {
  start: (
    <table>
      <tbody>
        <tr>
          <td>
            <Amount data-testid="amount" minor={123450n} currency="SEK" allSek />
          </td>
        </tr>
      </tbody>
    </table>
  ),
};

/** The first font of an element's computed list, with no quotes and without the word that a file with every weight adds. */
const fontOf = (element: Element) =>
  getComputedStyle(element)
    .fontFamily.split(",")[0]
    ?.replaceAll('"', "")
    .replace(/ Variable$/u, "");
const amount = () => page.getByTestId("amount").element();

beforeEach(async () => {
  await page.viewport(1280, 800);
});

describe("the body font (I9)", () => {
  it("Inter for amounts, and the note with the font's name under Brödtext, when it has no tabular digits", async () => {
    await renderApp(appearanceServer().client, "/", { menu: MENU, pages: PAGES });
    await openPanel();
    expect(page.getByText(NOTE).elements()).toEqual([]);
    await option("Typsnitt Brödtext", "Raleway").click();
    await expect.poll(() => fontOf(document.body)).toBe("Raleway");
    expect(fontOf(amount())).toBe("Inter");
    expect(getComputedStyle(amount()).fontVariantNumeric).toBe("tabular-nums");
    const note = page.getByText(`Raleway ${NOTE}`);
    await expect.element(note).toBeVisible();
    const described = (setting("Typsnitt Brödtext").element().getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain(`Raleway ${NOTE}`);
    await option("Typsnitt Brödtext", "Lora").click();
    await expect.poll(() => fontOf(amount())).toBe("Lora");
    expect(page.getByText(NOTE).elements()).toEqual([]);
  });

  it.each(FONTS.filter((font) => !font.tabularDigits).map((font) => font.id))("has that note for %s too, saved already", async (body) => {
    await renderApp(appearanceServer(ownAppearance({ body })).client, "/", { menu: MENU, pages: PAGES });
    await openPanel();
    await expect.element(page.getByText(`${texts.text({ key: `appearance.font.${body}` as TextKey })} ${NOTE}`)).toBeVisible();
    expect(fontOf(amount())).toBe("Inter");
  });
});

describe("the heading font", () => {
  it("is the font of the page's title, a dialog's title and the panel's headings, and Samma som brödtext gives them the body font", async () => {
    await renderApp(appearanceServer(ownAppearance({ body: "figtree", heading: "lora" })).client, "/");
    const title = page.getByRole("heading", { level: 1, name: t("start.title") });
    await expect.poll(() => fontOf(title.element())).toBe("Lora");
    expect(fontOf(document.body)).toBe("Figtree");
    await openPanel();
    for (const heading of panel().element().querySelectorAll("h2, h3, h4")) {
      expect(fontOf(heading), heading.textContent).toBe("Lora");
    }
    await userEvent.keyboard("?");
    const shortcuts = page.getByRole("heading", { name: t("shortcuts.title") });
    await expect.element(shortcuts).toBeVisible();
    expect(fontOf(shortcuts.element())).toBe("Lora");
    await userEvent.keyboard("{Escape}");
    await option("Typsnitt Rubriker", "Samma som brödtext").click();
    await expect.poll(() => fontOf(title.element())).toBe("Figtree");
  });
});
