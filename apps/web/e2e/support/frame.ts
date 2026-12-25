// SPDX-License-Identifier: AGPL-3.0-only

// The frame's user menu as a spec uses it (docs/design/app-shell.md, User
// menu): its button at the bottom of the sidebar, named by the person's
// name, and an entry of its menu. Under 768 px the sidebar is a sheet, which
// "Öppna menyn" opens first.

import { sv, translator } from "@nortfox/i18n";
import { expect, type Page } from "@playwright/test";

const { t } = translator("sv", sv);

/** A pattern of a text at the start of a name. */
export function startOf(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u");
}

/** The user menu's button of the person named `name`. */
export function userMenuButton(page: Page, name: string) {
  return page.getByRole("button", { name: startOf(name) });
}

/** Opens the user menu of the person named `name`, from the sheet under 768 px, and chooses its entry `entry`. */
export async function chooseInUserMenu(page: Page, name: string, entry: string, openMenu: string = t("frame.open-menu")): Promise<void> {
  const sheet = page.getByRole("button", { name: openMenu, exact: true });
  if (await sheet.isVisible()) {
    await sheet.click();
  }
  await userMenuButton(page, name).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.getByRole("menuitem", { name: startOf(entry) }).click();
}
