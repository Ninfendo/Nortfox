// SPDX-License-Identifier: AGPL-3.0-only

// The links to the operator's privacy notice and terms through Caddy (issue
// #245; docs/design/screens/profile.md, sections 4 and 5; login.md,
// sections 3 and 7). The compose test sets both addresses. The notice's
// address ends the invitation's mail, and its link the invitation page and
// the login page, in both steps; the profile page shows each of the two in a
// section, in Swedish and in English. Each link opens in a new tab, which
// has no opener and tells the operator's site nothing of the page it came
// from, and the page stays with what the person typed. No request goes to
// the site before the click. Caddy tells the browser to send no Referer to
// any site, so these tests serve the page with a policy that sends the whole
// address: the link itself must keep it back, and a link of the test's own
// shows that the check sees one that does not. With neither address set, or
// the terms alone, no page has a link to what is not set. The operator's
// site is made up, and the spec answers for it (support/operator.ts), so
// nothing leaves the machine. The people are made up, at example.org.

import { randomUUID } from "node:crypto";
import type { OperatorLinks } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { withMeTexts } from "@nortfox/i18n/me";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient } from "./support/invite.ts";
import { OPERATOR_ORIGIN, PRIVACY_NOTICE, TERMS, noticeLink, operatorSite, type Asked } from "./support/operator.ts";
import { roomFor } from "./support/pace.ts";
import { expectNoAxeViolations, signInHere } from "./support/pages.ts";
import { sessionOf, signIn, world } from "./support/people.ts";
import { PROFILE_SECTIONS, meTexts, showsSection, sideMenu } from "./support/profile.ts";
import { sidewaysScrollers } from "./support/sideways.ts";
import { Jar, SESSION_COOKIE, mailWithLink, origin } from "./support/stack.ts";

const { t } = translator("sv", sv);

// The one way out: to the operator's site, in a new tab.
test.use({ wayOut: [OPERATOR_ORIGIN] });

/** Serves the page at `path` with a policy that sends its whole address to every site, in place of Caddy's, which sends none. */
async function sendsItsAddress(page: Page, path: string): Promise<void> {
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, headers: { ...answer.headers(), "referrer-policy": "unsafe-url" } });
    },
  );
}

/** The new tab that `open` opens, once it shows `address`. */
async function newTab(page: Page, address: string, open: () => Promise<void>): Promise<Page> {
  const opened = page.context().waitForEvent("page");
  await open();
  const tab = await opened;
  await expect(tab).toHaveURL(address);
  return tab;
}

/** What the new tab knows of the page that opened it. */
const knownTo = (tab: Page) => tab.evaluate(() => ({ opener: window.opener !== null, referrer: document.referrer }));

/** Presses the link, which opens `address` in a new tab that knows nothing of the page, and closes the tab. The site gets that one request more, with no Referer. */
async function opensAlone(page: Page, link: Locator, address: string, asked: readonly Asked[]): Promise<void> {
  const before = asked.length;
  const tab = await newTab(page, address, () => link.click());
  expect(await knownTo(tab)).toEqual({ opener: false, referrer: "" });
  expect(asked.slice(before)).toEqual([{ address, referer: undefined }]);
  await tab.close();
}

/** The link to the notice is the page's last control, and the only link to another site: the terms have none here. */
async function noticeIsLast(page: Page): Promise<void> {
  await expect(noticeLink(page)).toBeVisible();
  await expect(page.getByRole("main").locator("a:visible, button:visible, input:visible").last()).toHaveAttribute("href", PRIVACY_NOTICE);
  await expect(page.locator('a[href^="http"]')).toHaveCount(1);
}

/** Answers getOperatorLinks with `links`, as an install answers that has set those alone. */
async function installHas(page: Page, links: OperatorLinks): Promise<void> {
  await page.route(
    (url) => url.pathname === "/v1/operator-links",
    (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(links) }),
  );
}

/** Opens `path`, and waits until the page has the answer of getOperatorLinks. */
async function gotoWithLinks(page: Page, path: string): Promise<void> {
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/operator-links");
  await page.goto(path);
  await answered;
  await page.waitForLoadState("networkidle");
}

test("the invitation's mail ends with the notice's address, and the invitation page with its link, whose new tab learns nothing of the invitation (issue #245)", async ({ page, context }) => {
  const email = newAddress("ebba.lind");
  const link = await invite(await ownerClient(), world().alfa, "Ebba Lind", email);
  const { text } = await mailWithLink(email, "/invitations/");
  expect(text.trimEnd().split("\n").slice(-3)).toEqual(["", `${t("mail.invitation.privacy-notice")}:`, PRIVACY_NOTICE]);
  expect(text).not.toContain(TERMS);

  const asked = await operatorSite(context);
  const path = new URL(link).pathname;
  await sendsItsAddress(page, path);
  await roomFor(1);
  await page.goto(path);
  await noticeIsLast(page);
  await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
  const lastName = page.getByLabel(t("invitation.last-name"), { exact: true });
  const password = page.getByLabel(t("invitation.password"), { exact: true });
  await lastName.fill("Lindahl");
  await password.fill("ebbas lösenord i webbsviten");
  await noticeIsLast(page);
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);

  await opensAlone(page, noticeLink(page), PRIVACY_NOTICE, asked);
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(lastName).toHaveValue("Lindahl");
  await expect(password).toHaveValue("ebbas lösenord i webbsviten");
  await page.getByRole("radio", { name: t("invitation.existing-identity") }).click();
  await expect(page.getByLabel(t("login.identifier"))).toBeVisible();
  await noticeIsLast(page);
});

test("the login page ends with the link, in both steps, and what was typed is still there after its new tab (issue #245)", async ({ page, context }) => {
  const email = newAddress("nils.ek");
  const nils = await joinWithNewIdentity(await invite(await ownerClient(), world().alfa, "Nils Ek", email), "Nils Ek", email, "nils lösenord i webbsviten");
  const asked = await operatorSite(context);
  await sendsItsAddress(page, "/login");
  await page.goto("/login");
  await noticeIsLast(page);
  const identifier = page.getByLabel(t("login.identifier"));
  const password = page.getByLabel(t("login.password"), { exact: true });
  await identifier.fill(nils.email);
  await password.fill(nils.password);
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);

  await opensAlone(page, noticeLink(page), PRIVACY_NOTICE, asked);
  await expect(page).toHaveURL(/\/login$/u);
  await expect(identifier).toHaveValue(nils.email);
  await expect(password).toHaveValue(nils.password);

  // The step with the code, which this browser's first sign-in of the person asks for.
  await roomFor(1);
  await page.getByRole("button", { name: t("login.submit") }).click();
  const code = page.getByLabel(t("login.code"));
  await code.fill("123456");
  await noticeIsLast(page);
  await opensAlone(page, noticeLink(page), PRIVACY_NOTICE, asked);
  await expect(code).toHaveValue("123456");

  // The check sees a link that keeps nothing back: its tab reaches this page, and the site gets the page's address.
  const told = await newTab(page, PRIVACY_NOTICE, () =>
    page.evaluate((address) => {
      const plain = document.createElement("a");
      plain.href = address;
      plain.target = "_blank";
      plain.rel = "opener";
      document.body.append(plain);
      plain.click();
    }, PRIVACY_NOTICE),
  );
  expect(await knownTo(told)).toEqual({ opener: true, referrer: `${origin()}/login` });
  expect(asked.at(-1)).toEqual({ address: PRIVACY_NOTICE, referer: `${origin()}/login` });
});

test("the profile page has both sections in their places, in Swedish and in English, each with its title and a link that opens a new tab (issue #245)", async ({ page, context }) => {
  const email = newAddress("vera.sund");
  const vera = await joinWithNewIdentity(await invite(await ownerClient(), world().alfa, "Vera Sund", email), "Vera Sund", email, "veras lösenord i webbsviten");
  await page.goto("/login");
  await signInHere(page, vera, () => expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible());
  const asked = await operatorSite(context);
  await sendsItsAddress(page, "/me/privacy");
  await sendsItsAddress(page, "/me/terms");
  for (const texts of [meTexts, withMeTexts(translator("en", en))]) {
    if (texts.language === "en") {
      await new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client().updateMe({ language: "en" }, { idempotencyKey: randomUUID() });
    }
    const sections = [
      { path: "/me/privacy", name: texts.t("me.sections.privacy"), text: texts.t("me.privacy.intro"), link: texts.t("me.privacy.read"), address: PRIVACY_NOTICE },
      { path: "/me/terms", name: texts.t("me.sections.terms"), text: texts.t("me.terms.intro"), link: texts.t("me.terms.read"), address: TERMS },
    ];
    for (const { path, name, text, link, address } of sections) {
      await page.goto(path);
      const heading = page.getByRole("heading", { level: 2, name, exact: true });
      await expect(heading).toBeVisible();
      await expect(page).toHaveTitle(texts.t("me.title.section", { section: name }));
      await expect(page.getByRole("main").getByText(text, { exact: true })).toBeVisible();
      await expect(page.getByRole("navigation", { name: texts.t("me.page.section") }).getByRole("link")).toHaveText([
        texts.t("me.sections.personal"),
        texts.t("me.sections.security"),
        texts.t("me.sections.activity"),
        texts.t("me.sections.privacy"),
        texts.t("me.sections.terms"),
        texts.t("me.sections.about"),
      ]);
      await page.waitForLoadState("networkidle");
      const before = asked.length;
      const out = page.getByRole("link", { name: `${link} ${texts.t("outside.new-tab")}`, exact: true });
      await expect(out).toHaveAttribute("href", address);
      expect(asked, path).toHaveLength(before);
      await opensAlone(page, out, address, asked);
      await expect(page).toHaveURL((url) => url.pathname === path);
      await expect(heading).toBeVisible();
    }
  }
  // One request for each press, and no other.
  expect(asked.map(({ address }) => address)).toEqual([PRIVACY_NOTICE, TERMS, PRIVACY_NOTICE, TERMS]);
});

test("with neither address set, or the terms alone, no page shows what is not set (issue #245)", async ({ page }) => {
  const invitation = new URL(await invite(await ownerClient(), world().alfa, "Olle Berg", newAddress("olle.berg"))).pathname;
  const { t: me } = meTexts;
  const [personal, security, activity, privacy, terms, about] = [me("me.sections.personal"), me("me.sections.security"), me("me.sections.activity"), me("me.sections.privacy"), me("me.sections.terms"), me("me.sections.about")];
  const installs = [
    { links: {}, menu: [personal, security, activity, privacy, about], termsGoTo: "/me" },
    { links: { terms: TERMS }, menu: [personal, security, activity, privacy, terms, about], termsGoTo: "/me/terms" },
  ];
  for (const { links } of installs) {
    await installHas(page, links);
    await gotoWithLinks(page, "/login");
    await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    await expect(page.locator('a[target], a[href^="http"]')).toHaveCount(0);
    await roomFor(1);
    await gotoWithLinks(page, invitation);
    await expect(page.getByRole("radio", { name: t("invitation.new-identity") })).toBeVisible();
    await expect(page.locator('a[target], a[href^="http"]')).toHaveCount(0);
  }
  await signIn(page, "owner");
  for (const { links, menu, termsGoTo } of installs) {
    await installHas(page, links);
    // Data och integritet is always there, for the deletion, and says nothing of a notice.
    await gotoWithLinks(page, "/me/privacy");
    await expect(page.getByRole("main").getByRole("heading")).toHaveText([privacy, me("me.privacy.delete")]);
    await expect(page).toHaveURL((url) => url.pathname === "/me/privacy");
    await expect(page.locator('a[target], a[href^="http"]')).toHaveCount(0);
    await expect(sideMenu(page).getByRole("link")).toHaveText(menu);
    // The address of the terms goes to Personuppgifter when they are not set.
    await gotoWithLinks(page, "/me/terms");
    await expect(page.getByRole("heading", { level: 2, name: termsGoTo === "/me" ? me("me.personal.title") : terms, exact: true })).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === termsGoTo);
    await expect(sideMenu(page).getByRole("link")).toHaveText(menu);
  }
});

test("the login page and the invitation page scroll nothing sideways at 320 and 360 px, and axe finds nothing on them, in light and in dark (issue #245)", async ({ page }) => {
  const invitation = new URL(await invite(await ownerClient(), world().alfa, "Tove Lund", newAddress("tove.lund"))).pathname;
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("/login");
    await expect(noticeLink(page)).toBeVisible();
    expect(await sidewaysScrollers(page), `the login page at ${String(width)} px`).toEqual([]);
    await expectNoAxeViolations(page);
    await roomFor(1);
    await page.goto(invitation);
    await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
    await expect(noticeLink(page)).toBeVisible();
    expect(await sidewaysScrollers(page), `the invitation page at ${String(width)} px`).toEqual([]);
    await expectNoAxeViolations(page);
  }
});

test("axe finds nothing on Data och integritet and on Avtal och villkor at 320 and 360 px, in light and in dark, and nothing scrolls sideways (issue #245)", async ({ page }) => {
  await signIn(page, "owner");
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    for (const section of PROFILE_SECTIONS.filter(({ link }) => link !== undefined)) {
      await page.goto(section.path);
      await showsSection(page, section);
      expect(await sidewaysScrollers(page), `${section.path} at ${String(width)} px`).toEqual([]);
      await expectNoAxeViolations(page);
    }
  }
});
