// SPDX-License-Identifier: AGPL-3.0-only

// Säkerhet of Hantera NortFox ID as the specs use it (issue #148, S1 to S6
// and their half of V1, and its halves of X5 to X8; docs/design/screens/
// profile.md, section 2): its cards, their fields and buttons, the dialog of
// a new recovery code, and a second browser that the person is signed in to,
// which a change of the first three cards signs out. A person of the global
// setup's is never changed here (personal.ts): what SECURITY_OPENINGS opens
// writes nothing. The new authenticator app's secret and the recovery code
// there are made up, and the page's own calls for them never leave the
// browser (showMadeUpSecret, showMadeUpCode).

import type { Me } from "@nortfox/client";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { bringDevice, signInHere } from "./pages.ts";
import type { Someone } from "./people.ts";
import { passwordOf, verification, verifyWith, type Opening } from "./personal.ts";
import { PROFILE_SECTIONS, meTexts, showsSection } from "./profile.ts";

const { t } = meTexts;

/** Säkerhet's address. */
export const SECURITY_PATH = "/me/security";

/** Waits until Säkerhet shows, with its cards. */
export async function showsSecurity(page: Page): Promise<void> {
  const security = PROFILE_SECTIONS.find(({ path }) => path === SECURITY_PATH);
  if (security === undefined) {
    throw new Error("Hantera NortFox ID has no Säkerhet.");
  }
  await showsSection(page, security);
}

/** Opens Säkerhet by its address, and waits for its cards. */
export async function openSecurity(page: Page): Promise<void> {
  await page.goto(SECURITY_PATH);
  await showsSecurity(page);
}

/** A card of Säkerhet, by its heading. */
export const cardOf = (page: Page, title: string): Locator => page.getByRole("main").getByRole("region", { name: title, exact: true });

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

const appCard = (page: Page): Locator => cardOf(page, t("me.security.app"));

/** The card "Autentiseringsapp": its button, and, in place of it, the new app's secret with its heading, its QR code and its key in groups of four. */
export const changeAppOf = (page: Page): Locator => appCard(page).getByRole("button", { name: t("me.security.app-change"), exact: true });
export const newAppOf = (page: Page): Locator => appCard(page).getByRole("heading", { level: 4, name: t("me.security.app-add"), exact: true });
export const qrCodeOf = (page: Page): Locator => appCard(page).getByRole("img", { name: t("invitation.qr-code"), exact: true });
export const keyOf = (page: Page): Locator => appCard(page).getByText(/^(?:[A-Z2-7]{4} )+[A-Z2-7]{1,4}$/u);
export const copyKeyOf = (page: Page): Locator => appCard(page).getByRole("button", { name: t("me.security.app-copy"), exact: true });

/** The new app's "Kod", with "Bekräfta" and "Avbryt". */
export const appCodeOf = (page: Page): Locator => appCard(page).getByLabel(t("login.code"), { exact: true });
export const confirmAppOf = (page: Page): Locator => appCard(page).getByRole("button", { name: t("me.security.app-confirm"), exact: true });
export const cancelAppOf = (page: Page): Locator => appCard(page).getByRole("button", { name: t("me.verify.cancel"), exact: true });

/** The secret that shows, as an app keeps it: the key without its spaces. */
export async function shownSecret(page: Page): Promise<string> {
  return (await keyOf(page).innerText()).replaceAll(" ", "");
}

/** Everything of the card's secret view is gone, and "Byt autentiseringsapp" stands there again. */
export async function showsNoSecret(page: Page): Promise<void> {
  await expect(changeAppOf(page)).toBeVisible();
  await expect(newAppOf(page)).toHaveCount(0);
  await expect(qrCodeOf(page)).toHaveCount(0);
  await expect(keyOf(page)).toHaveCount(0);
}

const codeCard = (page: Page): Locator => cardOf(page, t("me.security.recovery"));

/** The card "Återställning": its button, and why a NortFox ID with a personnummer has none. */
export const makeCodeOf = (page: Page): Locator => codeCard(page).getByRole("button", { name: t("me.security.recovery-new"), exact: true });
export const lockedCodeOf = (page: Page): Locator => codeCard(page).getByText(t("me.security.recovery-locked"), { exact: true });

/** The dialog that shows a new recovery code, with its heading and the code, "Kopiera" and "Ladda ner kodfil", the box, and "Tillbaka" and "Fortsätt". */
export const codeDialog = (page: Page): Locator => page.getByRole("dialog", { name: t("recovery.code"), exact: true });
const codeHeadingOf = (page: Page): Locator => codeDialog(page).getByRole("heading", { level: 2, name: t("recovery.code"), exact: true });
export const codeOf = (page: Page): Locator => codeDialog(page).getByText(/^(?:[A-Z2-7]{4}-){6}[A-Z2-7]{2}$/u);
export const copyCodeOf = (page: Page): Locator => codeDialog(page).getByRole("button", { name: t("me.security.recovery-copy"), exact: true });
export const codeFileOf = (page: Page): Locator => codeDialog(page).getByRole("button", { name: t("me.security.recovery-file"), exact: true });
export const savedOf = (page: Page): Locator => codeDialog(page).getByRole("checkbox", { name: t("me.security.recovery-saved"), exact: true });
export const backOf = (page: Page): Locator => codeDialog(page).getByRole("button", { name: t("recovery.back"), exact: true });
export const continueOf = (page: Page): Locator => codeDialog(page).getByRole("button", { name: t("recovery.continue"), exact: true });

/** Asks for a new recovery code with the password, and gives it as its dialog shows it, with the focus on the heading. */
export async function makeCode(page: Page, password: string): Promise<string> {
  await makeCodeOf(page).click();
  await verifyWith(page, password);
  await expect(codeHeadingOf(page)).toBeFocused();
  await expect(verification(page)).toHaveCount(0);
  return codeOf(page).innerText();
}

/** No recovery code shows, and "Skapa en ny återställningskod" stands there. */
export async function showsNoCode(page: Page): Promise<void> {
  await expect(codeDialog(page)).toHaveCount(0);
  await expect(makeCodeOf(page)).toBeVisible();
}

/** A password that is nobody's, for the calls that a spec answers itself. */
const NOBODYS = "a made-up password of nobody's";

/** While `shows` runs, the spec answers the page's own call to `path` with `secret`: the server hears nothing of it, so what the person has there stays as it is. */
async function answersItself(page: Page, path: string, secret: object, shows: () => Promise<unknown>): Promise<void> {
  const isCall = ({ pathname }: URL) => pathname === path;
  await page.route(isCall, (route) => route.fulfill({ status: 201, json: secret }));
  await shows();
  await page.unroute(isCall);
}

/** Opens the new app's secret, one of nobody's. The focus is on its heading. */
export async function showMadeUpSecret(page: Page): Promise<void> {
  await answersItself(page, "/v1/me/totp", { otpauthUri: "otpauth://totp/NortFox:elsa.lind%40example.org?secret=MADEUPKEYMADEUPKEYMADEUPKEYMADEU&issuer=NortFox" }, async () => {
    await changeAppOf(page).click();
    await verifyWith(page, NOBODYS);
    await expect(newAppOf(page)).toBeFocused();
  });
}

/** Opens the dialog of a new recovery code, one of nobody's. The focus is on its heading. */
export const showMadeUpCode = (page: Page): Promise<void> => answersItself(page, "/v1/me/recovery-code", { code: "MADE-UPCO-DEOF-ELSA-MADE-UPCO-DE" }, () => makeCode(page, NOBODYS));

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

/** "Byt lösenord" with both fields empty, the verification dialog of "Tvåstegsverifiering" with no password, the new authenticator app's secret with no code, and the new recovery code with its box clear. */
export const SECURITY_OPENINGS: readonly Opening[] = [
  {
    what: "Byt lösenord with nothing in its fields",
    path: SECURITY_PATH,
    open: async (page) => {
      await changePasswordOf(page).click();
      await expect(oldPasswordOf(page)).toHaveAccessibleDescription(t("me.security.old-password-missing"));
      await expect(newPasswordOf(page)).toHaveAccessibleDescription(t("reset.password-missing"));
    },
  },
  {
    what: "the verification dialog of Tvåstegsverifiering",
    path: SECURITY_PATH,
    open: async (page) => {
      await choiceOf(page, "every_login").click();
      await saveChoiceOf(page).click();
      await verifyWith(page, "");
      await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-missing"));
    },
    dialog: verification,
  },
  {
    what: "the new authenticator app's secret",
    path: SECURITY_PATH,
    open: async (page) => {
      await showMadeUpSecret(page);
      await expect(verification(page)).toHaveCount(0);
      await confirmAppOf(page).click();
      await expect(appCodeOf(page)).toHaveAccessibleDescription(t("recovery.email-code-missing"));
    },
  },
  {
    what: "the new recovery code",
    path: SECURITY_PATH,
    open: async (page) => {
      await showMadeUpCode(page);
      await continueOf(page).click();
      await expect(savedOf(page)).toHaveAccessibleDescription(t("me.security.recovery-not-saved"));
    },
    dialog: codeDialog,
  },
];
