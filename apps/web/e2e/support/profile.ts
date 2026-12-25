// SPDX-License-Identifier: AGPL-3.0-only

// Hantera NortFox ID, the pages of /me, as the specs that every page passes
// through use it (docs/design/screens/profile.md; issue #148): the layout's,
// the keyboard's, axe's and the requests' spec. Its texts, the first file's
// and the pages' own (@nortfox/i18n/me); the addresses of its sections; and
// a section once it shows with what it reads. The list stands here as
// literals, not from the app's own list, and profile.spec.ts writes the
// issue's list once more by itself, so a section that falls out of the app
// fails a spec. A part of slice 2g that builds a section adds its line.

import { sv, translator } from "@nortfox/i18n";
import { withMeTexts } from "@nortfox/i18n/me";
import { expect, type Page } from "@playwright/test";

/** The Swedish texts of the pages of /me. */
export const meTexts = withMeTexts(translator("sv", sv));

const { t } = meTexts;

/** A section: its address, its name in the side menu, its heading, and a text that it shows once it has read what it shows. */
export interface ProfileSection {
  readonly path: string;
  readonly name: string;
  readonly heading: string;
  readonly read: string;
}

/** The sections that are built, in the side menu's order. */
export const PROFILE_SECTIONS: readonly ProfileSection[] = [
  { path: "/me", name: t("me.sections.personal"), heading: t("me.personal.title"), read: t("me.personal.settings") },
  { path: "/me/activity", name: t("me.sections.activity"), heading: t("me.sections.activity"), read: t("me.activity.sign-in.succeeded") },
  { path: "/me/about", name: t("me.sections.about"), heading: t("me.sections.about"), read: t("me.about.yours") },
];

/** The side menu, or the Select in its place. */
export const sideMenu = (page: Page) => page.getByRole("navigation", { name: t("me.page.section") });

/** "Avsnitt", the side menu under 768 px. */
export const sectionSelect = (page: Page) => page.getByRole("combobox", { name: t("me.page.section") });

/** Waits until the section shows, with what it reads from the server. */
export async function showsSection(page: Page, { path, heading, read }: ProfileSection): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(page.getByRole("heading", { level: 2, name: heading, exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText(read, { exact: true }).first()).toBeVisible();
}
