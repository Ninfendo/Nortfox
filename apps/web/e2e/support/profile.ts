// SPDX-License-Identifier: AGPL-3.0-only

// Hantera NortFox ID, the pages of /me, as the specs that every page passes
// through use it (docs/design/screens/profile.md; issue #148): the layout's,
// the keyboard's, axe's and the requests' spec. Its texts, the first file's
// and the pages' own (@nortfox/i18n/me); the addresses of its sections; and
// a section once it shows with what it reads. The list stands here as
// literals, not from the app's own list, and profile.spec.ts writes the
// issue's list once more by itself, so a section that falls out of the app
// fails a spec.

import { sv, translator } from "@nortfox/i18n";
import { withMeTexts } from "@nortfox/i18n/me";
import { expect, type Page } from "@playwright/test";

/** The Swedish texts of the pages of /me. */
export const meTexts = withMeTexts(translator("sv", sv));

const { t } = meTexts;

/** A section: its address, its name in the side menu, its heading, a text that it shows once it has read what it shows, its Tab stops in the order of the page, as it opens and as keyboard.spec.ts names them, and the words of its link to the operator's site, if it has one, and its Tab stops after that link. */
export interface ProfileSection {
  readonly path: string;
  readonly name: string;
  readonly heading: string;
  readonly read: string;
  readonly stops?: readonly string[];
  readonly link?: string;
  readonly after?: readonly string[];
}

/** The Tab stops of Personuppgifter in Swedish: "Ändra" of each row that can be changed, by its whole name, and Språk's Select, which shows its value. */
const PERSONAL = [...[t("me.personal.name"), t("me.personal.email"), t("me.personal.mobile")].map((row) => t("me.personal.change-row", { row: row.toLowerCase() })), t("language.sv")].map((name) => `button ${name}`);

/** Those of Säkerhet: the two passwords, each with its toggle, and "Byt lösenord"; then the choice of the owner, who has never changed it, as one stop, and "Spara", which keeps its place while it is unavailable; and then "Byt autentiseringsapp" and "Skapa en ny återställningskod". */
const SECURITY = [
  `input ${t("me.security.old-password")}`,
  `button ${t("login.show-password")}`,
  `input ${t("reset.new-password")}`,
  `button ${t("login.show-password")}`,
  `button ${t("me.security.password")}`,
  `span ${t("me.security.two-step-legend")}${t("me.security.two-step.new_device_90_days").slice(0, 40)}`,
  `button ${t("me.personal.save")}`,
  `button ${t("me.security.app-change")}`,
  `button ${t("me.security.recovery-new")}`,
];

/** The sections, in the side menu's order. The compose test sets both addresses of the operator, so Avtal och villkor is there, and Data och integritet has its notice above the deletion (issue #245). */
export const PROFILE_SECTIONS: readonly ProfileSection[] = [
  { path: "/me", name: t("me.sections.personal"), heading: t("me.personal.title"), read: t("me.personal.settings"), stops: PERSONAL },
  { path: "/me/security", name: t("me.sections.security"), heading: t("me.sections.security"), read: t("me.security.two-step-ends"), stops: SECURITY },
  { path: "/me/activity", name: t("me.sections.activity"), heading: t("me.sections.activity"), read: t("me.activity.sign-in.succeeded") },
  { path: "/me/privacy", name: t("me.sections.privacy"), heading: t("me.sections.privacy"), read: t("me.privacy.intro"), link: t("me.privacy.read"), after: [`button ${t("me.privacy.delete")}`] },
  { path: "/me/terms", name: t("me.sections.terms"), heading: t("me.sections.terms"), read: t("me.terms.intro"), link: t("me.terms.read") },
  { path: "/me/about", name: t("me.sections.about"), heading: t("me.sections.about"), read: t("me.about.yours") },
];

/** The side menu, or the Select in its place. */
export const sideMenu = (page: Page) => page.getByRole("navigation", { name: t("me.page.section") });

/** "Avsnitt", the side menu under 768 px. */
export const sectionSelect = (page: Page) => page.getByRole("combobox", { name: t("me.page.section") });

/** Waits until the side menu has every section: Avtal och villkor comes with an answer of the server (issue #245), later than the rest of the page. */
export async function wholeSideMenu(page: Page): Promise<void> {
  await expect(sideMenu(page).getByRole("link")).toHaveText(PROFILE_SECTIONS.map(({ name }) => name));
}

/** Waits until the section shows, with what it reads from the server. */
export async function showsSection(page: Page, { path, heading, read }: ProfileSection): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(page.getByRole("heading", { level: 2, name: heading, exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText(read, { exact: true }).first()).toBeVisible();
}
