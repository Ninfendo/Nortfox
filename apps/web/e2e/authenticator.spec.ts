// SPDX-License-Identifier: AGPL-3.0-only

// "Autentiseringsapp" of Säkerhet through Caddy (issue #148, S3 and its half
// of V1; docs/design/screens/profile.md, section 2). The new app's secret
// shows once, after the password, as a QR code that the page draws and as
// text in groups of four. A code that is computed from what the page shows
// confirms it: the person's other sessions end, a sign-in in a browser with
// no device cookie takes the new app's code, and the old app's is refused.
// A person who leaves before the code signs in with the old app still. Each
// test has a person of its own, at example.org, who gives a wrong password
// or code fewer than five times. The texts come from the catalogues.

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { roomFor } from "./support/pace.ts";
import { signInHere } from "./support/pages.ts";
import { freshCode, type Someone } from "./support/people.ts";
import { WRONG_PASSWORD, clientOf, passwordOf, refusesWrongPassword, signInNewPerson, statusOf, verification, verifyWith, writesOf } from "./support/personal.ts";
import { meTexts, sideMenu } from "./support/profile.ts";
import {
  appCodeOf,
  cancelAppOf,
  changeAppOf,
  confirmAppOf,
  copyKeyOf,
  keyOf,
  newAppOf,
  openSecurity,
  qrCodeOf,
  shownSecret,
  showsNoSecret,
  showsPicker,
  showsSecurity,
  signInElsewhere,
  signedOut,
  stillSignedIn,
} from "./support/security.ts";

const { t } = meTexts;

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

/** Asks for a new secret with the person's password, and waits until it shows. */
async function startAgain(page: Page, someone: Someone): Promise<void> {
  await changeAppOf(page).click();
  await verifyWith(page, someone.password);
  await expect(newAppOf(page)).toBeFocused();
  await expect(verification(page)).toHaveCount(0);
}

/** The login page's code step for the person in a new browser, which has no device cookie, so it asks for a code. */
async function atCodeStep(browser: Browser, someone: Someone): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel(t("login.identifier")).fill(someone.email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(someone.password);
  await roomFor(1);
  await page.getByRole("button", { name: t("login.submit") }).click();
  await expect(page.getByLabel(t("login.code"), { exact: true })).toBeVisible();
  return page;
}

/** Gives the code step a code, and the status that the server answers it with. */
async function giveCode(page: Page, code: string): Promise<number> {
  await roomFor(1);
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/auth/totp");
  await page.getByLabel(t("login.code"), { exact: true }).fill(code);
  await page.getByRole("button", { name: t("login.submit") }).click();
  return (await answered).status();
}

test("the new app's secret shows in the card after the password: a QR code as one SVG path, no img of a data: or blob: address, and the key in groups of four, which Kopiera gives without its spaces (S3)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Signe Alm", "signe.alm");
  await openSecurity(page);
  await showsNoSecret(page);
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/me/totp");
  await startAgain(page, someone);
  const { otpauthUri } = (await (await answered).json()) as { readonly otpauthUri: string };
  const secret = new URL(otpauthUri).searchParams.get("secret");

  await expect(qrCodeOf(page).locator("path")).toHaveCount(1);
  await expect(qrCodeOf(page).locator(":scope > *")).toHaveCount(1);
  await expect(page.locator("img[src^='data:'], img[src^='blob:'], image, use")).toHaveCount(0);
  await expect(keyOf(page)).toBeVisible();
  expect(await shownSecret(page)).toBe(secret);
  await copyKeyOf(page).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(secret);

  // It shows once: a new load has the card as it was.
  await page.reload();
  await showsSecurity(page);
  await showsNoSecret(page);
});

test("a computed code confirms the new app: this page stays signed in, a second context is signed out, and a new sign-in takes the new app's code and refuses the old one's (S3)", async ({ page, browser }) => {
  const someone = await signInNewPerson(page, "Truls Alm", "truls.alm");
  const elsewhere = await signInElsewhere(browser, someone);
  await openSecurity(page);
  await startAgain(page, someone);
  const newApp = { totpSecret: await shownSecret(page), totpStepUsed: 0 };
  expect(newApp.totpSecret).not.toBe(someone.totpSecret);

  // A code of the old app is no code of the new one.
  await appCodeOf(page).fill((await freshCode(someone)).code);
  await confirmAppOf(page).click();
  await expect(appCodeOf(page)).toHaveAccessibleDescription(t("recovery.email-code-wrong"));
  await expect(appCodeOf(page)).toBeFocused();
  await stillSignedIn(elsewhere);

  const confirming = await freshCode(newApp);
  await appCodeOf(page).fill(confirming.code);
  await confirmAppOf(page).click();
  await showsNoSecret(page);
  await expect(changeAppOf(page)).toBeFocused();
  // The card says it under the button, in the window.
  await expect(statusOf(page, t("me.notice.app"))).toBeInViewport({ ratio: 1 });

  // This page's session is as it was, and the other browser's has ended.
  await page.reload();
  await showsSecurity(page);
  await signedOut(elsewhere);
  await elsewhere.context().close();

  // A step that the old app has not used, so its code is refused for the app that it is of.
  const anew = await atCodeStep(browser, someone);
  expect(await giveCode(anew, (await freshCode(someone)).code)).toBe(422);
  await expect(anew.getByLabel(t("login.code"), { exact: true })).toBeVisible();
  expect(await giveCode(anew, (await freshCode({ ...newApp, totpStepUsed: confirming.step })).code)).toBe(204);
  await showsPicker(anew);
  await anew.context().close();
});

test("leaving before the code keeps the old app: with Avbryt, with another section and with another page, none of which shows the secret again (S3)", async ({ page, browser }) => {
  const someone = await signInNewPerson(page, "Vera Alm", "vera.alm");
  await openSecurity(page);

  await startAgain(page, someone);
  const first = await shownSecret(page);
  await appCodeOf(page).fill("123");
  await cancelAppOf(page).click();
  await showsNoSecret(page);
  await expect(changeAppOf(page)).toBeFocused();

  // Starting again gives another secret, and an empty field.
  await startAgain(page, someone);
  expect(await shownSecret(page)).not.toBe(first);
  await expect(appCodeOf(page)).toHaveValue("");
  await sideMenu(page).getByRole("link", { name: t("me.sections.about"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.about"), exact: true })).toBeFocused();
  await expect(newAppOf(page)).toHaveCount(0);
  await page.goBack();
  await showsSecurity(page);
  await showsNoSecret(page);

  // Another page of the browser's, and back.
  await startAgain(page, someone);
  await page.goto("/companies");
  await showsPicker(page);
  await page.goBack();
  await showsSecurity(page);
  await showsNoSecret(page);

  // The old app is the second step of a sign-in still.
  const anew = await (await browser.newContext()).newPage();
  await anew.goto("/login");
  await signInHere(anew, someone, () => showsPicker(anew));
  await anew.context().close();
});

test("the change asks for the password before its write; a wrong one shows on its field, makes no secret and changes nothing (V1)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Nils Alm", "nils.alm");
  const client = await clientOf(page);
  await openSecurity(page);
  const writes = writesOf(page);

  await changeAppOf(page).click();
  await expect(passwordOf(page)).toBeFocused();
  expect(writes).toEqual([]);
  await refusesWrongPassword(page, client);
  await expect(newAppOf(page)).toHaveCount(0);
  await verifyWith(page, someone.password);
  await expect(newAppOf(page)).toBeFocused();
  expect(writes).toEqual([WRONG_PASSWORD, someone.password].map((password) => ({ call: "POST /v1/me/totp", body: { verification: { password } } })));
});
