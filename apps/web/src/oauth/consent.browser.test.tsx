// SPDX-License-Identifier: AGPL-3.0-only

// The consent page for an MCP client, /oauth/authorize?request=<id> (issue
// #13, W1 and W2; plan 2.17, D3, D42; docs/design/screens/login.md, section
// 6). Signed out, the page's own login form signs the person in, and every
// sign-in carries the request's id: the password in loginWithPassword's
// body, failed attempts too, and each OIDC button in startOidcLogin's
// query; the TOTP step sends only the challenge and the code. The form
// offers no BankID. Signed in, the page shows who is signed in with the way
// to log out, the client, the host it sends the browser back to, the scopes
// with their labels, all kept, and the companies, none chosen. Approve and
// Deny act only after the gate of D42, and the browser then goes back to the
// client at once, through leaveFor. A request that no longer works gets one
// text. A session from a BankID login cannot approve: the page says so in
// its own words and offers to sign in with the password for the same
// request. Nothing keeps the id or the answer. The fake client's details
// are made up, so a test tells the server's text from the page's own.

import type { AuthorizationRequest, CompanySummary, LoginMethods, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type MockInstance } from "vitest";
import { page, userEvent } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { ANOTHER_IN_COMPANY, COMPANY, COMPANY_B, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, WHOLE_NAME_ONLY, deferred, fakeClient, madeUpCompanies, refusal } from "../../test/fake-client.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { held } from "../../test/held.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { halfAClick, holdKey, pressByATool, pressByAToolWithNoPointer, pressWithAStill, tapWithAStillFinger } from "../../test/still-press.ts";
import { leaving } from "../api/navigate.ts";
import { SKELETON_AFTER_MS } from "../app/loading.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { gateClock } from "./gate.ts";

const { t } = translator("sv", sv);

/** A request's id of the form the server gives: nfq_ and 43 characters of base64url. */
const REQUEST_ID = "nfq_MadeUpRequestIdOfTheConsentPageTest_0000001";
const CHALLENGE = "nfc_made-up-challenge-of-the-consent-page-test-01";
const REDIRECT_TO = "http://127.0.0.1:33419/callback?code=nfa_MadeUpCodeOfTheConsentPageTest_000000000001&state=made-up-state&iss=https%3A%2F%2Flocalhost";
const DENIED_TO = "http://127.0.0.1:33419/callback?error=access_denied&state=made-up-state&iss=https%3A%2F%2Flocalhost";
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const summaryOf = ({ id, name, organizationNumber, databaseNumber }: CompanySummary): CompanySummary => ({ id, name, organizationNumber, databaseNumber });

/** The look of the server failed, with what did not happen. */
const serverFailed = (what: string) => t("outside.server-failed-then", { what });

/** The request, as getAuthorizationRequest gives it. */
const REQUEST: AuthorizationRequest = {
  kind: "mcp",
  clientName: "Testklienten Kassaboken",
  redirectHost: "127.0.0.1",
  scopes: ["profile", "companies", "bookkeeping"],
  serviceAccount: false,
  companies: [summaryOf(COMPANY), summaryOf(COMPANY_B)],
};

const address = (query = `request=${REQUEST_ID}`) => `/oauth/authorize?${query}`;

/** The browser's clock as the gate reads it, held by the test (gate.ts). */
let now = 0;

/** Whether the browser gives the page focus, as the gate reads it. */
let hasFocus: MockInstance<() => boolean>;

beforeEach(() => {
  now = 10_000;
  vi.spyOn(gateClock, "now").mockImplementation(() => now);
  hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  // No test leaves the test's page: each that waits for a way out reads this spy.
  vi.spyOn(leaving, "to").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(414, 896);
});

/** The browser has drawn the page as it stands: the gate counts its second from the page's first frame. */
const drawn = () => new Promise<unknown>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** A second passes, so the page has been visible and focused for a second (D42). */
const aSecondPasses = async () => {
  await drawn();
  now += 1_000;
};

/**
 * A browser with a session or none, and the operations of the page. A
 * sign-in signs it in as `signsIn`; a logout signs it out.
 */
function consentClient(options: { readonly session?: Session | undefined; readonly signsIn?: Session; readonly loginMethods?: LoginMethods; readonly request?: AuthorizationRequest } & Partial<Operations> = {}) {
  const { session, signsIn = SESSION, loginMethods = NO_METHODS, request = REQUEST, ...rest } = options;
  const browser = { session };
  const calls: string[] = [];
  const seen = <T,>(name: string, answer: () => Promise<T>) => {
    calls.push(name);
    return answer();
  };
  const client = fakeClient({
    getSession: () => seen("getSession", () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session))),
    getLoginMethods: () => seen("getLoginMethods", () => Promise.resolve(loginMethods)),
    loginWithPassword: () =>
      seen("loginWithPassword", () => {
        browser.session = signsIn;
        return Promise.resolve({ outcome: "signed-in" as const });
      }),
    getAuthorizationRequest: () => seen("getAuthorizationRequest", () => Promise.resolve(request)),
    approveAuthorizationRequest: () => seen("approveAuthorizationRequest", () => Promise.resolve({ redirectTo: REDIRECT_TO })),
    denyAuthorizationRequest: () => seen("denyAuthorizationRequest", () => Promise.resolve({ redirectTo: DENIED_TO })),
    logout: () =>
      seen("logout", () => {
        browser.session = undefined;
        return Promise.resolve();
      }),
    ...rest,
  });
  return { client, calls, browser };
}

const identifier = () => page.getByLabelText(t("login.identifier"));
const password = () => page.getByLabelText(t("login.password"), { exact: true });
const signInButton = () => page.getByRole("button", { name: t("login.submit") });
const approveButton = () => page.getByRole("button", { name: t("consent.approve") });
const denyButton = () => page.getByRole("button", { name: t("consent.deny") });
/** A company's radio, named by the company's name and its organisation number. */
const companyRadio = (name: string) => page.getByRole("radio", { name: new RegExp(`^${name} \\d{6}-\\d{4}$`) });
const scopeBox = (label: string) => page.getByRole("checkbox", { name: label });
const startAgain = () => page.getByText(t("consent.request-invalid"));
const retryButton = () => page.getByRole("button", { name: t("outside.retry") });
/** The line of a page that goes back to the client, a status. */
const leavingLine = () => page.getByRole("status").filter({ hasText: t("consent.leaving", { host: REQUEST.redirectHost }) });
/** The text of each primary button that shows: one per view (rules.md, section 7). */
const primaries = () => [...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent);
/** The scopes and the companies, each a group that says what is wrong with its choice. */
const scopeGroup = () => page.getByRole("group", { name: t("consent.scopes") });
const companyList = () => page.getByRole("radiogroup", { name: t("consent.companies") });

/** The browser goes offline, and the page hears of it. */
function goOffline(): void {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
}

/**
 * What a click of a mouse that has not moved sends to the element under it:
 * all of a click's events, and no pointermove, as on a page that opens
 * under a pointer that stands still.
 */
function clickWithAStillPointer(element: Element): void {
  const mouse = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 };
  const pointer = { ...mouse, pointerId: 1, pointerType: "mouse", isPrimary: true };
  element.dispatchEvent(new PointerEvent("pointerover", pointer));
  element.dispatchEvent(new MouseEvent("mouseover", mouse));
  element.dispatchEvent(new PointerEvent("pointerdown", pointer));
  element.dispatchEvent(new MouseEvent("mousedown", mouse));
  element.dispatchEvent(new PointerEvent("pointerup", pointer));
  element.dispatchEvent(new MouseEvent("mouseup", mouse));
  element.dispatchEvent(new PointerEvent("click", pointer));
}

/** The whole text shows, with no part cut and no three dots. */
function expectWhole(text: Element): void {
  expect(text.scrollWidth, text.textContent).toBeLessThanOrEqual(text.clientWidth);
  expect(getComputedStyle(text).textOverflow, text.textContent).toBe("clip");
}

async function signInOnThePage(): Promise<void> {
  await identifier().fill("elin@example.com");
  await password().fill("made-up password of the test");
  await signInButton().click();
}

/** The tab gains focus, or hears another tab, and its read of the session has answered and reached the screen. */
async function tabReads(calls: readonly string[], tell: () => void = () => window.dispatchEvent(new Event("focus"))): Promise<void> {
  const reads = () => calls.filter((call) => call === "getSession").length;
  const before = reads();
  tell();
  await expect.poll(reads).toBeGreaterThan(before);
  await new Promise((resolve) => setTimeout(resolve, 200));
}

/** Another tab says that its person has chosen a company. */
function newsOfACompany(): void {
  const other = new BroadcastChannel(TAB_CHANNEL);
  other.postMessage({ news: "company" });
  other.close();
}

/** The signed-in page, with the request read. */
async function expectRequestShown(): Promise<void> {
  await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toBeVisible();
  await expect.element(page.getByText(REQUEST.clientName)).toBeVisible();
  await drawn();
}

/** Chooses the company, lets the gate open, and approves. */
async function chooseAndApprove(company = COMPANY.name): Promise<void> {
  await companyRadio(company).click();
  await aSecondPasses();
  await approveButton().click();
}

describe("the request's id", () => {
  it.each([
    ["an id of another form", address("request=nfq_too-short")],
    ["an id of another prefix", address("request=nfx_MadeUpRequestIdOfTheConsentPageTest_0000001")],
    // A + in a query reads as a space; each character of standard base64 goes percent-encoded, as the address holds it.
    ["an id with a space, as a + of the query reads", address("request=nfq_MadeUpRequestIdOfTheConsentPageTest+0000001")],
    ["an id with a +, which base64url does not have", address("request=nfq_MadeUpRequestIdOfTheConsentPageTest%2B0000001")],
    ["an id with a /, which base64url does not have", address("request=nfq_MadeUpRequestIdOfTheConsentPageTest%2F0000001")],
    ["an id with an =, which base64url does not have", address("request=nfq_MadeUpRequestIdOfTheConsentPageTest_000000%3D")],
    ["an id of 42 characters after nfq_", address("request=nfq_MadeUpRequestIdOfTheConsentPageTest_000001")],
    ["an id of 44 characters after nfq_", address("request=nfq_MadeUpRequestIdOfTheConsentPageTest_00000001")],
    ["no id", address("")],
  ])("shows the start-again text at once for %s, signed out and signed in, and makes no call", async (_case, at) => {
    for (const session of [undefined, SESSION]) {
      const { client, calls } = consentClient({ session });
      const app = await renderApp(client, at);
      await expect.element(startAgain()).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 100));
      // The session is read again when the page takes focus, as on any page (D41); the page itself calls nothing.
      expect(calls.filter((call) => call !== "getSession")).toEqual([]);
      // The one text, in the refusal's look, and no failure; focus starts on the heading, since the page loaded with it.
      expect(page.getByRole("alert").elements().map((element) => element.textContent)).toEqual([t("consent.request-invalid")]);
      await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
      expect(identifier().elements()).toEqual([]);
      expect(app.location()).toBe(at);
      await app.shown.unmount();
    }
  });

  it("shows the bar over the start-again text while the browser is offline (login.md, section 1)", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address(""));
    await expect.element(startAgain()).toBeVisible();
    goOffline();
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(startAgain()).toBeVisible();
  });
});

describe("signed out: the sign-in on the page (W2)", () => {
  it("the sign-in sends the request's id, on every password attempt and never in the TOTP step, and the page then shows the request", async () => {
    const loginWithPassword = vi
      .fn<Operations["loginWithPassword"]>()
      .mockRejectedValueOnce(refusal(422, "sign-in-failed", "Made-up detail of sign-in-failed."))
      .mockResolvedValueOnce({ outcome: "totp-required", challenge: CHALLENGE });
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>(() => Promise.resolve(REQUEST));
    const verifyTotp = vi.fn<Operations["verifyTotp"]>();
    const { client, browser } = consentClient({ loginWithPassword, getAuthorizationRequest, verifyTotp });
    verifyTotp.mockImplementation(() => {
      browser.session = SESSION;
      return Promise.resolve();
    });
    const app = await renderApp(client, address());
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
    await expect.element(page.getByText(t("consent.sign-in-intro"))).toBeVisible();
    await signInOnThePage();
    await expect.element(page.getByRole("alert").getByText("Made-up detail of sign-in-failed.")).toBeVisible();
    await signInButton().click();
    await page.getByLabelText(t("login.code")).fill("123456");
    await signInButton().click();
    await expectRequestShown();
    const body = { identifier: "elin@example.com", password: "made-up password of the test", authorizationRequestId: REQUEST_ID };
    expect(loginWithPassword.mock.calls.map(([input]) => input)).toEqual([body, body]);
    expect(verifyTotp.mock.calls.map(([input]) => input)).toEqual([{ challenge: CHALLENGE, code: "123456" }]);
    expect(getAuthorizationRequest).toHaveBeenCalledWith({ requestId: REQUEST_ID }, expect.objectContaining({ signal: expect.any(AbortSignal) as AbortSignal }));
    // The page read its id from the address again when it showed the request.
    expect(app.location()).toBe(address());
  });

  it("sends the request's id in startOidcLogin's query from each OIDC button, the brands' too", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const loginMethods: LoginMethods = {
      bankId: false,
      oidcProviders: [
        { id: "google", name: "Google", kind: "google" },
        { id: "login-example", name: "Login Example", kind: "oidc" },
      ],
      logos: [],
    };
    await renderApp(consentClient({ loginMethods }).client, address());
    await page.getByRole("button", { name: t("login.with-google") }).click();
    await page.getByRole("button", { name: t("login.with-provider", { name: "Login Example" }) }).click();
    expect(to.mock.calls).toEqual([
      [`/v1/auth/oidc/google/start?authorizationRequestId=${REQUEST_ID}`],
      [`/v1/auth/oidc/login-example/start?authorizationRequestId=${REQUEST_ID}`],
    ]);
    await expect.element(page.getByText(t("login.or"), { exact: true })).toBeVisible();
  });

  it("no BankID on the form: with bankId true and no provider, no BankID button and no divider", async () => {
    await renderApp(consentClient({ loginMethods: { bankId: true, oidcProviders: [], logos: ["bankid"] } }).client, address());
    await expect.element(signInButton()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.getByRole("button", { name: t("login.with-bankid") }).elements()).toEqual([]);
    expect(page.getByText(t("login.or"), { exact: true }).elements()).toEqual([]);
    expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(0);
  });

  it("no BankID on the form: with bankId true and a provider, the provider's button alone", async () => {
    await renderApp(consentClient({ loginMethods: { bankId: true, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }], logos: [] } }).client, address());
    await expect.element(page.getByRole("button", { name: t("login.with-provider", { name: "Login Example" }) })).toBeVisible();
    expect(page.getByRole("button", { name: t("login.with-bankid") }).elements()).toEqual([]);
    expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(1);
  });

  it.each([
    ["oidc-not-configured", t("oidc-login-refusal.oidc-not-configured")],
    ["sign-in-failed", t("oidc-login-refusal.sign-in-failed")],
    ["oidc-account-not-linked", t("oidc-login-refusal.oidc-account-not-linked")],
  ])("an OIDC refusal that comes back by its code shows on the page's form, and the request still works: %s", async (code, text) => {
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, browser } = consentClient({ approveAuthorizationRequest, loginWithPassword });
    loginWithPassword.mockImplementation(() => {
      browser.session = SESSION;
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address(`request=${REQUEST_ID}&error=${code}`));
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(text)).toBeVisible();
    await expect.element(alert).toHaveFocus();
    expect(startAgain().elements()).toEqual([]);
    await signInOnThePage();
    expect(loginWithPassword.mock.calls[0]?.[0]).toEqual({ identifier: "elin@example.com", password: "made-up password of the test", authorizationRequestId: REQUEST_ID });
    await expectRequestShown();
    await chooseAndApprove();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls[0]?.[0]).toEqual({ requestId: REQUEST_ID, companyId: COMPANY.id, scopes: REQUEST.scopes });
  });

  it("shows an OIDC refusal once: after a sign-in and a logout on the page the form shows none, and the address keeps its query", async () => {
    const at = address(`request=${REQUEST_ID}&error=oidc-account-not-linked`);
    const app = await renderApp(consentClient().client, at);
    await expect.element(page.getByRole("alert").getByText(t("oidc-login-refusal.oidc-account-not-linked"))).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await signInOnThePage();
    await expectRequestShown();
    await page.getByRole("button", { name: t("session.logout") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
    await expect.element(identifier()).toHaveFocus();
    expect(page.getByText(t("oidc-login-refusal.oidc-account-not-linked")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(app.location()).toBe(at);
  });

  it("shows the form alone, with no alert, when the sign-in methods cannot be read, and the password still signs in", async () => {
    const getLoginMethods = vi.fn<Operations["getLoginMethods"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ getLoginMethods }).client, address());
    await expect.element(signInButton()).toBeVisible();
    await expect.poll(() => getLoginMethods.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(document.querySelectorAll("[data-sign-in]")).toHaveLength(0);
    expect(page.getByText(t("login.or"), { exact: true }).elements()).toEqual([]);
    await signInOnThePage();
    await expectRequestShown();
  });

  it("offers the login page's links under the form, Glömt ditt lösenord? and Använd återställningskod", async () => {
    await renderApp(consentClient().client, address());
    await expect.element(page.getByRole("link", { name: t("login.forgot") })).toHaveAttribute("href", "/login/forgot");
    await expect.element(page.getByRole("link", { name: t("login.use-recovery-code") })).toHaveAttribute("href", "/login/recovery");
  });
});

describe("signed in: the request (W1)", () => {
  it("shows who is signed in, with the initials, the name, the address and the way to log out, before any action", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    const signedIn = page.getByRole("region", { name: t("signed-in.label") });
    await expect.element(signedIn.getByText(t("signed-in.as", { name: SESSION.user.name }))).toBeVisible();
    await expect.element(signedIn.getByText(SESSION.user.email)).toBeVisible();
    await expect.element(signedIn.getByText("EK", { exact: true })).toBeInTheDocument();
    const logout = signedIn.getByRole("button", { name: t("session.logout") });
    await expect.element(logout).toHaveClass(/cn-button-variant-link/);
    // Who is signed in comes before any action, in the Tab order too: from the heading, which has focus, the next stop is the logout.
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
    await userEvent.tab();
    await expect.element(logout).toHaveFocus();
  });

  it("logs out with a key, and shows the page's login form for the same request, whose sign-in sends the id", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const { client, browser } = consentClient({ session: SESSION, logout, loginWithPassword });
    logout.mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    loginWithPassword.mockImplementation(() => {
      browser.session = SESSION;
      return Promise.resolve({ outcome: "signed-in" });
    });
    const app = await renderApp(client, address());
    await expectRequestShown();
    await page.getByRole("button", { name: t("session.logout") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
    expect(logout.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
    expect(app.location()).toBe(address());
    await signInOnThePage();
    await expectRequestShown();
    expect(loginWithPassword.mock.calls[0]?.[0]).toEqual({ identifier: "elin@example.com", password: "made-up password of the test", authorizationRequestId: REQUEST_ID });
  });

  it("shows the client's name, the host in bold, the scopes with their labels, all kept, and the companies with none chosen", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    await expect.element(page.getByText(t("consent.client-named-itself"))).toBeVisible();
    const host = page.getByText(REQUEST.redirectHost, { exact: true });
    await expect.element(host).toBeVisible();
    expect(host.element().tagName).toBe("STRONG");
    await expect.element(page.getByText(`${t("consent.sends-back-to")} ${REQUEST.redirectHost}`)).toBeVisible();
    await expect.element(page.getByRole("group", { name: t("consent.scopes") })).toBeVisible();
    for (const label of [t("scope.profile"), t("scope.companies"), t("scope.bookkeeping")]) {
      await expect.element(scopeBox(label)).toHaveAttribute("aria-checked", "true");
    }
    expect(page.getByRole("checkbox").elements()).toHaveLength(3);
    const companies = page.getByRole("radiogroup", { name: t("consent.companies") });
    await expect.element(companies).toBeVisible();
    for (const company of REQUEST.companies) {
      await expect.element(companyRadio(company.name)).toHaveAttribute("aria-checked", "false");
    }
    expect(page.getByLabelText(t("consent.filter")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows no filter above eight companies, the most that need none", async () => {
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: madeUpCompanies(8).map(summaryOf) } }).client, address());
    await expectRequestShown();
    expect(page.getByRole("radio").elements()).toHaveLength(8);
    expect(page.getByLabelText(t("consent.filter")).elements()).toEqual([]);
  });

  it("chooses no company for the person, also when there is one", async () => {
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: [summaryOf(COMPANY)] } }).client, address());
    await expectRequestShown();
    await expect.element(companyRadio(COMPANY.name)).toHaveAttribute("aria-checked", "false");
  });

  it("follows the keyboard path: Logga ut, the scopes, which Space toggles, the company list as one Tab stop, whose arrows choose, Avböj, Godkänn", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toHaveFocus();
    await userEvent.tab();
    await expect.element(scopeBox(t("scope.profile"))).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect.element(scopeBox(t("scope.profile"))).toHaveAttribute("aria-checked", "false");
    await userEvent.tab();
    await userEvent.tab();
    await expect.element(scopeBox(t("scope.bookkeeping"))).toHaveFocus();
    await userEvent.tab();
    await expect.element(companyRadio(COMPANY.name)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(companyRadio(COMPANY_B.name)).toHaveAttribute("aria-checked", "true");
    await userEvent.tab();
    await expect.element(denyButton()).toHaveFocus();
    await userEvent.tab();
    await expect.element(approveButton()).toHaveFocus();
  });

  it("puts focus on the heading, never on Godkänn", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
  });

  it("approves with a key once the gate has opened, sends the scopes kept, and goes at once to redirectTo through leaveFor", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await scopeBox(t("scope.companies")).click();
    await expect.element(scopeBox(t("scope.companies"))).toHaveAttribute("aria-checked", "false");
    await chooseAndApprove(COMPANY_B.name);
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [input, options] = approveAuthorizationRequest.mock.calls[0] ?? [];
    expect(input).toEqual({ requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: ["profile", "bookkeeping"] });
    expect(options?.idempotencyKey).toMatch(UUID);
    // The line took the place of the page, with the button that had focus: focus moves to it, so a screen reader reads it.
    await expect.element(leavingLine()).toBeVisible();
    await expect.element(leavingLine()).toHaveFocus();
  });

  it("denies with a key once the gate has opened, and goes at once to redirectTo through leaveFor", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const denyAuthorizationRequest = vi.fn<Operations["denyAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: DENIED_TO }));
    await renderApp(consentClient({ session: SESSION, denyAuthorizationRequest }).client, address());
    await expectRequestShown();
    await page.getByRole("heading", { level: 1 }).hover();
    await aSecondPasses();
    await denyButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    const [input, options] = denyAuthorizationRequest.mock.calls[0] ?? [];
    expect(input).toEqual({ requestId: REQUEST_ID });
    expect(options?.idempotencyKey).toMatch(UUID);
    await expect.element(leavingLine()).toBeVisible();
    await expect.element(leavingLine()).toHaveFocus();
  });

  it.each(["approve", "deny"] as const)("shows the start-again text, not the line of a page that leaves, when the browser shows the page again from its back-forward cache after an answered %s", async (action) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    if (action === "approve") {
      await chooseAndApprove();
    } else {
      await aSecondPasses();
      await denyButton().click();
    }
    const line = page.getByText(t("consent.leaving", { host: REQUEST.redirectHost }));
    await expect.element(line).toBeVisible();
    // A show that is not from the cache changes nothing.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(line).toBeVisible();
    // Back from the client: the browser gives the page back as it was, and its request is used up.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await expect.element(startAgain()).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
    expect(line.elements()).toEqual([]);
    expect(to).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "approveAuthorizationRequest" || call === "denyAuthorizationRequest")).toHaveLength(1);
  });

  it("does not leave for a redirect that is not https or http to this machine", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderApp(consentClient({ session: SESSION, denyAuthorizationRequest: () => Promise.resolve({ redirectTo: "http://another.example.com/callback" }) }).client, address());
    await expectRequestShown();
    await aSecondPasses();
    await denyButton().click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(to).not.toHaveBeenCalled();
  });

  it("says what is missing on a click once the gate has opened: Välj ett företag. at the companies with focus there, and Behåll minst en behörighet. at the scopes", async () => {
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    for (const label of [t("scope.profile"), t("scope.companies"), t("scope.bookkeeping")]) {
      await scopeBox(label).click();
    }
    await aSecondPasses();
    await approveButton().click();
    await expect.element(page.getByText(t("consent.choose-company"))).toBeVisible();
    await expect.element(page.getByText(t("consent.keep-one-scope"))).toBeVisible();
    await expect.element(companyList()).toHaveAttribute("aria-invalid", "true");
    // Each text describes its own group, so a screen reader says it with the choice that has focus.
    await expect.element(companyList()).toHaveAccessibleDescription(t("consent.choose-company"));
    await expect.element(scopeGroup()).toHaveAccessibleDescription(t("consent.keep-one-scope"));
    expect(document.activeElement?.closest("[role=radiogroup]")).not.toBeNull();
    await companyRadio(COMPANY.name).click();
    // The choice mends its own error at once, before any other click, and leaves the scopes'.
    await expect.element(page.getByText(t("consent.choose-company"))).not.toBeInTheDocument();
    await expect.element(companyList()).not.toHaveAttribute("aria-invalid");
    await expect.element(page.getByText(t("consent.keep-one-scope"))).toBeVisible();
    await approveButton().click();
    await expect.element(page.getByText(t("consent.choose-company"))).not.toBeInTheDocument();
    await expect.element(page.getByText(t("consent.keep-one-scope"))).toBeVisible();
    // With a company chosen, the scopes are the first error: focus moves to their first checkbox.
    await expect.element(scopeBox(t("scope.profile"))).toHaveFocus();
    expect(calls.filter((call) => call === "approveAuthorizationRequest")).toEqual([]);
  });

  it("takes a scope back that the person ticks again: it is checked, Behåll minst en behörighet. goes at once, and Godkänn sends that scope", async () => {
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    for (const label of [t("scope.profile"), t("scope.companies"), t("scope.bookkeeping")]) {
      await scopeBox(label).click();
    }
    await chooseAndApprove();
    await expect.element(scopeGroup()).toHaveAccessibleDescription(t("consent.keep-one-scope"));
    await scopeBox(t("scope.companies")).click();
    await expect.element(scopeBox(t("scope.companies"))).toHaveAttribute("aria-checked", "true");
    await expect.element(scopeBox(t("scope.profile"))).toHaveAttribute("aria-checked", "false");
    await expect.element(page.getByText(t("consent.keep-one-scope"))).not.toBeInTheDocument();
    await expect.element(scopeGroup()).toHaveAccessibleDescription("");
    await approveButton().click();
    await expect.poll(() => approveAuthorizationRequest.mock.calls.map(([input]) => input)).toEqual([{ requestId: REQUEST_ID, companyId: COMPANY.id, scopes: ["companies"] }]);
  });
});

describe("a name that the client chose itself", () => {
  /** A letter with 24 combining marks stacked on it, four times: 100 code points, as registration takes them (it refuses controls and direction marks, not these). */
  const stacked = (from: number) => `W${Array.from({ length: 24 }, (_, index) => String.fromCodePoint(from + (index % 20))).join("")}`.repeat(4);

  /** What each element paints, as an image of its box. */
  const looks = (elements: readonly Element[]) => Promise.all(elements.map((element) => page.screenshot({ element, save: false })));

  it.each([
    ["marks stacked under its letters", stacked(0x031c)],
    ["marks stacked over its letters", stacked(0x0300)],
    ["a right-to-left script", "תוכנת הבדיקה של הקופה"],
    ["a right-to-left override, which registration refuses", "\u{202E}Testklienten"],
    ["100 characters and no space", "Testklienten".repeat(9).slice(0, 100)],
  ])("keeps a name of %s to its own box: the page's own words keep their text, their order and their look", async (_case, clientName) => {
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, clientName } }).client, address());
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toBeVisible();
    await document.fonts.ready;
    const signedIn = page.getByRole("region", { name: t("signed-in.label") }).element();
    const sendsBack = page.getByText(`${t("consent.sends-back-to")} ${REQUEST.redirectHost}`).element();
    const named = page.getByText(t("consent.client-named-itself")).element();
    const legend = page.getByText(t("consent.scopes")).element();
    const name = sendsBack.previousElementSibling;
    expect(name?.textContent).toBe(clientName);
    if (!(name instanceof HTMLElement)) {
      throw new Error("The client's name has no element of its own.");
    }
    // In their order, each box under the one before it.
    const order = [signedIn, name, sendsBack, named, legend];
    for (const [index, element] of order.slice(1).entries()) {
      const above = order[index];
      expect(above?.compareDocumentPosition(element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(above?.getBoundingClientRect().bottom).toBeLessThanOrEqual(element.getBoundingClientRect().top);
    }
    expect(sendsBack.textContent).toBe(`${t("consent.sends-back-to")} ${REQUEST.redirectHost}`);
    expect(named.textContent).toBe(t("consent.client-named-itself"));
    // The name breaks onto lines of its box, and nothing of it is cut off at the side.
    expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    // The page's own words look the same with the name's ink and without it: the name paints nothing outside its box.
    const withName = await looks([signedIn, sendsBack, named, legend]);
    name.style.visibility = "hidden";
    const withoutName = await looks([signedIn, sendsBack, named, legend]);
    name.style.visibility = "";
    expect(withName).toEqual(withoutName);
  });

  it("orders a name that mixes a right-to-left script with Latin letters by the name's own direction, not the page's", async () => {
    const clientName = "הקופה ABC 12";
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, clientName } }).client, address());
    const name = page.getByText(clientName, { exact: true });
    await expect.element(name).toBeVisible();
    await document.fonts.ready;
    const text = name.element().firstChild;
    if (!(text instanceof Text)) {
      throw new Error("The client's name is not one text.");
    }
    const left = (part: string) => {
      const range = document.createRange();
      const start = text.data.indexOf(part);
      range.setStart(text, start);
      range.setEnd(text, start + part.length);
      return range.getBoundingClientRect().left;
    };
    // It starts with its right-to-left word, so that word stands to the right of the rest.
    expect(left("הקופה")).toBeGreaterThan(left("ABC"));
  });
});

describe("the gate (D42)", () => {
  it("a click before the page has been visible and focused for a second does nothing and sends nothing, and one after it approves", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await companyRadio(COMPANY.name).click();
    now += 999;
    await approveButton().click();
    await denyButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call !== "getSession" && call !== "getAuthorizationRequest")).toEqual([]);
    // The buttons look as they always do while the gate is closed.
    await expect.element(approveButton()).not.toHaveAttribute("aria-disabled");
    expect(page.getByRole("alert").elements()).toEqual([]);
    now += 1;
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it("counts the second again after the page was hidden or lost focus", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await companyRadio(COMPANY.name).click();
    await aSecondPasses();
    // Hidden and shown again: a second must pass from the return.
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    now += 500;
    await approveButton().click();
    // Focus lost and back: a second must pass from the focus.
    await aSecondPasses();
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    now += 500;
    await approveButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "approveAuthorizationRequest")).toEqual([]);
    now += 500;
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it.each(["approve", "deny"] as const)("Försök igen of a failed %s waits for the gate too, after the page was hidden, and then sends the same key", async (action) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    const denyAuthorizationRequest = vi
      .fn<Operations["denyAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockResolvedValueOnce({ redirectTo: DENIED_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest, denyAuthorizationRequest }).client, address());
    await expectRequestShown();
    if (action === "approve") {
      await chooseAndApprove();
    } else {
      await aSecondPasses();
      await denyButton().click();
    }
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    // Hidden and shown again, and focus lost and back: the gate closes, as it does for the buttons.
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    // A program's click at once, and the pointer's within the second, send nothing.
    (retry.element() as HTMLElement).click();
    now += 500;
    await retry.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const sent = action === "approve" ? approveAuthorizationRequest : denyAuthorizationRequest;
    expect(sent).toHaveBeenCalledTimes(1);
    await expect.element(retry).toBeVisible();
    now += 500;
    await retry.click();
    await expect.poll(() => to.mock.calls).toEqual([[action === "approve" ? REDIRECT_TO : DENIED_TO]]);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[1]?.[1].idempotencyKey).toBe(sent.mock.calls[0]?.[1].idempotencyKey);
  });

  it("waits for a pointer move or a key press: a click that comes with neither does nothing", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION, request: { ...REQUEST, companies: [summaryOf(COMPANY)] } });
    await renderApp(client, address());
    await expectRequestShown();
    // A program's click, and a person's with a pointer that stands still, as a page under another site's click gets it: its own pointerdown is no pointer move.
    await aSecondPasses();
    (denyButton().element() as HTMLElement).click();
    clickWithAStillPointer(denyButton().element());
    clickWithAStillPointer(approveButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest" || call === "approveAuthorizationRequest")).toEqual([]);
    expect(page.getByText(t("consent.choose-company")).elements()).toEqual([]);
    await userEvent.keyboard("{Shift}");
    clickWithAStillPointer(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it.each([
    [
      "was hidden and shown again",
      () => {
        const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        visibility.mockReturnValue("visible");
        document.dispatchEvent(new Event("visibilitychange"));
      },
    ],
    [
      "lost focus and got it back",
      () => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      },
    ],
  ])("waits for a new pointer move or key press after the page %s: one from before does not count", async (_case, goAndReturn) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await page.getByRole("heading", { level: 1 }).hover();
    await userEvent.keyboard("{Shift}");
    goAndReturn();
    await aSecondPasses();
    // Neither a program's click nor one with a pointer that stands still moves a pointer or presses a key.
    (denyButton().element() as HTMLElement).click();
    clickWithAStillPointer(denyButton().element());
    clickWithAStillPointer(approveButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest" || call === "approveAuthorizationRequest")).toEqual([]);
    expect(page.getByText(t("consent.choose-company")).elements()).toEqual([]);
    await userEvent.keyboard("{Shift}");
    clickWithAStillPointer(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("stays closed while the page has no focus after a blur, whatever the pointer does over it, and a pointer move from then does not count once the focus is back", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    const denials = () => calls.filter((call) => call === "denyAuthorizationRequest");
    await renderApp(client, address());
    await expectRequestShown();
    await aSecondPasses();
    window.dispatchEvent(new Event("blur"));
    // The pointer moves over the page while another window has the focus.
    await page.getByRole("heading", { level: 1 }).hover();
    await scopeGroup().hover();
    await aSecondPasses();
    clickWithAStillPointer(denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials(), "with no focus").toEqual([]);
    window.dispatchEvent(new Event("focus"));
    await aSecondPasses();
    clickWithAStillPointer(denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials(), "with no pointer move since the focus came back").toEqual([]);
    await userEvent.keyboard("{Shift}");
    clickWithAStillPointer(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it.each([
    ["a finger's tap", tapWithAStillFinger],
    ["a pen's tap", (element: Element) => pressWithAStill("pen", element)],
    [
      "a press by an assistive tool",
      (element: Element) => {
        pressByATool(element);
        return Promise.resolve();
      },
    ],
  ] as const)("takes %s that comes with no move and no key as the person's, once the page has been visible and focused for a second, and not before (#230)", async (_what, press) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    const answers = () => calls.filter((call) => call === "denyAuthorizationRequest" || call === "approveAuthorizationRequest");
    await renderApp(client, address());
    await expectRequestShown();
    now += 999;
    await press(denyButton().element());
    await press(approveButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(answers()).toEqual([]);
    expect(page.getByText(t("consent.choose-company")).elements()).toEqual([]);
    // The page loses the focus, with a mouse's button down, and gets it back: the second starts again, and so does the wait for a sign.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    now += 999;
    await press(denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(answers()).toEqual([]);
    now += 1;
    await press(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    expect(answers()).toEqual(["denyAuthorizationRequest"]);
  });

  it.each([
    ["a finger", tapWithAStillFinger],
    [
      "an assistive tool",
      (element: Element) => {
        pressByATool(element);
        return Promise.resolve();
      },
    ],
  ] as const)("lets %s choose, approve and press Försök igen with no move and no key (#230)", async (_what, press) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await aSecondPasses();
    await press(companyRadio(COMPANY.name).element());
    await expect.element(companyRadio(COMPANY.name)).toHaveAttribute("aria-checked", "true");
    await press(approveButton().element());
    await expect.element(retryButton()).toBeVisible();
    // Another window has had the focus meanwhile: the sign from before does not count.
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    await aSecondPasses();
    await press(retryButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(2);
  });

  it("takes a tool's move of focus as the sign also after a mouse's press that the browser took over, as for a drag: no button is down then", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    for (const type of ["pointerdown", "pointercancel"]) {
      document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" }));
    }
    await aSecondPasses();
    pressByATool(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it.each([
    [
      "that has the focus already, since the browser gave it back with the window's",
      () => {
        (denyButton().element() as HTMLElement).focus();
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      },
    ],
    [
      "that a tap gives no focus, as in Safari",
      () => {
        document.addEventListener("mousedown", (event) => {
          event.preventDefault();
        }, { once: true, capture: true });
      },
    ],
  ] as const)("takes the touch of a still finger alone as the person's sign, on a button %s: no focus moves then (#230)", async (_which, arranges) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    arranges();
    await aSecondPasses();
    const button = denyButton().element();
    const focused: (EventTarget | null)[] = [];
    const hears = ({ target }: Event) => {
      focused.push(target);
    };
    document.addEventListener("focusin", hears);
    onTestFinished(() => {
      document.removeEventListener("focusin", hears);
    });
    await tapWithAStillFinger(button);
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    expect(focused).not.toContain(button);
  });

  it("takes a tool's press on a button that has the focus already, since the browser gave it back with the window's, only once the person has pressed something else on the page: no focus moves with it, so it is a click with no sign (login.md, section 6)", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    (denyButton().element() as HTMLElement).focus();
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    await aSecondPasses();
    pressByATool(denyButton().element());
    pressByATool(denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest")).toEqual([]);
    pressByATool(companyRadio(COMPANY.name).element());
    await expect.element(companyRadio(COMPANY.name)).toHaveAttribute("aria-checked", "true");
    pressByATool(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("takes no sign from a mouse that stands still, though its press moves the focus to the button: neither its first click nor its next one answers", async () => {
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await aSecondPasses();
    await pressWithAStill("mouse", denyButton().element());
    await expect.element(denyButton()).toHaveFocus();
    await pressWithAStill("mouse", denyButton().element());
    await pressWithAStill("mouse", approveButton().element());
    await pressWithAStill("mouse", approveButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest" || call === "approveAuthorizationRequest")).toEqual([]);
    expect(page.getByText(t("consent.choose-company")).elements()).toEqual([]);
    // The mouse's button is up again: a tool's move of the focus counts as before.
    (approveButton().element() as HTMLElement).blur();
    pressByATool(denyButton().element());
    await expect.poll(() => calls.filter((call) => call === "denyAuthorizationRequest")).toHaveLength(1);
  });

  it.each([
    [
      "the browser gives back to the button when the page gets the focus again",
      () => {
        (denyButton().element() as HTMLElement).focus();
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
        denyButton().element().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      },
    ],
    [
      "the page moves to its heading or to Logga ut från NortFox",
      () => {
        (page.getByRole("heading", { level: 1 }).element() as HTMLElement).focus();
        (page.getByRole("button", { name: t("session.logout") }).element() as HTMLElement).focus();
      },
    ],
    [
      "comes while a mouse's button is down",
      () => {
        document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
        (denyButton().element() as HTMLElement).focus();
        document.body.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "mouse" }));
      },
    ],
  ] as const)("takes no sign from a focus that %s", async (_which, focuses) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    focuses();
    await aSecondPasses();
    await pressWithAStill("mouse", denyButton().element());
    await pressWithAStill("mouse", approveButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest" || call === "approveAuthorizationRequest")).toEqual([]);
    await userEvent.keyboard("{Shift}");
    await pressWithAStill("mouse", denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("takes no sign from a focus that the page moves to the message of what failed, though that stands with the buttons: a click with a still mouse on Försök igen sends nothing", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approval = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>().mockReturnValueOnce(approval.promise).mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.poll(() => approveAuthorizationRequest.mock.calls.length).toBe(1);
    // Another window has the focus meanwhile, and gives it back: the page needs a new sign.
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    approval.reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await aSecondPasses();
    await pressWithAStill("mouse", retryButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Shift}");
    await pressWithAStill("mouse", retryButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it.each([
    ["a still finger on Avböj", () => Promise.resolve(), () => tapWithAStillFinger(denyButton().element()), () => denyButton().click(), DENIED_TO],
    [
      "a mouse that has moved, on Godkänn",
      () => companyRadio(COMPANY.name).click(),
      () => pressWithAStill("mouse", approveButton().element()),
      () => approveButton().click(),
      REDIRECT_TO,
    ],
  ] as const)("counts the second to when the press was made, not to when a busy page comes to it, as when a site that opened the page keeps their one thread busy: %s", async (_which, before, presses, later, redirectTo) => {
    // The page's own clock, by which the browser tells when each press was made.
    vi.mocked(gateClock.now).mockRestore();
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    const answers = () => calls.filter((call) => call === "denyAuthorizationRequest" || call === "approveAuthorizationRequest");
    await renderApp(client, address());
    await expectRequestShown();
    await before();
    const button = (redirectTo === DENIED_TO ? denyButton() : approveButton()).element();
    /** Presses while the thread is busy, and says whether the press was made before the second and handled after it. A press made after the second may answer, so the page does not hear of it. */
    const pressesWhileBusy = async (): Promise<boolean> => {
      const clicks: { readonly made: number; readonly handled: number }[] = [];
      // The second counts from here again. The person has moved the mouse since.
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
      const from = performance.now();
      window.addEventListener(
        "click",
        (event) => {
          const made = event.timeStamp - from;
          clicks.push({ made, handled: performance.now() - from });
          if (made >= 1_000) {
            event.stopImmediatePropagation();
          }
        },
        { capture: true, once: true },
      );
      button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
      const pressed = presses();
      // The press goes to the browser, and then nothing runs here until the second has passed.
      await new Promise((resolve) => setTimeout(resolve, 0));
      while (performance.now() < from + 1_300) {
        // The thread is busy.
      }
      await pressed;
      await expect.poll(() => clicks).toHaveLength(1);
      return clicks.every(({ made, handled }) => made < 1_000 && handled > 1_000);
    };
    // On a slow computer a press may come before the thread is busy, or after the second: then it says nothing, and another one is made.
    expect((await pressesWhileBusy()) || (await pressesWhileBusy()) || (await pressesWhileBusy())).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(answers()).toEqual([]);
    await later();
    await expect.poll(() => to.mock.calls).toEqual([[redirectTo]]);
    expect(answers()).toHaveLength(1);
  });

  it.each([
    [
      "a finger that comes down",
      () => denyButton().element().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })),
      () => denyButton().element().dispatchEvent(new PointerEvent("click", { bubbles: true, pointerType: "touch", detail: 1 })),
    ],
    [
      "a space bar that goes down",
      () => {
        (denyButton().element() as HTMLElement).focus();
        return userEvent.keyboard("[Space>]");
      },
      () => userEvent.keyboard("[/Space]"),
    ],
    [
      "Enter, which a busy page comes to late,",
      () => denyButton().element().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })),
      () => denyButton().element().dispatchEvent(new PointerEvent("click", { bubbles: true, detail: 0 })),
    ],
  ] as const)("does nothing for %s before the second and up after it: the press was made before", async (_which, down, up) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    const clicked = vi.fn();
    await renderApp(client, address());
    await expectRequestShown();
    denyButton().element().addEventListener("click", clicked);
    now += 999;
    await down();
    now += 1;
    await up();
    await expect.poll(() => clicked.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest")).toEqual([]);
    await down();
    await up();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it.each([
    ["the space bar", "Space", ["down", "repeat"]],
    ["Enter", "Enter", ["down", "repeat"]],
    ["the space bar, which went down before the page could hear it,", "Space", []],
    ["Enter, which went down before the page could hear it,", "Enter", []],
  ] as const)("does nothing for %s held from before the second until after it, however often the key repeats: a repeat presses nothing", async (_which, key, before) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    const denials = () => calls.filter((call) => call === "denyAuthorizationRequest");
    await renderApp(client, address());
    await expectRequestShown();
    now += 999;
    // A click meant for another site, as the second half of a double click: it does nothing, and gives the button the focus.
    await pressWithAStill("mouse", denyButton().element());
    await expect.element(denyButton()).toHaveFocus();
    const repeats: boolean[] = [];
    denyButton().element().addEventListener("keydown", (event) => {
      repeats.push((event as KeyboardEvent).repeat);
    });
    for (const part of before) {
      await holdKey(key, part);
    }
    now += 1;
    // The person's own sign, so the repeats alone are what the page must not take.
    document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
    await holdKey(key, "repeat");
    await holdKey(key, "repeat");
    await holdKey(key, "up");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials()).toEqual([]);
    expect(repeats).toEqual([...before.map((part) => part === "repeat"), true, true]);
    // Pressed anew, it answers once, also when it is held.
    for (const part of ["down", "repeat", "repeat", "up"] as const) {
      await holdKey(key, part);
    }
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    expect(denials()).toHaveLength(1);
  });

  it("takes a click that the mouse makes after the second, though the space bar is held since before it: each has its own time", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    (denyButton().element() as HTMLElement).focus();
    now += 999;
    await holdKey("Space", "down");
    now += 1;
    await pressWithAStill("mouse", denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    await holdKey("Space", "up");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest")).toHaveLength(1);
  });

  it("takes no sign from a key that only repeats, as one that is held for another site since before the page showed: a click with a still mouse sends nothing", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    const repeats: boolean[] = [];
    const hears = ({ repeat }: KeyboardEvent) => {
      repeats.push(repeat);
    };
    document.addEventListener("keydown", hears);
    onTestFinished(() => {
      document.removeEventListener("keydown", hears);
    });
    await aSecondPasses();
    await holdKey("KeyW", "repeat");
    await holdKey("KeyW", "up");
    expect(repeats).toEqual([true]);
    await pressWithAStill("mouse", denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest")).toEqual([]);
    await holdKey("KeyW", "down");
    await holdKey("KeyW", "up");
    await pressWithAStill("mouse", denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  /** The page after a second, with the focus on Avböj: a Tab moved it there that only repeated, as one that is held for another site since before the page showed, and then came up. */
  async function tabbedToDeny() {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await aSecondPasses();
    for (let step = 0; step < 100 && document.activeElement !== denyButton().element(); step += 1) {
      await holdKey("Tab", "repeat");
    }
    await holdKey("Tab", "up");
    await expect.element(denyButton()).toHaveFocus();
    return { to, denials: () => calls.filter((call) => call === "denyAuthorizationRequest") };
  }

  it("takes no sign from the focus that a Tab moves to the button while it only repeats: a click with a still mouse sends nothing until a key goes down", async () => {
    const { to, denials } = await tabbedToDeny();
    await pressWithAStill("mouse", denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials()).toEqual([]);
    await holdKey("Tab", "down");
    await holdKey("Tab", "up");
    await pressWithAStill("mouse", denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    expect(denials()).toHaveLength(1);
  });

  it("takes a tool's press that moves the focus to the button once such a Tab has come up", async () => {
    const { to, denials } = await tabbedToDeny();
    (page.getByRole("heading", { level: 1 }).element() as HTMLElement).focus();
    await expect.element(denyButton()).not.toHaveFocus();
    pressByATool(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    expect(denials()).toHaveLength(1);
  });

  it.each([
    ["the mouse's button", "the space bar was pressed and let go", () => halfAClick("down", denyButton().element()), ["Space"], () => halfAClick("up", denyButton().element())],
    ["the mouse's button", "the page lost the focus and got it back", () => halfAClick("down", denyButton().element()), ["blur", "focus"], () => halfAClick("up", denyButton().element())],
    [
      "the space bar",
      "the page lost the focus and got it back",
      () => {
        (denyButton().element() as HTMLElement).focus();
        return holdKey("Space", "down");
      },
      ["blur", "focus"],
      () => holdKey("Space", "up"),
    ],
  ] as const)("does nothing for %s that goes down before the second and comes up after it, though %s meanwhile", async (_which, _what, down, meanwhile, up) => {
    const { client, calls } = consentClient({ session: SESSION });
    const clicked = vi.fn();
    await renderApp(client, address());
    await expectRequestShown();
    now += 999;
    await down();
    for (const what of meanwhile) {
      if (what === "Space") {
        await holdKey(what, "down");
        await holdKey(what, "up");
      } else {
        window.dispatchEvent(new Event(what));
      }
    }
    // A sign, and a second from the focus that came back.
    await userEvent.keyboard("{Shift}");
    now += 1_000;
    denyButton().element().addEventListener("click", clicked);
    await up();
    await expect.poll(() => clicked.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "denyAuthorizationRequest")).toEqual([]);
  });

  it.each([
    ["a space in the filter", () => userEvent.keyboard("Testbolaget Nummer")],
    ["Enter in the filter", () => userEvent.keyboard("Testbolaget{Enter}")],
    [
      "Enter on a button that needed a connection",
      async () => {
        goOffline();
        await expect.element(approveButton()).toHaveAttribute("aria-disabled", "true");
        (approveButton().element() as HTMLElement).focus();
        await userEvent.keyboard("{Enter}");
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
        window.dispatchEvent(new Event("online"));
        await expect.element(approveButton()).not.toHaveAttribute("aria-disabled");
      },
    ],
    [
      "the mouse's right button",
      () => {
        for (const type of ["pointerdown", "pointerup"]) {
          document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse", button: 2 }));
        }
        return Promise.resolve();
      },
    ],
  ] as const)("takes a tool's first press that comes with no pointer's events, also after %s, which pressed nothing, and a while in another window", async (_what, presses) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    for (const detail of [0, 1] as const) {
      const app = await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: madeUpCompanies(12).map(summaryOf) } }).client, address());
      await expectRequestShown();
      await page.getByLabelText(t("consent.filter")).click();
      await presses();
      now += 5_000;
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
      now += 5_000;
      pressByAToolWithNoPointer(denyButton().element(), detail);
      await expect.poll(() => to.mock.calls, { message: `a click that counts ${String(detail)}` }).toEqual([[DENIED_TO]]);
      to.mockClear();
      await app.shown.unmount();
    }
  });

  it.each([
    ["a finger and a key that have had their clicks, and a key that presses no button", 0],
    ["a finger and a key that have had their clicks, and a key that presses no button", 1],
    ["a finger that then scrolled the page", 1],
  ] as const)("takes a click with nothing down by its own time, whatever went down before it: %s (a click that counts %i)", async (which, detail) => {
    const { client, calls } = consentClient({ session: SESSION });
    const denials = () => calls.filter((call) => call === "denyAuthorizationRequest").length;
    await renderApp(client, address());
    await expectRequestShown();
    const button = denyButton().element() as HTMLElement;
    now += 999;
    if (which === "a finger that then scrolled the page") {
      await userEvent.keyboard("{Shift}");
      for (const type of ["pointerdown", "pointercancel"]) {
        button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch" }));
      }
    } else {
      await tapWithAStillFinger(button);
      await expect.element(denyButton()).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await userEvent.keyboard("{Tab}");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials()).toBe(0);
    now += 1;
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
    await expect.poll(denials).toBe(1);
  });

  it("counts the second from when the browser first draws the page: until then nobody has seen its buttons", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const draws: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => draws.push(draw));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { client, calls } = consentClient({ session: SESSION });
    const denials = () => calls.filter((call) => call === "denyAuthorizationRequest");
    await renderApp(client, address());
    await expect.element(denyButton()).toBeVisible();
    // The browser tells that the page is visible, and is busy before it has drawn it.
    document.dispatchEvent(new Event("visibilitychange"));
    now += 1_000;
    await tapWithAStillFinger(denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials()).toEqual([]);
    vi.unstubAllGlobals();
    for (const draw of draws) {
      draw(now);
    }
    now += 999;
    await tapWithAStillFinger(denyButton().element());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denials()).toEqual([]);
    now += 1;
    await tapWithAStillFinger(denyButton().element());
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("gives its buttons no id, so another site that changes the address's fragment moves no focus to them", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    expect([denyButton().element().id, approveButton().element().id]).toEqual(["", ""]);
  });

  it("starts with no focus when the browser gives the page none, and counts from the focus", async () => {
    hasFocus.mockReturnValue(false);
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await companyRadio(COMPANY.name).click();
    await aSecondPasses();
    await approveButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "approveAuthorizationRequest")).toEqual([]);
    window.dispatchEvent(new Event("focus"));
    await aSecondPasses();
    await approveButton().click();
    await expect.poll(() => calls.filter((call) => call === "approveAuthorizationRequest")).toHaveLength(1);
  });
});

describe("the refusals", () => {
  it.each([
    ["approve's 422 authorization-request-invalid", "approve", refusal(422, "authorization-request-invalid", "Made-up detail of authorization-request-invalid.")],
    ["approve's 409 answer-shown-once", "approve", refusal(409, "answer-shown-once", "Made-up detail of answer-shown-once.")],
    ["deny's 422 authorization-request-invalid", "deny", refusal(422, "authorization-request-invalid", "Made-up detail of authorization-request-invalid.")],
    ["deny's 409 answer-shown-once", "deny", refusal(409, "answer-shown-once", "Made-up detail of answer-shown-once.")],
  ])("show one text for %s: start again from the program", async (_case, action, refused) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderApp(
      consentClient({ session: SESSION, approveAuthorizationRequest: () => Promise.reject(refused), denyAuthorizationRequest: () => Promise.reject(refused) }).client,
      address(),
    );
    await expectRequestShown();
    if (action === "approve") {
      await chooseAndApprove();
    } else {
      await aSecondPasses();
      await denyButton().click();
    }
    await expect.element(startAgain()).toBeVisible();
    // An action brought it: it shows in the refusal's look, and focus moves to it (login.md, section 1).
    const shown = page.getByRole("alert");
    await expect.element(shown.getByText(t("consent.request-invalid"))).toBeVisible();
    await expect.element(shown).toHaveAttribute("data-look", "refusal");
    await expect.element(shown).toHaveFocus();
    expect(page.getByText(refused.problem?.detail ?? "").elements()).toEqual([]);
    expect(approveButton().elements()).toEqual([]);
    expect(to).not.toHaveBeenCalled();
  });

  it("shows the start-again text when the request cannot be read any more, in the refusal's look, with focus on the heading as the page loads", async () => {
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest: () => Promise.reject(refusal(422, "authorization-request-invalid", "Made-up detail.")) }).client, address());
    await expect.element(startAgain()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveAttribute("data-look", "refusal");
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
    expect(page.getByText("Made-up detail.").elements()).toEqual([]);
  });

  it("moves focus to the start-again text when Försök igen of a failed read finds the request gone", async () => {
    const getAuthorizationRequest = vi
      .fn<Operations["getAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockRejectedValueOnce(refusal(409, "answer-shown-once", "Made-up detail of answer-shown-once."));
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(startAgain()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
  });

  it("shows 422 scope-not-requested at the scopes, not as the start-again text, and a second approve then works", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(422, "scope-not-requested", "Made-up detail of scope-not-requested.", { pointer: "/scopes/1", data: { scope: "companies" } }))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(scopeGroup().getByText(t("consent.scope-not-requested"))).toBeVisible();
    await expect.element(scopeGroup()).toHaveAccessibleDescription(t("consent.scope-not-requested"));
    expect(startAgain().elements()).toEqual([]);
    // Focus moves to the first error, the scopes (rules.md, section 3), so the next Enter sends nothing.
    await expect.element(scopeBox(t("scope.profile"))).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(1);
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [first, second] = approveAuthorizationRequest.mock.calls;
    expect(second?.[0]).toEqual(first?.[0]);
    expect(second?.[1].idempotencyKey).not.toBe(first?.[1].idempotencyKey);
  });

  it("shows 422 company-not-available on the company choice, and another company then works", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(422, "company-not-available", "Made-up detail of company-not-available.", { pointer: "/companyId" }))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(page.getByText(t("consent.company-not-available"))).toBeVisible();
    await expect.element(companyList()).toHaveAttribute("aria-invalid", "true");
    await expect.element(companyList()).toHaveAccessibleDescription(t("consent.company-not-available"));
    // Focus moves to the refused company (rules.md, section 3), so the next Enter does not send it again.
    await expect.element(companyRadio(COMPANY.name)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(1);
    await companyRadio(COMPANY_B.name).click();
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls[1]?.[0].companyId).toBe(COMPANY_B.id);
  });

  it("moves focus to the refused company, not to the first one, when approve's 422 company-not-available names it", async () => {
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest: () => Promise.reject(refusal(422, "company-not-available", "Made-up detail.", { pointer: "/companyId" })) }).client, address());
    await expectRequestShown();
    await chooseAndApprove(COMPANY_B.name);
    await expect.element(page.getByText(t("consent.company-not-available"))).toBeVisible();
    await expect.element(companyRadio(COMPANY_B.name)).toHaveFocus();
    await expect.element(companyRadio(COMPANY_B.name)).toHaveAttribute("aria-checked", "true");
  });

  it("does not mark the company that the person chose while the approve of another ran, when that one gets 422 company-not-available: the page says that the program has no access, and Godkänn then sends the new one", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const held = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    await companyRadio(COMPANY_B.name).click();
    held.reject(refusal(422, "company-not-available", "Made-up detail of company-not-available.", { pointer: "/companyId" }));
    const message = page.getByRole("alert");
    await expect.element(message.getByText(t("consent.not-approved"), { exact: true })).toBeVisible();
    await expect.element(message).toHaveAttribute("data-look", "refusal");
    await expect.element(message).toHaveFocus();
    // The text at the company list names no company, so there it would speak of the one chosen now.
    expect(page.getByText(t("consent.company-not-available")).elements()).toEqual([]);
    await expect.element(page.getByRole("radiogroup", { name: t("consent.companies") })).not.toHaveAttribute("aria-invalid");
    await expect.element(companyRadio(COMPANY_B.name)).toHaveAttribute("aria-checked", "true");
    expect(retryButton().elements()).toEqual([]);
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input.companyId)).toEqual([COMPANY.id, COMPANY_B.id]);
  });

  it("a BankID session's refusal in its own words, and the password sign-in it offers for the same request: approve's 422 bankid-session-not-allowed", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(422, "bankid-session-not-allowed", "Made-up detail of bankid-session-not-allowed."))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    const logout = vi.fn<Operations["logout"]>();
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const { client, browser } = consentClient({ session: SESSION, approveAuthorizationRequest, logout, loginWithPassword });
    logout.mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    loginWithPassword.mockImplementation(() => {
      browser.session = SESSION;
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address());
    await expectRequestShown();
    await chooseAndApprove();
    const look = page.getByRole("alert");
    await expect.element(look.getByText(t("consent.bankid-session"))).toBeVisible();
    await expect.element(look).toHaveAttribute("data-look", "not-allowed");
    // The refusal took the buttons' place: focus moves to it (login.md, section 1).
    await expect.element(look).toHaveFocus();
    expect(approveButton().elements()).toEqual([]);
    expect(denyButton().elements()).toEqual([]);
    expect(startAgain().elements()).toEqual([]);
    expect(page.getByText("Made-up detail of bankid-session-not-allowed.").elements()).toEqual([]);
    await look.getByRole("button", { name: t("consent.sign-in-with-password") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
    expect(logout.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
    await signInOnThePage();
    expect(loginWithPassword.mock.calls[0]?.[0]).toEqual({ identifier: "elin@example.com", password: "made-up password of the test", authorizationRequestId: REQUEST_ID });
    await expectRequestShown();
    await chooseAndApprove();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it("a BankID session's refusal in its own words, before any click, with Logga in med lösenord alone, when the session's method is bankid", async () => {
    const { client, calls } = consentClient({ session: { ...SESSION, method: "bankid" } });
    await renderApp(client, address());
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toBeVisible();
    const look = page.getByRole("alert");
    await expect.element(look.getByText(t("consent.bankid-session"))).toBeVisible();
    await expect.element(look.getByRole("button", { name: t("consent.sign-in-with-password") })).toBeVisible();
    expect(approveButton().elements()).toEqual([]);
    expect(denyButton().elements()).toEqual([]);
    expect(calls.filter((call) => call !== "getSession")).toEqual([]);
    await expect.element(page.getByRole("region", { name: t("signed-in.label") })).toBeVisible();
    // No action brought the refusal: focus starts on the heading.
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
  });

  it.each(["oidc", "password-personnummer"] as const)("shows the request, and no BankID refusal, to a session whose method is %s", async (method) => {
    const { client, calls } = consentClient({ session: { ...SESSION, method } });
    await renderApp(client, address());
    await expectRequestShown();
    await expect.element(approveButton()).toBeVisible();
    await expect.element(denyButton()).toBeVisible();
    expect(page.getByText(t("consent.bankid-session")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(calls).toContain("getAuthorizationRequest");
  });

  it("shows a failed logout of Logga in med lösenord, and its Försök igen sends the same key", async () => {
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = consentClient({ session: { ...SESSION, method: "bankid" }, logout });
    logout.mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID })).mockImplementation(() => {
      browser.session = undefined;
      return Promise.resolve();
    });
    await renderApp(client, address());
    await page.getByRole("button", { name: t("consent.sign-in-with-password") }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
    expect(logout).toHaveBeenCalledTimes(2);
    expect(logout.mock.calls[1]?.[0].idempotencyKey).toBe(logout.mock.calls[0]?.[0].idempotencyKey);
  });

  it.each([
    ["Logga ut från NortFox, beside Godkänn: Försök igen is no second primary", SESSION, t("session.logout"), [t("consent.approve")]],
    ["Logga in med lösenord, whose view has no other primary", { ...SESSION, method: "bankid" as const }, t("consent.sign-in-with-password"), [t("outside.retry")]],
    ["Logga ut från NortFox in the BankID refusal's view, where it shows once, above the refusal", { ...SESSION, method: "bankid" as const }, t("session.logout"), [t("outside.retry")]],
  ] as const)("keeps one primary at most in the view after a failed logout of %s (login.md, section 1)", async (_case, session, button, expected) => {
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ session, logout }).client, address());
    await page.getByRole("button", { name: button }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(retryButton()).toBeVisible();
    expect(primaries()).toEqual(expected);
  });

  it.each([
    ["Logga in med lösenord", t("consent.sign-in-with-password")],
    ["Logga ut från NortFox", t("session.logout")],
  ])("shows a failed logout of %s once, above the refusal that approve's 422 bankid-session-not-allowed brought, with its Försök igen as the view's one primary", async (_button, name) => {
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    const approveAuthorizationRequest = () => Promise.reject(refusal(422, "bankid-session-not-allowed", "Made-up detail of bankid-session-not-allowed."));
    await renderApp(consentClient({ session: SESSION, logout, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(page.getByText(t("consent.bankid-session"))).toBeVisible();
    await page.getByRole("button", { name }).click();
    await expect.element(retryButton().first()).toBeVisible();
    expect(page.getByText(t("session.logout-failed")).elements()).toHaveLength(1);
    expect(retryButton().elements()).toHaveLength(1);
    expect(primaries()).toEqual([t("outside.retry")]);
    expect(page.getByText(t("session.logout-failed")).element().compareDocumentPosition(page.getByText(t("consent.bankid-session")).element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["Logga ut från NortFox", SESSION, t("session.logout"), t("session.logout")],
    ["Logga in med lösenord of a BankID session", { ...SESSION, method: "bankid" as const }, t("consent.sign-in-with-password"), t("consent.sign-in-with-password")],
  ] as const)("moves focus from Försök igen of a failed logout to %s when the same person chooses a company in another tab, which takes the failure away", async (_case, session, button, next) => {
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    const { client, browser, calls } = consentClient({ session, logout });
    await renderApp(client, address());
    await page.getByRole("button", { name: button }).click();
    await expect.element(retryButton()).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    browser.session = { ...session, company: COMPANY };
    await tabReads(calls, newsOfACompany);
    expect(page.getByText(t("session.logout-failed")).elements()).toEqual([]);
    await expect.element(page.getByRole("button", { name: next })).toHaveFocus();
  });

  it.each([
    ["Logga ut från NortFox", SESSION, t("session.logout")],
    ["Logga in med lösenord", { ...SESSION, method: "bankid" as const }, t("consent.sign-in-with-password")],
  ] as const)("keeps %s busy while its logout runs, so a second click and Enter send nothing", async (_case, session, button) => {
    const held = deferred<undefined>();
    const logout = vi.fn<Operations["logout"]>();
    const { client, browser } = consentClient({ session, logout });
    logout.mockImplementation(async () => {
      await held.promise;
      browser.session = undefined;
    });
    await renderApp(client, address());
    const logsOut = page.getByRole("button", { name: button });
    await logsOut.click();
    await expect.element(logsOut).toHaveAttribute("aria-busy", "true");
    await logsOut.click({ force: true });
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout).toHaveBeenCalledTimes(1);
    held.resolve(undefined);
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
  });

  it("shows the empty state to a person with no company, with Avböj alone", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: [] } }).client, address());
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    expect(approveButton().elements()).toEqual([]);
    expect(page.getByRole("radiogroup").elements()).toEqual([]);
    expect(page.getByRole("checkbox").elements()).toEqual([]);
    // Who is signed in shows here too, with the way to log out: the person may have another NortFox ID with a company.
    const signedIn = page.getByRole("region", { name: t("signed-in.label") });
    await expect.element(signedIn.getByText(t("signed-in.as", { name: SESSION.user.name }))).toBeVisible();
    await expect.element(signedIn.getByRole("button", { name: t("session.logout") })).toBeVisible();
    await aSecondPasses();
    await denyButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("filters more than eight companies, in a box that scrolls, with a text when none matches", async () => {
    const many = madeUpCompanies(9).map(summaryOf);
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: many } }).client, address());
    await expectRequestShown();
    const filter = page.getByLabelText(t("consent.filter"));
    await expect.element(filter).toBeVisible();
    expect(page.getByRole("radio").elements()).toHaveLength(9);
    const box = page.getByRole("radiogroup", { name: t("consent.companies") }).element();
    expect(getComputedStyle(box).maxHeight).toBe("264px");
    expect(getComputedStyle(box).overflowY).toBe("auto");
    await filter.fill("nummer 9");
    expect(page.getByRole("radio").elements()).toHaveLength(1);
    await filter.fill("no such company");
    await expect.element(page.getByText(t("consent.no-filter-match"))).toBeVisible();
    expect(page.getByRole("radio").elements()).toHaveLength(0);
  });

  it("tells a screen reader when the filter leaves no company: its status is there, empty, from before, and holds the text while none matches", async () => {
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: madeUpCompanies(9).map(summaryOf) } }).client, address());
    await expectRequestShown();
    const status = page.getByRole("status");
    // A live region that comes with its text is not read: it stands empty first.
    await expect.element(status).toBeInTheDocument();
    await expect.element(status).toBeEmptyDOMElement();
    const element = status.element();
    const filter = page.getByLabelText(t("consent.filter"));
    await filter.fill("no such company");
    await expect.element(status).toHaveTextContent(t("consent.no-filter-match"));
    expect(status.element()).toBe(element);
    await filter.fill("nummer 9");
    await expect.element(status).toBeEmptyDOMElement();
    expect(status.element()).toBe(element);
  });

  it("finds a company by its organisation number too, with its hyphen or without", async () => {
    // Of the nine, the four with an even number have 599999-0129, the others 556000-0167 (madeUpCompanies).
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: madeUpCompanies(9).map(summaryOf) } }).client, address());
    await expectRequestShown();
    const filter = page.getByLabelText(t("consent.filter"));
    for (const typed of ["599999-0129", "5999990129"]) {
      await filter.fill(typed);
      await expect.poll(() => page.getByRole("radio").elements(), { message: typed }).toHaveLength(4);
      await expect.element(companyRadio("Testbolaget Nummer 2 AB")).toBeVisible();
      expect(page.getByText(t("consent.no-filter-match")).elements(), typed).toEqual([]);
    }
  });

  it("keeps the chosen company in the list while the filter hides the others, so Godkänn sends the company that the list shows chosen", async () => {
    const many = madeUpCompanies(9).map(summaryOf);
    const [first] = many;
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: many }, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await companyRadio("Testbolaget Nummer 1 AB").click();
    const filter = page.getByLabelText(t("consent.filter"));
    await filter.fill("nummer 5");
    expect(page.getByRole("radio").elements()).toHaveLength(2);
    await expect.element(companyRadio("Testbolaget Nummer 1 AB")).toHaveAttribute("aria-checked", "true");
    await expect.element(companyRadio("Testbolaget Nummer 5 AB")).toHaveAttribute("aria-checked", "false");
    // No company matches: the text says so, and the chosen one stays.
    await filter.fill("no such company");
    await expect.element(page.getByText(t("consent.no-filter-match"))).toBeVisible();
    expect(page.getByRole("radio").elements()).toHaveLength(1);
    await expect.element(companyRadio("Testbolaget Nummer 1 AB")).toHaveAttribute("aria-checked", "true");
    await aSecondPasses();
    await approveButton().click();
    await expect.poll(() => approveAuthorizationRequest.mock.calls.length).toBe(1);
    expect(approveAuthorizationRequest.mock.calls[0]?.[0].companyId).toBe(first?.id);
  });

  it("puts focus on the filter when a company is missing and the filter shows none", async () => {
    const { client, calls } = consentClient({ session: SESSION, request: { ...REQUEST, companies: madeUpCompanies(9).map(summaryOf) } });
    await renderApp(client, address());
    await expectRequestShown();
    const filter = page.getByLabelText(t("consent.filter"));
    await filter.fill("no such company");
    await aSecondPasses();
    await approveButton().click();
    await expect.element(page.getByText(t("consent.choose-company"))).toBeVisible();
    await expect.element(filter).toHaveFocus();
    expect(calls).not.toContain("approveAuthorizationRequest");
  });

  it("finds a company by its name with a space typed at its end", async () => {
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: madeUpCompanies(9).map(summaryOf) } }).client, address());
    await expectRequestShown();
    await page.getByLabelText(t("consent.filter")).fill("nummer 9 AB ");
    await expect.element(companyRadio("Testbolaget Nummer 9 AB")).toBeVisible();
    expect(page.getByRole("radio").elements()).toHaveLength(1);
    expect(page.getByText(t("consent.no-filter-match")).elements()).toEqual([]);
  });

  it("takes a failed deny's message away when Godkänn then lacks a company: Välj ett företag. alone shows", async () => {
    const denyAuthorizationRequest = vi.fn<Operations["denyAuthorizationRequest"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ session: SESSION, denyAuthorizationRequest }).client, address());
    await expectRequestShown();
    await aSecondPasses();
    await denyButton().click();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-denied")))).toBeVisible();
    await approveButton().click();
    await expect.element(page.getByText(t("consent.choose-company"))).toBeVisible();
    expect(page.getByText(serverFailed(t("consent.not-denied"))).elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
  });

  it.each([
    ["company-not-available", t("consent.company-not-available"), companyList],
    ["scope-not-requested", t("consent.scope-not-requested"), scopeGroup],
  ] as const)("takes a failed approve's message away when its Försök igen gets 422 %s: the choice's own text alone shows", async (code, text, choice) => {
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockRejectedValueOnce(refusal(422, code, `Made-up detail of ${code}.`));
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-approved")))).toBeVisible();
    await retryButton().click();
    await expect.element(choice()).toHaveAccessibleDescription(text);
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(2);
    expect(page.getByText(serverFailed(t("consent.not-approved"))).elements()).toEqual([]);
    expect(retryButton().elements()).toEqual([]);
  });

  it("takes the refused company's text away when the next Godkänn, with the same company, gets another answer", async () => {
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(422, "company-not-available", "Made-up detail of company-not-available.", { pointer: "/companyId" }))
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(companyList()).toHaveAccessibleDescription(t("consent.company-not-available"));
    await approveButton().click();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-approved")))).toBeVisible();
    await expect.element(companyList()).not.toHaveAttribute("aria-invalid", "true");
    expect(page.getByText(t("consent.company-not-available")).elements()).toEqual([]);
  });

  it("takes a failed deny's message away while Godkänn then runs", async () => {
    const approved = deferred<{ redirectTo: string }>();
    const denyAuthorizationRequest = vi.fn<Operations["denyAuthorizationRequest"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ session: SESSION, denyAuthorizationRequest, approveAuthorizationRequest: () => approved.promise }).client, address());
    await expectRequestShown();
    await companyRadio(COMPANY.name).click();
    await aSecondPasses();
    await denyButton().click();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-denied")))).toBeVisible();
    await approveButton().click();
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    approved.resolve({ redirectTo: REDIRECT_TO });
    await expect.element(page.getByText(t("consent.leaving", { host: REQUEST.redirectHost }))).toBeVisible();
  });

  it("shows what did not happen when the server failed, and Försök igen sends the same key", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-approved")))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    // Approve stays the one primary.
    expect([...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent)).toEqual([t("consent.approve")]);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [first, second] = approveAuthorizationRequest.mock.calls;
    expect(second?.[1].idempotencyKey).toBe(first?.[1].idempotencyKey);
  });

  it.each(["approve", "deny"] as const)("keeps focus on Försök igen of a failed %s, which is busy while it runs, also when that try fails offline: it then needs a connection, and sends the same key once the browser is back", async (action) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const held = deferred<{ redirectTo: string }>();
    const sent = vi
      .fn<(input: unknown, options: { readonly idempotencyKey: string }) => Promise<{ redirectTo: string }>>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({ redirectTo: action === "approve" ? REDIRECT_TO : DENIED_TO });
    const what = serverFailed(action === "approve" ? t("consent.not-approved") : t("consent.not-denied"));
    await renderApp(consentClient({ session: SESSION, ...(action === "approve" ? { approveAuthorizationRequest: sent } : { denyAuthorizationRequest: sent }) }).client, address());
    await expectRequestShown();
    if (action === "approve") {
      await chooseAndApprove();
    } else {
      await aSecondPasses();
      await denyButton().click();
    }
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.tab();
    await expect.element(retryButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.mock.calls.length).toBe(2);
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(retryButton()).toHaveFocus();
    // A second Enter meanwhile sends nothing.
    await userEvent.keyboard("{Enter}");
    online.mockReturnValue(false);
    held.reject(new TypeError("Failed to fetch"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retryButton()).toHaveFocus();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(retryButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(page.getByRole("alert").getByText(what)).toBeVisible();
    expect(sent).toHaveBeenCalledTimes(2);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => to.mock.calls).toEqual([[action === "approve" ? REDIRECT_TO : DENIED_TO]]);
    expect(sent).toHaveBeenCalledTimes(3);
    expect(new Set(sent.mock.calls.map(([, options]) => options.idempotencyKey)).size).toBe(1);
  });

  it("sends the last try's key again from Försök igen, when that try, with a changed choice, failed offline", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const held = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockReturnValueOnce(held.promise)
      .mockImplementationOnce(() => {
        online.mockReturnValue(false);
        return Promise.reject(new TypeError("Failed to fetch"));
      })
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await companyRadio(COMPANY_B.name).click();
    held.reject(refusal(500, "internal-error", "Made-up detail."));
    await retryButton().click();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await retryButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [first, second, third] = approveAuthorizationRequest.mock.calls;
    expect([first, second, third].map((sent) => sent?.[0].companyId)).toEqual([COMPANY.id, COMPANY_B.id, COMPANY_B.id]);
    // The second try may have reached the server: the third sends its key, so it gets the same answer.
    expect(third?.[1].idempotencyKey).toBe(second?.[1].idempotencyKey);
    expect(second?.[1].idempotencyKey).not.toBe(first?.[1].idempotencyKey);
  });

  it("lets a failed approve's Försök igen go when the person changes the company or a scope, and the next Godkänn sends the choice that the page shows, with a new key", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    await companyRadio(COMPANY_B.name).click();
    await expect.element(retry).not.toBeInTheDocument();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await approveButton().click();
    await expect.element(retry).toBeVisible();
    await scopeBox(t("scope.bookkeeping")).click();
    await expect.element(retry).not.toBeInTheDocument();
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input)).toEqual([
      { requestId: REQUEST_ID, companyId: COMPANY.id, scopes: ["profile", "companies", "bookkeeping"] },
      { requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: ["profile", "companies", "bookkeeping"] },
      { requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: ["profile", "companies"] },
    ]);
    expect(new Set(approveAuthorizationRequest.mock.calls.map(([, options]) => options.idempotencyKey)).size).toBe(3);
  });

  it("sends the choice that the page shows from Försök igen, with a new key, when the person changed it while the approve that failed ran", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const held = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    await companyRadio(COMPANY_B.name).click();
    await scopeBox(t("scope.bookkeeping")).click();
    held.reject(refusal(500, "internal-error", "Made-up detail."));
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-approved")))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [first, second] = approveAuthorizationRequest.mock.calls;
    expect(second?.[0]).toEqual({ requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: ["profile", "companies"] });
    expect(second?.[1].idempotencyKey).not.toBe(first?.[1].idempotencyKey);
  });

  it("keeps a failed deny's Försök igen when the person changes the company, since a deny carries no choice, and it sends the same key", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const denyAuthorizationRequest = vi
      .fn<Operations["denyAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockResolvedValueOnce({ redirectTo: DENIED_TO });
    await renderApp(consentClient({ session: SESSION, denyAuthorizationRequest }).client, address());
    await expectRequestShown();
    await aSecondPasses();
    await denyButton().click();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-denied")))).toBeVisible();
    await companyRadio(COMPANY.name).click();
    await scopeBox(t("scope.bookkeeping")).click();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    expect(denyAuthorizationRequest.mock.calls[1]?.[1].idempotencyKey).toBe(denyAuthorizationRequest.mock.calls[0]?.[1].idempotencyKey);
  });

  it("shows a deny's failure, and a 429's text in the warning look, and moves focus to each: the second takes the place of the first, with the button that had focus", async () => {
    const denyAuthorizationRequest = vi
      .fn<Operations["denyAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockRejectedValueOnce(refusal(429, "too-many-requests", "Made-up detail of too-many-requests."));
    await renderApp(consentClient({ session: SESSION, denyAuthorizationRequest }).client, address());
    await expectRequestShown();
    await aSecondPasses();
    await denyButton().click();
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-denied")))).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    const warning = page.getByRole("alert");
    await expect.element(warning.getByText("Made-up detail of too-many-requests.")).toBeVisible();
    await expect.element(warning).toHaveAttribute("data-look", "warning");
    await expect.element(warning).toHaveFocus();
  });

  it.each([
    ["the server-failed look", refusal(500, "internal-error", "Made-up detail."), serverFailed(t("consent.not-read"))],
    ["a 429's text", refusal(429, "too-many-requests", "Made-up detail of too-many-requests."), "Made-up detail of too-many-requests."],
    ["a 503's text", refusal(503, "server-busy", "Made-up detail of server-busy."), "Made-up detail of server-busy."],
  ])("shows %s when the request cannot be read, with Försök igen as the view's one primary, which reads it again", async (_look, refused, text) => {
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>().mockRejectedValueOnce(refused).mockResolvedValueOnce(REQUEST);
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    await expect.element(page.getByRole("alert").getByText(text)).toBeVisible();
    await expect.element(retryButton()).toBeVisible();
    expect(primaries()).toEqual([t("outside.retry")]);
    await retryButton().click();
    await expectRequestShown();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
  });

  it("keeps focus where the person put it when the tab comes back to a request that could not be read: the message takes focus once", async () => {
    const { client, calls } = consentClient({ session: SESSION, getAuthorizationRequest: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    // Each read of the session gives a new one, as the client's does.
    await renderApp(fakeClient({ ...client, getSession: async (options) => structuredClone(await client.getSession(options)) }), address());
    const message = page.getByRole("alert");
    await expect.element(message.getByText(serverFailed(t("consent.not-read")))).toBeVisible();
    await expect.element(message).toHaveFocus();
    (retryButton().element() as HTMLElement).focus();
    await tabReads(calls);
    await expect.element(retryButton()).toHaveFocus();
  });

  it("shows a skeleton once the request has been read for 300 ms, and then the request (login.md, section 1)", async () => {
    const answer = deferred<AuthorizationRequest>();
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>(() => answer.promise);
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    await expect.poll(() => getAuthorizationRequest.mock.calls.length, { timeout: 10_000 }).toBe(1);
    const area = () => document.querySelector("[data-slot=page-loading][aria-busy=true]");
    await expect.poll(() => area()?.querySelector("[data-slot=loading]") ?? null, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    answer.resolve(REQUEST);
    await expectRequestShown();
    expect(area()).toBeNull();
  });

  it("waits while the request is read, and keeps Godkänn busy while approve runs", async () => {
    const answer = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => answer.promise);
    const { client, calls } = consentClient({ session: SESSION, approveAuthorizationRequest });
    await renderApp(client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    await approveButton().click({ force: true });
    await denyButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(1);
    // Avböj sends nothing while approve runs: one answer per request.
    expect(calls.filter((call) => call === "denyAuthorizationRequest")).toEqual([]);
    answer.resolve({ redirectTo: REDIRECT_TO });
  });

  it("keeps Avböj busy while deny runs, and Godkänn sends nothing meanwhile: one answer per request", async () => {
    const answer = deferred<{ redirectTo: string }>();
    const denyAuthorizationRequest = vi.fn<Operations["denyAuthorizationRequest"]>(() => answer.promise);
    const { client, calls } = consentClient({ session: SESSION, denyAuthorizationRequest });
    await renderApp(client, address());
    await expectRequestShown();
    await companyRadio(COMPANY.name).click();
    await aSecondPasses();
    await denyButton().click();
    await expect.element(denyButton()).toHaveAttribute("aria-busy", "true");
    await denyButton().click({ force: true });
    await approveButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(denyAuthorizationRequest).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "approveAuthorizationRequest")).toEqual([]);
    answer.resolve({ redirectTo: DENIED_TO });
  });
});

describe("a change of the session's company on the page", () => {
  it("keeps the scopes kept, the company chosen and an approve that runs, when the same person chooses a company in another tab: that company has no part in the answer", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const answer = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => answer.promise);
    const { client, browser, calls } = consentClient({ session: SESSION, approveAuthorizationRequest });
    await renderApp(client, address());
    await expectRequestShown();
    await scopeBox(t("scope.bookkeeping")).click();
    await companyRadio(COMPANY_B.name).click();
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls, newsOfACompany);
    await expect.element(scopeBox(t("scope.bookkeeping"))).toHaveAttribute("aria-checked", "false");
    await expect.element(companyRadio(COMPANY_B.name)).toHaveAttribute("aria-checked", "true");
    await aSecondPasses();
    await approveButton().click();
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    // The next change comes with the tab's return.
    browser.session = SESSION_IN_B;
    await tabReads(calls);
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    answer.resolve({ redirectTo: REDIRECT_TO });
    await expect.element(leavingLine()).toBeVisible();
    expect(to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input)).toEqual([{ requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: ["profile", "companies"] }]);
    expect(calls.filter((call) => call === "getAuthorizationRequest")).toHaveLength(1);
  });

  /** The page of a person with no company, whose request is read again once the session has one: `answers` gives each read. */
  async function withNoCompany(more: Partial<Operations> = {}) {
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>().mockResolvedValueOnce({ ...REQUEST, companies: [] });
    const made = consentClient({ session: SESSION, getAuthorizationRequest, ...more });
    await renderApp(made.client, address());
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    return { ...made, getAuthorizationRequest };
  }

  it.each([
    ["another tab says", newsOfACompany],
    ["the tab finds on its return", undefined],
  ] as const)("reads the request again, in place, for a person who had no company, once the session has one, as %s: the companies show, and Godkänn", async (_how, tell) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    const { browser, calls, getAuthorizationRequest } = await withNoCompany({ approveAuthorizationRequest });
    const answer = deferred<AuthorizationRequest>();
    getAuthorizationRequest.mockImplementationOnce(() => answer.promise);
    (denyButton().element() as HTMLElement).focus();
    const deny = denyButton().element();
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls, tell);
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
    // The page stands as it is while the request is read, with its focus.
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    answer.resolve({ ...REQUEST, companies: [summaryOf(COMPANY)] });
    await expect.element(companyRadio(COMPANY.name)).toHaveAttribute("aria-checked", "false");
    expect(page.getByText(t("consent.no-company")).elements()).toEqual([]);
    expect(denyButton().element()).toBe(deny);
    await expect.element(denyButton()).toHaveFocus();
    await expect.element(scopeBox(t("scope.bookkeeping"))).toHaveAttribute("aria-checked", "true");
    await chooseAndApprove();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input)).toEqual([{ requestId: REQUEST_ID, companyId: COMPANY.id, scopes: [...REQUEST.scopes] }]);
    // The request has companies now: another change of the session's company reads it no more.
    browser.session = SESSION_IN_B;
    await tabReads(calls, newsOfACompany);
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
  });

  it("reads the request once more when the session's company changed while a read that found no company ran", async () => {
    const first = deferred<AuthorizationRequest>();
    const getAuthorizationRequest = vi
      .fn<Operations["getAuthorizationRequest"]>()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce({ ...REQUEST, companies: [summaryOf(COMPANY)] });
    const { client, browser, calls } = consentClient({ session: SESSION, getAuthorizationRequest });
    await renderApp(client, address());
    await expect.poll(() => getAuthorizationRequest.mock.calls.length, { timeout: 10_000 }).toBe(1);
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls);
    first.resolve({ ...REQUEST, companies: [] });
    await expect.element(companyRadio(COMPANY.name)).toBeVisible();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
  });

  it("reads the request once for each company that the session gets, also when the person has none on it still", async () => {
    const { browser, calls, getAuthorizationRequest } = await withNoCompany();
    getAuthorizationRequest.mockResolvedValue({ ...REQUEST, companies: [] });
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls);
    await tabReads(calls);
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
  });

  it("shows that the request could not be read when the read for the session's new company fails, and Försök igen reads it", async () => {
    const { browser, calls, getAuthorizationRequest } = await withNoCompany();
    getAuthorizationRequest.mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce({ ...REQUEST, companies: [summaryOf(COMPANY)] });
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls);
    await expect.element(page.getByRole("alert").getByText(serverFailed(t("consent.not-read")))).toBeVisible();
    await retryButton().click();
    await expect.element(companyRadio(COMPANY.name)).toBeVisible();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["while a deny runs", SESSION_IN_COMPANY, SESSION_IN_COMPANY],
    ["once a deny has failed", SESSION, SESSION_IN_COMPANY],
  ] as const)("reads nothing when the session gets a company %s, nor once the deny has been answered: its failure stays meanwhile, with its Försök igen on the same key", async (_case, whileItRuns, onceItFailed) => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const deny = held<{ redirectTo: string }>();
    const { browser, calls, getAuthorizationRequest } = await withNoCompany({ denyAuthorizationRequest: (_input, options) => deny.call(options) });
    getAuthorizationRequest.mockRejectedValue(refusal(500, "internal-error", "Made-up detail."));
    await aSecondPasses();
    await denyButton().click();
    await expect.element(denyButton()).toHaveAttribute("aria-busy", "true");
    browser.session = whileItRuns;
    await tabReads(calls);
    deny.answer().reject(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }));
    const failure = page.getByRole("alert").getByText(serverFailed(t("consent.not-denied")));
    await expect.element(failure).toBeVisible();
    browser.session = onceItFailed;
    await tabReads(calls);
    await expect.element(failure).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    await expect.element(denyButton()).toBeVisible();
    await aSecondPasses();
    await retryButton().click();
    await expect.poll(() => deny.keys.length).toBe(2);
    expect(deny.keys[1]).toBe(deny.keys[0]);
    deny.answer().resolve({ redirectTo: DENIED_TO });
    await expect.element(leavingLine()).toBeVisible();
    expect(to.mock.calls).toEqual([[DENIED_TO]]);
    browser.session = SESSION_IN_B;
    await tabReads(calls);
    await expect.element(leavingLine()).toBeVisible();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(1);
  });

  it("reads nothing when the session gets a company once the first deny has been answered: the answer used the request up, and the line of a page that leaves stays (#239)", async () => {
    const { browser, calls, getAuthorizationRequest } = await withNoCompany();
    getAuthorizationRequest.mockRejectedValue(refusal(422, "authorization-request-invalid", "Made-up detail."));
    await aSecondPasses();
    await denyButton().click();
    await expect.element(leavingLine()).toBeVisible();
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls, newsOfACompany);
    await expect.element(leavingLine()).toBeVisible();
    expect(startAgain().elements()).toEqual([]);
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(1);
  });

  it("ends the read for the session's new company when a deny is sent while it runs: the answer uses the request up, and the read could then only say that it is gone", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const deny = held<{ redirectTo: string }>();
    const { browser, calls, getAuthorizationRequest } = await withNoCompany({ denyAuthorizationRequest: (_input, options) => deny.call(options) });
    let signal: AbortSignal | undefined;
    getAuthorizationRequest.mockImplementation((_input, options) => {
      signal = options?.signal;
      return new Promise(() => undefined);
    });
    browser.session = SESSION_IN_COMPANY;
    await tabReads(calls);
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
    expect(signal?.aborted).toBe(false);
    await aSecondPasses();
    await denyButton().click();
    await expect.poll(() => signal?.aborted).toBe(true);
    deny.answer().resolve({ redirectTo: DENIED_TO });
    await expect.element(leavingLine()).toBeVisible();
    expect(to.mock.calls).toEqual([[DENIED_TO]]);
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
  });
});

describe("a change of the person on the page", () => {
  it("reads the request again for the person that another tab signed in, and keeps nothing of the one before: no company chosen, every scope kept", async () => {
    const theirs = { ...REQUEST, companies: [summaryOf(COMPANY_B)] };
    const { client, browser } = consentClient({ session: SESSION });
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>(() => Promise.resolve(browser.session === ANOTHER_IN_COMPANY ? theirs : REQUEST));
    await renderApp(fakeClient({ ...client, getAuthorizationRequest }), address());
    await expectRequestShown();
    await companyRadio(COMPANY_B.name).click();
    await scopeBox(t("scope.bookkeeping")).click();
    await expect.element(scopeBox(t("scope.bookkeeping"))).toHaveAttribute("aria-checked", "false");
    browser.session = ANOTHER_IN_COMPANY;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    await expect.element(page.getByRole("region", { name: t("signed-in.label") }).getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    other.close();
    await expectRequestShown();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
    expect(companyRadio(COMPANY.name).elements()).toEqual([]);
    await expect.element(companyRadio(COMPANY_B.name)).toHaveAttribute("aria-checked", "false");
    await expect.element(scopeBox(t("scope.bookkeeping"))).toHaveAttribute("aria-checked", "true");
  });
});

describe("a narrow page", () => {
  it.each([
    ["an e-mail address as a name", "elin.testsson.karlsson@ekonomi.example.com"],
    ["a name of one long word", "Testkarlssonovningsbokforingsdotterlund"],
  ])("does not scroll sideways at 360 px for a person with %s, whose name stays beside the logout, not under it", async (_case, name) => {
    await page.viewport(360, 800);
    await renderApp(consentClient({ session: { ...SESSION, user: { ...WHOLE_NAME_ONLY, name } } }).client, address());
    await expectRequestShown();
    await document.fonts.ready;
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    const text = page.getByText(t("signed-in.as", { name })).element();
    expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
  });

  it.each(["elin@example.com", "elin.sten.kilvant@example.com", "alexandra.fjallstrom@ekonomiavdelningen.example.org"])("shows the whole address of who is signed in at 360 px and at 1280 px, on more lines when its place is narrower: %s", async (email) => {
    await renderApp(consentClient({ session: { ...SESSION, user: { ...SESSION.user, email } } }).client, address());
    await expectRequestShown();
    await document.fonts.ready;
    for (const width of [360, 1280]) {
      await page.viewport(width, 800);
      expectWhole(page.getByRole("region", { name: t("signed-in.label") }).getByText(email, { exact: true }).element());
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    }
  });

  it("breaks a long host that the client sends the browser back to onto more lines at 360 px, with no sideways scroll", async () => {
    const redirectHost = "inloggning.ekonomiforbundetsgemensammainloggningstjanst.example.org";
    await page.viewport(360, 800);
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, redirectHost } }).client, address());
    await expectRequestShown();
    await document.fonts.ready;
    const host = page.getByText(redirectHost, { exact: true }).element();
    expect(host.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    expect(host.getClientRects().length).toBeGreaterThan(1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  });

  it.each([
    ["of several words", "Ekonomiförbundets gemensamma inloggningstjänst"],
    ["of 100 characters and no space", "Inloggningstjänsten".repeat(6).slice(0, 100)],
  ])("shows the whole title of a sign-in button for a provider's name %s, at 360 px and at 1280 px, inside the button and with no sideways scroll", async (_case, name) => {
    await renderApp(consentClient({ loginMethods: { bankId: false, oidcProviders: [{ id: "login-example", name, kind: "oidc" }], logos: [] } }).client, address());
    const title = t("login.with-provider", { name });
    await expect.element(page.getByRole("button", { name: title })).toBeVisible();
    await document.fonts.ready;
    for (const width of [360, 1280]) {
      await page.viewport(width, 800);
      const button = page.getByRole("button", { name: title }).element().getBoundingClientRect();
      const text = page.getByText(title, { exact: true }).element().getBoundingClientRect();
      expect(text.left, `${String(width)} px`).toBeGreaterThanOrEqual(button.left);
      expect(text.right, `${String(width)} px`).toBeLessThanOrEqual(button.right);
      expect(text.bottom, `${String(width)} px`).toBeLessThanOrEqual(button.bottom);
      expect(document.documentElement.scrollWidth, `${String(width)} px`).toBeLessThanOrEqual(document.documentElement.clientWidth);
    }
  });

  it("stacks Avböj and Godkänn at full width under 600 px, and puts them side by side at the right from 600 px (login.md, section 1)", async () => {
    await page.viewport(599, 800);
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    const boxes = () => [denyButton(), approveButton()].map((button) => button.element().getBoundingClientRect());
    const column = () => approveButton().element().parentElement?.getBoundingClientRect();
    const [deny, approve] = boxes();
    expect(approve?.top).toBeGreaterThanOrEqual(deny?.bottom ?? Number.POSITIVE_INFINITY);
    expect([deny?.width, approve?.width]).toEqual([column()?.width, column()?.width]);
    await page.viewport(600, 800);
    await expect.poll(() => boxes()[0]?.top).toBe(boxes()[1]?.top);
    const [left, right] = boxes();
    expect(right?.left).toBeGreaterThanOrEqual(left?.right ?? Number.POSITIVE_INFINITY);
    expect(right?.right).toBe(column()?.right);
    expect(left?.left).toBeGreaterThan(column()?.left ?? Number.POSITIVE_INFINITY);
  });

  it("shows each company's whole name at 360 px, on more lines when it is long, with no row over another, so two that begin alike are told apart", async () => {
    const [first, second, ...others] = madeUpCompanies(9).map(summaryOf);
    if (first === undefined || second === undefined) {
      throw new Error("The test has no two companies.");
    }
    const north = "Testbolaget Fastighetsförvaltning och Redovisning Stockholm Norra AB";
    const south = "Testbolaget Fastighetsförvaltning och Redovisning Stockholm Södra AB";
    await page.viewport(360, 800);
    await renderApp(consentClient({ session: SESSION, request: { ...REQUEST, companies: [{ ...first, name: north }, { ...second, name: south }, ...others] } }).client, address());
    await expectRequestShown();
    await document.fonts.ready;
    for (const name of [north, south]) {
      expectWhole(page.getByText(name, { exact: true }).element());
    }
    const rows = companyList()
      .element()
      .querySelectorAll("label");
    expect(rows).toHaveLength(9);
    // Each row is as tall as what it holds, and starts under the row before it.
    let bottom = Number.NEGATIVE_INFINITY;
    for (const row of rows) {
      const box = row.getBoundingClientRect();
      expect(box.top, row.textContent).toBeGreaterThanOrEqual(bottom);
      expect(row.scrollHeight, row.textContent).toBeLessThanOrEqual(row.clientHeight);
      ({ bottom } = box);
    }
  });
});

describe("a contrast theme, the system's forced colours", () => {
  afterEach(async () => {
    await setForcedColours("none");
    await setColourScheme("light");
  });

  it.each(["light", "dark"] as const)("shows which company is chosen in a %s one: its row looks another than before the choice", async (scheme) => {
    await setColourScheme(scheme);
    await setForcedColours("active");
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    await document.fonts.ready;
    const radio = companyRadio(COMPANY.name);
    // The row at rest: no pointer over it, and no focus ring.
    const atRest = async () => {
      await page.getByRole("heading", { level: 1 }).hover();
      (radio.element() as HTMLElement).blur();
      return page.screenshot({ element: radio.element().closest("label") ?? radio.element(), save: false });
    };
    const before = await atRest();
    // The picture holds still while nothing changes, or a difference would say nothing.
    expect(await atRest()).toBe(before);
    await radio.click();
    await expect.element(radio).toHaveAttribute("aria-checked", "true");
    expect(await atRest()).not.toBe(before);
  });
});

describe("a wide page", () => {
  it.each([
    ["signed out", undefined, t("consent.sign-in-title")],
    ["signed in", SESSION, t("consent.title")],
  ] as const)("gives the page its column of 520 px at 1280 px, %s (login.md, section 1)", async (_case, session, title) => {
    await page.viewport(1280, 800);
    await renderApp(consentClient({ session }).client, address());
    await expect.element(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    expect(page.getByRole("main").element().getBoundingClientRect().width).toBe(520);
  });
});

describe("nothing kept (W1)", () => {
  it("keeps the request's id, the login challenge and the answer in no storage and no history state, through a sign-in with a code and an approve", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const verifyTotp = vi.fn<Operations["verifyTotp"]>();
    const { client, browser } = consentClient({ loginWithPassword: () => Promise.resolve({ outcome: "totp-required", challenge: CHALLENGE }), verifyTotp });
    verifyTotp.mockImplementation(() => {
      browser.session = SESSION;
      return Promise.resolve();
    });
    await renderAppInHistory(client, address());
    await signInOnThePage();
    // The code step holds the challenge, in memory only.
    await expect.element(page.getByLabelText(t("login.code"))).toBeVisible();
    await expectNowhere(REQUEST_ID);
    await expectNowhere(CHALLENGE);
    await page.getByLabelText(t("login.code")).fill("123456");
    await signInButton().click();
    await expectRequestShown();
    await chooseAndApprove();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    await expectNowhere(REQUEST_ID);
    await expectNowhere(CHALLENGE);
    await expectNowhere(REDIRECT_TO);
    await expectNowhere("nfa_MadeUpCodeOfTheConsentPageTest_000000000001");
  });

  it.each([
    [t("login.forgot"), "/login/forgot", t("forgot.title")],
    [t("login.use-recovery-code"), "/login/recovery", t("recovery.title")],
  ])("hands the request's id on to no page through the form's link %s", async (link, path, title) => {
    const app = await renderAppInHistory(consentClient().client, address());
    await page.getByRole("link", { name: link }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    expect(app.location()).toBe(path);
    await expectNowhere(REQUEST_ID);
  });

  it("keeps the answer of a deny in no storage and no history state", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderAppInHistory(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    await aSecondPasses();
    await denyButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    await expectNowhere(REQUEST_ID);
    await expectNowhere(DENIED_TO);
  });
});

describe("offline and a hidden page", () => {
  it("shows the bar over the signed-out form while the browser is offline, and Logga in needs a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await renderApp(consentClient().client, address());
    await expect.element(signInButton()).not.toHaveAttribute("aria-disabled");
    expect(page.getByText(t("outside.offline")).elements()).toEqual([]);
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(signInButton()).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByText(t("outside.offline"))).not.toBeInTheDocument();
  });

  it("gives a provider's button on the signed-out form the reason while the browser is offline, and a click leaves for no address", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await renderApp(consentClient({ loginMethods: { bankId: false, oidcProviders: [{ id: "google", name: "Google", kind: "google" }], logos: [] } }).client, address());
    const google = page.getByRole("button", { name: t("login.with-google") });
    await expect.element(google).not.toHaveAttribute("aria-disabled");
    goOffline();
    await expect.element(google).toHaveAttribute("aria-disabled", "true");
    await expect.element(google).toHaveAccessibleDescription(t("outside.needs-connection"));
    await google.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(to).not.toHaveBeenCalled();
  });

  it("shows the bar, not the server's failure, when the logout of who is signed in fails as the browser goes offline, and Logga ut then needs a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(consentClient({ session: SESSION, logout }).client, address());
    await expectRequestShown();
    const logoutLink = page.getByRole("region", { name: t("signed-in.label") }).getByRole("button", { name: t("session.logout") });
    await logoutLink.click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(page.getByText(t("session.logout-failed")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(logoutLink).toHaveAttribute("aria-disabled", "true");
    await expect.element(logoutLink).toHaveAccessibleDescription(t("outside.needs-connection"));
    await logoutLink.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(logoutLink).not.toHaveAttribute("aria-disabled");
  });

  it("shows the bar over a BankID session's refusal while the browser is offline, and Logga in med lösenord needs a connection; a logout that fails offline shows the bar, not the server's failure", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(consentClient({ session: { ...SESSION, method: "bankid" }, logout }).client, address());
    const offer = page.getByRole("button", { name: t("consent.sign-in-with-password") });
    await offer.click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(page.getByText(t("session.logout-failed")).elements()).toEqual([]);
    await expect.element(offer).toHaveAttribute("aria-disabled", "true");
    await expect.element(offer).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(page.getByRole("region", { name: t("signed-in.label") }).getByRole("button", { name: t("session.logout") })).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(offer).not.toHaveAttribute("aria-disabled");
  });

  it.each([
    ["Logga ut från NortFox", SESSION, t("session.logout")],
    ["Logga in med lösenord", { ...SESSION, method: "bankid" as const }, t("consent.sign-in-with-password")],
  ] as const)("gives Försök igen of a failed logout of %s the reason while the browser is offline, and it sends nothing", async (_case, session, button) => {
    const logout = vi.fn<Operations["logout"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ session, logout }).client, address());
    await page.getByRole("button", { name: button }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    goOffline();
    await expect.element(retryButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(retryButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await retryButton().click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it("shows the bar when the page's sign-in fails because the browser went offline, also before the browser says so", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(consentClient({ loginWithPassword }).client, address());
    await signInOnThePage();
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await expect.element(signInButton()).toHaveAttribute("aria-disabled", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the bar over the line of a page that leaves, while the browser is offline", async () => {
    await renderApp(consentClient({ session: SESSION }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(page.getByText(t("consent.leaving", { host: REQUEST.redirectHost }), { exact: true })).toBeVisible();
    goOffline();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
  });

  it("shows the bar, not the server's failure, when the logout of approve's BankID refusal fails as the browser goes offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const logout = vi.fn<Operations["logout"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(
      consentClient({ session: SESSION, logout, approveAuthorizationRequest: () => Promise.reject(refusal(422, "bankid-session-not-allowed", "Made-up detail of bankid-session-not-allowed.")) }).client,
      address(),
    );
    await expectRequestShown();
    await chooseAndApprove();
    const offer = page.getByRole("button", { name: t("consent.sign-in-with-password") });
    await offer.click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(page.getByText(t("session.logout-failed")).elements()).toEqual([]);
    await expect.element(offer).toHaveAttribute("aria-disabled", "true");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(offer).not.toHaveAttribute("aria-disabled");
  });

  it("shows the bar when approve fails because the browser went offline, and the buttons need a connection", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => {
      online.mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(approveButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(denyButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the bar, with who is signed in, when the request cannot be read because the browser is offline, and reads it once the browser is back", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const getAuthorizationRequest = vi
      .fn<Operations["getAuthorizationRequest"]>()
      .mockImplementationOnce(() => {
        online.mockReturnValue(false);
        return Promise.reject(new TypeError("Failed to fetch"));
      })
      .mockResolvedValueOnce(REQUEST);
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
    await expect.element(page.getByRole("region", { name: t("signed-in.label") })).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expectRequestShown();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(2);
    expect(page.getByText(t("outside.offline")).elements()).toEqual([]);
  });

  it("keeps focus on the heading when the read that runs again by itself, once the browser is back, finds the request gone, also after an earlier Försök igen", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const getAuthorizationRequest = vi
      .fn<Operations["getAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockImplementationOnce(() => {
        online.mockReturnValue(false);
        return Promise.reject(new TypeError("Failed to fetch"));
      })
      .mockRejectedValueOnce(refusal(422, "authorization-request-invalid", "Made-up detail of authorization-request-invalid."));
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    await retryButton().click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(startAgain()).toBeVisible();
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(3);
    // The person did nothing that brought the text, so focus stays on the heading.
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.title") })).toHaveFocus();
  });

  it("gives Försök igen of a failed read the reason while the browser is offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry).toHaveAccessibleDescription(t("outside.needs-connection"));
    await retry.click({ force: true });
    expect(getAuthorizationRequest).toHaveBeenCalledTimes(1);
  });

  it("gives Försök igen of a failed approve the reason too while the browser is offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.reject(refusal(500, "internal-error", "Made-up detail.")));
    await renderApp(consentClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectRequestShown();
    await chooseAndApprove();
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry).toHaveAccessibleDescription(t("outside.needs-connection"));
    await retry.click({ force: true });
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(1);
  });

  it("counts the second from when the page shows, when it starts hidden", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { client, calls } = consentClient({ session: SESSION });
    await renderApp(client, address());
    await expectRequestShown();
    await companyRadio(COMPANY.name).click();
    await aSecondPasses();
    await approveButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call === "approveAuthorizationRequest")).toEqual([]);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await aSecondPasses();
    await page.getByRole("heading", { level: 1 }).hover();
    await approveButton().click();
    await expect.poll(() => calls.filter((call) => call === "approveAuthorizationRequest")).toHaveLength(1);
  });
});

describe("leaving the page", () => {
  it("gives up its read of the request when it goes, and takes nothing from the read", async () => {
    let signal: AbortSignal | undefined;
    const getAuthorizationRequest = vi.fn<Operations["getAuthorizationRequest"]>(
      (_input, options) =>
        new Promise((_resolve, reject) => {
          signal = options?.signal;
          signal?.addEventListener("abort", () => {
            reject(new DOMException("The page gave up the read.", "AbortError"));
          });
        }),
    );
    const app = await renderApp(consentClient({ session: SESSION, getAuthorizationRequest }).client, address());
    // The page's file may load here for the first time, which takes longer than the poll's own second on a busy machine.
    await expect.poll(() => getAuthorizationRequest.mock.calls.length, { timeout: 10_000 }).toBe(1);
    await app.shown.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
