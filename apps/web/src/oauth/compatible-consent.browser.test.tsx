// SPDX-License-Identifier: AGPL-3.0-only

// The consent page for a client of the compatible API, /oauth/authorize?
// request=<nfw_ id> (issue #14, the authorization step, item 2;
// docs/design/screens/login.md, section 6). The page is the AI clients'
// page up to the sign-in (consent.browser.test.tsx), with the heading
// Aktivering where it shows that a request is gone, that it could not be
// read, or a BankID session's refusal. Signed in, every consent starts with
// the company list, the picker without the frame, a person's and a service
// account's alike, also when the session has a current company and when the
// person has one company alone: nothing is picked for them, and a pick sends
// nothing. Then the page has the
// established words, the client's name in italics and the scopes in the
// order asked, with no way to drop one, no host and no word on a service
// account. The approval sends the company picked, never the session's. The
// client's name, the companies and the codes are made up.

import type { AuthorizationRequest, Company, ConsentScope, LoginMethods, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, COMPANY, COMPANY_B, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, choiceOf, companiesPage, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { holdSearchWait } from "../../test/search-wait.ts";
import { leaving } from "../api/navigate.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { gateClock } from "./gate.ts";

const { t } = translator("sv", sv);

/** A compatible request's id of the form the server gives: nfw_ and 43 characters of base64url. */
const REQUEST_ID = "nfw_MadeUpRequestIdOfTheCompatiblePageTest_0001";
const CODE = "nfe_0123456789abcdef0123456789abcdef0123";
const REDIRECT_TO = `https://client.example.com/callback?code=${CODE}&state=made-up-state`;
const DENIED_TO = "https://client.example.com/callback?error=access_denied&state=made-up-state";
/** Where the server sends the browser when the person who approves a service account is no system administrator of the company picked. */
const REFUSED_TO = "https://client.example.com/callback?error=access_denied&error_description=Missing%20system%20administrator&state=made-up-state";
const ERROR_ID = "7c1d9e3f-5a2b-4c8d-8e6f-0b1a2c3d4e5f";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The request, as getAuthorizationRequest gives it, with its scopes in the order asked, which is not the list's. */
const REQUEST: AuthorizationRequest = {
  kind: "compatible",
  clientName: "Testprogrammet Orderboken",
  redirectHost: "client.example.com",
  scopes: ["supplierinvoice", "companyinformation", "bookkeeping"],
  serviceAccount: false,
  companies: [COMPANY, COMPANY_B].map(({ id, name, organizationNumber, databaseNumber }) => ({ id, name, organizationNumber, databaseNumber })),
};

const address = (query = `request=${REQUEST_ID}`) => `/oauth/authorize?${query}`;

/** The browser's clock as the gate reads it, held by the test (gate.ts). */
let now = 0;

/** The ways out of the page: no test leaves its own. */
let to: MockInstance<(address: string) => void>;

beforeEach(() => {
  now = 10_000;
  vi.spyOn(gateClock, "now").mockImplementation(() => now);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(414, 896);
});

/** The browser has drawn the page as it stands: the gate counts its second from the page's first frame. */
const drawn = () => new Promise<unknown>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** A second passes, so the step has been visible and focused for a second (D42). */
const aSecondPasses = async () => {
  await drawn();
  now += 1_000;
};

/** A browser with a session or none, a person's companies, and the operations of the page. Every call goes on the list, in its order. */
function pageClient(
  options: {
    readonly session?: Session | undefined;
    readonly signsIn?: Session;
    readonly companies?: readonly Company[];
    readonly recent?: readonly Company[];
    readonly loginMethods?: LoginMethods;
    readonly request?: Partial<AuthorizationRequest>;
  } & Partial<Operations> = {},
) {
  const { session, signsIn = SESSION, companies = [COMPANY, COMPANY_B], recent = [], loginMethods = NO_METHODS, request = {}, ...rest } = options;
  const browser = { session, companies };
  const calls: string[] = [];
  const answers = fakeClient({
    getSession: () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session)),
    getLoginMethods: () => Promise.resolve(loginMethods),
    loginWithPassword: () => {
      browser.session = signsIn;
      return Promise.resolve({ outcome: "signed-in" as const });
    },
    logout: () => {
      browser.session = undefined;
      return Promise.resolve();
    },
    listCompanies: (input) => Promise.resolve(companiesPage(browser.companies.filter(({ name }) => name.includes(input?.query ?? "")))),
    listRecentCompanies: () => Promise.resolve({ companies: recent.map((company) => choiceOf(company)) }),
    getAuthorizationRequest: () => Promise.resolve({ ...REQUEST, ...request }),
    approveAuthorizationRequest: () => Promise.resolve({ redirectTo: REDIRECT_TO }),
    denyAuthorizationRequest: () => Promise.resolve({ redirectTo: DENIED_TO }),
    ...rest,
  });
  const operations = answers as unknown as Readonly<Record<string, (...input: unknown[]) => unknown>>;
  const client = new Proxy(answers, {
    get(_target, name) {
      return (...input: unknown[]) => {
        calls.push(String(name));
        return operations[String(name)]?.(...input);
      };
    },
  });
  return { client, calls, browser };
}

const heading = (name: string) => page.getByRole("heading", { level: 1, name });
const listHeading = () => heading(t("companies.title"));
const activationHeading = () => heading(t("consent.activation-title"));
const search = () => page.getByRole("searchbox", { name: t("companies.search") });
const row = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });
const approveButton = () => page.getByRole("button", { name: t("consent.activate") });
const cancelButton = () => page.getByRole("button", { name: t("consent.cancel") });
const retryButton = () => page.getByRole("button", { name: t("outside.retry") });
const startAgain = () => page.getByText(t("consent.request-invalid"));
const logoutButton = () => page.getByRole("button", { name: t("session.logout") });
const leavingLine = () => page.getByRole("status").filter({ hasText: t("consent.leaving-program") });
/** The sentence before the scopes, as a person reads it. */
const sentence = (client = REQUEST.clientName) => t("consent.activation-intro", { client });
/** The page's own words, in the order they stand. */
const words = () => page.getByRole("main").element().textContent;
/** The text of each primary button that shows: one per view (rules.md, section 7). */
const primaries = () => [...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent);
/** The calls but the reads of the session, which each page makes. */
const without = (calls: readonly string[]) => calls.filter((call) => call !== "getSession");

/** The list, with its rows. */
async function expectList(): Promise<void> {
  await expect.element(listHeading()).toBeVisible();
  await expect.element(row(COMPANY.name)).toBeVisible();
}

/** The person picks a company, and the step Aktivering shows. */
async function pick(name = COMPANY.name): Promise<void> {
  await row(name).click();
  await expect.element(activationHeading()).toBeVisible();
  await drawn();
}

/** The gate opens: a second after the step came, and a move of the pointer. */
async function gateOpens(): Promise<void> {
  await aSecondPasses();
  await activationHeading().hover();
}

/** Picks the company, lets the gate open, and approves. */
async function pickAndApprove(name = COMPANY.name): Promise<void> {
  await pick(name);
  await gateOpens();
  await approveButton().click();
}

async function signInOnThePage(): Promise<void> {
  await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
  await page.getByLabelText(t("login.password"), { exact: true }).fill("made-up password of the test");
  await page.getByRole("button", { name: t("login.submit") }).click();
}

/** The browser goes offline, or comes back, and the page hears of it. */
function connection(online: boolean): void {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

/** Another tab says that its person has chosen a company or signed in, and this tab has read the session. */
async function tabHears(calls: readonly string[], news: "company" | "signed-in"): Promise<void> {
  const reads = () => calls.filter((call) => call === "getSession").length;
  const before = reads();
  const other = new BroadcastChannel(TAB_CHANNEL);
  other.postMessage({ news });
  await expect.poll(reads).toBeGreaterThan(before);
  other.close();
  await new Promise((resolve) => setTimeout(resolve, 200));
}

describe("the request's id", () => {
  it.each([
    ["an id that is too short", "nfw_too-short"],
    ["an id of 42 characters after nfw_", "nfw_MadeUpRequestIdOfTheCompatiblePageTest_001"],
    ["an id of 44 characters after nfw_", "nfw_MadeUpRequestIdOfTheCompatiblePageTest_00001"],
    ["an id with a /, which base64url does not have", "nfw_MadeUpRequestIdOfTheCompatiblePageTest%2F0001"],
  ])("shows the start-again text under Aktivering at once for %s, signed out and signed in, and makes no call", async (_case, id) => {
    for (const session of [undefined, SESSION]) {
      const { client, calls } = pageClient({ session });
      const app = await renderApp(client, address(`request=${id}`));
      await expect.element(startAgain()).toBeVisible();
      await expect.element(activationHeading()).toHaveFocus();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(without(calls)).toEqual([]);
      await app.shown.unmount();
    }
  });

  it("shows the start-again text under Aktivering, with focus on the heading, when the request cannot be read any more", async () => {
    await renderApp(pageClient({ session: SESSION, getAuthorizationRequest: () => Promise.reject(refusal(422, "authorization-request-invalid", "Made-up detail.")) }).client, address());
    await expect.element(startAgain()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveAttribute("data-look", "refusal");
    await expect.element(activationHeading()).toHaveFocus();
  });
});

describe("signed out", () => {
  it("signs the person in on the page's own form, whose password and OIDC buttons carry the nfw_ id, and then shows the company list, not the scopes", async () => {
    const loginWithPassword = vi.fn<Operations["loginWithPassword"]>();
    const loginMethods: LoginMethods = { bankId: true, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }], logos: [] };
    const { client, browser } = pageClient({ loginMethods, loginWithPassword });
    loginWithPassword.mockImplementation(() => {
      browser.session = SESSION;
      return Promise.resolve({ outcome: "signed-in" });
    });
    await renderApp(client, address());
    await expect.element(heading(t("consent.sign-in-title"))).toBeVisible();
    await expect.element(page.getByText(t("consent.sign-in-intro"))).toBeVisible();
    await page.getByRole("button", { name: t("login.with-provider", { name: "Login Example" }) }).click();
    expect(to.mock.calls).toEqual([[`/v1/auth/oidc/login-example/start?authorizationRequestId=${REQUEST_ID}`]]);
    // A session from a BankID login approves no request, so the form offers none.
    expect(page.getByRole("button", { name: t("login.with-bankid") }).elements()).toEqual([]);
    await signInOnThePage();
    await expectList();
    expect(loginWithPassword.mock.calls.map(([input]) => input)).toEqual([{ identifier: "elin@example.com", password: "made-up password of the test", authorizationRequestId: REQUEST_ID }]);
    expect(activationHeading().elements()).toEqual([]);
  });

  it("shows the refusal of an OIDC sign-in that comes back by its code, and the request still works", async () => {
    await renderApp(pageClient().client, address(`request=${REQUEST_ID}&error=oidc-account-not-linked`));
    await expect.element(page.getByRole("alert").getByText(t("oidc-login-refusal.oidc-account-not-linked"))).toBeVisible();
    await signInOnThePage();
    await expectList();
    await pickAndApprove();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });
});

describe("the company list first", () => {
  it.each([
    ["a person's consent", "with a current company", SESSION_IN_COMPANY, false],
    ["a person's consent", "with no current company", SESSION, false],
    ["a service account's activation", "with a current company", SESSION_IN_COMPANY, true],
    ["a service account's activation", "with no current company", SESSION, true],
  ])("starts %s with the list, in a session %s, and a pick calls nothing and selects no company", async (_consent, _case, session, serviceAccount) => {
    const { client, calls } = pageClient({ session, recent: [COMPANY_B], request: { serviceAccount } });
    const app = await renderApp(client, address());
    await expectList();
    await expect.element(search()).toHaveFocus();
    // The picker of /companies, with both its lists, but with no menu on a row and no way to Hantera NortFox ID.
    await expect.element(page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
    await expect.element(page.getByRole("region", { name: t("companies.all") })).toBeVisible();
    expect(page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).elements()).toEqual([]);
    expect(page.getByRole("link", { name: t("user-menu.nortfox-id") }).elements()).toEqual([]);
    // Who is signed in, with the way to log out: the person may want another NortFox ID.
    const signedIn = page.getByRole("region", { name: t("signed-in.label") });
    await expect.element(signedIn.getByText(SESSION.user.email)).toBeVisible();
    await expect.element(signedIn.getByRole("button", { name: t("session.logout") })).toBeVisible();
    // Nothing of the request shows before the pick.
    expect(words()).not.toContain(REQUEST.clientName);
    expect(approveButton().elements()).toEqual([]);
    const before = without(calls);
    await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
    await expect.element(activationHeading()).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(without(calls)).toEqual(before);
    expect([...new Set(before)].sort()).toEqual(["getAuthorizationRequest", "listCompanies", "listRecentCompanies"]);
    expect(app.location()).toBe(address());
  });

  it("shows a person with one company a list of that one row, and picks nothing for them", async () => {
    await renderApp(pageClient({ session: SESSION, companies: [COMPANY] }).client, address());
    await expectList();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(listHeading()).toBeVisible();
    expect(activationHeading().elements()).toEqual([]);
    expect(page.getByRole("region", { name: t("companies.all") }).getByRole("listitem").elements()).toHaveLength(1);
    await pick();
  });

  it("finds a company by a search and picks it with the keyboard: Down to the row, Enter", async () => {
    const wait = holdSearchWait();
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    await renderApp(pageClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectList();
    await search().fill("My");
    wait.end();
    await expect.element(row(COMPANY.name)).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(row(COMPANY_B.name)).toHaveFocus();
    // The rows are one Tab stop, and no menu follows them.
    expect(document.querySelectorAll("[aria-haspopup=menu]")).toHaveLength(0);
    await userEvent.keyboard("{Enter}");
    await expect.element(activationHeading()).toHaveFocus();
    await gateOpens();
    await approveButton().click();
    await expect.poll(() => approveAuthorizationRequest.mock.calls.length).toBe(1);
    expect(approveAuthorizationRequest.mock.calls[0]?.[0].companyId).toBe(COMPANY_B.id);
  });

  it("logs out from the list, and shows the page's form for the same request", async () => {
    const app = await renderApp(pageClient({ session: SESSION_IN_COMPANY }).client, address());
    await expectList();
    await logoutButton().click();
    await expect.element(heading(t("consent.sign-in-title"))).toBeVisible();
    expect(app.location()).toBe(address());
  });

  it("shows a failure of the lists in their place, and Försök igen reads them again", async () => {
    const listCompanies = vi
      .fn<Operations["listCompanies"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockResolvedValue(companiesPage([COMPANY]));
    await renderApp(pageClient({ session: SESSION, listCompanies }).client, address());
    await expect.element(page.getByText(t("companies.list-failed"))).toBeVisible();
    await retryButton().click();
    await expectList();
  });

  it("says while the browser is offline that a choice needs a connection, and a click on a row then picks nothing", async () => {
    await renderApp(pageClient({ session: SESSION }).client, address());
    await expectList();
    connection(false);
    await expect.element(page.getByText(t("companies.offline"))).toBeVisible();
    await expect.element(row(COMPANY.name)).toHaveAttribute("aria-disabled", "true");
    await expect.element(row(COMPANY.name)).toHaveAccessibleDescription(t("outside.needs-connection"));
    await row(COMPANY.name).click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(activationHeading().elements()).toEqual([]);
    connection(true);
    await expect.element(row(COMPANY.name)).not.toHaveAttribute("aria-disabled");
    await pick();
  });
});

describe("the step Aktivering", () => {
  it("has the established words, in their order: the heading, the sentence with the client's name in italics, the scopes, Avbryt and Godkänn & aktivera", async () => {
    await renderApp(pageClient({ session: SESSION }).client, address());
    await expectList();
    await pick();
    // The words as the issue gives them, each written here, so a change of the catalogue shows.
    expect(words()).toBe(
      ["Aktivering", "För att genomföra aktiveringen behöver du godkänna att Testprogrammet Orderboken får åtkomst till:", "Leverantörsfaktura", "Företagsinformation", "Bokföring", "Avbryt", "Godkänn & aktivera"].join(""),
    );
    const name = page.getByText(REQUEST.clientName, { exact: true }).element();
    expect(name.tagName).toBe("I");
    expect(getComputedStyle(name).fontStyle).toBe("italic");
    expect(primaries()).toEqual([t("consent.activate")]);
    await expect.element(cancelButton()).toHaveClass(/cn-button-variant-outline/);
  });

  it("lists the scopes in the order asked, each with its label, and gives no way to drop one or to change the company", async () => {
    const scopes: readonly ConsentScope[] = ["warehouse", "archive", "salary", "companyinformation"];
    await renderApp(pageClient({ session: SESSION, request: { scopes } }).client, address());
    await expectList();
    await pick();
    const shown = page.getByRole("list").getByRole("listitem");
    expect(shown.elements().map((item) => item.textContent)).toEqual([t("scope.warehouse"), t("scope.archive"), t("scope.salary"), t("scope.companyinformation")]);
    for (const role of ["checkbox", "radio", "link", "searchbox"] as const) {
      expect(page.getByRole(role).elements().filter((one) => one.getAttribute("href") !== "#content"), role).toEqual([]);
    }
  });

  it("names no host, no company, no person and no service account", async () => {
    await renderApp(pageClient({ session: SESSION_IN_COMPANY, request: { serviceAccount: true } }).client, address());
    await expectList();
    await pick();
    for (const word of [REQUEST.redirectHost, COMPANY.name, SESSION.user.name, SESSION.user.email, "ervicekonto", "enstekonto", "offline"]) {
      expect(words()).not.toContain(word);
    }
    expect(logoutButton().elements()).toEqual([]);
  });

  it("approves for the company picked, not the session's, with the scopes as asked and a key, and goes at once to redirectTo through leaveFor", async () => {
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REDIRECT_TO }));
    const { client, calls } = pageClient({ session: SESSION_IN_COMPANY, approveAuthorizationRequest });
    await renderApp(client, address());
    await expectList();
    await pickAndApprove(COMPANY_B.name);
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [input, options] = approveAuthorizationRequest.mock.calls[0] ?? [];
    expect(input).toEqual({ requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: REQUEST.scopes });
    expect(options?.idempotencyKey).toMatch(UUID);
    expect(calls).not.toContain("selectCompany");
    // The line names no host, takes the page's place, and focus moves to it.
    await expect.element(leavingLine()).toHaveFocus();
    expect(words()).toBe("Skickar dig tillbaka till programmet.");
  });

  it("denies with Avbryt and a key, and goes at once to redirectTo through leaveFor", async () => {
    const denyAuthorizationRequest = vi.fn<Operations["denyAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: DENIED_TO }));
    await renderApp(pageClient({ session: SESSION, denyAuthorizationRequest }).client, address());
    await expectList();
    await pick();
    await gateOpens();
    await cancelButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    const [input, options] = denyAuthorizationRequest.mock.calls[0] ?? [];
    expect(input).toEqual({ requestId: REQUEST_ID });
    expect(options?.idempotencyKey).toMatch(UUID);
    await expect.element(leavingLine()).toHaveFocus();
  });

  it("shows the start-again text under Aktivering when the browser shows the page again from its back-forward cache after the answer", async () => {
    await renderApp(pageClient({ session: SESSION }).client, address());
    await expectList();
    await pickAndApprove();
    await expect.element(leavingLine()).toBeVisible();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await expect.element(startAgain()).toBeVisible();
    await expect.element(activationHeading()).toHaveFocus();
    expect(to).toHaveBeenCalledTimes(1);
  });

  it("has English words in the session of a person who reads English", async () => {
    const english = translator("en", en);
    await renderApp(pageClient({ session: { ...SESSION, user: { ...SESSION.user, language: "en" } } }).client, address());
    await expect.element(heading(english.t("companies.title"))).toBeVisible();
    await row(COMPANY.name).click();
    await expect.element(heading("Activation")).toHaveFocus();
    expect(words()).toBe(
      ["Activation", "To complete the activation, you need to approve that Testprogrammet Orderboken gets access to:", english.t("scope.supplierinvoice"), english.t("scope.companyinformation"), english.t("scope.bookkeeping"), "Cancel", "Approve & activate"].join(""),
    );
    await aSecondPasses();
    await heading("Activation").hover();
    await page.getByRole("button", { name: "Approve & activate" }).click();
    await expect.element(page.getByText("Sending you back to the program.")).toBeVisible();
  });
});

describe("the gate (D42)", () => {
  it("counts its second from the step, not from the list: a double click on a company's row answers nothing, and so does a click within the second", async () => {
    const { client, calls } = pageClient({ session: SESSION });
    await renderApp(client, address());
    await expectList();
    // The list has shown for long: that second is not the step's.
    now += 60_000;
    await pick();
    await approveButton().click();
    await cancelButton().click();
    now += 999;
    await approveButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((call) => call.endsWith("AuthorizationRequest"))).toEqual(["getAuthorizationRequest"]);
    await expect.element(approveButton()).not.toHaveAttribute("aria-disabled");
    now += 1;
    await approveButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it("holds Försök igen of a failed approval too after the page lost its focus, and then sends the same key", async () => {
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(pageClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectList();
    await pickAndApprove();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("consent.not-approved") }))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    expect(primaries()).toEqual([t("consent.activate")]);
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    now += 500;
    await retryButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(approveAuthorizationRequest).toHaveBeenCalledTimes(1);
    now += 500;
    await retryButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    const [first, second] = approveAuthorizationRequest.mock.calls;
    expect(second).toEqual([first?.[0], expect.objectContaining({ idempotencyKey: first?.[1].idempotencyKey })]);
  });
});

describe("the refusals", () => {
  it.each([
    ["authorization-request-invalid", 422, "approve"],
    ["answer-shown-once", 409, "approve"],
    ["authorization-request-invalid", 422, "deny"],
  ] as const)("shows the start-again text under Aktivering, with focus on the text, for %s (%i) of %s", async (code, status, action) => {
    const refused = () => Promise.reject(refusal(status, code, "Made-up detail."));
    await renderApp(pageClient({ session: SESSION, approveAuthorizationRequest: refused, denyAuthorizationRequest: refused }).client, address());
    await expectList();
    await pick();
    await gateOpens();
    await (action === "approve" ? approveButton() : cancelButton()).click();
    await expect.element(startAgain()).toBeVisible();
    await expect.element(activationHeading()).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(to).not.toHaveBeenCalled();
  });

  it("goes back to the list, with the app's own text, when the company is gone at the approval, and another company then works", async () => {
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(422, "company-not-available", "Made-up detail of company-not-available."))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    const { client, browser } = pageClient({ session: SESSION, approveAuthorizationRequest });
    await renderApp(client, address());
    await expectList();
    await pick(COMPANY.name);
    await gateOpens();
    browser.companies = [COMPANY_B];
    await approveButton().click();
    await expect.element(listHeading()).toBeVisible();
    const refused = page.getByRole("alert");
    await expect.element(refused).toHaveTextContent(t("consent.company-not-available"));
    await expect.element(refused).toHaveFocus();
    expect(page.getByText("Made-up detail of company-not-available.").elements()).toEqual([]);
    // The list is read again, so the company that is gone goes from it.
    await expect.element(row(COMPANY.name)).not.toBeInTheDocument();
    await pickAndApprove(COMPANY_B.name);
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input.companyId)).toEqual([COMPANY.id, COMPANY_B.id]);
  });

  it("shows approve's 422 bankid-session-not-allowed in the page's own words, with Logga in med lösenord, which logs out and shows the form for the same request (D56)", async () => {
    const approveAuthorizationRequest = vi
      .fn<Operations["approveAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(422, "bankid-session-not-allowed", "Made-up detail of bankid-session-not-allowed."))
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(pageClient({ session: SESSION, approveAuthorizationRequest }).client, address());
    await expectList();
    await pickAndApprove();
    const look = page.getByRole("alert");
    await expect.element(look.getByText(t("consent.bankid-session"))).toBeVisible();
    await expect.element(look).toHaveFocus();
    expect(approveButton().elements()).toEqual([]);
    expect(cancelButton().elements()).toEqual([]);
    await look.getByRole("button", { name: t("consent.sign-in-with-password") }).click();
    await expect.element(heading(t("consent.sign-in-title"))).toBeVisible();
    // The request is still open: the password sign-in starts with the list again.
    await signInOnThePage();
    await expectList();
    await pickAndApprove();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it("shows a BankID session's refusal under Aktivering before any list, with who is signed in, and reads nothing (D56)", async () => {
    const { client, calls } = pageClient({ session: { ...SESSION, method: "bankid" } });
    await renderApp(client, address());
    await expect.element(activationHeading()).toHaveFocus();
    await expect.element(page.getByRole("alert").getByText(t("consent.bankid-session"))).toBeVisible();
    await expect.element(page.getByRole("region", { name: t("signed-in.label") })).toBeVisible();
    expect(listHeading().elements()).toEqual([]);
    expect(without(calls)).toEqual([]);
  });

  it("shows the server's text of any other refusal above the buttons, a 429's in the warning look, and Avbryt then takes it away", async () => {
    const answer = deferred<{ redirectTo: string }>();
    await renderApp(
      pageClient({
        session: SESSION,
        approveAuthorizationRequest: () => Promise.reject(refusal(429, "too-many-requests", "Made-up detail of too-many-requests.")),
        denyAuthorizationRequest: () => answer.promise,
      }).client,
      address(),
    );
    await expectList();
    await pickAndApprove();
    const message = page.getByRole("alert");
    await expect.element(message).toHaveTextContent("Made-up detail of too-many-requests.");
    await expect.element(message).toHaveAttribute("data-look", "warning");
    await expect.element(message).toHaveFocus();
    expect(message.element().compareDocumentPosition(cancelButton().element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await cancelButton().click();
    await expect.element(cancelButton()).toHaveAttribute("aria-busy", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    answer.resolve({ redirectTo: DENIED_TO });
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("follows an approval's redirectTo that carries an error, as a member who is no system administrator gets for a service account (L19)", async () => {
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => Promise.resolve({ redirectTo: REFUSED_TO }));
    await renderApp(pageClient({ session: SESSION, request: { serviceAccount: true }, approveAuthorizationRequest }).client, address());
    await expectList();
    await pickAndApprove(COMPANY_B.name);
    await expect.poll(() => to.mock.calls).toEqual([[REFUSED_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input)).toEqual([{ requestId: REQUEST_ID, companyId: COMPANY_B.id, scopes: REQUEST.scopes }]);
    // The program tells the person why: the page has the same line as after any answer.
    await expect.element(leavingLine()).toHaveFocus();
    expect(words()).toBe("Skickar dig tillbaka till programmet.");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("does not leave for a redirect that is not https or http to this machine", async () => {
    await renderApp(pageClient({ session: SESSION, approveAuthorizationRequest: () => Promise.resolve({ redirectTo: "http://another.example.com/callback" }) }).client, address());
    await expectList();
    await pickAndApprove();
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(to).not.toHaveBeenCalled();
  });

  it("shows a request that could not be read under Aktivering, and Försök igen reads it and shows the list", async () => {
    const getAuthorizationRequest = vi
      .fn<Operations["getAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockResolvedValue(REQUEST);
    await renderApp(pageClient({ session: SESSION, getAuthorizationRequest }).client, address());
    await expect.element(activationHeading()).toBeVisible();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("consent.not-read") }))).toBeVisible();
    await retryButton().click();
    await expectList();
  });

  it("sends one answer at a time: Avbryt does nothing while the approval runs", async () => {
    const answer = deferred<{ redirectTo: string }>();
    const { client, calls } = pageClient({ session: SESSION, approveAuthorizationRequest: () => answer.promise });
    await renderApp(client, address());
    await expectList();
    await pickAndApprove();
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    await cancelButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).not.toContain("denyAuthorizationRequest");
    answer.resolve({ redirectTo: REDIRECT_TO });
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
  });

  it.each(["approve", "deny"] as const)("shows Försök igen of a failed %s busy while it runs, keeps the message and the focus when that try fails offline, and sends the same key once the browser is back", async (action) => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const second = deferred<{ redirectTo: string }>();
    const sent = vi
      .fn<(input: unknown, options: { readonly idempotencyKey: string }) => Promise<{ redirectTo: string }>>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.", { errorId: ERROR_ID }))
      .mockImplementationOnce(() => second.promise)
      .mockResolvedValueOnce({ redirectTo: REDIRECT_TO });
    await renderApp(pageClient({ session: SESSION, approveAuthorizationRequest: sent, denyAuthorizationRequest: sent }).client, address());
    await expectList();
    await pick();
    await gateOpens();
    await (action === "approve" ? approveButton() : cancelButton()).click();
    const failed = t("outside.server-failed-then", { what: action === "approve" ? t("consent.not-approved") : t("consent.not-denied") });
    await expect.element(page.getByRole("alert").getByText(failed)).toBeVisible();
    await expect.element(retryButton()).not.toHaveAttribute("aria-busy");
    await retryButton().click();
    await expect.element(retryButton()).toHaveAttribute("aria-busy", "true");
    await expect.element(retryButton()).toHaveFocus();
    online.mockReturnValue(false);
    second.reject(new TypeError("Failed to fetch"));
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(retryButton()).not.toHaveAttribute("aria-busy");
    await expect.element(page.getByRole("alert").getByText(failed)).toBeVisible();
    await expect.element(retryButton()).toHaveFocus();
    for (const button of [retryButton(), cancelButton(), approveButton()]) {
      await expect.element(button).toHaveAccessibleDescription(t("outside.needs-connection"));
    }
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retryButton()).not.toHaveAttribute("aria-disabled");
    await retryButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(new Set(sent.mock.calls.map(([, options]) => options.idempotencyKey)).size).toBe(1);
  });
});

describe("a person with no company", () => {
  it("says so in the list's place, with Avbryt alone, which waits for the gate", async () => {
    const { client, calls } = pageClient({ session: SESSION, companies: [] });
    await renderApp(client, address());
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    await expect.element(listHeading()).toHaveFocus();
    expect(search().elements()).toEqual([]);
    expect(page.getByText(t("companies.none")).elements()).toEqual([]);
    expect(approveButton().elements()).toEqual([]);
    await expect.element(logoutButton()).toBeVisible();
    await cancelButton().click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).not.toContain("denyAuthorizationRequest");
    await aSecondPasses();
    await cancelButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    await expect.element(leavingLine()).toHaveFocus();
  });

  it("shows why Avbryt failed there, and Försök igen sends the same key", async () => {
    const denyAuthorizationRequest = vi
      .fn<Operations["denyAuthorizationRequest"]>()
      .mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail."))
      .mockResolvedValueOnce({ redirectTo: DENIED_TO });
    await renderApp(pageClient({ session: SESSION, companies: [], denyAuthorizationRequest }).client, address());
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    await aSecondPasses();
    await cancelButton().click();
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("consent.not-denied") }))).toBeVisible();
    await retryButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
    const [first, second] = denyAuthorizationRequest.mock.calls;
    expect(second?.[1].idempotencyKey).toBe(first?.[1].idempotencyKey);
  });

  /** A person with one company picks it, an administrator removes them from it, and the approval is refused for that. The list's next read waits for `reread`. */
  async function lastCompanyGone(reread: Promise<void> = Promise.resolve()): Promise<void> {
    let removed = false;
    const { client } = pageClient({
      session: SESSION,
      listCompanies: async () => {
        if (!removed) {
          return companiesPage([COMPANY]);
        }
        await reread;
        return companiesPage([]);
      },
      approveAuthorizationRequest: () => {
        removed = true;
        return Promise.reject(refusal(422, "company-not-available", "Made-up detail of company-not-available."));
      },
    });
    await renderApp(client, address());
    await expectList();
    await pickAndApprove();
    await expect.element(listHeading()).toBeVisible();
  }

  it("says that alone, with focus on it, when the one company is gone at the approval: there is no other to choose", async () => {
    await lastCompanyGone();
    await expect.element(page.getByText(t("consent.no-company"))).toHaveFocus();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(page.getByText(t("consent.company-not-available")).elements()).toEqual([]);
    expect(search().elements()).toEqual([]);
    expect(approveButton().elements()).toEqual([]);
    await aSecondPasses();
    await cancelButton().click();
    await expect.poll(() => to.mock.calls).toEqual([[DENIED_TO]]);
  });

  it("leaves the focus where the person put it while the list was read again after that", async () => {
    const reread = deferred<undefined>();
    await lastCompanyGone(reread.promise);
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(logoutButton()).toHaveFocus();
    reread.resolve(undefined);
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await expect.element(logoutButton()).toHaveFocus();
  });

  it("shows the list once the session has a company, as after a choice in another tab, and drops what failed before", async () => {
    const { client, browser, calls } = pageClient({ session: SESSION, companies: [], denyAuthorizationRequest: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) });
    await renderApp(client, address());
    await expect.element(page.getByText(t("consent.no-company"))).toBeVisible();
    await aSecondPasses();
    await cancelButton().click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    browser.companies = [COMPANY];
    browser.session = SESSION_IN_COMPANY;
    await tabHears(calls, "company");
    await expectList();
    await pick();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("a change of the browser's session on the page", () => {
  it("keeps the company picked and an approval that runs, when the same person chooses a company in another tab: that company has no part in the answer", async () => {
    const answer = deferred<{ redirectTo: string }>();
    const approveAuthorizationRequest = vi.fn<Operations["approveAuthorizationRequest"]>(() => answer.promise);
    const { client, browser, calls } = pageClient({ session: SESSION, approveAuthorizationRequest });
    await renderApp(client, address());
    await expectList();
    browser.session = SESSION_IN_COMPANY;
    await tabHears(calls, "company");
    await expectList();
    await pick(COMPANY.name);
    browser.session = SESSION_IN_B;
    await tabHears(calls, "company");
    await expect.element(activationHeading()).toBeVisible();
    await gateOpens();
    await approveButton().click();
    browser.session = SESSION_IN_COMPANY;
    await tabHears(calls, "company");
    await expect.element(approveButton()).toHaveAttribute("aria-busy", "true");
    answer.resolve({ redirectTo: REDIRECT_TO });
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    expect(approveAuthorizationRequest.mock.calls.map(([input]) => input.companyId)).toEqual([COMPANY.id]);
    expect(calls.filter((call) => call === "getAuthorizationRequest")).toHaveLength(1);
  });

  it("starts again with the list for another person, and keeps nothing of the one before", async () => {
    const { client, browser, calls } = pageClient({ session: SESSION });
    await renderApp(client, address());
    await expectList();
    await pick();
    browser.session = ANOTHER_IN_COMPANY;
    await tabHears(calls, "signed-in");
    await expectList();
    await expect.element(page.getByRole("region", { name: t("signed-in.label") }).getByText(ANOTHER_IN_COMPANY.user.email)).toBeVisible();
    expect(activationHeading().elements()).toEqual([]);
  });
});

describe("the layout", () => {
  it.each([360, 1280])("scrolls sideways on no step at %i px, with a client's name of 100 characters and no space, and gives each step its column", async (width) => {
    const clientName = "Testprogrammet".repeat(8).slice(0, 100);
    await page.viewport(width, 800);
    await renderApp(pageClient({ session: { ...SESSION, user: { ...SESSION.user, email: "alexandra.fjallstrom@ekonomiavdelningen.example.org" } }, request: { clientName } }).client, address());
    await expectList();
    await document.fonts.ready;
    const column = () => page.getByRole("main").element().getBoundingClientRect().width;
    const fits = () => {
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
    };
    fits();
    expect(column()).toBe(width === 1280 ? 640 : 360);
    await pick();
    fits();
    expect(column()).toBe(width === 1280 ? 520 : 360);
    const name = page.getByText(clientName, { exact: true }).element();
    // The name breaks inside its place, and is whole.
    expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(page.getByRole("main").element().getBoundingClientRect().right);
    expect(page.getByText(sentence(clientName)).elements()).toHaveLength(1);
  });

  it("shows the last letter of the name whole: it leans to the right, past its own width, and the name's box clips what goes past it", async () => {
    await renderApp(pageClient({ session: SESSION, request: { clientName: "Orderhall" } }).client, address());
    await expectList();
    await pick();
    await document.fonts.ready;
    const name = page.getByText("Orderhall", { exact: true }).element();
    const letters = document.createRange();
    letters.selectNodeContents(name);
    const box = name.closest("bdi")?.getBoundingClientRect().right ?? 0;
    // The slant takes a tall letter about a quarter of the font's size past its place, at the most.
    expect(box - letters.getBoundingClientRect().right).toBeGreaterThanOrEqual(Number.parseFloat(getComputedStyle(name).fontSize) / 4);
  });

  it("keeps a name with marks stacked on its letters, or of a right-to-left script, off the page's own words", async () => {
    const stacked = `W${"\u031C".repeat(24)}`.repeat(4);
    for (const clientName of [stacked, "תוכנת הבדיקה של הקופה"]) {
      const app = await renderApp(pageClient({ session: SESSION, request: { clientName } }).client, address());
      await expectList();
      await pick();
      await document.fonts.ready;
      const look = () => page.screenshot({ element: page.getByRole("list").element(), save: false });
      const name = document.querySelector<HTMLElement>("i");
      expect(name?.textContent).toBe(clientName);
      expect(name?.closest("bdi")).not.toBeNull();
      const withName = await look();
      name?.style.setProperty("visibility", "hidden");
      expect(await look()).toBe(withName);
      await app.shown.unmount();
    }
  });
});

describe("nothing kept", () => {
  it("keeps the request's id, the company picked and the answer in no storage and no history state", async () => {
    await renderAppInHistory(pageClient({ session: SESSION }).client, address());
    await expectList();
    await pickAndApprove(COMPANY_B.name);
    await expect.poll(() => to.mock.calls).toEqual([[REDIRECT_TO]]);
    for (const value of [REQUEST_ID, COMPANY_B.id, REDIRECT_TO, CODE]) {
      await expectNowhere(value);
    }
  });
});
