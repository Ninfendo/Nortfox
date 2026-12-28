// SPDX-License-Identifier: AGPL-3.0-only

// Säkerhet of Hantera NortFox ID as the specs use it (issue #148, S1, S2 and
// their half of V1, and its halves of X5 to X8; docs/design/screens/
// profile.md, section 2): its cards, their fields and buttons, and a second
// browser that the person is signed in to, which a change of either card
// signs out. A person of the global setup's is never changed here
// (personal.ts): what SECURITY_OPENINGS opens writes nothing.

import type { Me } from "@nortfox/client";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { bringDevice, signInHere } from "./pages.ts";
import type { Someone } from "./people.ts";
import { passwordOf, verification, verifyWith, type Opening } from "./personal.ts";
import { PROFILE_SECTIONS, meTexts, showsSection } from "./profile.ts";

const { t } = meTexts;

/** Säkerhet's address. */
const PATH = "/me/security";

/** Waits until Säkerhet shows, with its cards. */
export async function showsSecurity(page: Page): Promise<void> {
  const security = PROFILE_SECTIONS.find(({ path }) => path === PATH);
  if (security === undefined) {
    throw new Error("Hantera NortFox ID has no Säkerhet.");
  }
  await showsSection(page, security);
}

/** Opens Säkerhet by its address, and waits for its cards. */
export async function openSecurity(page: Page): Promise<void> {
  await page.goto(PATH);
  await showsSecurity(page);
}

/** A card of Säkerhet, by its heading. */
const cardOf = (page: Page, title: string): Locator => page.getByRole("main").getByRole("region", { name: title, exact: true });

const passwordCard = (page: Page): Locator => cardOf(page, t("me.security.password"));

/** "Nuvarande lösenord" and "Nytt lösenord" of the card "Byt lösenord", and its button. */
export const oldPasswordOf = (page: Page): Locator => passwordCard(page).getByLabel(t("me.security.old-password"), { exact: true });
export const newPasswordOf = (page: Page): Locator => passwordCard(page).getByLabel(t("reset.new-password"), { exact: true });
export const changePasswordOf = (page: Page): Locator => passwordCard(page).getByRole("button", { name: t("me.security.password"), exact: true });

/** Gives the card the two passwords, and sends them. */
export async function changePassword(page: Page, oldPassword: string, newPassword: string): Promise<void> {
  await oldPasswordOf(page).fill(oldPassword);
  await newPasswordOf(page).fill(newPassword);
  await changePasswordOf(page).click();
}

const twoStepCard = (page: Page): Locator => cardOf(page, t("me.security.two-step-title"));

/** The words of each choice of "Tvåstegsverifiering". */
const CHOICES = { new_device_90_days: t("me.security.two-step.new_device_90_days"), every_login: t("me.security.two-step.every_login") } as const satisfies Record<NonNullable<Me["twoStep"]>, string>;

/** A choice of the card "Tvåstegsverifiering", and its "Spara". */
export const choiceOf = (page: Page, choice: keyof typeof CHOICES): Locator => twoStepCard(page).getByRole("radio", { name: CHOICES[choice], exact: true });
export const saveChoiceOf = (page: Page): Locator => twoStepCard(page).getByRole("button", { name: t("me.personal.save"), exact: true });

/**
 * Signs the person in to a second browser as well, with the device cookie
 * of the first, so it takes no code: ends on the company picker's page.
 * Playwright gives a context of the spec's own the config's options, such as
 * the install's origin. The fixture watches the first browser alone.
 */
export async function signInElsewhere(browser: Browser, someone: Someone): Promise<Page> {
  const elsewhere = await (await browser.newContext()).newPage();
  await bringDevice(elsewhere, someone);
  await elsewhere.goto("/login");
  await signInHere(elsewhere, someone, () => showsPicker(elsewhere));
  return elsewhere;
}

/** Waits until the company picker's page shows. */
export async function showsPicker(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: t("companies.title"), exact: true })).toBeVisible();
}

/** The second browser still has its session: a new load shows the company picker's page. */
export async function stillSignedIn(elsewhere: Page): Promise<void> {
  await elsewhere.reload();
  await showsPicker(elsewhere);
}

/** The second browser has lost its session: a new load shows the login page. */
export async function signedOut(elsewhere: Page): Promise<void> {
  await elsewhere.reload();
  await expect(elsewhere.getByRole("button", { name: t("login.submit"), exact: true })).toBeVisible();
  await expect(elsewhere).toHaveURL((url) => url.pathname === "/login");
}

/** "Byt lösenord" with both fields empty, and the verification dialog of "Tvåstegsverifiering" with no password. */
export const SECURITY_OPENINGS: readonly Opening[] = [
  {
    what: "Byt lösenord with nothing in its fields",
    path: PATH,
    open: async (page) => {
      await changePasswordOf(page).click();
      await expect(oldPasswordOf(page)).toHaveAccessibleDescription(t("me.security.old-password-missing"));
      await expect(newPasswordOf(page)).toHaveAccessibleDescription(t("reset.password-missing"));
    },
  },
  {
    what: "the verification dialog of Tvåstegsverifiering",
    path: PATH,
    open: async (page) => {
      await choiceOf(page, "every_login").click();
      await saveChoiceOf(page).click();
      await verifyWith(page, "");
      await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-missing"));
    },
    dialog: verification,
  },
];
