// SPDX-License-Identifier: AGPL-3.0-only

// "Byt lösenord" and "Tvåstegsverifiering" of Säkerhet through Caddy (issue
// #148, S1, S2 and their half of V1; docs/design/screens/profile.md, section
// 2). A new password under 12 characters and a wrong current one each show
// on their field, and change nothing. "Tvåstegsverifiering" shows the
// person's choice, and "Spara" is unavailable, with its reason, until
// another is chosen, and then asks for the password. Each change ends the
// person's other sessions: this page stays signed in, also after a new load,
// and a second browser, which keeps its session until then, shows the login
// page. The card says that the change is made, in the window with its button,
// also on a phone. Each test has a person of its own, at example.org, who gives a wrong
// password fewer than five times. The texts come from the catalogues.

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { signInHere } from "./support/pages.ts";
import { WRONG_PASSWORD, clientOf, passwordOf, refusesWrongPassword, signInNewPerson, statusOf, verification, verifyWith, writesOf } from "./support/personal.ts";
import { meTexts } from "./support/profile.ts";
import {
  changePassword,
  changePasswordOf,
  choiceOf,
  newPasswordOf,
  oldPasswordOf,
  openSecurity,
  saveChoiceOf,
  showsPicker,
  showsSecurity,
  signInElsewhere,
  signedOut,
  stillSignedIn,
} from "./support/security.ts";

const { t } = meTexts;

/** One character too few for a password, and one that will do. */
const SHORT = "elva tecken";
const NEW = "ett nytt lösenord i webbsviten";

/** The card says it under its button, which has the focus, and both stand whole in the window. */
async function saysInTheWindow(page: Page, words: string, button: Locator): Promise<void> {
  await expect(statusOf(page, words)).toBeVisible();
  await expect(button).toBeFocused();
  await expect(statusOf(page, words)).toBeInViewport({ ratio: 1 });
  await expect(button).toBeInViewport({ ratio: 1 });
}

test("Byt lösenord: a short new password and a wrong current one on their fields; this page stays signed in, and a second context is signed out (S1)", async ({ page, browser }) => {
  const someone = await signInNewPerson(page, "Signe Ek", "signe.ek");
  const elsewhere = await signInElsewhere(browser, someone);
  await openSecurity(page);

  await changePassword(page, someone.password, SHORT);
  await expect(newPasswordOf(page)).toHaveAccessibleDescription(t("me.refusal.new-password"));
  await expect(newPasswordOf(page)).toBeFocused();
  await expect(oldPasswordOf(page)).toHaveAttribute("aria-invalid", "false");

  await changePassword(page, WRONG_PASSWORD, NEW);
  await expect(oldPasswordOf(page)).toHaveAccessibleDescription(t("me.verify.password-wrong"));
  await expect(oldPasswordOf(page)).toBeFocused();
  await expect(newPasswordOf(page)).toHaveAccessibleDescription(t("invitation.password-hint"));
  await stillSignedIn(elsewhere);

  await changePassword(page, someone.password, NEW);
  await saysInTheWindow(page, t("me.notice.password"), changePasswordOf(page));
  await expect(oldPasswordOf(page)).toHaveValue("");
  await expect(newPasswordOf(page)).toHaveValue("");

  // This page's session is as it was, and the other browser's has ended. The new password signs in there.
  await page.reload();
  await showsSecurity(page);
  await signedOut(elsewhere);
  await signInHere(elsewhere, { ...someone, password: NEW }, () => showsPicker(elsewhere));
  await elsewhere.context().close();
});

test("Tvåstegsverifiering: the person's choice, Spara unavailable until it changes, the password, then a second context signed out (S2)", async ({ page, browser }) => {
  const someone = await signInNewPerson(page, "Truls Ek", "truls.ek");
  const elsewhere = await signInElsewhere(browser, someone);
  const client = await clientOf(page);
  // A phone, where the section's top and this card's button are far apart.
  await page.setViewportSize({ width: 360, height: 640 });
  await openSecurity(page);
  const save = saveChoiceOf(page);
  const unavailable = async () => {
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await expect(save).toHaveAccessibleDescription(t("recovery.not-changed"));
  };

  await expect(choiceOf(page, "new_device_90_days")).toBeChecked();
  await unavailable();
  await choiceOf(page, "every_login").click();
  await expect(save).not.toHaveAttribute("aria-disabled", "true");
  await choiceOf(page, "new_device_90_days").click();
  await unavailable();

  await choiceOf(page, "every_login").click();
  await save.click();
  await expect(passwordOf(page)).toBeFocused();
  await stillSignedIn(elsewhere);
  await verifyWith(page, someone.password);
  await expect(verification(page)).toHaveCount(0);
  await saysInTheWindow(page, t("me.notice.two-step"), save);
  await expect(choiceOf(page, "every_login")).toBeChecked();
  await unavailable();
  // Its reason has no tip beside the text, which it would seem to deny.
  await expect(page.locator("[data-slot=reason-tip]")).toHaveCount(0);
  expect((await client.getMe()).twoStep).toBe("every_login");

  // This page's session is as it was, and shows the choice again. The other browser's has ended.
  await page.reload();
  await showsSecurity(page);
  await expect(choiceOf(page, "every_login")).toBeChecked();
  await signedOut(elsewhere);
  await elsewhere.context().close();
});

test("each change asks for the password before its write; a wrong one shows on its field and changes nothing, and then the right one saves (V1)", async ({ page }) => {
  const someone = await signInNewPerson(page, "Vera Holm", "vera.holm");
  const client = await clientOf(page);
  await openSecurity(page);
  const writes = writesOf(page);

  // "Byt lösenord" takes it on the card, in the field "Nuvarande lösenord".
  await changePassword(page, "", NEW);
  await expect(oldPasswordOf(page)).toHaveAccessibleDescription(t("me.security.old-password-missing"));
  expect(writes).toEqual([]);
  await changePassword(page, WRONG_PASSWORD, NEW);
  await expect(oldPasswordOf(page)).toHaveAccessibleDescription(t("me.verify.password-wrong"));
  await changePassword(page, someone.password, NEW);
  await expect(statusOf(page, t("me.notice.password"))).toBeVisible();
  expect(writes).toEqual([WRONG_PASSWORD, someone.password].map((oldPassword) => ({ call: "POST /v1/me/password", body: { oldPassword, newPassword: NEW } })));

  // "Tvåstegsverifiering" takes it in the dialog: the new one, since the old one is gone.
  const sent = writes.length;
  await choiceOf(page, "every_login").click();
  await saveChoiceOf(page).click();
  await expect(passwordOf(page)).toBeFocused();
  expect(writes.slice(sent)).toEqual([]);
  await refusesWrongPassword(page, client);
  await verifyWith(page, NEW);
  await expect(statusOf(page, t("me.notice.two-step"))).toBeVisible();
  await expect(verification(page)).toHaveCount(0);
  expect(writes.slice(sent)).toEqual([WRONG_PASSWORD, NEW].map((password) => ({ call: "PUT /v1/me/two-step", body: { twoStep: "every_login", verification: { password } } })));
});
