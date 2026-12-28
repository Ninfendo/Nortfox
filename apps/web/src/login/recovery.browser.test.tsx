// SPDX-License-Identifier: AGPL-3.0-only

// The recovery screen, /login/recovery (issue #13, W5; plan 2.17;
// docs/design/screens/login.md, section 9). With the e-mail address and a
// recovery code, a signed-out person sets a new mobile number, in one call,
// or a new e-mail address and then the code mailed there, in a second call
// that repeats the address and the recovery code. Then the login page says
// so. recovery-failed gets one text, a wrong mailed code shows on its
// field, and email-taken, mail-not-configured and too-many-attempts show
// the server's text. The recovery code is kept nowhere. The addresses, the
// numbers and the codes are made up.

import type { Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, COMPANY_B, NO_LINKS, NO_METHODS, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { groupedRecoveryCode } from "./recovery-page.tsx";

const { t } = translator("sv", sv);

/** Letters and the digits 2 to 7, as the server's codes have. */
const RECOVERY_CODE = "A2C4-E6G7-I3K5-M2O4-Q6S7-U3W5-Y2";
const PLAIN_RECOVERY_CODE = RECOVERY_CODE.replaceAll("-", "");
/** The code as a person may write it down. */
const TYPED_RECOVERY_CODE = "a2c4 e6g7 i3k5 m2o4 q6s7 u3w5 y2";
const NEW_MOBILE = "070-174 06 07";
const NEW_EMAIL = "elin.ny@example.org";
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(414, 896);
});

/** A browser with the session given, or none, and the operations of the screen and of the login page after it. */
function recoveryClient(options: { readonly session?: Session | undefined } & Partial<Operations> = {}) {
  const { session, ...rest } = options;
  const browser: { session: Session | undefined } = { session };
  const client = fakeClient({
    getSession: () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session)),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    useRecoveryCode: () => Promise.resolve(),
    logout: () => {
      browser.session = undefined;
      return Promise.resolve();
    },
    ...rest,
  });
  return { client, browser };
}

const emailField = () => page.getByLabelText(t("recovery.email"));
const codeField = () => page.getByLabelText(t("recovery.code"));
const mobileField = () => page.getByLabelText(t("recovery.new-mobile"));
const newEmailField = () => page.getByLabelText(t("recovery.new-email"));
const emailCodeField = () => page.getByLabelText(t("recovery.email-code"));
const continueButton = () => page.getByRole("button", { name: t("recovery.continue") });
const verifyButton = () => page.getByRole("button", { name: t("recovery.verify") });
const loginShown = () => page.getByLabelText(t("login.identifier"));
const retryButton = () => page.getByRole("button", { name: t("outside.retry") });
/** The form's message after the server failed. */
const serverFailed = () => page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("recovery.not-changed") }));
/** The text of each primary button that shows: one per view (rules.md, section 7). */
const primaries = () => [...document.querySelectorAll(".cn-button-variant-default")].filter((button) => button.checkVisibility()).map((button) => button.textContent);

async function fillStart(change: "mobile" | "email"): Promise<void> {
  await emailField().fill("elin@example.com");
  await codeField().fill(RECOVERY_CODE);
  if (change === "mobile") {
    await mobileField().fill(NEW_MOBILE);
  } else {
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await newEmailField().fill(NEW_EMAIL);
  }
  await continueButton().click();
}

describe("the recovery screen (W5)", () => {
  it("opens from the login page's link Använd återställningskod, and says what it is for", async () => {
    const app = await renderApp(recoveryClient().client, "/login");
    await page.getByRole("link", { name: t("login.use-recovery-code") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("recovery.title") })).toBeVisible();
    await expect.element(page.getByText(t("recovery.intro"))).toBeVisible();
    await expect.element(page.getByText(t("recovery.lost-app"))).toBeVisible();
    await expect.element(emailField()).toHaveFocus();
    await expect.element(codeField()).toHaveAttribute("autocomplete", "off");
    // The code is a secret, shown as text: a browser's spell checker may send what it checks to a server.
    await expect.element(codeField()).toHaveAttribute("spellcheck", "false");
    // The choice has the name of its question, so a screen reader reads it with the two radios.
    const choice = page.getByRole("radiogroup", { name: t("recovery.what") });
    await expect.element(choice.getByRole("radio", { name: t("recovery.mobile") })).toHaveAttribute("aria-checked", "true");
    await expect.element(choice.getByRole("radio", { name: t("recovery.personal-email") })).toHaveAttribute("aria-checked", "false");
    expect(app.location()).toBe("/login/recovery");
  });

  it("sets a new mobile number from the e-mail address and the code, in one call, and the login page says so", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    const app = await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(page.getByRole("status").getByText(t("recovery.mobile-done"))).toBeVisible();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([{ identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, mobile: NEW_MOBILE }]);
  });

  it("sets a new e-mail address, then takes the mailed code in a second call that repeats the address and the recovery code, and the login page says so", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await expect.element(page.getByText(t("recovery.code-sent", { address: NEW_EMAIL }))).toBeVisible();
    await expect.element(emailCodeField()).toHaveFocus();
    await expect.element(emailCodeField()).toHaveAttribute("autocomplete", "one-time-code");
    await expect.element(emailCodeField()).toHaveAttribute("inputmode", "numeric");
    await expect.element(emailCodeField()).toHaveAttribute("spellcheck", "false");
    await emailCodeField().fill("12 34-56");
    await expect.element(emailCodeField()).toHaveValue("123456");
    // Six digits, never a seventh.
    await emailCodeField().fill("1234567");
    await expect.element(emailCodeField()).toHaveValue("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, email: NEW_EMAIL },
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
  });

  it("ends the change that the first call asked for, also when the person changes the fields while that call runs: the second step names the address that got the code", async () => {
    const answer = deferred<undefined>();
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockReturnValueOnce(answer.promise).mockResolvedValue(undefined);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    await emailField().fill("annan@example.com");
    await codeField().fill("ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZ");
    await newEmailField().fill("fel@example.org");
    answer.resolve(undefined);
    await expect.element(emailCodeField()).toHaveFocus();
    await expect.element(page.getByText(t("recovery.code-sent", { address: NEW_EMAIL }))).toBeVisible();
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, email: NEW_EMAIL },
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
  });

  it("keeps Fortsätt, and Verifiera of the second step, busy while each call runs, so a second click and Enter send nothing", async () => {
    const first = deferred<undefined>();
    const second = deferred<undefined>();
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    await continueButton().click({ force: true });
    await newEmailField().click();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
    first.resolve(undefined);
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    await verifyButton().click({ force: true });
    await emailCodeField().click();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(useRecoveryCode).toHaveBeenCalledTimes(2);
    second.resolve(undefined);
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
  });

  it("does not scroll sideways at 360 px in the second step, for a new address of 51 characters", async () => {
    const long = "alexandra.fjallstrom@ekonomiavdelningen.example.org";
    await page.viewport(360, 800);
    await renderApp(recoveryClient().client, "/login/recovery");
    await emailField().fill("elin@example.com");
    await codeField().fill(RECOVERY_CODE);
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await newEmailField().fill(long);
    await continueButton().click();
    await expect.element(page.getByText(t("recovery.code-sent", { address: long }))).toBeVisible();
    await document.fonts.ready;
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  });

  it("gives one text for recovery-failed, for an unknown address and a wrong or used code alike, not the server's", async () => {
    await renderApp(recoveryClient({ useRecoveryCode: () => Promise.reject(refusal(422, "recovery-failed", "Made-up detail of recovery-failed.")) }).client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(page.getByRole("alert").getByText(t("recovery.failed"))).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(page.getByText("Made-up detail of recovery-failed.").elements()).toEqual([]);
  });

  it("shows a wrong mailed code, verification-failed at /emailCode, on the code's field", async () => {
    const useRecoveryCode = vi
      .fn<Operations["useRecoveryCode"]>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(refusal(422, "verification-failed", "Made-up detail of verification-failed.", { pointer: "/emailCode" }));
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("000000");
    await verifyButton().click();
    await expect.element(page.getByText(t("recovery.email-code-wrong"))).toBeVisible();
    await expect.element(emailCodeField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(emailCodeField()).toHaveAccessibleDescription(t("recovery.email-code-wrong"));
    await expect.element(emailCodeField()).toHaveFocus();
  });

  it.each([
    ["mail-not-configured", 422],
    ["too-many-attempts", 429],
  ] as const)("shows %s with the server's text", async (code, status) => {
    await renderApp(recoveryClient({ useRecoveryCode: () => Promise.reject(refusal(status, code, `Made-up detail of ${code}.`)) }).client, "/login/recovery");
    await fillStart("email");
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(`Made-up detail of ${code}.`)).toBeVisible();
    await expect.element(alert).toHaveAttribute("data-look", status === 429 ? "warning" : "refusal");
  });

  it("shows email-taken, which the second call gets at /email, with the server's text over the second step, which has no such field", async () => {
    const useRecoveryCode = vi
      .fn<Operations["useRecoveryCode"]>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(refusal(422, "email-taken", "Made-up detail of email-taken.", { pointer: "/email" }));
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123456");
    await verifyButton().click();
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText("Made-up detail of email-taken.")).toBeVisible();
    await expect.element(alert).toHaveAttribute("data-look", "refusal");
    await expect.element(alert).toHaveFocus();
    await expect.element(emailCodeField()).toBeVisible();
    await expect.element(emailCodeField()).not.toHaveAttribute("aria-invalid", "true");
  });

  /** A 400 of one field, by its pointer. */
  const badField = (pointer: string) => refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: `Made-up detail of ${pointer}.`, pointer }] });

  it.each([
    ["/identifier", "mobile", emailField],
    ["/recoveryCode", "mobile", codeField],
    ["/mobile", "mobile", mobileField],
    ["/email", "email", newEmailField],
    ["/emailCode", "email", emailCodeField],
  ] as const)("shows a field problem at %s on its field, with focus there, and takes it away when the next try gets another answer", async (pointer, change, field) => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>();
    if (pointer === "/emailCode") {
      useRecoveryCode.mockResolvedValueOnce(undefined);
    }
    useRecoveryCode.mockRejectedValueOnce(badField(pointer)).mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart(change);
    if (pointer === "/emailCode") {
      await emailCodeField().fill("123456");
      await verifyButton().click();
    }
    await expect.element(field()).toHaveAccessibleDescription(`Made-up detail of ${pointer}.`);
    await expect.element(field()).toHaveAttribute("aria-invalid", "true");
    await expect.element(field()).toHaveFocus();
    // The text stands on its field alone, in no message at the top.
    expect(page.getByText(`Made-up detail of ${pointer}.`).elements()).toHaveLength(1);
    expect(page.getByText("Made-up detail of invalid-request.").elements()).toEqual([]);
    await (pointer === "/emailCode" ? verifyButton() : continueButton()).click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("recovery.not-changed") }))).toBeVisible();
    await expect.element(field()).toHaveAccessibleDescription("");
    await expect.element(field()).not.toHaveAttribute("aria-invalid", "true");
    expect(page.getByText(`Made-up detail of ${pointer}.`).elements()).toEqual([]);
  });

  it("shows each of two field problems of the server on its field, with focus on the first (login.md, section 1)", async () => {
    const refused = refusal(400, "invalid-request", "Made-up detail of invalid-request.", {
      errors: [
        { code: "too-long", detail: "Made-up detail of a long address.", pointer: "/identifier" },
        { code: "bad-format", detail: "Made-up detail of a bad new address.", pointer: "/email" },
      ],
    });
    await renderApp(recoveryClient({ useRecoveryCode: () => Promise.reject(refused) }).client, "/login/recovery");
    await fillStart("email");
    await expect.element(emailField()).toHaveAccessibleDescription("Made-up detail of a long address.");
    await expect.element(newEmailField()).toHaveAccessibleDescription("Made-up detail of a bad new address.");
    await expect.element(emailField()).toHaveFocus();
    expect(page.getByText("Made-up detail of invalid-request.").elements()).toEqual([]);
  });

  it.each([
    ["/mobile", "mobile", t("recovery.personal-email")],
    ["/email", "email", t("recovery.mobile")],
  ] as const)("shows a field problem at %s as the form's message, with focus on it, when the person chose the other change while the call ran, which took the field away", async (pointer, change, other) => {
    const held = deferred<undefined>();
    await renderApp(recoveryClient({ useRecoveryCode: () => held.promise }).client, "/login/recovery");
    await fillStart(change);
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    await page.getByRole("radio", { name: other }).click();
    await expect.element(change === "mobile" ? newEmailField() : mobileField()).toBeVisible();
    held.reject(badField(pointer));
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(`Made-up detail of ${pointer}.`)).toBeVisible();
    await expect.element(alert).toHaveAttribute("data-look", "refusal");
    await expect.element(alert).toHaveFocus();
    expect(document.querySelectorAll("[aria-invalid=true]")).toHaveLength(0);
  });

  it("shows a wrong mailed code as the form's message, with focus on it, when the person went back to the first step while Verifiera ran, and the next second step starts with no error", async () => {
    const held = deferred<undefined>();
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockResolvedValueOnce(undefined).mockReturnValueOnce(held.promise).mockResolvedValueOnce(undefined);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("000000");
    await verifyButton().click();
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    await page.getByRole("button", { name: t("recovery.back") }).click();
    await expect.element(emailField()).toHaveFocus();
    held.reject(refusal(422, "verification-failed", "Made-up detail of verification-failed.", { pointer: "/emailCode" }));
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(t("recovery.email-code-wrong"))).toBeVisible();
    await expect.element(alert).toHaveFocus();
    await codeField().fill(RECOVERY_CODE);
    await continueButton().click();
    await expect.element(emailCodeField()).toHaveFocus();
    await expect.element(emailCodeField()).not.toHaveAttribute("aria-invalid", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows no message of the first step over the second one, when Försök igen sends the mail after the server failed", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce(undefined);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await expect.element(page.getByRole("alert")).toBeVisible();
    await retryButton().click();
    await expect.element(emailCodeField()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it.each([
    ["the server's failure", refusal(500, "internal-error", "Made-up detail.")],
    ["recovery-failed", refusal(422, "recovery-failed", "Made-up detail of recovery-failed.")],
  ])("shows no message of the second step over the first one after Tillbaka: %s", async (_case, refused) => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(refused);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await page.getByRole("button", { name: t("recovery.back") }).click();
    await expect.element(emailField()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows a field problem on its field, and says what is missing on each empty field with no call", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() =>
      Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: "Made-up detail of a bad number.", pointer: "/mobile" }] })),
    );
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await continueButton().click();
    await expect.element(page.getByText(t("recovery.email-missing"))).toBeVisible();
    await expect.element(page.getByText(t("recovery.code-missing"))).toBeVisible();
    await expect.element(page.getByText(t("recovery.new-mobile-missing"))).toBeVisible();
    await expect.element(emailField()).toHaveFocus();
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await continueButton().click();
    await expect.element(page.getByText(t("recovery.new-email-missing"))).toBeVisible();
    expect(useRecoveryCode).not.toHaveBeenCalled();
    await page.getByRole("radio", { name: t("recovery.mobile") }).click();
    await fillStart("mobile");
    await expect.element(page.getByText("Made-up detail of a bad number.")).toBeVisible();
    await expect.element(mobileField()).toHaveAccessibleDescription("Made-up detail of a bad number.");
    await expect.element(mobileField()).toHaveFocus();
  });

  it("takes a field of spaces alone for an empty one: each says what is missing, with no call", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await emailField().fill("  ");
    await codeField().fill("  ");
    await mobileField().fill("  ");
    await continueButton().click();
    await expect.element(emailField()).toHaveAccessibleDescription(t("recovery.email-missing"));
    await expect.element(codeField()).toHaveAccessibleDescription(t("recovery.code-missing"));
    await expect.element(mobileField()).toHaveAccessibleDescription(t("recovery.new-mobile-missing"));
    await expect.element(emailField()).toHaveFocus();
    await emailField().fill("elin@example.com");
    await codeField().fill(RECOVERY_CODE);
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await newEmailField().fill("  ");
    await continueButton().click();
    await expect.element(newEmailField()).toHaveAccessibleDescription(t("recovery.new-email-missing"));
    await expect.element(newEmailField()).toHaveFocus();
    expect(useRecoveryCode).not.toHaveBeenCalled();
  });

  it.each([
    ["with one character too few", "a2c4 e6g7 i3k5 m2o4 q6s7 u3w5 y"],
    ["with one character too many", `${RECOVERY_CODE}A`],
    ["with a digit that no code has", RECOVERY_CODE.replace("2", "1")],
  ])("says what a recovery code holds on its field, with no call, for a code %s", async (_case, code) => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await emailField().fill("elin@example.com");
    await codeField().fill(code);
    await mobileField().fill(NEW_MOBILE);
    await continueButton().click();
    await expect.element(codeField()).toHaveAccessibleDescription(t("recovery.code-form"));
    await expect.element(codeField()).toHaveFocus();
    // What the person wrote stays, to mend.
    await expect.element(codeField()).toHaveValue(code);
    expect(useRecoveryCode).not.toHaveBeenCalled();
    await codeField().fill(RECOVERY_CODE);
    await continueButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.mobile-done"))).toBeVisible();
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["with one character too few", "a2c4 e6g7 i3k5 m2o4 q6s7 u3w5 y", t("recovery.code-form")],
    ["left out", "", t("recovery.code-missing")],
  ])("Försök igen of the first step says what is wrong with a code %s too, on its field with focus there, and sends nothing", async (_case, code, text) => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(serverFailed()).toBeVisible();
    await codeField().fill(code);
    await mobileField().fill("");
    await retryButton().click();
    await expect.element(codeField()).toHaveAccessibleDescription(text);
    await expect.element(mobileField()).toHaveAccessibleDescription(t("recovery.new-mobile-missing"));
    await expect.element(codeField()).toHaveFocus();
    expect(serverFailed().elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
  });

  it("Försök igen asks for the recovery code that Tillbaka cleared, when Verifiera failed after the person went back, and sends nothing", async () => {
    const held = deferred<undefined>();
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockResolvedValueOnce(undefined).mockReturnValueOnce(held.promise);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    await page.getByRole("button", { name: t("recovery.back") }).click();
    held.reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(serverFailed()).toBeVisible();
    await retryButton().click();
    await expect.element(codeField()).toHaveAccessibleDescription(t("recovery.code-missing"));
    await expect.element(codeField()).toHaveFocus();
    expect(useRecoveryCode).toHaveBeenCalledTimes(2);
  });

  it("Försök igen of the second step asks for the six digits of the mailed code too, on its field with focus there, and sends nothing", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockResolvedValueOnce(undefined).mockRejectedValue(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(serverFailed()).toBeVisible();
    await emailCodeField().fill("12");
    await retryButton().click();
    await expect.element(emailCodeField()).toHaveAccessibleDescription(t("recovery.email-code-missing"));
    await expect.element(emailCodeField()).toHaveFocus();
    expect(serverFailed().elements()).toEqual([]);
    expect(useRecoveryCode).toHaveBeenCalledTimes(2);
  });

  it("takes a failed try's message away when the person then sends an empty field, and while the next try runs", async () => {
    const held = deferred<undefined>();
    const useRecoveryCode = vi
      .fn<Operations["useRecoveryCode"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockRejectedValueOnce(refusal(422, "recovery-failed", "Made-up detail of recovery-failed."))
      .mockReturnValueOnce(held.promise);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(serverFailed()).toBeVisible();
    await mobileField().fill("");
    await continueButton().click();
    await expect.element(mobileField()).toHaveAccessibleDescription(t("recovery.new-mobile-missing"));
    expect(serverFailed().elements()).toEqual([]);
    await mobileField().fill(NEW_MOBILE);
    await continueButton().click();
    await expect.element(page.getByRole("alert").getByText(t("recovery.failed"))).toBeVisible();
    await continueButton().click();
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    held.resolve(undefined);
    await expect.element(page.getByRole("status").getByText(t("recovery.mobile-done"))).toBeVisible();
  });

  it("gives both address fields the keyboard of an address, and no help that would change what is typed", async () => {
    await renderApp(recoveryClient().client, "/login/recovery");
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    for (const field of [emailField(), newEmailField()]) {
      await expect.element(field).toHaveAttribute("inputmode", "email");
      await expect.element(field).toHaveAttribute("autocomplete", "email");
      await expect.element(field).toHaveAttribute("autocapitalize", "none");
      await expect.element(field).toHaveAttribute("spellcheck", "false");
    }
  });

  it("sends both addresses as typed at a domain with å, ä or ö, which the server takes in Unicode alone, with no space around them", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await userEvent.type(emailField(), " elin@företaget.example ");
    await codeField().fill(RECOVERY_CODE);
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await userEvent.type(newEmailField(), " elin.ny@företaget.example ");
    await continueButton().click();
    await expect.element(page.getByText(t("recovery.code-sent", { address: "elin.ny@företaget.example" }))).toBeVisible();
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@företaget.example", recoveryCode: RECOVERY_CODE, email: "elin.ny@företaget.example" },
      { identifier: "elin@företaget.example", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
  });

  it("shows a refusal whose field problems name no field of the screen as the form's message", async () => {
    await renderApp(
      recoveryClient({
        useRecoveryCode: () => Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "unknown-field", detail: "Made-up detail of another field.", pointer: "/other" }] })),
      }).client,
      "/login/recovery",
    );
    await fillStart("mobile");
    await expect.element(page.getByRole("alert").getByText("Made-up detail of invalid-request.")).toBeVisible();
    expect(page.getByText("Made-up detail of another field.").elements()).toEqual([]);
  });

  it("asks for the six digits of the mailed code before it sends it", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123");
    await verifyButton().click();
    await expect.element(emailCodeField()).toHaveAccessibleDescription(t("recovery.email-code-missing"));
    await expect.element(emailCodeField()).toHaveFocus();
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
  });

  it("sends the code grouped when Enter in its field sends the form, before the field is left, in both calls", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await emailField().fill("elin@example.com");
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await newEmailField().fill(NEW_EMAIL);
    await codeField().fill(`${TYPED_RECOVERY_CODE} `);
    await expect.element(codeField()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(emailCodeField()).toHaveFocus();
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, email: NEW_EMAIL },
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
  });

  it("goes back from the second step to the first with Tillbaka, with the address, the choice and the new address kept and the codes cleared", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    const app = await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await expect.element(emailCodeField()).toHaveFocus();
    await emailCodeField().fill("123456");
    // Step 2's Tillbaka returns to step 1 on the same page (rules.md, section 3): no link to the login page there.
    expect(page.getByRole("link", { name: t("recovery.back") }).elements()).toEqual([]);
    await page.getByRole("button", { name: t("recovery.back") }).click();
    await expect.element(emailField()).toHaveFocus();
    expect(app.location()).toBe("/login/recovery");
    await expect.element(emailField()).toHaveValue("elin@example.com");
    await expect.element(page.getByRole("radio", { name: t("recovery.personal-email") })).toHaveAttribute("aria-checked", "true");
    await expect.element(newEmailField()).toHaveValue(NEW_EMAIL);
    // The recovery code and the mailed code are secrets: they are cleared.
    await expect.element(codeField()).toHaveValue("");
    await expect.element(page.getByRole("link", { name: t("recovery.back") })).toBeVisible();
    await codeField().fill(RECOVERY_CODE);
    await continueButton().click();
    await expect.element(emailCodeField()).toHaveValue("");
    expect(useRecoveryCode).toHaveBeenCalledTimes(2);
  });

  it("groups the recovery code when its field is left, in any letter case, with or without hyphens", async () => {
    await renderApp(recoveryClient().client, "/login/recovery");
    await codeField().fill(TYPED_RECOVERY_CODE);
    await emailField().click();
    await expect.element(codeField()).toHaveValue(RECOVERY_CODE);
    await codeField().fill("not a code");
    await emailField().click();
    await expect.element(codeField()).toHaveValue("not a code");
    expect(groupedRecoveryCode(PLAIN_RECOVERY_CODE)).toBe(RECOVERY_CODE);
    expect(groupedRecoveryCode("abcd-efgh")).toBe("abcd-efgh");
  });

  it("shows what did not happen when the server failed, and Försök igen is a new call", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID })).mockResolvedValueOnce(undefined);
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("recovery.not-changed") }))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByText(t("recovery.mobile-done"))).toBeVisible();
    expect(useRecoveryCode).toHaveBeenCalledTimes(2);
  });

  it("keeps focus on Försök igen, busy, while it sends the call again, also when that try fails offline: the message stays, and it needs a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const held = deferred<undefined>();
    const useRecoveryCode = vi
      .fn<Operations["useRecoveryCode"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockReturnValueOnce(held.promise)
      .mockRejectedValueOnce(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: "Made-up detail of a bad number.", pointer: "/mobile" }] }));
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("mobile");
    const message = page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("recovery.not-changed") }));
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => useRecoveryCode.mock.calls.length).toBe(2);
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(retryButton()).toHaveFocus();
    online.mockReturnValue(false);
    held.reject(new TypeError("Failed to fetch"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(message).toBeVisible();
    await expect.element(retryButton()).toHaveFocus();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await userEvent.keyboard("{Enter}");
    // The next answer takes the message away.
    await expect.element(page.getByText("Made-up detail of a bad number.")).toBeVisible();
    await expect.element(mobileField()).toHaveFocus();
    expect(message.elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
  });

  it("shows the bar when a call fails because the browser went offline, and every action needs a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await renderApp(
      recoveryClient({
        useRecoveryCode: () => {
          online.mockReturnValue(false);
          return Promise.reject(new TypeError("Failed to fetch"));
        },
      }).client,
      "/login/recovery",
    );
    await fillStart("mobile");
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(continueButton()).toHaveAttribute("aria-disabled", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("gives Verifiera of the second step the reason while the browser is offline, and it sends nothing", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123456");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(verifyButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(verifyButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await verifyButton().click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
  });

  it("goes back to the login page with Tillbaka", async () => {
    const app = await renderApp(recoveryClient().client, "/login/recovery");
    await page.getByRole("link", { name: t("recovery.back") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("with a session live, shows the notice in place, and Logga in logs that session out with a key, then shows the login page with it", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = recoveryClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    const app = await renderApp(client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(page.getByRole("status").getByText(t("recovery.mobile-done"))).toBeVisible();
    // The notice took the form's place: focus moves to it.
    await expect.element(page.getByRole("status")).toHaveFocus();
    expect(app.location()).toBe("/login/recovery");
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(loginShown()).toBeVisible();
    await expect.element(page.getByRole("status").getByText(t("recovery.mobile-done"))).toBeVisible();
    expect(logout.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
  });

  it("with a session live, shows a failed logout in place, and Försök igen sends the same key", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = recoveryClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    await renderApp(client, "/login/recovery");
    await fillStart("mobile");
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    // One primary per view (login.md, section 1): Försök igen is no second one beside Logga in.
    expect(primaries()).toEqual([t("outside.sign-in-again")]);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });
});

/** Another tab tells of a change of the browser's session, and this tab has read it. */
async function anotherTabTells(news: "signed-in" | "signed-out" | "company"): Promise<void> {
  const other = new BroadcastChannel(TAB_CHANNEL);
  other.postMessage({ news });
  await new Promise((resolve) => setTimeout(resolve, 200));
  other.close();
}

describe("a change of the browser's session while the screen shows (W5)", () => {
  it.each([
    ["another tab signs a person in", "signed-in", undefined, ANOTHER_IN_COMPANY],
    ["another tab logs the person out", "signed-out", ANOTHER_IN_COMPANY, undefined],
    ["another tab chooses another company", "company", ANOTHER_IN_COMPANY, { ...ANOTHER_IN_COMPANY, company: COMPANY_B }],
  ] as const)("keeps the second step, and what the calls need, when %s: the mailed code still ends the change", async (_case, news, before, after) => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    const { client, browser } = recoveryClient({ session: before, useRecoveryCode });
    const app = await renderAppInHistory(client, "/login/recovery");
    await fillStart("email");
    await expect.element(emailCodeField()).toBeVisible();
    await emailCodeField().fill("123");
    browser.session = after;
    await anotherTabTells(news);
    await expect.element(emailCodeField()).toHaveValue("123");
    // The page holds it all in memory: the change of the session wrote nothing down.
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere("elin@example.com");
    await expectNowhere(NEW_EMAIL);
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, email: NEW_EMAIL },
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
    // With a session live now, the notice stands in place; with none, the login page shows it.
    expect(app.location()).toBe(after === undefined ? "/login" : "/login/recovery");
  });

  it("keeps the notice in place when the session moves to another company, and through the failed look of a session that cannot be read", async () => {
    const done = () => page.getByRole("status").getByText(t("recovery.mobile-done"));
    const session: { live: Session; readable: boolean } = { live: ANOTHER_IN_COMPANY, readable: true };
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    const { client } = recoveryClient({
      getSession: () => (session.readable ? Promise.resolve(session.live) : Promise.reject(refusal(500, "internal-error", "Made-up detail."))),
      useRecoveryCode,
    });
    await renderApp(client, "/login/recovery");
    await fillStart("mobile");
    await expect.element(done()).toBeVisible();
    session.live = { ...ANOTHER_IN_COMPANY, company: COMPANY_B };
    await anotherTabTells("company");
    await expect.element(done()).toBeVisible();
    session.readable = false;
    await anotherTabTells("company");
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    session.readable = true;
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(done()).toBeVisible();
    expect(continueButton().elements()).toEqual([]);
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the server fails", "nobody is signed in", undefined],
    ["the server fails", "another person is", ANOTHER_IN_COMPANY],
    ["the browser is offline", "nobody is signed in", undefined],
    ["the browser is offline", "another person is", ANOTHER_IN_COMPANY],
  ])("keeps the second step, what was filled in and the focus, hidden, while the session cannot be read since %s, and %s once it can (#231)", async (why, _who, after) => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    const session: { live: Session | undefined; readable: boolean } = { live: undefined, readable: true };
    const { client } = recoveryClient({
      getSession: () =>
        session.readable
          ? session.live === undefined
            ? Promise.reject(SIGNED_OUT())
            : Promise.resolve(session.live)
          : Promise.reject(why === "the server fails" ? refusal(500, "internal-error", "Made-up detail.") : dropped()),
      useRecoveryCode,
    });
    const app = await renderAppInHistory(client, "/login/recovery");
    await fillStart("email");
    await expect.element(emailCodeField()).toHaveFocus();
    await userEvent.keyboard("123");
    session.readable = false;
    if (why === "the browser is offline") {
      goOffline();
    }
    await anotherTabTells("signed-in");
    const look = why === "the server fails" ? page.getByRole("alert").getByText(t("app.session-failed")) : page.getByRole("status").getByText(t("app.session-offline"));
    await expect.element(look).toBeVisible();
    // Nothing of the page shows or is read out, and the page names one place: the look's.
    expect(emailCodeField().elements().filter((field) => field.checkVisibility())).toEqual([]);
    expect(page.getByRole("textbox").elements()).toEqual([]);
    expect(page.getByRole("main").elements()).toHaveLength(1);
    expect(document.querySelector("#content")).toBe(page.getByRole("main").element());
    session.live = after;
    session.readable = true;
    if (why === "the server fails") {
      await retryButton().click();
    } else {
      goOnline();
    }
    await expect.element(emailCodeField()).toBeVisible();
    expect(look.elements()).toEqual([]);
    await expect.element(emailCodeField()).toHaveValue("123");
    await expect.element(emailCodeField()).toHaveFocus();
    await userEvent.keyboard("456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, email: NEW_EMAIL },
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
    expect(app.location()).toBe(after === undefined ? "/login" : "/login/recovery");
  });

  it.each([
    ["its next step's field", () => Promise.resolve(), emailCodeField],
    ["the message of what failed", () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")), () => page.getByRole("alert")],
    ["the field that was refused", () => Promise.reject(refusal(400, "validation-failed", "Made-up detail.", { errors: [{ pointer: "/email", code: "invalid", detail: "Made-up text of the address." }] })), newEmailField],
  ])("shows, with focus on %s, what a call answered while the session could not be read (#231)", async (_what, answers, place) => {
    const answer = deferred<undefined>();
    const session = { readable: true };
    const { client } = recoveryClient({
      getSession: () => Promise.reject(session.readable ? SIGNED_OUT() : refusal(500, "internal-error", "Made-up detail.")),
      useRecoveryCode: () => answer.promise.then(answers),
    });
    await renderApp(client, "/login/recovery");
    await fillStart("email");
    session.readable = false;
    await anotherTabTells("signed-in");
    const look = page.getByRole("alert").getByText(t("app.session-failed"));
    await expect.element(look).toBeVisible();
    answer.resolve(undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(look).toBeVisible();
    session.readable = true;
    await retryButton().click();
    await expect.element(place()).toBeVisible();
    await expect.element(place()).toHaveFocus();
  });

  it("gives focus back to Verifiera while nothing has answered it, though the mailed code's field is there, and to that field once the server has refused the code while the session cannot be read (#231)", async () => {
    const answer = deferred<undefined>();
    const useRecoveryCode = vi
      .fn<Operations["useRecoveryCode"]>()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => answer.promise);
    const session = { readable: true };
    const { client } = recoveryClient({
      getSession: () => Promise.reject(session.readable ? SIGNED_OUT() : refusal(500, "internal-error", "Made-up detail.")),
      useRecoveryCode,
    });
    await renderApp(client, "/login/recovery");
    await fillStart("email");
    await emailCodeField().fill("123456");
    await verifyButton().click();
    await expect.poll(() => useRecoveryCode.mock.calls.length).toBe(2);
    await expect.element(verifyButton()).toHaveFocus();
    const look = page.getByRole("alert").getByText(t("app.session-failed"));
    session.readable = false;
    await anotherTabTells("signed-in");
    await expect.element(look).toBeVisible();
    session.readable = true;
    await retryButton().click();
    await expect.element(verifyButton()).toHaveFocus();
    session.readable = false;
    await anotherTabTells("signed-in");
    await expect.element(look).toBeVisible();
    answer.reject(refusal(422, "verification-failed", "Made-up detail of verification-failed.", { pointer: "/emailCode" }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    session.readable = true;
    await retryButton().click();
    await expect.element(emailCodeField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(emailCodeField()).toHaveFocus();
  });
});

describe("nothing kept (W5)", () => {
  it("keeps the recovery code, the mailed code and the addresses in no storage and no history state, through both calls", async () => {
    const app = await renderAppInHistory(recoveryClient().client, "/login/recovery");
    await fillStart("email");
    // Between the two calls the page holds the address and the recovery code, in memory only.
    await expect.element(emailCodeField()).toBeVisible();
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere(PLAIN_RECOVERY_CODE);
    await expectNowhere("elin@example.com");
    await expectNowhere(NEW_EMAIL);
    await emailCodeField().fill("123456");
    await expectNowhere("123456");
    await verifyButton().click();
    await expect.element(page.getByText(t("recovery.email-done"))).toBeVisible();
    expect(app.location()).toBe("/login");
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere(PLAIN_RECOVERY_CODE);
    await expectNowhere("123456");
    await expectNowhere("elin@example.com");
    await expectNowhere(NEW_EMAIL);
    // The router holds the login page's notice as its message, by its key: neither the key nor the text is kept.
    await expectNowhere("recovery.email-done");
    await expectNowhere(t("recovery.email-done"));
  });

  it("keeps the recovery code, which still works, and the addresses in no storage and no history state after the first step's link Tillbaka", async () => {
    const app = await renderAppInHistory(recoveryClient().client, "/login/recovery");
    await emailField().fill("elin@example.com");
    await codeField().fill(RECOVERY_CODE);
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await newEmailField().fill(NEW_EMAIL);
    // Nor in an attribute of its field, while the page shows it.
    await expect.element(codeField()).toHaveValue(RECOVERY_CODE);
    expect(document.documentElement.outerHTML).not.toContain(RECOVERY_CODE);
    await page.getByRole("link", { name: t("recovery.back") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere(PLAIN_RECOVERY_CODE);
    await expectNowhere("elin@example.com");
    await expectNowhere(NEW_EMAIL);
  });
});
