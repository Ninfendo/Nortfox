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
import { ANOTHER_IN_COMPANY, COMPANY_B, NO_METHODS, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { groupedRecoveryCode } from "./recovery-page.tsx";

const { t } = translator("sv", sv);

const RECOVERY_CODE = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";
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
    await expect.element(mobileField()).toHaveAccessibleDescription("Made-up detail of a bad number.");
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
});

describe("nothing kept (W5)", () => {
  it("keeps the recovery code, the mailed code and the addresses in no storage and no history state, through both calls", async () => {
    const app = await renderAppInHistory(recoveryClient().client, "/login/recovery");
    await fillStart("email");
    // Between the two calls the page holds the address and the recovery code, in memory only.
    await expect.element(emailCodeField()).toBeVisible();
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    await expectNowhere("elin@example.com");
    await expectNowhere(NEW_EMAIL);
    await emailCodeField().fill("123456");
    await expectNowhere("123456");
    await verifyButton().click();
    await expect.element(page.getByText(t("recovery.email-done"))).toBeVisible();
    expect(app.location()).toBe("/login");
    await expectNowhere(RECOVERY_CODE);
    await expectNowhere("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    await expectNowhere("123456");
    await expectNowhere("elin@example.com");
    await expectNowhere(NEW_EMAIL);
    // The router holds the login page's notice as its message, by its key: neither the key nor the text is kept.
    await expectNowhere("recovery.email-done");
    await expectNowhere(t("recovery.email-done"));
  });
});
