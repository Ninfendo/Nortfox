// SPDX-License-Identifier: AGPL-3.0-only

// Personlig e-post of Personuppgifter through Caddy and the mail sink (issue
// #148, U3 and its half of V1; docs/design/screens/profile.md, section 1).
// The password alone lets the change begin: a wrong one shows on
// "Lösenord", and nothing begins. Six digits then go to the new address, and
// the person signs in with the old one until they are right, and with the
// new one alone after. A new load shows the waiting address and its code
// step again, which scroll nothing sideways at 320 px, and where axe finds
// nothing. The page has the new address at once, on the company picker's
// page too: the user menu shows no address (D54). Each test has a person of
// its own, at example.org. The texts come from the catalogues.

import { ApiError } from "@nortfox/client";
import { formatInstant } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { newAddress } from "./support/invite.ts";
import { roomFor } from "./support/pace.ts";
import { expectNoAxeViolations } from "./support/pages.ts";
import {
  WRONG_PASSWORD,
  changeOf,
  clientOf,
  fieldOf,
  openPersonal,
  passwordOf,
  refusesWrongPassword,
  rowOf,
  saveOf,
  showsPersonal,
  signInNewPerson,
  statusOf,
  valueOf,
  verification,
  verifyWith,
  writesOf,
} from "./support/personal.ts";
import { meTexts, sectionSelect } from "./support/profile.ts";
import { sidewaysScrollers } from "./support/sideways.ts";
import { Jar, mailedCode } from "./support/stack.ts";

const { t } = meTexts;

const EMAIL = t("me.personal.email");

/** Types the new address in the row, and saves: the verification dialog asks for the password. */
async function changeTo(page: Page, address: string): Promise<void> {
  await changeOf(page, EMAIL).click();
  await fieldOf(page, EMAIL, EMAIL).fill(address);
  await saveOf(page, EMAIL).click();
  await expect(passwordOf(page)).toBeFocused();
}

/** The code step's "Verifieringskod". */
const codeOf = (page: Page) => fieldOf(page, EMAIL, t("recovery.email-code"));

/** Sends a code from the code step. */
async function sendCode(page: Page, code: string): Promise<void> {
  await codeOf(page).fill(code);
  await rowOf(page, EMAIL).getByRole("button", { name: t("recovery.verify"), exact: true }).click();
}

/** Whether the password step of a sign-in takes this address with the person's password. */
async function signsInWith(identifier: string, password: string): Promise<boolean> {
  await roomFor(1);
  try {
    await new Jar().client().loginWithPassword({ identifier, password });
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.problem?.code === "sign-in-failed") {
      return false;
    }
    throw error;
  }
}

test("the new address holds only with the mailed code, and the old one before it; a wrong password begins no change (U3, V1)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Stina Vik", "stina.vik");
  const client = await clientOf(page);
  const address = newAddress("stina.ny");
  await openPersonal(page);
  await expect(valueOf(page, EMAIL)).toHaveText(someone.email);
  const writes = writesOf(page);
  await changeTo(page, address);
  expect(writes).toEqual([]);
  await refusesWrongPassword(page, client);
  await verifyWith(page, someone.password);
  await expect(verification(page)).toHaveCount(0);
  await expect(rowOf(page, EMAIL).getByText(t("me.personal.email-sent", { address }), { exact: true })).toBeVisible();
  await expect(codeOf(page)).toBeFocused();

  // The old address holds while the change waits, to sign in with too.
  const waiting = await client.getMe();
  expect([waiting.user.email, waiting.emailChange?.email]).toEqual([someone.email, address]);
  expect(await signsInWith(address, someone.password)).toBe(false);
  expect(await signsInWith(someone.email, someone.password)).toBe(true);

  // A code that is not the mailed one, and then the mailed one.
  const code = await mailedCode(address);
  const another = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  await sendCode(page, another);
  await expect(codeOf(page)).toHaveAccessibleDescription(t("recovery.email-code-wrong"));
  expect((await client.getMe()).user.email).toBe(someone.email);
  await sendCode(page, code);
  await expect(statusOf(page, t("me.notice.email"))).toBeVisible();
  await expect(codeOf(page)).toHaveCount(0);
  await expect(valueOf(page, EMAIL)).toHaveText(address);
  await expect(changeOf(page, EMAIL)).toBeFocused();
  const made = await client.getMe();
  expect([made.user.email, made.emailChange]).toEqual([address, undefined]);
  expect(await signsInWith(address, someone.password)).toBe(true);
  expect(await signsInWith(someone.email, someone.password)).toBe(false);

  expect(writes).toEqual([
    ...[WRONG_PASSWORD, someone.password].map((password) => ({ call: "PATCH /v1/me", body: { email: address, verification: { password } } })),
    ...[another, code].map((sent) => ({ call: "POST /v1/me/email/confirm", body: { code: sent } })),
  ]);
});

test("after a reload the waiting address and its code step show, and after the code the page has the new address at once (U3)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Ture Ek", "ture.ek");
  const address = newAddress("ture.ny");
  await openPersonal(page);
  await changeTo(page, address);
  await verifyWith(page, someone.password);
  await expect(codeOf(page)).toBeVisible();

  await page.reload();
  await showsPersonal(page);
  const { emailChange } = await (await clientOf(page)).getMe();
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const time = formatInstant(String(emailChange?.expiresAt), zone);
  await expect(rowOf(page, EMAIL).getByText(t("me.personal.email-waits", { address, time }), { exact: true })).toBeVisible();
  await expect(codeOf(page)).toHaveValue("");
  await expect(changeOf(page, EMAIL)).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 800 });
  // The page puts "Avsnitt" in place of the side menu only once it has heard of the new width.
  await expect(sectionSelect(page)).toBeVisible();
  expect(await sidewaysScrollers(page)).toEqual([]);
  await expectNoAxeViolations(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await sendCode(page, await mailedCode(address));
  await expect(valueOf(page, EMAIL)).toHaveText(address);
  await page.getByRole("link", { name: t("me.page.back-to-picker"), exact: true }).click();
  await expect(page.getByText(`${someone.name}, ${address}`, { exact: true })).toBeVisible();
  await expect(page.getByText(someone.email)).toHaveCount(0);
  expect(loads).toBe(0);
});
