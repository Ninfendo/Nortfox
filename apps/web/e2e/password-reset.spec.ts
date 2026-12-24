// SPDX-License-Identifier: AGPL-3.0-only

// The reset request, the reset page and the recovery screen through Caddy
// (issue #13, W4, and these pages' halves of I35 and I38; plan 2.17). A
// person of the spec's own, whom the owner invites through the client:
// "Glömt ditt lösenord?" on the login page asks for a link, the spec reads
// it from the mail sink, and the reset page sets a new password, which then
// signs in. That a reset forgets every known device is the server's own
// test (apps/server's password-reset.db.test.ts): this browser is known for
// no one, so its sign-in takes a TOTP code either way. The request answers the same for an address that no one has, a made-up token
// gets the reset page's one text, and the recovery screen gives one text
// for a code that does not work. Every request of the pages goes to the
// install's own origin, and each document carries D23's CSP. No page keeps
// its token, its password or its code in its storage or history state, also
// once the dead link's "Be om en ny länk" has led to the reset request, and
// none has an IndexedDB database or a cache of the Cache API. Axe finds no
// violation in light and in dark. The fixture fails each test on a request
// that the app must not make, and on a violation of the CSP. The texts come
// from the catalogue; the people are made up, at example.org.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient, tokenOf } from "./support/invite.ts";
import { roomFor } from "./support/pace.ts";
import { expectCsp, expectNoAxeViolations, signInHere } from "./support/pages.ts";
import { world } from "./support/people.ts";
import { mailedLink, origin } from "./support/stack.ts";
import { keptBy } from "./support/traces.ts";

const { t } = translator("sv", sv);

/** Every request of the page that goes to another origin than the install's. */
function othersOf(page: Page): string[] {
  const site = new URL(origin()).origin;
  const others: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== site) {
      others.push(request.url());
    }
  });
  return others;
}

/** Asks for a reset link on the reset request, and waits for its one answer. */
async function askForLink(page: Page, email: string): Promise<void> {
  await page.getByLabel(t("forgot.email")).fill(email);
  await roomFor(1);
  await page.getByRole("button", { name: t("forgot.send") }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toBeVisible();
  await expect(page.getByText(t("forgot.check-text"))).toBeVisible();
}

test("a reset through the mail sink sets a new password, which then signs in (W4, I35, I38)", async ({ page }) => {
  const { alfa } = world();
  const email = newAddress("maja.lund");
  const maja = await joinWithNewIdentity(await invite(await ownerClient(), alfa, "Maja Lund", email), "Maja Lund", email, "majas lösenord i webbsviten");
  const others = othersOf(page);

  expectCsp(await page.goto("/login"));
  await page.getByRole("link", { name: t("login.forgot") }).click();
  await expect(page).toHaveURL(/\/login\/forgot$/u);
  await expect(page.getByRole("heading", { level: 1, name: t("forgot.title") })).toBeVisible();
  await expectNoAxeViolations(page);
  await askForLink(page, email);
  await expectNoAxeViolations(page);

  const link = await mailedLink(email, "/password-reset/");
  expectCsp(await page.goto(new URL(link).pathname));
  await expect(page.getByRole("heading", { level: 1, name: t("reset.title") })).toBeVisible();
  await expectNoAxeViolations(page);
  const newPassword = "majas nya lösenord i webbsviten";
  await page.getByLabel(t("reset.new-password"), { exact: true }).fill(newPassword);
  await roomFor(1);
  await page.getByRole("button", { name: t("reset.verify") }).click();
  await expect(page).toHaveURL(/\/login$/u);
  await expect(page.getByRole("status").getByText(t("reset.done"))).toBeVisible();
  await expectNoAxeViolations(page);
  const kept = await keptBy(page);
  expect(kept.text.includes(tokenOf(link))).toBe(false);
  expect(kept.text.includes(newPassword)).toBe(false);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);

  // The new password signs in, with a code: this browser is no known device of hers.
  await signInHere(page, { ...maja, password: newPassword }, () => expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible());
  expect(others).toEqual([]);
});

test("the reset request answers the same for an address that no one has, and a made-up token gets the reset page's one text (W4, I38)", async ({ page }) => {
  const others = othersOf(page);
  expectCsp(await page.goto("/login/forgot"));
  await askForLink(page, newAddress("ingen.alls"));
  const token = "nfp_MadeUpResetTokenOfTheBrowserSuite_000000001";
  expectCsp(await page.goto(`/password-reset/${token}`));
  await page.getByLabel(t("reset.new-password"), { exact: true }).fill("ett nytt lösenord som ingen får");
  await roomFor(1);
  await page.getByRole("button", { name: t("reset.verify") }).click();
  await expect(page.getByText(t("reset.link-invalid"))).toBeVisible();
  await expectNoAxeViolations(page);
  const kept = await keptBy(page);
  expect(kept.text.includes(token)).toBe(false);
  expect(kept.text.includes("ett nytt lösenord som ingen får")).toBe(false);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
  await page.getByRole("link", { name: t("reset.ask-again") }).click();
  await expect(page).toHaveURL(/\/login\/forgot$/u);
  await expect(page.getByRole("heading", { level: 1, name: t("forgot.title") })).toBeVisible();
  // The link hands nothing on to the page after it.
  const after = await keptBy(page);
  expect(after.text.includes(token)).toBe(false);
  expect(after.text.includes("ett nytt lösenord som ingen får")).toBe(false);
  expect(after.databases).toEqual([]);
  expect(after.caches).toEqual([]);
  expect(others).toEqual([]);
});

test("the recovery screen gives one text for a code that does not work, with every request to the install's own origin (W5, I35, I38)", async ({ page }) => {
  const others = othersOf(page);
  expectCsp(await page.goto("/login"));
  await page.getByRole("link", { name: t("login.use-recovery-code") }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("recovery.title") })).toBeVisible();
  expectCsp(await page.goto("/login/recovery"));
  await expect(page.getByRole("heading", { level: 1, name: t("recovery.title") })).toBeVisible();
  await expectNoAxeViolations(page);
  // "E-post" alone: "Personlig e-post" holds it too.
  const email = newAddress("ingen.alls");
  const code = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";
  await page.getByLabel(t("recovery.email"), { exact: true }).fill(email);
  await page.getByLabel(t("recovery.code")).fill(code);
  await page.getByLabel(t("recovery.new-mobile")).fill("070-174 06 07");
  await roomFor(1);
  await page.getByRole("button", { name: t("recovery.continue") }).click();
  await expect(page.getByRole("alert").getByText(t("recovery.failed"))).toBeVisible();
  await expectNoAxeViolations(page);
  // Nothing of the screen keeps the recovery code, with its hyphens or without, or the address.
  const kept = await keptBy(page);
  expect(kept.text.includes(code)).toBe(false);
  expect(kept.text.includes(code.replace(/-/gu, ""))).toBe(false);
  expect(kept.text.includes(email)).toBe(false);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
  expect(others).toEqual([]);
});
