// SPDX-License-Identifier: AGPL-3.0-only

// The deletion of a NortFox ID, under Data och integritet, as the specs use
// it (issue #148, R1 to R7; docs/design/screens/profile.md, section 4): the
// section, "Radera NortFox ID" on the page, and its dialog. A person of the
// global setup's is never deleted: what PRIVACY_OPENINGS opens writes
// nothing (openings.ts), and delete.spec.ts has people of its own.

import { expect, type Locator, type Page } from "@playwright/test";
import { passwordOf, type Opening } from "./personal.ts";
import { PROFILE_SECTIONS, meTexts, showsSection } from "./profile.ts";

const { t } = meTexts;

/** The address of Data och integritet. */
export const PRIVACY_PATH = "/me/privacy";

/** "Radera NortFox ID" on the page, which opens the dialog. */
export const deleteOf = (page: Page): Locator => page.getByRole("main").getByRole("button", { name: t("me.privacy.delete"), exact: true });

/** The dialog "Radera NortFox ID", and its own button, which deletes. */
export const deleteDialog = (page: Page): Locator => page.getByRole("dialog", { name: t("me.privacy.delete"), exact: true });
export const confirmOf = (page: Page): Locator => deleteDialog(page).getByRole("button", { name: t("me.privacy.delete"), exact: true });

/** Waits until Data och integritet shows, with the deletion. */
export async function showsPrivacy(page: Page): Promise<void> {
  const privacy = PROFILE_SECTIONS.find(({ path }) => path === PRIVACY_PATH);
  if (privacy === undefined) {
    throw new Error("Hantera NortFox ID has no Data och integritet.");
  }
  await showsSection(page, privacy);
  await expect(deleteOf(page)).toBeVisible();
}

/** Opens Data och integritet by its address, and waits for the deletion. */
export async function openPrivacy(page: Page): Promise<void> {
  await page.goto(PRIVACY_PATH);
  await showsPrivacy(page);
}

/** Opens the dialog with the button on the page: the focus is in "Lösenord". */
export async function askToDelete(page: Page): Promise<void> {
  await deleteOf(page).click();
  await expect(passwordOf(page)).toBeFocused();
}

/** Gives the open dialog a password, and presses its button. */
export async function deleteWith(page: Page, password: string): Promise<void> {
  await passwordOf(page).fill(password);
  await confirmOf(page).click();
}

/** The dialog as it opens, and with no password. */
export const PRIVACY_OPENINGS: readonly Opening[] = [
  { what: "the dialog Radera NortFox ID", path: PRIVACY_PATH, open: askToDelete, dialog: deleteDialog },
  {
    what: "the dialog Radera NortFox ID with no password",
    path: PRIVACY_PATH,
    open: async (page) => {
      await askToDelete(page);
      await deleteWith(page, "");
      await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-missing"));
    },
    dialog: deleteDialog,
  },
];
