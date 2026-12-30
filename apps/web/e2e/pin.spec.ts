// SPDX-License-Identifier: AGPL-3.0-only

// "Lägg till personnummer" of Personuppgifter through Caddy (issue #148, U6
// and its half of V1; docs/design/screens/profile.md, section 1). One
// dialog takes the number and the password. A wrong password shows on
// "Lösenord" and adds nothing, and the right one then adds the same number,
// which shows as its date and four dots, locked, with its reason, and with
// no control: the page's HTML never holds the last four digits. axe finds
// nothing on it, and it scrolls nothing sideways, at 320 px. A number
// that another NortFox ID has, and one with a wrong check digit, show their
// texts on the field. The stack has no BankID provider, so the login
// methods alone are answered as of an install that offers BankID
// (offerBankId): every write reaches the server. Each test has a person of
// its own, at example.org, and each number that is added is its spec's own
// (support/numbers.ts). The texts come from the catalogue.

import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { clientOfNew, invite, joinWithNewIdentity, newAddress, ownerClient } from "./support/invite.ts";
import { ADDED, HELD } from "./support/numbers.ts";
import { expectNoAxeViolations } from "./support/pages.ts";
import { world } from "./support/people.ts";
import { WRONG_PASSWORD, addPinOf, addWith, clientOf, key, offerBankId, openPersonal, passwordOf, pinDialog, pinOf, refusesWrongPassword, rowOf, showsPersonal, signInNewPerson, statusOf, valueOf, writesOf } from "./support/personal.ts";
import { meTexts, sectionSelect } from "./support/profile.ts";
import { sidewaysScrollers } from "./support/sideways.ts";

const { t } = meTexts;

const PIN = t("me.personal.pin");
/** The number as the row shows it: its date and four dots, with a hidden text in the place of the last four digits. */
const shown = (number: string) => `${number.slice(0, 8)}•••• ${t("me.personal.pin-hidden")}`;

/** Opens the dialog from its button, and types the number, with no hyphen: the field adds it. */
async function typeNumber(page: Page, number: string): Promise<void> {
  await expect(valueOf(page, PIN)).toContainText(t("me.personal.missing"));
  await expect(valueOf(page, PIN)).toContainText(t("me.personal.pin-recommended"));
  await addPinOf(page).click();
  await expect(pinOf(page)).toBeFocused();
  await pinOf(page).fill(number.replace("-", ""));
  await passwordOf(page).focus();
  await expect(pinOf(page)).toHaveValue(number);
}

/** The HTML of the page without the person's address, whose random part may hold any four digits. */
const htmlWithout = async (page: Page, email: string) => (await page.content()).replaceAll(email, "");

test("a number from the list and the password in one dialog, then its date and four dots, locked with its reason; a wrong password first adds none (U6, V1)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Vera Ek", "vera.ek");
  const client = await clientOf(page);
  await offerBankId(page);
  await openPersonal(page);
  const writes = writesOf(page);
  await typeNumber(page, ADDED);
  expect(writes).toEqual([]);
  await refusesWrongPassword(page, client, addWith);
  await expect(pinOf(page)).toHaveValue(ADDED);
  await addWith(page, someone.password);
  await expect(statusOf(page, t("me.notice.pin"))).toBeVisible();
  await expect(pinDialog(page)).toHaveCount(0);

  const value = valueOf(page, PIN);
  await expect(value).toHaveText(`${shown(ADDED)}${t("me.personal.pin-locked")}${t("me.personal.pin-added")}`);
  await expect(value.locator(":focus")).toHaveText(shown(ADDED));
  await expect(rowOf(page, PIN).locator("button, a, input")).toHaveCount(0);
  expect(await htmlWithout(page, someone.email)).not.toContain(ADDED.slice(-4));
  expect((await client.getMe()).personalIdentityNumber).toBe(ADDED);
  expect(writes).toEqual([WRONG_PASSWORD, someone.password].map((password) => ({ call: "POST /v1/me/personal-identity-number", body: { personalIdentityNumber: ADDED, password } })));

  // On an install without BankID, as the stack is, the number shows, locked, too. What a BankID login asks showed right after adding alone.
  await page.unrouteAll();
  await page.reload();
  await showsPersonal(page);
  await expect(value).toHaveText(`${shown(ADDED)}${t("me.personal.pin-locked")}`);
  await expect(rowOf(page, PIN).locator("button, a, input")).toHaveCount(0);
  expect(await htmlWithout(page, someone.email)).not.toContain(ADDED.slice(-4));
  await page.setViewportSize({ width: 320, height: 800 });
  // The page puts "Avsnitt" in place of the side menu only once it has heard of the new width.
  await expect(sectionSelect(page)).toBeVisible();
  expect(await sidewaysScrollers(page)).toEqual([]);
  await expectNoAxeViolations(page);
});

test("a number that another NortFox ID holds shows its text on the field, and nothing is added (U6)", async ({ page }) => {
  const email = newAddress("holger.vik");
  const holder = await joinWithNewIdentity(await invite(await ownerClient(), world().alfa, "Holger Vik", email), "Holger Vik", email, "ett lösenord i webbsviten");
  await (await clientOfNew(holder)).client.addPersonalIdentityNumber({ personalIdentityNumber: HELD, password: holder.password }, key());
  const someone = await signInNewPerson(page, "Tilde Holm", "tilde.holm");
  await offerBankId(page);
  await openPersonal(page);
  await typeNumber(page, HELD);
  await addWith(page, someone.password);
  await expect(pinOf(page)).toHaveAccessibleDescription(t("me.refusal.personal-identity-number-taken"));
  await expect(pinOf(page)).toBeFocused();
  expect((await (await clientOf(page)).getMe()).personalIdentityNumber).toBeUndefined();
});

test("a wrong check digit shows the bad-format text, and nothing is added (U6)", async ({ page }) => {
  // The first number of the list with its last digit one higher: no person has it.
  const wrong = `${ADDED.slice(0, -1)}${String((Number(ADDED.slice(-1)) + 1) % 10)}`;
  const someone = await signInNewPerson(page, "Malte Strand", "malte.strand");
  await offerBankId(page);
  await openPersonal(page);
  await typeNumber(page, wrong);
  await addWith(page, someone.password);
  await expect(pinOf(page)).toHaveAccessibleDescription(t("me.refusal.personal-identity-number"));
  await expect(pinOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pinDialog(page)).toHaveCount(0);
  await expect(addPinOf(page)).toBeFocused();
  await expect(valueOf(page, PIN)).toContainText(t("me.personal.missing"));
  expect((await (await clientOf(page)).getMe()).personalIdentityNumber).toBeUndefined();
});
