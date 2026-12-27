// SPDX-License-Identifier: AGPL-3.0-only

// BankID is offered on no page that gives out a way to sign in (issue #153,
// section 8; docs/design/screens/login.md, section 4): not on the reset
// request and the reset page, not on the recovery screen, and not on the
// invitation page, in none of their steps. BankID's agreement forbids using
// it to give out, confirm or reset another way to sign in. The install has
// BankID and its logo here, and the login page of the same client offers it,
// so what these pages lack is their own choice. The server refuses a BankID
// order at the same doors (bankid-doors.db.test.ts). The addresses, the
// tokens and the people are made up.

import type { Invitation, Operations } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, NO_LINKS, SIGNED_OUT, fakeClient, refusal } from "../../test/fake-client.ts";
import { settle } from "../../test/held-clock.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

const RESET = "/password-reset/nfp_MadeUpResetTokenOfTheDoorsTest_0000000001";
const INVITED = "/invitations/nfi_MadeUpInvitationTokenOfTheDoorsTest_0001";
const RECOVERY_CODE = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";

const INVITATION: Invitation = {
  name: "Nora Vik",
  firstName: "Nora",
  lastName: "Vik",
  email: "nora.vik@example.org",
  expiresAt: "2090-03-15T09:00:00.000Z",
  companyName: COMPANY.name,
  inviterName: "Elsa Lind",
};

/** An install with BankID and its logo, for a person who is not signed in. */
function clientOf(methods: Partial<Operations> = {}): Operations {
  return fakeClient({
    getSession: () => Promise.reject(SIGNED_OUT()),
    getLoginMethods: () => Promise.resolve({ bankId: true, oidcProviders: [], logos: ["bankid"] }),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    getInvitation: () => Promise.resolve(INVITATION),
    requestPasswordReset: () => Promise.resolve(),
    useRecoveryCode: () => Promise.resolve(),
    ...methods,
  });
}

/** Whether the page names BankID or e-legitimation in any way: a text, a control's name, a picture's address. */
async function offersBankId(): Promise<boolean> {
  // An answer of getLoginMethods has come and shows, if the page asked for it.
  await settle();
  return /bank[-_ ]?id|e-legitimation/iu.test(document.body.outerHTML);
}

const button = (name: string) => page.getByRole("button", { name });

describe("an install with BankID", () => {
  it("offers it on the login page, as the other tests here would see it", async () => {
    await renderApp(clientOf(), "/login");
    await expect.element(button(t("login.with-bankid"))).toBeVisible();
    expect(await offersBankId()).toBe(true);
  });
});

describe("the pages of a password reset offer no BankID", () => {
  it("not where the reset is asked for, nor once the mail is on its way", async () => {
    await renderApp(clientOf(), "/login/forgot");
    await expect.element(page.getByLabelText(t("forgot.email"))).toBeVisible();
    expect(await offersBankId()).toBe(false);
    await page.getByLabelText(t("forgot.email")).fill("nora.vik@example.org");
    await button(t("forgot.send")).click();
    await expect.element(page.getByLabelText(t("forgot.email"))).not.toBeInTheDocument();
    expect(await offersBankId()).toBe(false);
  });

  it("not where the new password is chosen, nor for a link that no longer works", async () => {
    await renderApp(clientOf({ resetPassword: () => Promise.reject(refusal(422, "reset-link-invalid", "Made-up detail of reset-link-invalid.")) }), RESET);
    const password = page.getByLabelText(t("reset.new-password"), { exact: true });
    await expect.element(password).toBeVisible();
    expect(await offersBankId()).toBe(false);
    await password.fill("noras nya lösenord i testet");
    await button(t("reset.verify")).click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(await offersBankId()).toBe(false);
  });
});

describe("the recovery screen offers no BankID", () => {
  it("in its first step, nor in the mailed code's", async () => {
    await renderApp(clientOf(), "/login/recovery");
    await expect.element(page.getByLabelText(t("recovery.email"))).toBeVisible();
    expect(await offersBankId()).toBe(false);
    await page.getByLabelText(t("recovery.email")).fill("nora.vik@example.org");
    await page.getByLabelText(t("recovery.code")).fill(RECOVERY_CODE);
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await page.getByLabelText(t("recovery.new-email")).fill("nora@example.com");
    expect(await offersBankId()).toBe(false);
    await button(t("recovery.continue")).click();
    await expect.element(page.getByLabelText(t("recovery.email-code"))).toBeVisible();
    expect(await offersBankId()).toBe(false);
  });
});

describe("the invitation page offers no BankID", () => {
  it("before the choice, nor on the way to a new NortFox ID, nor on that of a sign-in", async () => {
    await renderApp(clientOf(), INVITED);
    const existing = page.getByRole("radio", { name: t("invitation.existing-identity") });
    await expect.element(existing).toBeVisible();
    expect(await offersBankId()).toBe(false);
    await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
    await expect.element(button(t("invitation.create"))).toBeVisible();
    expect(await offersBankId()).toBe(false);
    await existing.click();
    await expect.element(button(t("login.submit"))).toBeVisible();
    expect(await offersBankId()).toBe(false);
  });

  it("for a link that no longer works", async () => {
    await renderApp(clientOf({ getInvitation: () => Promise.reject(refusal(422, "invitation-invalid", "Made-up detail of invitation-invalid.")) }), INVITED);
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(await offersBankId()).toBe(false);
  });
});
