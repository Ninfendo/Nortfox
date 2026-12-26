// SPDX-License-Identifier: AGPL-3.0-only

// The user menu at the bottom of the frame's sidebar, as a test opens it:
// under 768 px from the sheet, which "Öppna menyn" opens first.

import { sv, translator } from "@nortfox/i18n";
import { expect } from "vitest";
import { page } from "vitest/browser";
import { SESSION } from "./fake-client.ts";

const { t } = translator("sv", sv);

/** The user menu's button: its name starts with the person's name. */
export function userMenuButton(name: string = SESSION.user.name) {
  return page.getByRole("button", { name: new RegExp(`^${name}`, "u") });
}

/** Opens the user menu of the person named `name`, from the sheet when the screen is under 768 px. */
export async function openUserMenu(name: string = SESSION.user.name): Promise<void> {
  const sheet = page.getByRole("button", { name: t("frame.open-menu"), exact: true });
  // Until the frame's file has come neither shows, and a narrow screen would be taken for a wide one.
  await expect.poll(() => sheet.elements().length + userMenuButton(name).elements().length, { timeout: 10_000 }).toBeGreaterThan(0);
  if (sheet.elements().length > 0 && sheet.element().getAttribute("aria-expanded") === "false") {
    await sheet.click();
  }
  await userMenuButton(name).click();
  await expect.element(page.getByRole("menu")).toBeVisible();
}

/** A pattern of a text at the start of a name, such as an entry's that shows its key on its right. */
function startOf(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u");
}

/** Opens the user menu and chooses its entry `entry`, such as "Logga ut från NortFox" or "Kortkommandon", whose ? stands on its right. */
export async function chooseInUserMenu(entry: string, name: string = SESSION.user.name): Promise<void> {
  await openUserMenu(name);
  await page.getByRole("menuitem", { name: startOf(entry) }).click();
}
