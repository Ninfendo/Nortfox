// SPDX-License-Identifier: AGPL-3.0-only

// The theme switcher as a test finds it (docs/design/theming.md, The
// switcher): in the side panel "Utseende", which the user menu opens, and
// on the page "Mitt utseende".

import { sv, translator } from "@nortfox/i18n";
import { expect } from "vitest";
import { page } from "vitest/browser";
import { chooseInUserMenu } from "./user-menu.ts";

const { t } = translator("sv", sv);

/** The side panel. */
export const panel = () => page.getByRole("dialog", { name: t("appearance.title"), exact: true });

/** The panel's "Stäng". */
export const closePanel = () => panel().getByRole("button", { name: t("dialog.close"), exact: true });

/** Opens the side panel from the user menu, and waits for its controls. */
export async function openPanel(): Promise<void> {
  await chooseInUserMenu(t("appearance.title"));
  await expect.element(panel()).toBeVisible();
  await expect.element(setting(t("appearance.setting.mode"))).toBeVisible();
}

/** A setting's radio group, by its heading, such as "Läge" or "Meny Färg". */
export const setting = (name: string) => page.getByRole("radiogroup", { name, exact: true });

/** An option of a setting, by its name. */
export const option = (name: string, choice: string) => setting(name).getByRole("radio", { name: choice, exact: true });

/** A setting's value that cannot be changed now, by its heading: a group that is no radio group. */
export const lockedSetting = (name: string) => page.getByRole("group", { name, exact: true });
