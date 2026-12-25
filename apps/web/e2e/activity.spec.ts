// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet through Caddy (issue #148, K1; docs/design/screens/
// profile.md, section 3). A person of the spec's own, at example.org, signs
// in with a wrong password and then with the right one and a TOTP code, and
// changes the password through the client, in the same session, since the
// screen for it is part 3's. Kontoaktivitet shows the three, newest first,
// in the words of the issue's table, and the failed sign-in reads as failed
// in words. The texts come from the catalogues.

import { randomUUID } from "node:crypto";
import type { Locator } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient } from "./support/invite.ts";
import { roomFor } from "./support/pace.ts";
import { signInHere } from "./support/pages.ts";
import { sessionOf, world } from "./support/people.ts";
import { meTexts, sideMenu } from "./support/profile.ts";
import { Jar, SESSION_COOKIE } from "./support/stack.ts";

const { t } = meTexts;

/** A date and a time, as rules.md writes them. */
const INSTANT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u;

/** An IPv4 or an IPv6 address. */
const ADDRESS = /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]*:[0-9a-f:.]*)$/u;

/** Expects what a row shows: a time, the event with its outcome, and each term of its details with its value. */
async function expectEvent(row: Locator, event: string, details: readonly (readonly [string, string | RegExp])[]): Promise<void> {
  const cells = row.getByRole("cell");
  await expect(cells).toHaveCount(3);
  await expect(cells.nth(0)).toHaveText(INSTANT, { useInnerText: true });
  await expect(cells.nth(1)).toHaveText(event, { useInnerText: true });
  await expect(cells.nth(2).locator("dt")).toHaveText(details.map(([term]) => term));
  await expect(cells.nth(2).locator("dd")).toHaveText(details.map(([, value]) => value));
}

test("a sign-in, a failed sign-in and a password change, newest first, in the table's words (K1)", async ({ page }) => {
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
  await signInHere(page, sam, () => expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible());
  const client = new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
  await client.changePassword({ oldPassword: sam.password, newPassword: "sams nya lösenord i webbsviten" }, { idempotencyKey: randomUUID() });

  // The change keeps the session that made it, so the browser is still signed in.
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await sideMenu(page).getByRole("link", { name: t("me.sections.activity"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.activity"), exact: true })).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText([t("me.activity.time"), t("me.activity.event"), t("me.activity.details")]);
  // The first row holds the columns' headers.
  const rows = table.getByRole("row");
  await expectEvent(rows.nth(1), t("me.activity.kind.password-changed"), [[t("me.activity.term.ip-address"), ADDRESS]]);
  await expectEvent(rows.nth(2), `${t("me.activity.kind.sign-in")} ${t("me.activity.outcome.succeeded")}`, [
    [t("me.activity.term.method"), t("me.activity.method.password-email")],
    [t("me.activity.term.second-step"), t("me.activity.second-step.totp")],
    [t("me.activity.term.application"), t("me.activity.application.web")],
    [t("me.activity.term.ip-address"), ADDRESS],
  ]);
  await expectEvent(rows.nth(3), `${t("me.activity.kind.sign-in")} ${t("me.activity.outcome.failed")}`, [
    [t("me.activity.term.method"), t("me.activity.method.password-email")],
    [t("me.activity.term.second-step"), t("me.activity.second-step.none")],
    [t("me.activity.term.application"), t("me.activity.application.web")],
    [t("me.activity.term.ip-address"), ADDRESS],
  ]);
  // No personnummer stands in the list, and nothing of the person's passwords.
  const shown = await table.innerText();
  expect(shown).not.toContain("lösenord i webbsviten");
});
