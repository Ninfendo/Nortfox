// SPDX-License-Identifier: AGPL-3.0-only

// "Glömt ditt lösenord?" and the reset page (issue #13, W4; plan 2.17;
// docs/design/screens/login.md, sections 3 and 8). The login page's link
// opens the reset request, /login/forgot, which asks for the e-mail address
// and answers the same for every address. The reset page,
// /password-reset/<token>, sets a new password with the token of its
// address and shows the login page with its notice; a bad password shows on
// its field, and reset-link-invalid, whose pointer /token names no field,
// as the page's one text. When the reset ended the browser's own session,
// the login page follows with the notice; another person's session lives
// on, and the page shows the notice in place. The token and the password
// are kept nowhere. The addresses and the token are made up.

import type { Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, COMPANY_B, NO_LINKS, NO_METHODS, SESSION, SIGNED_OUT, companiesPage, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";

const { t } = translator("sv", sv);

const TOKEN = "nfp_MadeUpResetTokenOfTheResetPageTest_00000001";
const address = `/password-reset/${TOKEN}`;
const NEW_PASSWORD = "elins nya lösenord i testet";
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.restoreAllMocks();
  // A test that took the browser offline gives it back: TanStack Query pauses its reads until it hears "online".
  window.dispatchEvent(new Event("online"));
});

/** A browser with the session given, or none, and the operations of the pages and of the login page after them. */
function resetClient(options: { readonly session?: Session | undefined } & Partial<Operations> = {}) {
  const { session, ...rest } = options;
  const browser: { session: Session | undefined } = { session };
  const calls: string[] = [];
  const seen = <T,>(name: string, answer: () => Promise<T>) => {
    calls.push(name);
    return answer();
  };
  const client = fakeClient({
    getSession: () => seen("getSession", () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session))),
    getLoginMethods: () => seen("getLoginMethods", () => Promise.resolve(NO_METHODS)),
    getOperatorLinks: () => seen("getOperatorLinks", () => Promise.resolve(NO_LINKS)),
    requestPasswordReset: () => seen("requestPasswordReset", () => Promise.resolve()),
    resetPassword: () => seen("resetPassword", () => Promise.resolve()),
    logout: () =>
      seen("logout", () => {
        browser.session = undefined;
        return Promise.resolve();
      }),
    listCompanies: () => seen("listCompanies", () => Promise.resolve(companiesPage([]))),
    listRecentCompanies: () => seen("listRecentCompanies", () => Promise.resolve({ companies: [] })),
    ...rest,
  });
  return { client, calls, browser };
}

const emailField = () => page.getByLabelText(t("forgot.email"));
const sendButton = () => page.getByRole("button", { name: t("forgot.send") });
const newPassword = () => page.getByLabelText(t("reset.new-password"), { exact: true });
const verifyButton = () => page.getByRole("button", { name: t("reset.verify") });
const loginShown = () => page.getByLabelText(t("login.identifier"));
const resetNotice = () => page.getByRole("status").getByText(t("reset.done"));
const retryButton = () => page.getByRole("button", { name: t("outside.retry") });

/** A page's failed call, and "Försök igen" of it: focus stays on it, busy, while it runs, and after a try that fails offline, and the next answer, a problem of the field, takes the message away. */
async function expectRetryKeepsFocus(sent: { readonly mock: { readonly calls: readonly unknown[] } }, held: { reject: (error: unknown) => void }, what: string, field: () => ReturnType<typeof page.getByLabelText>): Promise<void> {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const message = page.getByRole("alert").getByText(t("outside.server-failed-then", { what }));
  await expect.element(message).toBeVisible();
  await expect.element(page.getByRole("alert")).toHaveFocus();
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sent.mock.calls.length).toBe(2);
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
  await expect.element(field()).toHaveAccessibleDescription("Made-up detail of a bad value.");
  await expect.element(field()).toHaveFocus();
  expect(message.elements()).toEqual([]);
  expect(retryButton().elements()).toEqual([]);
}

/** A page whose call fails twice, and its form sent with an empty field after each: the field's own text shows, with focus there, the failure's message goes, and nothing is sent, neither by the form's button nor by "Försök igen". */
async function expectEmptyFieldNeverSent(form: {
  readonly sent: { readonly mock: { readonly calls: readonly unknown[] } };
  readonly what: string;
  readonly field: () => ReturnType<typeof page.getByLabelText>;
  readonly value: string;
  readonly submit: () => ReturnType<typeof page.getByRole>;
  readonly missing: string;
}): Promise<void> {
  const { sent, what, field, value, submit, missing } = form;
  const message = page.getByRole("alert").getByText(t("outside.server-failed-then", { what }));
  for (const [index, button] of [submit, retryButton].entries()) {
    await field().fill(value);
    await submit().click();
    await expect.element(message).toBeVisible();
    expect(sent.mock.calls).toHaveLength(index + 1);
    await field().fill("");
    await button().click();
    await expect.element(field()).toHaveAccessibleDescription(missing);
    await expect.element(field()).toHaveFocus();
    expect(message.elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
    expect(sent.mock.calls).toHaveLength(index + 1);
  }
}

/** A refusal of one field, by its pointer. */
const badField = (pointer: string) => refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: "Made-up detail of a bad value.", pointer }] });

/** Another tab tells of a change of the browser's session, and this tab has read it. */
async function anotherTabTells(news: "signed-in" | "signed-out" | "company", calls: readonly string[]): Promise<void> {
  const reads = () => calls.filter((call) => call === "getSession").length;
  const before = reads();
  const other = new BroadcastChannel(TAB_CHANNEL);
  other.postMessage({ news });
  await expect.poll(reads).toBeGreaterThan(before);
  await new Promise((resolve) => setTimeout(resolve, 200));
  other.close();
}

describe("Glömt ditt lösenord? (W4)", () => {
  it("opens the reset request from the login page's link, under the password step", async () => {
    const app = await renderApp(resetClient().client, "/login");
    await page.getByRole("link", { name: t("login.forgot") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.title") })).toBeVisible();
    await expect.element(page.getByText(t("forgot.intro"))).toBeVisible();
    await expect.element(emailField()).toHaveFocus();
    await expect.element(emailField()).toHaveAttribute("autocomplete", "email");
    // The keyboard of an address, and no help that would change what is typed.
    await expect.element(emailField()).toHaveAttribute("inputmode", "email");
    await expect.element(emailField()).toHaveAttribute("autocapitalize", "none");
    await expect.element(emailField()).toHaveAttribute("spellcheck", "false");
    expect(app.location()).toBe("/login/forgot");
  });

  it("answers the same for every address: the address is sent, and one text follows, whatever it is", async () => {
    const texts: string[] = [];
    for (const email of ["elin@example.com", "nobody-of-the-install@example.org"]) {
      const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>(() => Promise.resolve());
      const app = await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
      await emailField().fill(email);
      await sendButton().click();
      // The answer took the form's place: focus moves to its heading, the same for every address.
      await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toHaveFocus();
      // A status, so a screen reader reads it with the heading that took focus.
      await expect.element(page.getByRole("status").getByText(t("forgot.check-text"))).toBeVisible();
      expect(requestPasswordReset.mock.calls[0]?.[0]).toEqual({ email });
      texts.push(document.querySelector("main")?.textContent ?? "");
      expect(emailField().elements()).toEqual([]);
      await app.shown.unmount();
    }
    expect(texts[1]).toBe(texts[0]);
    expect(texts[0]).toContain(t("forgot.check-text"));
  });

  it("sends the address as typed at a domain with å, ä or ö, which the server takes in Unicode alone, with no space around it", async () => {
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>(() => Promise.resolve());
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await userEvent.type(emailField(), " elin@företaget.example ");
    await sendButton().click();
    await expect.element(page.getByText(t("forgot.check-text"))).toBeVisible();
    expect(requestPasswordReset.mock.calls.map(([input]) => input)).toEqual([{ email: "elin@företaget.example" }]);
  });

  it("shows an address of a bad form on the field, with the server's text, and an empty field's own text with no call", async () => {
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>(() =>
      Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: "Made-up detail of a bad address.", pointer: "/email" }] })),
    );
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await sendButton().click();
    await expect.element(emailField()).toHaveAccessibleDescription(t("forgot.email-missing"));
    await expect.element(emailField()).toHaveFocus();
    expect(requestPasswordReset).not.toHaveBeenCalled();
    await emailField().fill("not an address");
    await sendButton().click();
    await expect.element(page.getByText("Made-up detail of a bad address.")).toBeVisible();
    await expect.element(emailField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(emailField()).toHaveAccessibleDescription("Made-up detail of a bad address.");
    await expect.element(emailField()).toHaveFocus();
  });

  it("takes an address of spaces alone for an empty one, with the field's own text and no call", async () => {
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>(() => Promise.resolve());
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await emailField().fill("  ");
    await sendButton().click();
    await expect.element(emailField()).toHaveAccessibleDescription(t("forgot.email-missing"));
    await expect.element(emailField()).toHaveFocus();
    expect(requestPasswordReset).not.toHaveBeenCalled();
  });

  it("takes a failed request's message away when the person then sends an empty field, by Skicka or by Försök igen, which sends nothing", async () => {
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await expectEmptyFieldNeverSent({ sent: requestPasswordReset, what: t("forgot.not-sent"), field: emailField, value: "elin@example.com", submit: sendButton, missing: t("forgot.email-missing") });
  });

  it("takes a failed request's message away while Skicka sends the next one", async () => {
    const held = deferred<undefined>();
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockReturnValueOnce(held.promise);
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await sendButton().click();
    await expect.element(sendButton()).toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    held.resolve(undefined);
    await expect.element(page.getByRole("status").getByText(t("forgot.check-text"))).toBeVisible();
  });

  it("shows a 429 with the server's text, and when the server failed what did not happen, with Försök igen", async () => {
    const requestPasswordReset = vi
      .fn<Operations["requestPasswordReset"]>()
      .mockRejectedValueOnce(refusal(429, "too-many-requests", "Made-up detail of too-many-requests."))
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockResolvedValueOnce(undefined);
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await emailField().fill("elin@example.com");
    await sendButton().click();
    const warning = page.getByRole("alert");
    await expect.element(warning.getByText("Made-up detail of too-many-requests.")).toBeVisible();
    await expect.element(warning).toHaveAttribute("data-look", "warning");
    await sendButton().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("forgot.not-sent") }))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toBeVisible();
    expect(requestPasswordReset).toHaveBeenCalledTimes(3);
  });

  it("keeps focus on Försök igen of a failed request, busy, while it runs, also when that try fails offline", async () => {
    const held = deferred<undefined>();
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockReturnValueOnce(held.promise).mockRejectedValueOnce(badField("/email"));
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await expectRetryKeepsFocus(requestPasswordReset, held, t("forgot.not-sent"), emailField);
  });

  it("keeps Skicka busy while the request runs, so a second click and Enter send nothing", async () => {
    const held = deferred<undefined>();
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>(() => held.promise);
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await expect.element(sendButton()).toHaveAttribute("aria-busy", "true");
    await sendButton().click({ force: true });
    await emailField().click();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(requestPasswordReset).toHaveBeenCalledTimes(1);
    held.resolve(undefined);
    await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toBeVisible();
  });

  it.each([
    ["another tab signs a person in", "signed-in", undefined, ANOTHER_IN_COMPANY],
    ["another tab logs the person out", "signed-out", ANOTHER_IN_COMPANY, undefined],
    ["another tab chooses another company", "company", ANOTHER_IN_COMPANY, { ...ANOTHER_IN_COMPANY, company: COMPANY_B }],
  ] as const)("keeps the address typed, and then the answer, when %s", async (_case, news, before, after) => {
    const { client, browser, calls } = resetClient({ session: before });
    const app = await renderApp(client, "/login/forgot");
    await emailField().fill("elin@example.com");
    browser.session = after;
    await anotherTabTells(news, calls);
    await expect.element(emailField()).toHaveValue("elin@example.com");
    await sendButton().click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toBeVisible();
    browser.session = before;
    await anotherTabTells(news === "company" ? news : before === undefined ? "signed-out" : "signed-in", calls);
    await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toBeVisible();
    expect(app.location()).toBe("/login/forgot");
    expect(calls.filter((call) => call === "requestPasswordReset")).toHaveLength(1);
  });

  it("goes back to the login page with Tillbaka, from the form and from the answer", async () => {
    const app = await renderApp(resetClient().client, "/login/forgot");
    await page.getByRole("link", { name: t("forgot.back") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
    await page.getByRole("link", { name: t("login.forgot") }).click();
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await page.getByRole("link", { name: t("forgot.back") }).click();
    await expect.element(loginShown()).toBeVisible();
  });

  it("takes the field's error away when the next try gets another answer", async () => {
    const requestPasswordReset = vi.fn<Operations["requestPasswordReset"]>().mockRejectedValueOnce(badField("/email")).mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(resetClient({ requestPasswordReset }).client, "/login/forgot");
    await emailField().fill("not an address");
    await sendButton().click();
    await expect.element(emailField()).toHaveAccessibleDescription("Made-up detail of a bad value.");
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("forgot.not-sent") }))).toBeVisible();
    await expect.element(emailField()).toHaveAccessibleDescription("");
    expect(page.getByText("Made-up detail of a bad value.").elements()).toEqual([]);
  });

  it("shows the bar over the answer too while the browser is offline (login.md, section 1)", async () => {
    await renderApp(resetClient().client, "/login/forgot");
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("forgot.check-title") })).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(page.getByText(t("forgot.check-text"))).toBeVisible();
  });

  it("shows the bar when the request fails because the browser went offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await renderApp(
      resetClient({
        requestPasswordReset: () => {
          online.mockReturnValue(false);
          return Promise.reject(new TypeError("Failed to fetch"));
        },
      }).client,
      "/login/forgot",
    );
    await emailField().fill("elin@example.com");
    await sendButton().click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(sendButton()).toHaveAttribute("aria-disabled", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("the reset page (W4)", () => {
  it("sets the new password with the token of its address, and shows the login page with its notice", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>(() => Promise.resolve());
    const app = await renderApp(resetClient({ resetPassword }).client, address);
    await expect.element(page.getByRole("heading", { level: 1, name: t("reset.title") })).toBeVisible();
    await expect.element(newPassword()).toHaveFocus();
    await expect.element(newPassword()).toHaveAttribute("autocomplete", "new-password");
    // Also when "Visa lösenord" shows it as text, no spell checker reads it.
    await expect.element(newPassword()).toHaveAttribute("spellcheck", "false");
    await expect.element(page.getByText(t("invitation.password-hint"))).toBeVisible();
    // Tied to its field, so a screen reader reads it when the field takes focus (rules.md, section 3).
    await expect.element(newPassword()).toHaveAccessibleDescription(t("invitation.password-hint"));
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(resetNotice()).toBeVisible();
    await expect.element(loginShown()).toBeVisible();
    // Above the form (login.md, section 3): it stands before the form's first field.
    expect(resetNotice().element().compareDocumentPosition(loginShown().element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(resetNotice().element().getBoundingClientRect().bottom).toBeLessThanOrEqual(loginShown().element().getBoundingClientRect().top);
    expect(app.location()).toBe("/login");
    expect(resetPassword.mock.calls[0]?.[0]).toEqual({ token: TOKEN, newPassword: NEW_PASSWORD });
  });

  it("puts Tillbaka and Verifiera side by side from 600 px, Verifiera the one primary, and Tillbaka goes to the login page", async () => {
    await page.viewport(800, 800);
    try {
      const app = await renderApp(resetClient().client, address);
      const back = page.getByRole("link", { name: t("reset.back") });
      await expect.element(back).toBeVisible();
      expect(Math.round(back.element().getBoundingClientRect().top)).toBe(Math.round(verifyButton().element().getBoundingClientRect().top));
      expect(back.element().getBoundingClientRect().left).toBeLessThan(verifyButton().element().getBoundingClientRect().left);
      expect([...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent)).toEqual([t("reset.verify")]);
      await back.click();
      await expect.element(loginShown()).toBeVisible();
      expect(app.location()).toBe("/login");
    } finally {
      await page.viewport(414, 896);
    }
  });

  it("shows a bad password on its field, and an empty one's own text with no call", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>(() =>
      Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "too-short", detail: "Made-up detail of a short password.", pointer: "/newPassword" }] })),
    );
    await renderApp(resetClient({ resetPassword }).client, address);
    await verifyButton().click();
    await expect.element(newPassword()).toHaveAccessibleDescription(t("reset.password-missing"));
    await expect.element(newPassword()).toHaveFocus();
    expect(resetPassword).not.toHaveBeenCalled();
    await newPassword().fill("kort");
    await verifyButton().click();
    await expect.element(page.getByText("Made-up detail of a short password.")).toBeVisible();
    await expect.element(newPassword()).toHaveAttribute("aria-invalid", "true");
    await expect.element(newPassword()).toHaveAccessibleDescription("Made-up detail of a short password.");
    await expect.element(newPassword()).toHaveFocus();
  });

  it("takes the field's error away when the next try gets another answer", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>().mockRejectedValueOnce(badField("/newPassword")).mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(resetClient({ resetPassword }).client, address);
    await newPassword().fill("kort");
    await verifyButton().click();
    await expect.element(newPassword()).toHaveAccessibleDescription("Made-up detail of a bad value.");
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("reset.not-changed") }))).toBeVisible();
    expect(page.getByText("Made-up detail of a bad value.").elements()).toEqual([]);
    await expect.element(newPassword()).not.toHaveAttribute("aria-invalid", "true");
  });

  it("takes a failed reset's message away when the person then sends an empty field, by Verifiera or by Försök igen, which sends nothing", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(resetClient({ resetPassword }).client, address);
    await expectEmptyFieldNeverSent({ sent: resetPassword, what: t("reset.not-changed"), field: newPassword, value: NEW_PASSWORD, submit: verifyButton, missing: t("reset.password-missing") });
  });

  it("takes a failed reset's message away while Verifiera sends the next one", async () => {
    const held = deferred<undefined>();
    const resetPassword = vi.fn<Operations["resetPassword"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockReturnValueOnce(held.promise);
    await renderApp(resetClient({ resetPassword }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await verifyButton().click();
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    held.resolve(undefined);
    await expect.element(resetNotice()).toBeVisible();
  });

  it("shows the bar over the text of a link that does not work while the browser is offline (login.md, section 1)", async () => {
    await renderApp(resetClient({ resetPassword: () => Promise.reject(refusal(422, "reset-link-invalid", "Made-up detail of reset-link-invalid.", { pointer: "/token" })) }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("reset.link-invalid"))).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(page.getByText(t("reset.link-invalid"))).toBeVisible();
  });

  it("shows one page text for reset-link-invalid, whose pointer /token names no field, with Be om en ny länk", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>(() => Promise.reject(refusal(422, "reset-link-invalid", "Made-up detail of reset-link-invalid.", { pointer: "/token" })));
    const app = await renderApp(resetClient({ resetPassword }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("reset.link-invalid"))).toBeVisible();
    // The one text took the form's place: focus moves to it (login.md, section 1).
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await expect.element(page.getByRole("heading", { level: 1, name: t("reset.title") })).toBeVisible();
    expect(page.getByText("Made-up detail of reset-link-invalid.").elements()).toEqual([]);
    expect(newPassword().elements()).toEqual([]);
    await page.getByRole("link", { name: t("reset.ask-again") }).click();
    await expect.element(emailField()).toBeVisible();
    expect(app.location()).toBe("/login/forgot");
  });

  it("shows the same one text for a token of another form, which the server refuses at /token", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>(() =>
      Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "pattern", detail: "Made-up detail of a bad token.", pointer: "/token" }] })),
    );
    await renderApp(resetClient({ resetPassword }).client, "/password-reset/nfp_kort");
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("reset.link-invalid"))).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(page.getByText("Made-up detail of a bad token.").elements()).toEqual([]);
  });

  it("shows what did not happen when the server failed, and Försök igen is a new call, which then gets the one text of a used link", async () => {
    const resetPassword = vi
      .fn<Operations["resetPassword"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockRejectedValueOnce(refusal(422, "reset-link-invalid", "Made-up detail of reset-link-invalid.", { pointer: "/token" }));
    await renderApp(resetClient({ resetPassword }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("reset.not-changed") }))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByText(t("reset.link-invalid"))).toBeVisible();
    expect(resetPassword).toHaveBeenCalledTimes(2);
  });

  it("keeps focus on Försök igen of a failed reset, busy, while it runs, also when that try fails offline", async () => {
    const held = deferred<undefined>();
    const resetPassword = vi.fn<Operations["resetPassword"]>().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockReturnValueOnce(held.promise).mockRejectedValueOnce(badField("/newPassword"));
    await renderApp(resetClient({ resetPassword }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expectRetryKeepsFocus(resetPassword, held, t("reset.not-changed"), newPassword);
  });

  it("shows a 429 with the server's text, in the warning look", async () => {
    await renderApp(resetClient({ resetPassword: () => Promise.reject(refusal(429, "too-many-requests", "Made-up detail of too-many-requests.")) }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    const warning = page.getByRole("alert");
    await expect.element(warning.getByText("Made-up detail of too-many-requests.")).toBeVisible();
    await expect.element(warning).toHaveAttribute("data-look", "warning");
  });

  it("shows the bar when the reset fails because the browser went offline, and Verifiera needs a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await renderApp(
      resetClient({
        resetPassword: () => {
          online.mockReturnValue(false);
          return Promise.reject(new TypeError("Failed to fetch"));
        },
      }).client,
      address,
    );
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(verifyButton()).toHaveAttribute("aria-disabled", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the login page with the notice when the reset ended this browser's own session, as the read of the session finds", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>();
    const { client, browser, calls } = resetClient({ session: SESSION, resetPassword });
    resetPassword.mockImplementation(() => {
      // The new password ends every session of the person, this browser's too.
      browser.session = undefined;
      return Promise.resolve();
    });
    const app = await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(resetNotice()).toBeVisible();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(calls.filter((call) => call === "getSession").length).toBeGreaterThanOrEqual(2);
  });

  it("keeps Verifiera busy while the page reads the session after the reset, so a second click sends the used token no second time", async () => {
    const read = deferred<Session>();
    const getSession = vi.fn<Operations["getSession"]>().mockResolvedValueOnce(SESSION).mockReturnValueOnce(read.promise).mockRejectedValue(SIGNED_OUT());
    const resetPassword = vi.fn<Operations["resetPassword"]>().mockResolvedValueOnce(undefined).mockRejectedValue(refusal(422, "reset-link-invalid", "Made-up detail of reset-link-invalid."));
    await renderApp(resetClient({ getSession, resetPassword }).client, address);
    await newPassword().fill("elins nya lösenord i testet");
    await verifyButton().click();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    await verifyButton().click({ force: true });
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(resetPassword).toHaveBeenCalledTimes(1);
    expect(page.getByText(t("reset.link-invalid")).elements()).toEqual([]);
    read.reject(SIGNED_OUT());
    await expect.element(resetNotice()).toBeVisible();
    await expect.element(loginShown()).toBeVisible();
    expect(resetPassword).toHaveBeenCalledTimes(1);
  });

  it("with another person's session live, shows the notice in place, and Logga in logs that session out with a key, then shows the login page with it", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = resetClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    const app = await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("reset.done"))).toBeVisible();
    // The notice took the form's place: focus moves to it.
    await expect.element(page.getByRole("status")).toHaveFocus();
    expect(app.location()).toBe(address);
    expect(logout).not.toHaveBeenCalled();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(loginShown()).toBeVisible();
    await expect.element(resetNotice()).toBeVisible();
    expect(logout.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
    expect(app.location()).toBe("/login");
  });

  it("keeps the notice in place when the other person's session moves to another company, which another tab chose", async () => {
    const { client, browser, calls } = resetClient({ session: ANOTHER_IN_COMPANY });
    await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(resetNotice()).toBeVisible();
    const reads = calls.filter((call) => call === "getSession").length;
    browser.session = { ...ANOTHER_IN_COMPANY, company: COMPANY_B };
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => calls.filter((call) => call === "getSession").length).toBeGreaterThan(reads);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(resetNotice()).toBeVisible();
    expect(newPassword().elements()).toEqual([]);
    expect(calls.filter((call) => call === "resetPassword")).toHaveLength(1);
  });

  it("with another person's session live, shows the notice, never the form again, when the read after the reset fails and Försök igen then reads the session", async () => {
    let unreadable = false;
    const { client, calls } = resetClient({
      getSession: () => (unreadable ? Promise.reject(refusal(500, "internal-error", "Made-up detail.")) : Promise.resolve(ANOTHER_IN_COMPANY)),
      resetPassword: () => {
        calls.push("resetPassword");
        unreadable = true;
        return Promise.resolve();
      },
    });
    const app = await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    unreadable = false;
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(resetNotice()).toBeVisible();
    await expect.element(page.getByRole("status")).toHaveFocus();
    expect(newPassword().elements()).toEqual([]);
    expect(app.location()).toBe(address);
    expect(calls.filter((call) => call === "resetPassword")).toHaveLength(1);
  });

  it("shows the notice in place when another tab signs a person in while the reset runs, and keeps what the person had filled in meanwhile", async () => {
    const answer = deferred<undefined>();
    const { client, browser } = resetClient({ resetPassword: () => answer.promise });
    const app = await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    browser.session = ANOTHER_IN_COMPANY;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    other.close();
    await expect.element(newPassword()).toHaveValue(NEW_PASSWORD);
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    answer.resolve(undefined);
    await expect.element(resetNotice()).toBeVisible();
    expect(app.location()).toBe(address);
    expect(loginShown().elements()).toEqual([]);
    await expect.element(page.getByRole("button", { name: t("outside.sign-in-again") })).toBeVisible();
  });

  it("shows the login page with the notice when another tab signed the same person in while the reset ran, which ended that session too", async () => {
    const answer = deferred<undefined>();
    const { client, browser, calls } = resetClient({ resetPassword: () => answer.promise });
    const app = await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(verifyButton()).toHaveAttribute("aria-busy", "true");
    browser.session = SESSION;
    await anotherTabTells("signed-in", calls);
    // The new password ends every session of the person, the one that came meanwhile too.
    browser.session = undefined;
    answer.resolve(undefined);
    await expect.element(resetNotice()).toBeVisible();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("with another person's session live and the browser offline, shows the bar over the notice in place, and Logga in needs a connection, since it logs out first", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = resetClient({ session: ANOTHER_IN_COMPANY, logout });
    logout.mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    await renderApp(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("reset.done"))).toBeVisible();
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    const signIn = page.getByRole("button", { name: t("outside.sign-in-again") });
    await expect.element(signIn).toHaveAttribute("aria-disabled", "true");
    await expect.element(signIn).toHaveAccessibleDescription(t("outside.needs-connection"));
    await signIn.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout).not.toHaveBeenCalled();
    // Back online, the bar goes, and Logga in logs out and shows the login page with the notice.
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(signIn).not.toHaveAttribute("aria-disabled");
    expect(page.getByText(t("outside.offline")).elements()).toEqual([]);
    await signIn.click();
    await expect.element(loginShown()).toBeVisible();
    await expect.element(resetNotice()).toBeVisible();
  });

  it("with another person's session live, shows the bar, not the server's failure, when the logout fails as the browser goes offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(resetClient({ session: ANOTHER_IN_COMPANY, logout }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(page.getByText(t("session.logout-failed")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(page.getByRole("status").getByText(t("reset.done"))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.sign-in-again") })).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps the login page's notice until the person leaves the login page", async () => {
    await renderApp(resetClient().client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(resetNotice()).toBeVisible();
    await page.getByRole("link", { name: t("login.forgot") }).click();
    await page.getByRole("link", { name: t("forgot.back") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(page.getByText(t("reset.done")).elements()).toEqual([]);
  });

  it("drops the notice when the person leaves the reset page before the login page shows", async () => {
    const { client } = resetClient({ session: ANOTHER_IN_COMPANY });
    await renderAppInHistory(client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("status").getByText(t("reset.done"))).toBeVisible();
    // The person goes back to the picker of the session that lives on, and logs out from there.
    history.pushState(null, "", "/companies");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await page.getByRole("button", { name: t("session.logout") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(page.getByText(t("reset.done")).elements()).toEqual([]);
  });
});

describe("nothing kept (W4)", () => {
  it("keeps the token and the new password in no storage and no history state, on the page and after it", async () => {
    const app = await renderAppInHistory(resetClient().client, address);
    await newPassword().fill(NEW_PASSWORD);
    // While the page holds them, and after it: the landing takes the page's place in the history.
    await expectNowhere(TOKEN);
    await expectNowhere(NEW_PASSWORD);
    const entries = history.length;
    await verifyButton().click();
    await expect.element(resetNotice()).toBeVisible();
    expect(app.location()).toBe("/login");
    // Back never leads to the used link: the login page took its place.
    expect(history.length).toBe(entries);
    await expectNowhere(TOKEN);
    await expectNowhere(NEW_PASSWORD);
    // The router holds the notice as its message, by its key: neither the key nor the text is kept.
    await expectNowhere("reset.done");
    await expectNowhere(t("reset.done"));
  });

  it.each([
    ["signed out", "%FF", undefined],
    ["signed out", "%E5", undefined],
    ["signed out", "%", undefined],
    ["with a session live", "%FF", SESSION],
  ] as const)("writes the token to no console when its address holds a broken escape, %s, with %s after it: the page shows its form, and the server refuses the link", async (_case, broken, session) => {
    const written: unknown[] = [];
    for (const way of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, way).mockImplementation((...parts: unknown[]) => {
        written.push(...parts);
      });
    }
    const resetPassword = vi.fn<Operations["resetPassword"]>(() => Promise.reject(badField("/token")));
    const app = await renderAppInHistory(resetClient({ session, resetPassword }).client, `${address}${broken}`);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert").getByText(t("reset.link-invalid"))).toBeVisible();
    expect(resetPassword.mock.calls[0]?.[0]).toEqual({ token: `${TOKEN}${broken}`, newPassword: NEW_PASSWORD });
    await page.getByRole("link", { name: t("reset.ask-again") }).click();
    await expect.element(emailField()).toBeVisible();
    expect(app.location()).toBe("/login/forgot");
    expect(written.filter((part) => String(part).includes(TOKEN))).toEqual([]);
  });

  it("keeps the token and what was typed in no storage and no history state after Tillbaka", async () => {
    const app = await renderAppInHistory(resetClient().client, address);
    await newPassword().fill(NEW_PASSWORD);
    await page.getByRole("link", { name: t("reset.back") }).click();
    await expect.element(loginShown()).toBeVisible();
    expect(app.location()).toBe("/login");
    await expectNowhere(TOKEN);
    await expectNowhere(NEW_PASSWORD);
  });

  it("keeps the token and the password in no storage and no history state after Be om en ny länk of a link that does not work", async () => {
    const resetPassword = vi.fn<Operations["resetPassword"]>(() => Promise.reject(refusal(422, "reset-link-invalid", "Made-up detail of reset-link-invalid.", { pointer: "/token" })));
    const app = await renderAppInHistory(resetClient({ resetPassword }).client, address);
    await newPassword().fill(NEW_PASSWORD);
    await verifyButton().click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await expectNowhere(TOKEN);
    await page.getByRole("link", { name: t("reset.ask-again") }).click();
    await expect.element(emailField()).toBeVisible();
    expect(app.location()).toBe("/login/forgot");
    await expectNowhere(TOKEN);
    await expectNowhere(NEW_PASSWORD);
  });
});
