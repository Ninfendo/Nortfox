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
import { ANOTHER_IN_COMPANY, NO_METHODS, SIGNED_OUT, fakeClient, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { groupedRecoveryCode } from "./recovery-page.tsx";

const { t } = translator("sv", sv);

const RECOVERY_CODE = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";
const NEW_MOBILE = "070-174 06 07";
const NEW_EMAIL = "elin.ny@example.org";
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.restoreAllMocks();
});

/** A browser with the session given, or none, and the operations of the screen and of the login page after it. */
function recoveryClient(options: { readonly session?: Session | undefined } & Partial<Operations> = {}) {
  const { session, ...rest } = options;
  const browser: { session: Session | undefined } = { session };
  const client = fakeClient({
    getSession: () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session)),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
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
    await expect.element(page.getByRole("radio", { name: t("recovery.mobile") })).toHaveAttribute("aria-checked", "true");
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
    await emailCodeField().fill("12 34-56");
    await expect.element(emailCodeField()).toHaveValue("123456");
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("recovery.email-done"))).toBeVisible();
    expect(useRecoveryCode.mock.calls.map(([input]) => input)).toEqual([
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, email: NEW_EMAIL },
      { identifier: "elin@example.com", recoveryCode: RECOVERY_CODE, emailCode: "123456" },
    ]);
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
    await expect.element(emailCodeField()).toHaveFocus();
  });

  it.each([
    ["email-taken", 422],
    ["mail-not-configured", 422],
    ["too-many-attempts", 429],
  ] as const)("shows %s with the server's text", async (code, status) => {
    await renderApp(recoveryClient({ useRecoveryCode: () => Promise.reject(refusal(status, code, `Made-up detail of ${code}.`)) }).client, "/login/recovery");
    await fillStart("email");
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(`Made-up detail of ${code}.`)).toBeVisible();
    await expect.element(alert).toHaveAttribute("data-look", status === 429 ? "warning" : "refusal");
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
    await expect.element(mobileField()).toHaveFocus();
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
    await expect.element(page.getByText(t("recovery.email-code-missing"))).toBeVisible();
    expect(useRecoveryCode).toHaveBeenCalledTimes(1);
  });

  it("sends the code grouped when Enter in its field sends the form, before the field is left, in both calls", async () => {
    const useRecoveryCode = vi.fn<Operations["useRecoveryCode"]>(() => Promise.resolve());
    await renderApp(recoveryClient({ useRecoveryCode }).client, "/login/recovery");
    await emailField().fill("elin@example.com");
    await page.getByRole("radio", { name: t("recovery.personal-email") }).click();
    await newEmailField().fill(NEW_EMAIL);
    await codeField().fill("abcd efgh ijkl mnop qrst uvwx yz ");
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
    await codeField().fill("abcd efgh ijkl mnop qrst uvwx yz");
    await emailField().click();
    await expect.element(codeField()).toHaveValue(RECOVERY_CODE);
    await codeField().fill("not a code");
    await emailField().click();
    await expect.element(codeField()).toHaveValue("not a code");
    expect(groupedRecoveryCode("ABCDEFGHIJKLMNOPQRSTUVWXYZ")).toBe(RECOVERY_CODE);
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
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });
});

describe("nothing kept (W5)", () => {
  it("keeps the recovery code and the mailed code in no storage and no history state, through both calls", async () => {
    const app = await renderAppInHistory(recoveryClient().client, "/login/recovery");
    await fillStart("email");
    // Between the two calls the page holds the address and the recovery code, in memory only.
    await expect.element(emailCodeField()).toBeVisible();
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    await emailCodeField().fill("123456");
    await expectNowhere("123456");
    await verifyButton().click();
    await expect.element(page.getByText(t("recovery.email-done"))).toBeVisible();
    expect(app.location()).toBe("/login");
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    await expectNowhere("123456");
    // The router holds the login page's notice as its message, by its key: neither the key nor the text is kept.
    await expectNowhere("recovery.email-done");
    await expectNowhere(t("recovery.email-done"));
  });
});
