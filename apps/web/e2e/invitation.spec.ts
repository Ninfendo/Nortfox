// SPDX-License-Identifier: AGPL-3.0-only

// The invitation page through Caddy (issue #13, W3, and this page's halves
// of I35 and I38; plan 2.17). People of the spec's own: the owner invites
// them through the client, and the spec reads each link from the mail sink.
// One makes a NortFox ID on the page, with the first and the last name that
// the invitation fills in, reads its TOTP secret there, signs in with a code
// computed from it, picks the company, and sees the whole name in the user
// menu (issue #243). Another, who has a NortFox ID from an earlier
// invitation, joins a second company with "Koppla ihop med befintligt
// NortFox ID", signing in on the page, and the picker then says so. A
// made-up token gets the one text of a link that does not work. Every
// request of the pages goes to the install's own origin, and each document
// carries D23's CSP. No page keeps its token, the password or the secret in
// its storage or history state, and none has an IndexedDB database or a
// cache of the Cache API. Axe finds no violation in light and in dark. The
// fixture fails each test on a request that the app must not make, and on a
// violation of the CSP. The texts come from the catalogue; the people are
// made up, at example.org.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { userMenuButton } from "./support/frame.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient, tokenOf } from "./support/invite.ts";
import { noticeLink } from "./support/operator.ts";
import { roomFor } from "./support/pace.ts";
import { expectCsp, expectNoAxeViolations, signInHere } from "./support/pages.ts";
import { world } from "./support/people.ts";
import { origin } from "./support/stack.ts";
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

/** Opens an invitation's address, whose page reads the invitation, a request that the server limits (pace.ts). */
async function openInvitation(page: Page, path: string): Promise<void> {
  await roomFor(1);
  expectCsp(await page.goto(path));
}

/** The address of a link of the install, as the page opens it. */
const pathOf = (link: string) => new URL(link).pathname;

test("an invited person makes a NortFox ID on the invitation page, signs in with a code of its secret, picks the company, and sees the whole name in the user menu (W3, I35, I38, issue #243)", async ({ page }) => {
  const { alfa } = world();
  const email = newAddress("siv.holm");
  const link = await invite(await ownerClient(), alfa, "Siv Holm", email);
  const others = othersOf(page);
  await openInvitation(page, pathOf(link));
  await expect(page.getByRole("heading", { level: 1, name: t("invitation.title", { company: alfa.name }) })).toBeVisible();
  await expect(page.getByText(t("invitation.sent-to", { name: "Siv Holm", email }))).toBeVisible();
  // The operator's privacy notice, before the choice and in both ways to join (issue #245), but not beside the secret.
  await expect(noticeLink(page)).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
  await expect(page.getByLabel(t("invitation.first-name"), { exact: true })).toHaveValue("Siv");
  await expect(page.getByLabel(t("invitation.last-name"), { exact: true })).toHaveValue("Holm");
  const password = "sivs lösenord i webbsviten";
  await page.getByLabel(t("invitation.password"), { exact: true }).fill(password);
  await expect(noticeLink(page)).toBeVisible();
  await expectNoAxeViolations(page);
  await roomFor(1);
  await page.getByRole("button", { name: t("invitation.create") }).click();
  await expect(page.getByRole("heading", { level: 2, name: t("invitation.add-to-app") })).toBeFocused();
  const qr = page.getByRole("img", { name: t("invitation.qr-code") });
  await expect(qr).toBeVisible();
  await expect(qr.locator("path")).toHaveCount(1);
  await expect(page.locator("img")).toHaveCount(0);
  await expect(noticeLink(page)).toHaveCount(0);
  const grouped = await page.getByText(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/u).textContent();
  const secret = (grouped ?? "").replace(/ /gu, "");
  expect(secret.length).toBeGreaterThanOrEqual(16);
  await expectNoAxeViolations(page);

  // Nothing of the page keeps the token or the secret.
  const kept = await keptBy(page);
  expect(kept.text.includes(tokenOf(link))).toBe(false);
  // The secret as the server gave it, and in the groups that the page shows.
  expect(kept.text.includes(secret)).toBe(false);
  expect(kept.text.includes(grouped ?? "")).toBe(false);
  expect(kept.text.includes(password)).toBe(false);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);

  // "Logga in" leads to the login page, where the first sign-in takes the password and a code of the secret.
  await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
  await expect(page).toHaveURL(/\/login$/u);
  await signInHere(page, { name: "Siv Holm", email, password, totpSecret: secret, totpStepUsed: 0 }, () => expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible());
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await userMenuButton(page, "Siv Holm").click();
  await expect(page.getByRole("menu").getByText("Siv Holm", { exact: true })).toBeVisible();
  expect(others).toEqual([]);
});

test("a person with a NortFox ID joins another company with Koppla ihop, signing in on the invitation page, and the picker says so (W3, I35, I38)", async ({ page }) => {
  const { alfa, beta } = world();
  const owner = await ownerClient();
  const email = newAddress("ture.berg");
  const ture = await joinWithNewIdentity(await invite(owner, alfa, "Ture Berg", email), "Ture Berg", email, "tures lösenord i webbsviten");
  const link = await invite(owner, beta, "Ture Berg", email);
  const others = othersOf(page);
  await openInvitation(page, pathOf(link));
  await expect(page.getByRole("heading", { level: 1, name: t("invitation.title", { company: beta.name }) })).toBeVisible();
  await page.getByRole("radio", { name: t("invitation.existing-identity") }).click();
  await expect(noticeLink(page)).toBeVisible();
  await expectNoAxeViolations(page);
  // The page accepts the invitation once the sign-in has gone through.
  await roomFor(1);
  await signInHere(page, ture, () => expect(page.getByRole("status").getByText(t("invitation.joined", { company: beta.name }))).toBeVisible());
  await expect(page).toHaveURL(/\/companies$/u);
  const all = page.getByRole("region", { name: t("companies.all") });
  await expect(all.getByRole("button", { name: new RegExp(`^${alfa.name}`) })).toBeVisible();
  await expect(all.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();
  await expectNoAxeViolations(page);
  const kept = await keptBy(page);
  expect(kept.text.includes(tokenOf(link))).toBe(false);
  expect(kept.text.includes(ture.password)).toBe(false);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
  expect(others).toEqual([]);
});

test("gives made-up tokens the one text of a link that does not work, with every request to the install's own origin (W3, I38)", async ({ page }) => {
  const others = othersOf(page);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  // A token that no invitation has, and one of another form: one text for both.
  const tokens = ["nfi_MadeUpTokenOfTheBrowserSuite_00000000000001", "nfi_kort"];
  for (const token of tokens) {
    await openInvitation(page, `/invitations/${token}`);
    await expect(page.getByText(t("invitation.link-invalid"))).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  await expect(noticeLink(page)).toHaveCount(0);
  await expectNoAxeViolations(page);
  const kept = await keptBy(page);
  for (const token of tokens) {
    expect(kept.text.includes(token)).toBe(false);
  }
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
  expect(requests.length).toBeGreaterThan(3);
  expect(others).toEqual([]);
});
