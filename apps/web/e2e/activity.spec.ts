// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet through Caddy (issue #148, K1; docs/design/screens/
// profile.md, section 3). A person of the spec's own, at example.org, signs
// in with a wrong password and then with the right one and a TOTP code, and
// changes the password through the client, in the same session: this spec is
// of the list, and security.spec.ts changes it on the screen. Kontoaktivitet
// shows the three, newest first, each on a card of its own with its time
// under it, in the words of the issue's table: the browser was a new device,
// and the failed sign-in reads as failed in words. A sign-out and a sign-in
// in the same browser, which is now a known device and asks for no code, add
// no line (issue #247). Another person changes Språk in the user menu, and
// the list then says so first, in the new language. The texts come from the
// catalogues.

import { randomUUID } from "node:crypto";
import { translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { withMeTexts } from "@nortfox/i18n/me";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf, userMenuButton } from "./support/frame.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient } from "./support/invite.ts";
import { roomFor } from "./support/pace.ts";
import { signInHere } from "./support/pages.ts";
import { sessionOf, world } from "./support/people.ts";
import { meTexts, sideMenu } from "./support/profile.ts";
import { showsPicker } from "./support/security.ts";
import { Jar, SESSION_COOKIE } from "./support/stack.ts";
import { intoAlfa } from "./support/switcher.ts";

const { t } = meTexts;
const english = withMeTexts(translator("en", en));

/** A date and a time, as rules.md writes them. */
const INSTANT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u;

test("a sign-in on a new device, a failed sign-in and a password change, newest first, in the table's words, and no line for a sign-out and a sign-in on the known device (K1, #247)", async ({ page }) => {
  const email = newAddress("sam.strand");
  const link = await invite(await ownerClient(), world().alfa, "Sam Strand", email);
  const sam = await joinWithNewIdentity(link, "Sam Strand", email, "sams lösenord i webbsviten");

  await page.goto("/login");
  await page.getByLabel(t("login.identifier")).fill(email);
  await page.getByLabel(t("login.password"), { exact: true }).fill("inte sams lösenord");
  await roomFor(1);
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/auth/password");
  await page.getByRole("button", { name: t("login.submit") }).click();
  expect((await answered).status()).toBe(422);
  await expect(page.getByRole("alert")).toBeVisible();
  await signInHere(page, sam, () => showsPicker(page));
  const client = new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
  const again = { ...sam, password: "sams nya lösenord i webbsviten" };
  await client.changePassword({ oldPassword: sam.password, newPassword: again.password }, { idempotencyKey: randomUUID() });

  // The change keeps the session that made it, so the browser is still signed in.
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await sideMenu(page).getByRole("link", { name: t("me.sections.activity"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.activity"), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: t("me.activity.title"), exact: true })).toBeVisible();
  await expect(page.getByText(t("me.activity.intro"), { exact: true })).toBeVisible();
  const list = page.getByRole("main").getByRole("list");
  /** The three newest cards. */
  const showsThree = async () => {
    const three = [t("me.activity.kind.password-changed"), t("me.activity.sign-in.succeeded"), t("me.activity.sign-in.failed")];
    for (const [index, event] of three.entries()) {
      const card = list.getByRole("listitem").nth(index);
      await expect(card.locator("p")).toHaveText(event);
      await expect(card.locator("time")).toHaveText(INSTANT);
    }
  };
  await showsThree();
  await expect(page.getByRole("table")).toHaveCount(0);
  // Nothing of the person's passwords stands in the list.
  expect(await list.innerText()).not.toContain("lösenord i webbsviten");

  await page.getByRole("button", { name: t("me.page.logout"), exact: true }).click();
  await expect(page.getByRole("button", { name: t("login.submit"), exact: true })).toBeVisible();
  // The helper gives the person back as it was when the server asked for no code.
  expect(await signInHere(page, again, () => showsPicker(page))).toBe(again);
  await page.goto("/me/activity");
  await showsThree();
});

test("a change of Språk in the user menu stands first in the list, in the new language", async ({ page }) => {
  const email = newAddress("mio.sund");
  const link = await invite(await ownerClient(), world().alfa, "Mio Sund", email);
  const mio = await joinWithNewIdentity(link, "Mio Sund", email, "mios lösenord i webbsviten");
  await page.goto("/login");
  await signInHere(page, mio, () => expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible());
  await intoAlfa(page);
  await userMenuButton(page, mio.name).click();
  await page.getByRole("menuitem", { name: startOf(t("user-menu.language")) }).click();
  await page.getByRole("menuitemradio", { name: t("language.en") }).click();
  await expect(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();

  await chooseInUserMenu(page, mio.name, english.t("user-menu.nortfox-id"), english.t("frame.open-menu"));
  await page
    .getByRole("navigation", { name: english.t("me.page.section") })
    .getByRole("link", { name: english.t("me.sections.activity"), exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 3, name: english.t("me.activity.title"), exact: true })).toBeVisible();
  const cards = page.getByRole("main").getByRole("list").getByRole("listitem");
  // One event for the one change, and the sign-in before it.
  await expect(cards.locator("p")).toHaveText([english.t("me.activity.language.en"), english.t("me.activity.sign-in.succeeded")]);
  await expect(cards.first().locator("time")).toHaveText(INSTANT);
});
