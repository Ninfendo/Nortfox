// SPDX-License-Identifier: AGPL-3.0-only

// Språk of Kontoinställningar through Caddy (issue #148, U5; docs/design/
// screens/profile.md, section 1): a choice in the Select saves at once, with
// no "Spara" and no verification, and the page, <html lang> and the notice
// follow with no new load. The user menu's Språk shows the same value, and
// it holds in a second company. The keys on the closed Select, and through
// its open list, send nothing until an option is chosen, and the same holds
// on "Avsnitt". Each test has a person of its own, at example.org, so no
// other spec meets the change; session.spec.ts changes the speaker's
// language in the user menu. The texts come from the catalogues.

import { translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { withMeTexts } from "@nortfox/i18n/me";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf, userMenuButton } from "./support/frame.ts";
import { world } from "./support/people.ts";
import { clientOf, key, languageSelect, openPersonal, showsPersonal, signInNewPerson, statusOf, writesOf } from "./support/personal.ts";
import { meTexts, sectionSelect } from "./support/profile.ts";
import { intoAlfa } from "./support/switcher.ts";

const { t } = meTexts;
const english = withMeTexts(translator("en", en));

/** The page's language, as it tells the browser. */
const pageLanguage = (page: Page) => page.locator("html");

/** The headings over the two cards of Personuppgifter. */
const cards = (page: Page) => page.getByRole("main").getByRole("heading", { level: 3 });

test("Språk saves when chosen, with no Spara and no verification, and the page, html lang and the notice change at once (U5)", async ({ page }) => {
  await signInNewPerson(page, "Elis Strand", "elis.strand");
  await openPersonal(page);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  const writes = writesOf(page);
  await expect(languageSelect(page)).toHaveText(t("language.sv"));
  await expect(pageLanguage(page)).toHaveAttribute("lang", "sv");
  await languageSelect(page).click();
  await expect(page.getByRole("option")).toHaveText([t("language.sv"), t("language.en")]);
  await page.getByRole("option", { name: t("language.en"), exact: true }).click();
  await expect(statusOf(page, english.t("user-menu.language-is-en"))).toBeVisible();
  await expect(pageLanguage(page)).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1, name: english.t("me.page.title"), exact: true })).toBeVisible();
  await expect(cards(page)).toHaveText([english.t("me.sections.personal"), english.t("me.personal.settings")]);
  await expect(languageSelect(page, english.t("user-menu.language"))).toHaveText(english.t("language.en"));
  await expect(page.getByRole("button", { name: english.t("me.personal.save"), exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes).toEqual([{ call: "PATCH /v1/me", body: { language: "en" } }]);
  expect(loads).toBe(0);
  // It is saved: a new load reads it from the server.
  await page.reload();
  await expect(cards(page)).toHaveText([english.t("me.sections.personal"), english.t("me.personal.settings")]);
  await expect(pageLanguage(page)).toHaveAttribute("lang", "en");
});

/** Opens the user menu on Startsida in English: its Språk shows this value, and the same option is the chosen one. */
async function userMenuSays(page: Page, name: string, value: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
  await userMenuButton(page, name).click();
  const entry = page.getByRole("menuitem", { name: startOf(english.t("user-menu.language")) });
  await expect(entry).toContainText(value);
  await entry.click();
  await expect(page.getByRole("menuitemradio", { name: value, exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test("the user menu shows the same value, and it holds in a second company (U5)", async ({ page }) => {
  const { alfa } = world();
  const someone = await signInNewPerson(page, "Tyra Dahl", "tyra.dahl");
  // A company of the person's own beside Alfa, which the picker then reads.
  const client = await clientOf(page);
  const second = await client.createCompany({ name: "Testbolaget Gamma AB", organizationNumber: "556000-0167" }, key());
  await page.goto("/companies");
  await intoAlfa(page);
  await chooseInUserMenu(page, someone.name, t("user-menu.nortfox-id"));
  await showsPersonal(page);
  await languageSelect(page).click();
  await page.getByRole("option", { name: t("language.en"), exact: true }).click();
  await expect(pageLanguage(page)).toHaveAttribute("lang", "en");
  await page.getByRole("link", { name: english.t("me.page.back-to-company", { company: alfa.name }), exact: true }).click();
  await userMenuSays(page, someone.name, english.t("language.en"));

  await page.getByRole("button", { name: startOf(alfa.name) }).click();
  await page.getByRole("option", { name: startOf(second.name) }).first().click();
  await expect(page.getByRole("button", { name: startOf(second.name) })).toBeVisible();
  await expect(pageLanguage(page)).toHaveAttribute("lang", "en");
  await userMenuSays(page, someone.name, english.t("language.en"));
  await chooseInUserMenu(page, someone.name, english.t("user-menu.nortfox-id"), english.t("frame.open-menu"));
  await expect(languageSelect(page, english.t("user-menu.language"))).toHaveText(english.t("language.en"));
});

/** Opens the closed Select with a key, moves to another option in its list, and closes it with Esc: it shows what it showed. */
async function changesNothing(page: Page, select: Locator, opens: string, moves: string): Promise<void> {
  const before = await select.innerText();
  await select.focus();
  await page.keyboard.press(opens);
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press(moves);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(select).toBeFocused();
  await expect(select).toHaveText(before);
}

test("arrow keys and a typed letter on Språk and on Avsnitt send nothing (U5)", async ({ page }) => {
  await signInNewPerson(page, "Love Vik", "love.vik");
  await openPersonal(page);
  const writes = writesOf(page);
  // Phone width, where "Avsnitt" stands in the side menu's place.
  await page.setViewportSize({ width: 360, height: 740 });
  const sections = sectionSelect(page);
  await expect(sections).toHaveText(t("me.sections.personal"));
  // Each key opens the list, and the next moves in it: E is Engelska's first letter, and K Kontoaktivitet's.
  for (const [select, letter] of [
    [languageSelect(page), "e"],
    [sections, "k"],
  ] as const) {
    for (const [opens, moves] of [
      ["ArrowDown", "ArrowDown"],
      ["ArrowUp", "ArrowUp"],
      [letter, "ArrowDown"],
    ] as const) {
      await changesNothing(page, select, opens, moves);
    }
  }
  await expect(page).toHaveURL(/\/me$/u);
  await expect(pageLanguage(page)).toHaveAttribute("lang", "sv");
  expect(writes).toEqual([]);
});
