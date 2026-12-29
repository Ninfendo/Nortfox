// SPDX-License-Identifier: AGPL-3.0-only

// The link page, /me/oidc/<provider>/callback, through Caddy (issue #148,
// L4, and its halves of O1, X5, X7 and X8; docs/design/screens/profile.md,
// section 2). A made-up provider's page, on a site of its own that the spec
// serves itself, sends the browser there with a link, as a provider does.
// The session's cookie is Strict, so that visit's document comes without it,
// and the page is signed in all the same, since its own calls carry it: for
// a person with companies and for one with none. The stack has no provider,
// so the spec answers the login methods alone (support/linked-accounts.ts).
// Every other call reaches the server, and its answer to linkOidc is that it
// has no such provider, not that nobody is signed in. After that the page
// has the code and the state nowhere, and "Börja om" leads to Kopplade
// konton. The form and the page's one text are read at the widths where
// their layout changes, and by axe, here and not in the specs that every
// page passes through, since without that provider the page has no form. The
// keys are keyboard.spec.ts's, and the document's CSP is requests.spec.ts's.
// The texts come from the catalogues.

import type { Problem } from "@nortfox/client";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient, withoutCompany } from "./support/invite.ts";
import { BACK, BACK_CODE, BACK_STATE, LINK_PAGE, PROVIDER_ORIGIN, linkCancelOf, linkHeading, linkPasswordOf, linkSendOf, linksCard, offerMethods, startAgainOf } from "./support/linked-accounts.ts";
import { expectNoAxeViolations, signInHere } from "./support/pages.ts";
import { signIn, world, type Someone } from "./support/people.ts";
import { writesOf } from "./support/personal.ts";
import { meTexts } from "./support/profile.ts";
import { SECURITY_PATH, showsSecurity } from "./support/security.ts";
import { sidewaysScrollers } from "./support/sideways.ts";
import { origin } from "./support/stack.ts";
import { keptBy } from "./support/traces.ts";

const { t } = meTexts;

test.use({ wayOut: [PROVIDER_ORIGIN] });

/** The page has the provider's code and state nowhere: not in its address, its history, its storage or its caches, and not in what it shows. */
async function hasNoValues(page: Page): Promise<void> {
  const kept = await keptBy(page);
  for (const value of [BACK_CODE, BACK_STATE]) {
    expect(page.url()).not.toContain(value);
    expect(kept.text).not.toContain(value);
    expect(await page.content()).not.toContain(value);
  }
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
}

/** The signed-in person comes to the link page from the provider's site, sends the password, gets the server's refusal, and starts again from Säkerhet. */
async function comesBackAndIsRefused(page: Page, someone: Someone): Promise<void> {
  await offerMethods(page);
  const provider = `${PROVIDER_ORIGIN}/authorize`;
  const back = `${origin()}${BACK}`.replaceAll("&", "&amp;");
  await page.route(`${PROVIDER_ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html lang="sv"><title>Made-up provider</title><link rel="icon" href="data:,"><a href="${back}" referrerpolicy="origin">Back</a></html>` }));
  await page.goto(provider);
  const site = new URL(origin()).origin;
  const others: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== site) {
      others.push(request.url());
    }
  });
  const writes = writesOf(page);
  await page.getByRole("link", { name: "Back", exact: true }).click();

  // Signed in, with the provider's values out of the address, and nothing sent.
  await expect(linkHeading(page)).toBeFocused();
  expect(await page.evaluate(() => document.referrer)).toBe(`${PROVIDER_ORIGIN}/`);
  await expect(page.getByText(t("signed-in.as", { name: someone.name }), { exact: true })).toBeVisible();
  await expect(page).toHaveTitle(t("me.title.section", { section: t("me.link.title", { name: "Google" }) }));
  await expect(page).toHaveURL(`${origin()}${LINK_PAGE}`);
  await hasNoValues(page);
  expect(writes).toEqual([]);

  // The call carries the session: the server knows the person, and has no such provider.
  await linkPasswordOf(page).fill(someone.password);
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/me/oidc/google");
  await linkSendOf(page).click();
  const answer = await answered;
  expect(answer.status()).toBe(422);
  expect(((await answer.json()) as Problem).code).toBe("oidc-not-configured");
  expect(writes).toEqual([{ call: "POST /v1/me/oidc/google", body: { code: BACK_CODE, state: BACK_STATE, verification: { password: someone.password } } }]);
  await expect(page.getByRole("alert").filter({ hasText: t("me.refusal.oidc-not-configured") })).toBeFocused();
  await expect(linkPasswordOf(page)).toHaveCount(0);
  await hasNoValues(page);

  // "Börja om", in the page's place in the history: the browser's back leads to the provider, not to the page.
  await startAgainOf(page).click();
  await showsSecurity(page);
  await expect(page).toHaveURL(`${origin()}${SECURITY_PATH}`);
  await expect(linksCard(page).getByRole("heading", { level: 3, name: t("me.security.links"), exact: true })).toBeFocused();
  await hasNoValues(page);
  expect(others).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(provider);
  expect(writes).toHaveLength(1);
}

test("a top-level navigation from another site lands signed in, and linkOidc carries the session: the server's refusal, not 401 (L4, O1, X8)", async ({ page }) => {
  await signIn(page, "owner");
  await comesBackAndIsRefused(page, world().owner);
});

test("so it does for a person with no company (L4)", async ({ page }) => {
  const email = newAddress("vera.ek");
  const link = await invite(await ownerClient(), world().alfa, "Vera Ek", email);
  const someone = await withoutCompany(await joinWithNewIdentity(link, "Vera Ek", email, "ett lösenord i webbsviten"));
  await page.goto("/login");
  await comesBackAndIsRefused(page, await signInHere(page, someone, () => expect(page.getByText(t("companies.none"))).toBeVisible()));
});

/** Opens the page's form, with what it says of an empty password. */
async function openForm(page: Page): Promise<void> {
  await page.goto(BACK);
  await expect(linkHeading(page)).toBeFocused();
  await linkSendOf(page).click();
  await expect(linkPasswordOf(page)).toHaveAccessibleDescription(t("me.verify.password-missing"));
}

/** Opens the page by an address with no values: its one text, and no field. */
async function openEnd(page: Page): Promise<void> {
  await page.goto(LINK_PAGE);
  await expect(linkHeading(page)).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: t("me.link.failed") })).toBeVisible();
  await expect(linkPasswordOf(page)).toHaveCount(0);
}

test("the link page's form has no card and its buttons stacked at 599 px, and its card with the buttons side by side at 600 px, and nothing scrolls sideways at 320 and 360 px (X5)", async ({ page }) => {
  await signIn(page, "owner");
  await offerMethods(page);
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    for (const open of [openForm, openEnd]) {
      await open(page);
      expect(await sidewaysScrollers(page), `${open.name} at ${String(width)} px`).toEqual([]);
    }
  }
  await openForm(page);
  /** The width of the column's line, and where the two buttons stand. */
  const layout = async () => {
    const line = await page.getByRole("main").evaluate((main) => getComputedStyle(main.firstElementChild ?? main).borderTopWidth);
    const [cancel, send] = [await linkCancelOf(page).boundingBox(), await linkSendOf(page).boundingBox()];
    if (cancel === null || send === null) {
      throw new Error("A button of the link page does not show.");
    }
    return { line, cancel, send };
  };
  await page.setViewportSize({ width: 599, height: 740 });
  const narrow = await layout();
  expect(narrow.line).toBe("0px");
  expect(narrow.send.x).toBe(narrow.cancel.x);
  expect(narrow.send.width).toBe(narrow.cancel.width);
  expect(narrow.send.y).toBeGreaterThanOrEqual(narrow.cancel.y + narrow.cancel.height);
  await page.setViewportSize({ width: 600, height: 740 });
  const wide = await layout();
  expect(wide.line).toBe("1px");
  expect(wide.send.y).toBe(wide.cancel.y);
  expect(wide.send.x).toBeGreaterThanOrEqual(wide.cancel.x + wide.cancel.width);
});

for (const width of [320, 1280]) {
  test(`axe finds nothing on the link page's form and on its fixed text, in light and dark, at ${String(width)} px, with the four tags (X7)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, "owner");
    await offerMethods(page);
    for (const open of [openForm, openEnd]) {
      await open(page);
      await expectNoAxeViolations(page);
    }
  });
}
