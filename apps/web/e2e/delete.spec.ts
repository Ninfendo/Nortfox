// SPDX-License-Identifier: AGPL-3.0-only

// "Radera NortFox ID" under Data och integritet through Caddy (issue #148,
// R1, R2, R6, the first half of R5 and its half of V1; docs/design/screens/
// profile.md, section 4). The button on the page opens the one dialog, whose
// own button is the only destructive one. "Avbryt", Esc and a click outside
// close it and send nothing, and a wrong password deletes nothing. The right
// one ends every session: this tab and a second one show the login page, the
// session's cookie is refused, and the address signs nobody in. The last
// system administrator of a company gets the refusal with its name, and
// nothing changes. A person with no company deletes the NortFox ID too, from
// the company picker's entry. The refusals of a race, and BankID as the
// proof, are in src/me/privacy/delete.browser.test.tsx: no spec can bring
// them. Each test has a person of its own, at example.org, since the
// deletion cannot be undone. The texts come from the catalogues.

import { expect, test } from "./support/fixture.ts";
import { askToDelete, confirmOf, deleteDialog, deleteOf, deleteWith, openPrivacy, showsPrivacy } from "./support/deletion.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient, signsInWith, withoutCompany } from "./support/invite.ts";
import { signInHere } from "./support/pages.ts";
import { sessionOf, world } from "./support/people.ts";
import { WRONG_PASSWORD, clientOf, key, passwordOf, refusesWrongPassword, signInNewPerson, writesOf } from "./support/personal.ts";
import { meTexts, sideMenu } from "./support/profile.ts";
import { SESSION_COOKIE } from "./support/stack.ts";

const { t } = meTexts;

test("one dialog with one destructive button; a wrong password deletes nothing, and after the right one the login page, in a second tab too; the old cookie is refused, and the address no longer signs in (R1, V1)", async ({ page, context, baseURL }) => {
  const someone = await signInNewPerson(page, "Moa Lind", "moa.lind");
  const client = await clientOf(page);
  const session = await sessionOf(page);
  const second = await context.newPage();
  await second.goto("/me/about");
  await expect(second.getByRole("heading", { level: 2, name: t("me.sections.about"), exact: true })).toBeVisible();

  await openPrivacy(page);
  const destructive = page.locator(".cn-button-variant-destructive");
  await expect(destructive).toHaveCount(0);
  await askToDelete(page);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(deleteDialog(page)).toHaveAccessibleDescription(t("me.privacy.delete-text"));
  await expect(destructive).toHaveText([t("me.privacy.delete")]);

  const writes = writesOf(page);
  await refusesWrongPassword(page, client, deleteWith);
  await deleteWith(page, someone.password);
  for (const tab of [page, second]) {
    await expect(tab.getByRole("button", { name: t("login.submit"), exact: true })).toBeVisible();
    await expect(tab).toHaveURL((url) => url.pathname === "/login");
  }
  // No notice says so: the login page is as after a logout.
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /\S/u })).toHaveCount(0);
  expect(writes).toEqual([WRONG_PASSWORD, someone.password].map((password) => ({ call: "DELETE /v1/me", body: { confirmation: true, verification: { password } } })));

  const answer = await fetch(`${String(baseURL)}/v1/session`, { headers: { cookie: `${SESSION_COOKIE}=${session}` } });
  expect(answer.status).toBe(401);
  expect(await signsInWith(someone.email, someone.password)).toBe(false);
});

test("the outline button, Avbryt, Esc and a click outside send no deleteMe, and the NortFox ID still signs in (R2)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Alva Ros", "alva.ros");
  await openPrivacy(page);
  const writes = writesOf(page);
  await expect(deleteOf(page)).toHaveClass(/cn-button-variant-outline/u);
  for (const closes of [
    () => deleteDialog(page).getByRole("button", { name: t("me.verify.cancel"), exact: true }).click(),
    () => page.keyboard.press("Escape"),
    () => page.mouse.click(8, 8),
  ]) {
    await askToDelete(page);
    await passwordOf(page).fill(someone.password);
    await closes();
    await expect(deleteDialog(page)).toHaveCount(0);
    await expect(deleteOf(page)).toBeFocused();
  }
  expect(writes).toEqual([]);
  // The page is signed in still, and so is a new sign-in.
  await page.reload();
  await showsPrivacy(page);
  expect(await signsInWith(someone.email, someone.password)).toBe(true);
});

test("the last system administrator gets the refusal with the company's name, and nothing changes (R5)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Tove Ros", "tove.ros");
  const client = await clientOf(page);
  // A company of the person's own beside Alfa, whose only system administrator the person is.
  const own = await client.createCompany({ name: "Testbolaget Delta AB", organizationNumber: "556000-0167" }, key());
  const before = await client.listCompanies();
  expect(before.items.map(({ company }) => company.name).toSorted()).toEqual([own.name, world().alfa.name].toSorted());

  await openPrivacy(page);
  await askToDelete(page);
  await deleteWith(page, someone.password);
  const refused = deleteDialog(page).getByRole("alert");
  await expect(refused).toHaveText(t("me.privacy.last-administrator", { company: own.name }));
  await expect(refused.locator("bdi")).toHaveText(own.name);
  await expect(confirmOf(page)).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(deleteOf(page)).toBeFocused();
  // Nothing is left: the server looks at every company before it leaves one.
  expect((await client.listCompanies()).items).toEqual(before.items);
  expect(await signsInWith(someone.email, someone.password)).toBe(true);
});

test("a person with no company deletes the NortFox ID through the picker's entry (R6)", async ({ page }) => {
  const email = newAddress("saga.ek");
  const link = await invite(await ownerClient(), world().alfa, "Saga Ek", email);
  const saga = await withoutCompany(await joinWithNewIdentity(link, "Saga Ek", email, "ett lösenord i webbsviten"));
  await page.goto("/login");
  await signInHere(page, saga, () => expect(page.getByText(t("companies.none"))).toBeVisible());
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await sideMenu(page).getByRole("link", { name: t("me.sections.privacy"), exact: true }).click();
  await showsPrivacy(page);
  await askToDelete(page);
  await deleteWith(page, saga.password);
  await expect(page.getByRole("button", { name: t("login.submit"), exact: true })).toBeVisible();
  expect(await signsInWith(saga.email, saga.password)).toBe(false);
});
