// SPDX-License-Identifier: AGPL-3.0-only

// The theme switcher as a spec uses it (slice 2d, part 5; docs/design/
// theming.md, The switcher): in the side panel "Utseende", which the user
// menu opens, and on the page "Mitt utseende". The specs sign the stylist
// in, a person of its own (support/global-setup.ts), and each starts from no
// saved values, so a spec that failed half way leaves no look to the next.

import { sv, translator } from "@nortfox/i18n";
import { expect, type Locator, type Page } from "@playwright/test";
import { resetAppearance } from "./appearance.ts";
import { chooseInUserMenu, startOf } from "./frame.ts";
import { signIn, world } from "./people.ts";

const { t } = translator("sv", sv);

/** The page's address. */
export const APPEARANCE_PATH = "/settings/appearance";

/** Chooses Alfa on the picker's page, and waits for the frame. */
export async function intoAlfa(page: Page): Promise<void> {
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(world().alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
}

/** Signs the stylist in to Alfa with no saved values, on Startsida. */
export async function signInStylist(page: Page): Promise<void> {
  await signIn(page, "stylist");
  await intoAlfa(page);
  await resetAppearance(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
}

/** The side panel. */
export const panel = (page: Page): Locator => page.getByRole("dialog", { name: t("appearance.title"), exact: true });

/** Opens the side panel from the user menu, once the frame shows, and waits for its controls. */
export async function openPanel(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await chooseInUserMenu(page, world().stylist.name, t("appearance.title"));
  await expect(setting(page, t("appearance.setting.mode"))).toBeVisible();
}

/** Goes to the page "Mitt utseende", and waits for its controls. */
export async function gotoAppearance(page: Page): Promise<void> {
  await page.goto(APPEARANCE_PATH);
  await expect(page.getByRole("heading", { level: 1, name: t("appearance.page-title") })).toBeVisible();
  await expect(setting(page, t("appearance.setting.mode"))).toBeVisible();
}

/** A setting's radio group, by its heading, such as "Läge" or "Typsnitt Brödtext". */
export const setting = (page: Page, name: string): Locator => page.getByRole("radiogroup", { name, exact: true });

/** The amounts of Talformat's three examples: the browser's, space-comma's and comma-point's. */
export const examples = (page: Page): Locator => setting(page, t("appearance.setting.number-format")).locator("[data-slot=amount]");

/** What each amount shows: its groups, with a space where the gap by layout is. */
export async function shownAs(amounts: Locator): Promise<string[]> {
  return amounts.evaluateAll((found) =>
    found.map((amount) =>
      [...amount.childNodes]
        .map((piece) => (piece instanceof HTMLElement && Number.parseFloat(getComputedStyle(piece).marginLeft) > 0 ? ` ${piece.textContent}` : (piece.textContent ?? "")))
        .join(""),
    ),
  );
}
