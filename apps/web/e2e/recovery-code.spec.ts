// SPDX-License-Identifier: AGPL-3.0-only

// "Återställning" of Säkerhet through Caddy (issue #148, S4 and S6, and its
// halves of S5, V1 and O4; docs/design/screens/profile.md, section 2). After
// the password a dialog shows the new recovery code once, with its words, its
// two buttons and the box that must be ticked before anything closes it. The
// browser's Back takes it all the same, and the section that shows then says
// that the old code is dead. The code, read from the file that the page makes, then works on the recovery
// screen in a browser that is signed out, and the one before it does not. A
// NortFox ID with a personnummer has the card with its reason alone. Each
// test has a person of its own, at example.org, who gives a wrong password
// or code fewer than five times. The texts come from the catalogues.

import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { FOR_THE_CODE_CARD } from "./support/numbers.ts";
import { roomFor } from "./support/pace.ts";
import { expectNoAxeViolations } from "./support/pages.ts";
import { MOBILE, WRONG_PASSWORD, clientOf, key, passwordOf, refusesWrongPassword, signInNewPerson, statusOf, verifyWith, writesOf } from "./support/personal.ts";
import { meTexts, sectionSelect, sideMenu } from "./support/profile.ts";
import {
  backOf,
  codeDialog,
  codeFileOf,
  codeOf,
  continueOf,
  copyCodeOf,
  lockedCodeOf,
  makeCode,
  makeCodeOf,
  openSecurity,
  savedOf,
  showsNoCode,
  showsSecurity,
} from "./support/security.ts";
import { sidewaysScrollers } from "./support/sideways.ts";
import { keptBy } from "./support/traces.ts";

const { t } = meTexts;

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("the code shows once after the password, with its words, its buttons and its box; Kopiera gives it, the page keeps it nowhere, and neither a new load nor another section shows it again (S4)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Signe Ro", "signe.ro");
  await openSecurity(page);
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/me/recovery-code");
  const code = await makeCode(page, someone.password);
  expect(await (await answered).json()).toEqual({ code });

  const dialog = codeDialog(page);
  for (const words of ["me.security.recovery-once", "me.security.recovery-important", "me.security.recovery-tip"] as const) {
    await expect(dialog.getByText(t(words), { exact: true })).toBeVisible();
  }
  await expect(dialog.getByRole("button")).toHaveText([t("invitation.copy"), t("me.security.recovery-file"), t("recovery.back"), t("recovery.continue")]);
  await expect(savedOf(page)).not.toBeChecked();
  await copyCodeOf(page).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(code);

  const kept = await keptBy(page);
  expect(kept.text).not.toContain(code);
  expect(kept.text).not.toContain(code.replaceAll("-", ""));
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);

  await page.reload();
  await showsSecurity(page);
  await showsNoCode(page);

  await makeCode(page, someone.password);
  await savedOf(page).click();
  await continueOf(page).click();
  await showsNoCode(page);
  await expect(makeCodeOf(page)).toBeFocused();
  await sideMenu(page).getByRole("link", { name: t("me.sections.about"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.about"), exact: true })).toBeFocused();
  await page.goBack();
  await showsSecurity(page);
  await showsNoCode(page);
});

test("nothing closes the dialog before the box is ticked, and it has no close button; after it both Tillbaka and Fortsätt do (S4)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Truls Ro", "truls.ro");
  await openSecurity(page);
  for (const close of [backOf, continueOf]) {
    const code = await makeCode(page, someone.password);
    await expect(codeDialog(page).getByRole("button", { name: t("dialog.close"), exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // Beside the dialog.
    await page.mouse.click(5, 5);
    await close(page).click();
    await expect(savedOf(page)).toHaveAccessibleDescription(t("me.security.recovery-not-saved"));
    await expect(savedOf(page)).toBeFocused();
    await expect(codeOf(page)).toHaveText(code);
    await savedOf(page).click();
    await close(page).click();
    await showsNoCode(page);
    await expect(makeCodeOf(page)).toBeFocused();
  }
});

test("the browser's Back takes the dialog with its box clear, and the section that shows then says that the old code no longer works; Forward does not bring the code back (S4)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Ulla Ro", "ulla.ro");
  await openSecurity(page);
  await sideMenu(page).getByRole("link", { name: t("me.sections.about"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.about"), exact: true })).toBeFocused();
  await sideMenu(page).getByRole("link", { name: t("me.sections.security"), exact: true }).click();
  await showsSecurity(page);
  const code = await makeCode(page, someone.password);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.about"), exact: true })).toBeVisible();
  await expect(codeDialog(page)).toHaveCount(0);
  await expect(statusOf(page, t("me.security.recovery-unsaved"))).toBeInViewport({ ratio: 1 });
  await page.goForward();
  await showsSecurity(page);
  await showsNoCode(page);
  // The card says it from then on, until another code shows.
  await expect(statusOf(page, t("me.security.recovery-unsaved"))).toBeVisible();
  expect(await page.content()).not.toContain(code);
});

/** The recovery screen's answer to the person's address, a recovery code and a new mobile number, as its page shows it. */
async function recovers(page: Page, email: string, code: string): Promise<void> {
  await page.goto("/login/recovery");
  await page.getByLabel(t("recovery.email"), { exact: true }).fill(email);
  await page.getByLabel(t("recovery.code"), { exact: true }).fill(code);
  await page.getByLabel(t("recovery.new-mobile"), { exact: true }).fill(MOBILE);
  await roomFor(1);
  await page.getByRole("button", { name: t("recovery.continue"), exact: true }).click();
}

test("the code works on the recovery screen, as its file holds it, in a browser that is signed out; the file holds the code and what it is, and nothing of whose, and the code before it works no more (S4, S5)", async ({ page, browser }) => {
  const someone = await signInNewPerson(page, "Vera Ro", "vera.ro");
  const client = await clientOf(page);
  await openSecurity(page);
  const first = await makeCode(page, someone.password);
  await savedOf(page).click();
  await continueOf(page).click();
  await showsNoCode(page);

  const code = await makeCode(page, someone.password);
  expect(code).not.toBe(first);
  const downloaded = page.waitForEvent("download");
  await codeFileOf(page).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("nortfox-aterstallningskod.txt");
  expect(new URL(file.url()).protocol).toBe("blob:");
  const text = await readFile(await file.path(), "utf8");
  expect(text).toBe(`${t("me.security.recovery-file-says")}\n${code}\n`);
  await savedOf(page).click();
  await continueOf(page).click();
  await showsNoCode(page);

  expect((await client.getMe()).mobile).toBeUndefined();
  const signedOut = await (await browser.newContext()).newPage();
  await recovers(signedOut, someone.email, first);
  await expect(signedOut.getByRole("alert").getByText(t("recovery.failed"), { exact: true })).toBeVisible();
  expect((await client.getMe()).mobile).toBeUndefined();
  await recovers(signedOut, someone.email, text.split("\n")[1] ?? "");
  await expect(signedOut.getByText(t("recovery.mobile-done"), { exact: true })).toBeVisible();
  await expect(signedOut).toHaveURL((url) => url.pathname === "/login");
  await signedOut.context().close();
  expect((await client.getMe()).mobile).toBe(MOBILE);
});

test("with a personnummer, Återställning is read-only, with its reason (S6)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Nils Ro", "nils.ro");
  await openSecurity(page);
  await expect(makeCodeOf(page)).toBeVisible();
  // As another browser of the person's adds it, which needs no BankID.
  await (await clientOf(page)).addPersonalIdentityNumber({ personalIdentityNumber: FOR_THE_CODE_CARD, password: someone.password }, key());
  await page.reload();
  await showsSecurity(page);
  await expect(lockedCodeOf(page)).toBeVisible();
  await expect(makeCodeOf(page)).toHaveCount(0);
  expect(await page.content()).not.toContain(FOR_THE_CODE_CARD);
  await page.setViewportSize({ width: 320, height: 800 });
  // The page puts "Avsnitt" in place of the side menu only once it has heard of the new width.
  await expect(sectionSelect(page)).toBeVisible();
  expect(await sidewaysScrollers(page)).toEqual([]);
  await expectNoAxeViolations(page);
});

test("the new code asks for the password before its write; a wrong one shows on its field and makes no code (V1)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Tilde Ro", "tilde.ro");
  const client = await clientOf(page);
  await openSecurity(page);
  const writes = writesOf(page);
  await makeCodeOf(page).click();
  await expect(passwordOf(page)).toBeFocused();
  expect(writes).toEqual([]);
  await refusesWrongPassword(page, client);
  await expect(codeDialog(page)).toHaveCount(0);
  await verifyWith(page, someone.password);
  await expect(codeOf(page)).toBeVisible();
  expect(writes).toEqual([WRONG_PASSWORD, someone.password].map((password) => ({ call: "POST /v1/me/recovery-code", body: { verification: { password } } })));
});
