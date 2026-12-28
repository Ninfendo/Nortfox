// SPDX-License-Identifier: AGPL-3.0-only

// Namn and Mobilnummer of Personuppgifter through Caddy (issue #148, U1, U2
// and their half of V1; docs/design/screens/profile.md, section 1). The rows
// stand in the issue's order. "Ändra" opens a row, Enter and "Spara" ask for
// the password, Esc and an unchanged value close the row, and nothing goes
// to the server before the password. A wrong password shows on "Lösenord"
// and changes nothing, and the right one then saves the same change. Each
// change is announced, and holds after a new load; the user menu and the
// greeting have the new name at once. Språk asks for nothing. Each test has
// a person of its own, at example.org. The texts come from the catalogues.

import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, userMenuButton } from "./support/frame.ts";
import { world } from "./support/people.ts";
import {
  MOBILE,
  WRONG_PASSWORD,
  changeOf,
  clientOf,
  fieldOf,
  key,
  languageSelect,
  openPersonal,
  passwordOf,
  refusesWrongPassword,
  rowOf,
  saveOf,
  showsPersonal,
  signInNewPerson,
  statusOf,
  valueOf,
  verification,
  verifyWith,
  writesOf,
} from "./support/personal.ts";
import { meTexts } from "./support/profile.ts";
import { intoAlfa } from "./support/switcher.ts";

const { t } = meTexts;

const NAME = t("me.personal.name");
const MOBILE_ROW = t("me.personal.mobile");
const FIRST = t("invitation.first-name");
const LAST = t("invitation.last-name");

test("the rows in order, Ändra, Enter, Esc and an unchanged value (U1)", async ({ page }) => {
  await signInNewPerson(page, "Ida Strand", "ida.strand");
  await openPersonal(page);
  const writes = writesOf(page);
  await expect(page.getByRole("main").locator("dt")).toHaveText([t("me.personal.pin"), NAME, t("me.personal.email"), MOBILE_ROW, t("user-menu.language")]);
  await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveText([t("me.sections.personal"), t("me.personal.settings")]);
  const change = changeOf(page, NAME);
  const first = fieldOf(page, NAME, FIRST);
  const last = fieldOf(page, NAME, LAST);

  // "Ändra" opens the row on its first field, and Esc closes it with the old value.
  await change.click();
  await expect(first).toBeFocused();
  await expect(first).toHaveValue("Ida");
  await expect(last).toHaveValue("Strand");
  await last.fill("Ek");
  await last.press("Escape");
  await expect(change).toBeFocused();
  await expect(valueOf(page, NAME)).toHaveText("Ida Strand");

  // Enter on an unchanged value closes the row, and asks for nothing.
  await page.keyboard.press("Enter");
  await expect(first).toBeFocused();
  await expect(last).toHaveValue("Strand");
  await page.keyboard.press("Enter");
  await expect(change).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Enter on a changed one asks for the password. Esc goes back to the row, which keeps what was typed, and then closes it.
  await page.keyboard.press("Enter");
  await last.fill("Ek");
  await last.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(verification(page)).toHaveCount(0);
  await expect(saveOf(page, NAME)).toBeFocused();
  await expect(last).toHaveValue("Ek");
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await expect(valueOf(page, NAME)).toHaveText("Ida Strand");
  expect(writes).toEqual([]);
});

test("the name and the mobile number change with the password and are announced (U2)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Nils Ek", "nils.ek");
  await openPersonal(page);
  await changeOf(page, NAME).click();
  await fieldOf(page, NAME, FIRST).fill("Nisse");
  await fieldOf(page, NAME, LAST).fill("Holm");
  await saveOf(page, NAME).click();
  await verifyWith(page, someone.password);
  await expect(statusOf(page, t("me.notice.name"))).toBeVisible();
  await expect(verification(page)).toHaveCount(0);
  await expect(valueOf(page, NAME)).toHaveText("Nisse Holm");
  await expect(changeOf(page, NAME)).toBeFocused();

  await expect(valueOf(page, MOBILE_ROW)).toHaveText(t("me.personal.missing"));
  await changeOf(page, MOBILE_ROW).click();
  await fieldOf(page, MOBILE_ROW, MOBILE_ROW).fill(MOBILE);
  await saveOf(page, MOBILE_ROW).click();
  await verifyWith(page, someone.password);
  await expect(statusOf(page, t("me.notice.mobile-saved"))).toBeVisible();
  await expect(verification(page)).toHaveCount(0);
  await expect(valueOf(page, MOBILE_ROW)).toHaveText(MOBILE);
  await expect(changeOf(page, MOBILE_ROW)).toBeFocused();

  // Both are saved: a new load reads them from the server.
  await page.reload();
  await showsPersonal(page);
  await expect(valueOf(page, NAME)).toHaveText("Nisse Holm");
  await expect(valueOf(page, MOBILE_ROW)).toHaveText(MOBILE);
});

test("Ta bort mobilnummer removes the number (U2)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Greta Ek", "greta.ek");
  const client = await clientOf(page);
  await client.updateMe({ mobile: MOBILE, verification: { password: someone.password } }, key());
  await openPersonal(page);
  await expect(valueOf(page, MOBILE_ROW)).toHaveText(MOBILE);
  await changeOf(page, MOBILE_ROW).click();
  await rowOf(page, MOBILE_ROW).getByRole("button", { name: t("me.personal.remove-mobile"), exact: true }).click();
  await verifyWith(page, someone.password);
  await expect(statusOf(page, t("me.notice.mobile-removed"))).toBeVisible();
  await expect(verification(page)).toHaveCount(0);
  await expect(valueOf(page, MOBILE_ROW)).toHaveText(t("me.personal.missing"));
  await expect(changeOf(page, MOBILE_ROW)).toBeFocused();
  expect((await client.getMe()).mobile).toBeUndefined();
  await page.reload();
  await showsPersonal(page);
  await expect(valueOf(page, MOBILE_ROW)).toHaveText(t("me.personal.missing"));
});

test("the user menu shows the new name at once, and the greeting the new first name (U2)", async ({ page }) => {
  const { alfa } = world();
  const someone = await signInNewPerson(page, "Olle Dahl", "olle.dahl");
  await intoAlfa(page);
  await chooseInUserMenu(page, someone.name, t("user-menu.nortfox-id"));
  await showsPersonal(page);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  const greeting = (name: string) => page.getByRole("banner").getByText(t("me.page.welcome", { name }), { exact: true });
  await expect(greeting("Olle")).toBeVisible();
  await changeOf(page, NAME).click();
  await fieldOf(page, NAME, FIRST).fill("Olof");
  await fieldOf(page, NAME, LAST).fill("Vik");
  await saveOf(page, NAME).click();
  await verifyWith(page, someone.password);
  await expect(greeting("Olof")).toBeVisible();
  await expect(greeting("Olle")).toHaveCount(0);
  await page.getByRole("link", { name: t("me.page.back-to-company", { company: alfa.name }), exact: true }).click();
  const button = userMenuButton(page, "Olof Vik");
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole("menu").getByText("Olof Vik", { exact: true })).toBeVisible();
  await expect(page.getByText(someone.name)).toHaveCount(0);
  expect(loads).toBe(0);
});

test("each change asks for the password before its write; a wrong one shows on Lösenord and changes nothing, and then the right one saves; Språk asks nothing (V1)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Alva Holm", "alva.holm");
  const client = await clientOf(page);
  await openPersonal(page);
  const writes = writesOf(page);
  const changes = [
    {
      row: NAME,
      edit: async () => {
        await fieldOf(page, NAME, FIRST).fill("Alma");
        await fieldOf(page, NAME, LAST).fill("Ek");
        await saveOf(page, NAME).click();
      },
      change: { firstName: "Alma", lastName: "Ek" },
      after: "Alma Ek",
    },
    {
      row: MOBILE_ROW,
      edit: async () => {
        await fieldOf(page, MOBILE_ROW, MOBILE_ROW).fill(MOBILE);
        await saveOf(page, MOBILE_ROW).click();
      },
      change: { mobile: MOBILE },
      after: MOBILE,
    },
    {
      row: MOBILE_ROW,
      edit: () => rowOf(page, MOBILE_ROW).getByRole("button", { name: t("me.personal.remove-mobile"), exact: true }).click(),
      change: { mobile: null },
      after: t("me.personal.missing"),
    },
  ];
  for (const { row, edit, change, after } of changes) {
    const sent = writes.length;
    await changeOf(page, row).click();
    await edit();
    await expect(passwordOf(page)).toBeFocused();
    expect(writes.slice(sent)).toEqual([]);
    await refusesWrongPassword(page, client);
    await verifyWith(page, someone.password);
    await expect(verification(page)).toHaveCount(0);
    await expect(valueOf(page, row)).toHaveText(after);
    expect(writes.slice(sent)).toEqual([WRONG_PASSWORD, someone.password].map((password) => ({ call: "PATCH /v1/me", body: { ...change, verification: { password } } })));
  }
  const sent = writes.length;
  await languageSelect(page).click();
  await page.getByRole("option", { name: t("language.en"), exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes.slice(sent)).toEqual([{ call: "PATCH /v1/me", body: { language: "en" } }]);
});
