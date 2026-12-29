// SPDX-License-Identifier: AGPL-3.0-only

// "Kopplade konton" of Säkerhet through Caddy (issue #148, S7 and S8, and
// its halves of V1, O1 and X8; docs/design/screens/profile.md, section 2).
// The stack has no provider, and nobody in it has a linked account, so there
// is no card. With made-up providers and a made-up account, which the spec
// answers itself (support/linked-accounts.ts), "Koppla" leaves for the
// provider's address at once: the one request to another origin, to an
// address that the page keeps nowhere. "Koppla bort" asks for the password
// before its write, and the row then says that the account is not linked, in
// the window with what the card says, also on a phone. The server itself
// answers the last test's unlink: a wrong password on its field, and then
// that the person has no such account, which closes the dialog. That person
// is the test's own. The texts come from the catalogues.

import type { LoginMethods } from "@nortfox/client";
import { expect, test } from "./support/fixture.ts";
import { BRAND, LABEL, LINK_ADDRESS, LINK_STATE, OWN, PROVIDER_ORIGIN, answerLinks, linkOf, linkRowOf, linksCard, offerProviders, unlinkOf } from "./support/linked-accounts.ts";
import { signIn } from "./support/people.ts";
import { WRONG_PASSWORD, passwordOf, signInNewPerson, statusOf, verification, verifyWith, writesOf } from "./support/personal.ts";
import { meTexts } from "./support/profile.ts";
import { openSecurity, showsSecurity } from "./support/security.ts";
import { origin } from "./support/stack.ts";
import { keptBy } from "./support/traces.ts";

const { t } = meTexts;

test.use({ wayOut: [PROVIDER_ORIGIN] });

test("with no provider and no link the card does not show (S7)", async ({ page }) => {
  await signIn(page, "owner");
  const read = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/auth/methods");
  await openSecurity(page);
  expect(((await (await read).json()) as LoginMethods).oidcProviders).toEqual([]);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveText([t("me.security.password"), t("me.security.two-step-title"), t("me.security.app"), t("me.security.recovery")]);
  await expect(linksCard(page)).toHaveCount(0);
});

test("the card has a row for each provider with its state, and Koppla leaves for the provider's address at once: the one request to another origin, to an address that the page keeps nowhere (S7, S8, O1, X8)", async ({ page }) => {
  await signIn(page, "owner");
  await answerLinks(page, await offerProviders(page));
  await openSecurity(page);
  await expect(linkRowOf(page, BRAND).getByText(t("me.security.not-linked"), { exact: true })).toBeVisible();
  // The stack's own made-up file, which stands for the brand's logo.
  await expect.poll(() => linkRowOf(page, BRAND).locator("img").evaluate((logo: HTMLImageElement) => logo.naturalWidth)).toBeGreaterThan(0);
  await expect(linkRowOf(page, OWN)).toContainText(t("me.security.linked-to", { account: LABEL }));

  const site = new URL(origin()).origin;
  const others: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== site) {
      others.push(request.url());
    }
  });
  const writes = writesOf(page);
  await linkOf(page, BRAND).click();
  await page.waitForURL((url) => url.href === LINK_ADDRESS);
  await expect(page.getByRole("heading", { name: "Made-up provider" })).toBeVisible();
  expect(others).toEqual([LINK_ADDRESS]);
  expect(writes).toEqual([{ call: "POST /v1/me/oidc/google/start", body: null }]);

  // Back from the provider, nothing is linked, "Koppla" can be pressed again, and the page has nothing of the address.
  await page.goBack();
  await showsSecurity(page);
  await expect(linkOf(page, BRAND)).toBeEnabled();
  await expect(linkRowOf(page, BRAND)).toContainText(t("me.security.not-linked"));
  const kept = await keptBy(page);
  expect(kept.text).not.toContain(LINK_STATE);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
  expect(await page.content()).not.toContain(LINK_STATE);
});

test("Koppla bort asks for the password before its write, and the row then says that the account is not linked, in the window with its notice, also on a phone (S8, V1)", async ({ page }) => {
  await signIn(page, "owner");
  await page.setViewportSize({ width: 360, height: 640 });
  await answerLinks(page, await offerProviders(page));
  await openSecurity(page);
  const writes = writesOf(page);
  await unlinkOf(page, OWN).click();
  await expect(passwordOf(page)).toBeFocused();
  await verifyWith(page, "");
  await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-missing"));
  expect(writes).toEqual([]);

  // The spec's own answer: the server hears nothing of it.
  const nobodys = "a made-up password of nobody's";
  await verifyWith(page, nobodys);
  await expect(verification(page)).toHaveCount(0);
  const said = statusOf(page, t("me.notice.unlinked", { name: OWN }));
  await expect(said).toBeInViewport({ ratio: 1 });
  await expect(linkOf(page, OWN)).toBeFocused();
  await expect(linkOf(page, OWN)).toBeInViewport({ ratio: 1 });
  await expect(linkRowOf(page, OWN)).toContainText(t("me.security.not-linked"));
  await expect(page.getByText(LABEL)).toHaveCount(0);
  expect(writes).toEqual([{ call: "DELETE /v1/me/oidc/testbolaget", body: { verification: { password: nobodys } } }]);
});

test("the server refuses a wrong password on its field, and an account that is not linked closes the dialog, with the reason in the card (V1, X3)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Tove Alm", "tove.alm");
  const links = await offerProviders(page);
  await openSecurity(page);
  await unlinkOf(page, OWN).click();
  await verifyWith(page, WRONG_PASSWORD);
  await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-wrong"));
  await expect(passwordOf(page)).toBeFocused();
  // The row, by its text: the open dialog hides the page under it from a look by its role.
  await expect(page.getByText(LABEL)).toBeVisible();

  // The made-up account goes, as when the person has unlinked it in another tab. The server never had it.
  links.clear();
  await verifyWith(page, someone.password);
  await expect(statusOf(page, t("me.refusal.oidc-link-not-found"))).toBeVisible();
  await expect(verification(page)).toHaveCount(0);
  await expect(linkOf(page, OWN)).toBeFocused();
  await expect(linkRowOf(page, OWN)).toContainText(t("me.security.not-linked"));
});
