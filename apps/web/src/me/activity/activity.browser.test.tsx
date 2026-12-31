// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (issue #148, K2, K3 and K5; docs/design/screens/
// profile.md, section 3): the short list, which it asks for (issue #247),
// with one card for each event, under its heading and its line; each kind
// of event that the page lists with its words and the one thing it is
// about, as the issue's table gives them, in both languages, and nothing
// else that the server gives, such as an IP address; the words alone when
// the event lacks its thing; the names of the providers, which other calls
// give; an MCP client's name, which the client gave itself, in quotes that
// no quote in the name ends, so it never reads as the page's own words;
// every name that somebody else wrote, isolated, so it reorders nothing
// around it, in a box that it paints nothing outside; the time in the
// browser's time zone (plan G23); and a read that fails, the first one and
// a later one, which leaves the list. The people, the companies, the
// clients and the addresses are made up.

import type { AccountEvent, AccountEventDetails, LoginMethods, Me, OidcLink, Operations } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, NO_METHODS, SESSION, SESSION_IN_COMPANY, deferred, meIn, refusal } from "../../../test/fake-client.ts";
import { ME_TEXTS, profileClient } from "../../../test/profile.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { asQuoted } from "./event-line.tsx";

const { t } = ME_TEXTS.sv;

/** An address of the block that is kept for documents (RFC 5737). */
const ADDRESS = "192.0.2.7";
const AT = "2026-11-28T10:02:00Z";
const UNTIL = "2026-11-28T10:17:00Z";
/** An MCP client, as it named itself. */
const CLIENT = { application: "mcp-client", clientId: "nfk_AAAAAAAAAAAAAAAAAAAAAA", clientName: "Räkenskapsassistenten" } as const;
/** A client of the compatible API, as its company registered it. */
const PROGRAM = { application: "compatible-client", clientId: "nfg_Ab3dE5gH", clientName: "Orderprogrammet" } as const;
/** A sign-in that passed, as the short list gives it: only one on a new device is there. */
const ON_A_NEW_DEVICE = { outcome: "succeeded", device: "new", browser: "chrome", platform: "windows" } as const;
const IDS = { tokenId: "0c0ffee0-0000-4000-8000-0000000000b1", consentId: "0c0ffee0-0000-4000-8000-0000000000b2" } as const;
const GOOGLE: LoginMethods = { bankId: false, oidcProviders: [{ id: "google", name: "Google", kind: "google" }], logos: [] };

const event = (kind: AccountEvent["kind"], details: AccountEventDetails = {}, at = AT): AccountEvent => ({ kind, at, details });

/** Shows Kontoaktivitet with the events, to a person of one company, on an install with one provider. Any call but these fails the test, so no list of companies is read. */
async function show(events: readonly AccountEvent[], more: Partial<Operations> = {}, language: "sv" | "en" = "sv") {
  return renderApp(
    profileClient(
      { ...SESSION_IN_COMPANY, user: { ...SESSION_IN_COMPANY.user, language } },
      { listMyActivity: () => Promise.resolve({ events }), getLoginMethods: () => Promise.resolve(GOOGLE), ...more },
    ),
    "/me/activity",
  );
}

/** The events' cards, in the list's order. */
const cards = () => [...document.querySelectorAll<HTMLElement>("#content li")];
/** What each card says happened, and with what. */
const lines = () => cards().map((card) => card.querySelector("p")?.textContent);
/** The time of each card. */
const times = () => cards().map((card) => card.querySelector("time")?.textContent);

/** Has the browser give a time zone as its own. */
const inTheZone = (timeZone: string) =>
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...new Intl.DateTimeFormat("sv").resolvedOptions(), timeZone });

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

/** Each kind of event of the issue's table: the facts that the server gives with it, and its line in Swedish and in English. */
const KINDS: readonly (readonly [AccountEvent["kind"], AccountEventDetails, string, string])[] = [
  ["sign-in", { method: "password-email", secondStep: "totp", application: "web", ipAddress: ADDRESS, ...ON_A_NEW_DEVICE }, "Inloggning på en ny enhet", "Sign-in on a new device"],
  ["sign-in", { method: "password-personnummer", application: "web", ipAddress: ADDRESS, outcome: "failed" }, "Misslyckad inloggning via NortFox ID", "Failed sign-in with NortFox ID"],
  ["sign-in", { method: "bankid", ...CLIENT, ipAddress: ADDRESS, ...ON_A_NEW_DEVICE }, "Inloggning på en ny enhet - MCP-klient ”Räkenskapsassistenten”", "Sign-in on a new device - MCP client “Räkenskapsassistenten”"],
  ["sign-in", { method: "password-email", ...CLIENT, ipAddress: ADDRESS, outcome: "failed" }, "Misslyckad inloggning via NortFox ID - MCP-klient ”Räkenskapsassistenten”", "Failed sign-in with NortFox ID - MCP client “Räkenskapsassistenten”"],
  ["sign-in", { method: "password-email", ...PROGRAM, ipAddress: ADDRESS, ...ON_A_NEW_DEVICE }, "Inloggning på en ny enhet - Integration ”Orderprogrammet”", "Sign-in on a new device - Integration “Orderprogrammet”"],
  ["sign-in-locked", { step: "totp", until: UNTIL }, "Inloggning spärrades", "Sign-in locked"],
  ["verification-locked", { until: UNTIL }, "Verifiering spärrades", "Verification locked"],
  ["recovery-locked", { until: UNTIL }, "Återställning spärrades", "Recovery locked"],
  ["password-changed", { ipAddress: ADDRESS }, "Lösenord ändrades", "Password changed"],
  ["password-reset", { ipAddress: ADDRESS }, "Lösenord återställdes", "Password reset"],
  ["email-changed", { ipAddress: ADDRESS }, "E-postadress ändrades", "Email address changed"],
  ["mobile-changed", { ipAddress: ADDRESS }, "Mobilnummer ändrades", "Mobile number changed"],
  ["language-changed", { language: "sv", ipAddress: ADDRESS }, "Språk ändrades till svenska", "Language changed to Swedish"],
  ["language-changed", { language: "en", ipAddress: ADDRESS }, "Språk ändrades till engelska", "Language changed to English"],
  ["personal-identity-number-added", { ipAddress: ADDRESS }, "Personnummer lades till", "Personal identity number added"],
  ["totp-changed", { ipAddress: ADDRESS }, "Autentiseringsapp byttes", "Authenticator app replaced"],
  ["two-step-changed", { twoStep: "every_login", ipAddress: ADDRESS }, "Tvåstegsverifiering ändrades - Vid varje inloggning", "Two-step verification changed - At every sign-in"],
  [
    "two-step-changed",
    { twoStep: "new_device_90_days", ipAddress: ADDRESS },
    "Tvåstegsverifiering ändrades - På nya enheter och var 90:e dag på en känd enhet",
    "Two-step verification changed - On new devices, and every 90 days on a known device",
  ],
  ["recovery-code-made", { ipAddress: ADDRESS }, "Återställningskod skapades", "Recovery code made"],
  ["recovery-code-used", { ipAddress: ADDRESS }, "Återställningskod användes", "Recovery code used"],
  ["api-token-created", { companyId: COMPANY.id, tokenId: IDS.tokenId, name: "Nattens export", scopes: ["bookkeeping", "settings"] }, "API-nyckel skapades - Nattens export", "API key made - Nattens export"],
  ["api-token-revoked", { companyId: COMPANY.id, tokenId: IDS.tokenId, name: "Nattens export", scopes: ["bookkeeping"] }, "API-nyckel återkallades - Nattens export", "API key revoked - Nattens export"],
  ["consent-given", { companyId: COMPANY.id, consentId: IDS.consentId, scopes: ["bookkeeping"], ...CLIENT }, "Program fick åtkomst - ”Räkenskapsassistenten”", "A program got access - “Räkenskapsassistenten”"],
  ["consent-given", { companyId: COMPANY.id, consentId: IDS.consentId, scopes: ["bookkeeping"], ...PROGRAM }, "Program fick åtkomst - ”Orderprogrammet”", "A program got access - “Orderprogrammet”"],
  [
    "consent-revoked",
    { companyId: COMPANY.id, consentId: IDS.consentId, scopes: ["bookkeeping"], ...CLIENT },
    "Programmets åtkomst återkallades - ”Räkenskapsassistenten”",
    "The program's access revoked - “Räkenskapsassistenten”",
  ],
  ["consent-revoked", { companyId: COMPANY.id, consentId: IDS.consentId, scopes: ["bookkeeping"], ...PROGRAM }, "Programmets åtkomst återkallades - ”Orderprogrammet”", "The program's access revoked - “Orderprogrammet”"],
  [
    "mcp-token-revoked",
    { companyId: COMPANY.id, consentId: IDS.consentId, ...CLIENT, token: "refresh", ipAddress: ADDRESS },
    "Programmets nyckel återkallades - ”Räkenskapsassistenten”",
    "The program's key revoked - “Räkenskapsassistenten”",
  ],
  ["refresh-token-reused", { clientId: CLIENT.clientId, clientName: CLIENT.clientName, ipAddress: ADDRESS }, "Återanvänd nyckel stoppades - ”Räkenskapsassistenten”", "A reused key stopped - “Räkenskapsassistenten”"],
  ["company-created", { companyId: COMPANY_B.id, name: COMPANY_B.name }, `Företag skapades - ${COMPANY_B.name}`, `Company made - ${COMPANY_B.name}`],
  ["company-left", { companyId: COMPANY_B.id, name: COMPANY_B.name }, `Lämnade företag - ${COMPANY_B.name}`, `Left a company - ${COMPANY_B.name}`],
  ["oidc-linked", { provider: "google", accountLabel: "elin@example.com", ipAddress: ADDRESS }, "Konto kopplades - Google, elin@example.com", "Account linked - Google, elin@example.com"],
  ["oidc-unlinked", { provider: "google", accountLabel: "elin@example.com", ipAddress: ADDRESS }, "Konto kopplades bort - Google, elin@example.com", "Account unlinked - Google, elin@example.com"],
];

const LINKS: readonly OidcLink[] = [{ provider: "forna", name: "Forna kontot", kind: "oidc", accountLabel: "elin", linkedAt: AT }];
const linkedTo = (provider: string) => event("oidc-linked", { provider, accountLabel: "elin" });

describe("Kontoaktivitet's events", () => {
  it.each([
    ["Swedish", "sv", 2],
    ["English", "en", 3],
  ] as const)("each kind's words and end: %s (K2)", async (_name, language, column) => {
    await show(KINDS.map(([kind, facts]) => event(kind, facts)), {}, language);
    await expect.poll(() => cards()).toHaveLength(KINDS.length);
    // The provider's name comes after the events.
    await expect.poll(lines).toEqual(KINDS.map((kind) => kind[column]));
  });

  it("has a fixture of each kind that the page lists: no logout, which has no words (#247)", () => {
    expect(KINDS.map(([kind]) => kind)).not.toContain("logout");
    expect(new Set(KINDS.map(([kind]) => kind)).size).toBe(24);
  });

  it("an event that lacks its thing shows its words alone, with no hyphen after them (K2)", async () => {
    const kinds = ["sign-in", "two-step-changed", "api-token-created", "api-token-revoked", "consent-given", "consent-revoked", "mcp-token-revoked", "refresh-token-reused", "company-created", "company-left", "oidc-linked", "oidc-unlinked"] as const;
    await show(kinds.map((kind) => event(kind)));
    await expect.poll(lines).toEqual([
      "Inloggning på en ny enhet",
      "Tvåstegsverifiering ändrades",
      "API-nyckel skapades",
      "API-nyckel återkallades",
      "Program fick åtkomst",
      "Programmets åtkomst återkallades",
      "Programmets nyckel återkallades",
      "Återanvänd nyckel stoppades",
      "Företag skapades",
      "Lämnade företag",
      "Konto kopplades",
      "Konto kopplades bort",
    ]);
  });

  it("an event that lacks a part of its thing shows the part that it has (K2)", async () => {
    await show([event("sign-in", { application: "mcp-client", ...ON_A_NEW_DEVICE }), event("oidc-linked", { provider: "google" })]);
    await expect.poll(lines).toEqual(["Inloggning på en ny enhet - MCP-klient", "Konto kopplades - Google"]);
  });

  it.each([
    ["Swedish", "sv", "Språk ändrades"],
    ["English", "en", "Language changed"],
  ] as const)("a change of Språk with no language, or with one that this page has no words for, still says what happened: %s", async (_name, language, line) => {
    await show([event("language-changed", { ipAddress: ADDRESS }), event("language-changed", { language: "fi" as "en" }), event("language-changed", { language: "toString" as "en" })], {}, language);
    await expect.poll(lines).toEqual([line, line, line]);
  });

  it("no event shows an IP address or a personnummer (K2)", async () => {
    await show(KINDS.map(([kind, facts]) => event(kind, facts)));
    await expect.poll(() => cards()).toHaveLength(KINDS.length);
    await expect.poll(lines).toContain("Konto kopplades - Google, elin@example.com");
    expect(document.body.outerHTML).not.toContain(ADDRESS);
    expect(document.body.textContent).not.toMatch(/\d{6,8}-?\d{4}(?!\d)/u);
    expect(document.body.outerHTML).not.toContain("password-personnummer");
  });

  it.each([
    ["Swedish", "sv", "Inga händelser att visa.", "Senaste aktiviteten på ditt konto", "Här visar vi upp till de senaste 100 händelserna på ditt konto."],
    ["English", "en", "No events to show.", "Latest activity on your account", "Here we show up to the latest 100 events on your account."],
  ] as const)("the empty state, which says that none shows and not that there are none, since the page leaves events out: %s (K2, #247)", async (_name, language, none, heading, intro) => {
    // No event names a provider, so no name is read.
    await renderApp(profileClient({ ...SESSION, user: { ...SESSION.user, language } }, { listMyActivity: () => Promise.resolve({ events: [] }) }), "/me/activity");
    await expect.element(page.getByText(none, { exact: true })).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 3, name: heading, exact: true })).toBeVisible();
    await expect.element(page.getByText(intro, { exact: true })).toBeVisible();
    expect(cards()).toEqual([]);
  });

  it("a sign-in's line ends as it did before the page knew of devices: with the client, and with nothing on the web (#247)", async () => {
    await show([event("sign-in", { ...CLIENT, ...ON_A_NEW_DEVICE }), event("sign-in", { application: "web", ...ON_A_NEW_DEVICE }), event("sign-in", { application: "web", outcome: "failed" })]);
    await expect.poll(lines).toEqual(["Inloggning på en ny enhet - MCP-klient ”Räkenskapsassistenten”", "Inloggning på en ny enhet", "Misslyckad inloggning via NortFox ID"]);
    // The two codes of the device show nowhere until the page can write its name.
    expect(document.querySelector("#content")?.textContent).not.toMatch(/chrome|windows/iu);
  });

  it("a kind or a value that this page has no words for, as after an upgrade, shows as the server names it", async () => {
    await show([
      event("made-up-kind" as AccountEvent["kind"], { name: "Nattens export" }),
      event("toString" as AccountEvent["kind"]),
      event("sign-in", { outcome: "made-up-outcome" as "failed" }),
      event("sign-in", { ...CLIENT, application: "made-up-application" as "web", ...ON_A_NEW_DEVICE }),
      event("sign-in", { application: "constructor" as "web", ...ON_A_NEW_DEVICE }),
      event("two-step-changed", { twoStep: "made-up-choice" as "every_login" }),
    ]);
    await expect.poll(lines).toEqual([
      "made-up-kind",
      "toString",
      "made-up-outcome",
      "Inloggning på en ny enhet - made-up-application ”Räkenskapsassistenten”",
      "Inloggning på en ny enhet - constructor",
      "Tvåstegsverifiering ändrades - made-up-choice",
    ]);
  });
});

describe("the name of a provider", () => {
  it("oidc-linked and oidc-unlinked show the provider's name and the label (K2)", async () => {
    const facts = { provider: "google", accountLabel: "karin.ek@example.com" } as const;
    await show([event("oidc-linked", facts), event("oidc-unlinked", facts)]);
    await expect.poll(lines).toEqual(["Konto kopplades - Google, karin.ek@example.com", "Konto kopplades bort - Google, karin.ek@example.com"]);
    expect([...document.querySelectorAll("bdi")].map((one) => one.textContent)).toEqual(["karin.ek@example.com", "karin.ek@example.com"]);
  });

  it("a provider's name from the login methods, else the links, else its id (K2)", async () => {
    const getMe = vi.fn(() => Promise.resolve<Me>({ ...meIn(SESSION_IN_COMPANY, []), oidcLinks: LINKS }));
    await show([linkedTo("google"), linkedTo("forna"), linkedTo("borta")], { getMe });
    await expect.poll(lines).toEqual(["Konto kopplades - Google, elin", "Konto kopplades - Forna kontot, elin", "Konto kopplades - borta, elin"]);
  });

  it("a provider's name comes from the links when the login methods could not be read, with no failure on the page (K2)", async () => {
    const getMe = vi.fn(() => Promise.resolve<Me>({ ...meIn(SESSION_IN_COMPANY, []), oidcLinks: LINKS }));
    await show([linkedTo("forna")], { getLoginMethods: () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))), getMe });
    await expect.poll(lines).toEqual(["Konto kopplades - Forna kontot, elin"]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the provider's id on an install that offers none and links none", async () => {
    await show([linkedTo("forna")], { getLoginMethods: () => Promise.resolve(NO_METHODS), getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])) });
    await expect.poll(lines).toEqual(["Konto kopplades - forna, elin"]);
  });

  it.each([
    // An OIDC sign-in names its provider too, which its line does not show.
    ["no event shows a provider", [event("password-changed"), event("sign-in", { method: "oidc", provider: "google", accountLabel: "elin", ...ON_A_NEW_DEVICE })], "Lösenord ändrades", [0, 0]],
    ["the login methods have it", [linkedTo("google")], "Konto kopplades - Google, elin", [1, 0]],
    ["the login methods lack it", [linkedTo("google"), linkedTo("forna")], "Konto kopplades - Google, elin", [1, 1]],
  ] as const)("reads getLoginMethods and getMe for a provider's name only when it needs them: %s (K2)", async (_case, events, first, calls) => {
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    const getLoginMethods = vi.fn(() => Promise.resolve(GOOGLE));
    await show(events, { getMe, getLoginMethods });
    await expect.poll(() => cards()).toHaveLength(events.length);
    await expect.poll(() => lines()[0]).toBe(first);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([getLoginMethods.mock.calls.length, getMe.mock.calls.length]).toEqual(calls);
  });

  it("shows the events before the calls that give the names have answered, and with a provider's id when they fail (K2)", async () => {
    const methods = deferred<LoginMethods>();
    await show([linkedTo("google"), event("password-changed")], { getLoginMethods: () => methods.promise, getMe: () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) });
    await expect.poll(lines).toEqual(["Konto kopplades - google, elin", "Lösenord ändrades"]);
    methods.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(lines()).toEqual(["Konto kopplades - google, elin", "Lösenord ändrades"]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

/** The texts under an element, in order, but for the spaces between them. */
function textsOf(element: Element | null | undefined): Node[] {
  const texts: Node[] = [];
  const walker = document.createTreeWalker(element ?? document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() !== null) {
    if (walker.currentNode.textContent?.trim() !== "") {
      texts.push(walker.currentNode);
    }
  }
  return texts;
}

/** Where a text stands. */
function placeOf(text: Node): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(text);
  return range.getBoundingClientRect();
}

/** The pixels of an element, as the page paints them. */
async function pixelsOf(element: Element): Promise<ImageData> {
  const png = Uint8Array.from(atob(await page.screenshot({ element, save: false })), (character) => character.charCodeAt(0));
  const image = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
  if (context === null) {
    throw new Error("The browser gives no canvas.");
  }
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

/** An event of each kind of name that somebody else wrote: whose it is, the event with that name, and the page's words before and after it. */
const WRITTEN: readonly (readonly [string, (name: string) => AccountEvent, string, string])[] = [
  ["a client's", (name) => event("sign-in", { ...CLIENT, clientName: name, ...ON_A_NEW_DEVICE }), "Inloggning på en ny enhet - MCP-klient ”", "”"],
  ["a key's", (name) => event("api-token-created", { name }), "API-nyckel skapades - ", ""],
  ["a company's", (name) => event("company-left", { companyId: COMPANY_B.id, name }), "Lämnade företag - ", ""],
  ["an account's", (name) => event("oidc-linked", { provider: "google", accountLabel: name }), "Konto kopplades - Google, ", ""],
];

describe("a name that somebody else wrote", () => {
  it("a client named Webb reads apart from a sign-in on the web (K3)", async () => {
    await show([event("sign-in", { ...CLIENT, clientName: "Webb", ...ON_A_NEW_DEVICE }), event("sign-in", { application: "web", ...ON_A_NEW_DEVICE })]);
    await expect.poll(lines).toEqual(["Inloggning på en ny enhet - MCP-klient ”Webb”", "Inloggning på en ny enhet"]);
    expect([...document.querySelectorAll("#content bdi")].map((one) => one.textContent)).toEqual(["Webb"]);
  });

  /** What a reader takes for a double quote: one character, or marks side by side, also with a character between them that shows nothing or is a narrow space, and also when one of them is a combining mark. */
  const QUOTES = [
    ...Array.from("\"\u201C\u201D\u201E\u201F\u00AB\u00BB\u2033\u2034\u2036\u2037\u2057\u02BA\u02DD\u02EE\u02F5\u02F6\u05F4\u1CD3\u275D\u275E\u2760\u2E42\u3003\u301D\u301E\u301F\uFF02\u{1F676}\u{1F677}\u{1F678}"),
    // A quote and an accent in one character.
    ...Array.from("\u1FCD\u1FCE\u1FCF\u1FDD\u1FDE\u1FDF"),
    // Two raised dots, also with an accent, and signs of two or three raised strokes.
    ...Array.from("\u00A8\u0385\u1FC1\u1FED\u1FEE\u0832\u1C7F\u2E8C\u2E8D\uA4C6\uA9E6\uFBB4\u{10108}\u{10109}\u{107B7}\u{1F5E5}"),
    // Signs that are drawn as « and » are.
    ...Array.from("\u1809\u226A\u226B\u27EA\u27EB\u2AA1\u2AA2\u300A\u300B"),
    // Two of a small raised stroke that is no quotation mark, and one beside a single quote.
    ...Array.from("\u02BF\u02C8\u02CA\u02CB\u02D1\u02D2\u02D3\u02E1\u02F4\u02F9\u02FA\u0374\u0384\u0559\u055C\u05F3\u07F4\u07F5\u0824\u0828\u0971\u1C78\u1C7E\u1D35\u1DA5\u1DA6\u1FBD\u1FEF\u1FFD\u1FFE\u2035\u207D\u207E\u275B\u275C\u275F\u2CFF\u2E22\u2E23\u2E2F\u2E59\u2E5A\uA67F\uA717\uA718\uA719\uA71A\uA720\uA724\uA725\uA78B\uA78C\uFBB2\uFE10\uFE11\uFE45\uFE46\uFF07\u{10107}\u{1056F}\u{10782}\u{107B6}\u{10A50}\u{10EAD}\u{11A41}\u{11C43}\u{1D105}\u{1D112}\u{1D13E}\u{1D18C}\u{1D19B}\u{1D19E}\u{1D19F}\u{1D1A0}\u{1D1A5}\u{1D1A8}\u{1D1B4}\u{1D1B5}\u{1D1C1}\u{1D1C2}\u{1D1C3}\u{1E94B}", (stroke) => [stroke + stroke, `\u2019${stroke}`]).flat(),
    // Two of a sign that is drawn as ‹ or › is, and one beside a single quote.
    ...Array.from("\u02C2\u02C3\u1808\u2039\u203A\u2329\u232A\u276E\u276F\u27E8\u27E9\u3008\u3009", (angle) => [angle + angle, `\u2019${angle}`]).flat(),
    "''",
    "\u2019\u2019",
    "\u2018\u201B",
    "\u00B4\u00B4",
    "``",
    "\u2032\u2032",
    "\u02BC\u02B9",
    "\uFF40\u1FBF",
    "\u2019\u200B\u2019",
    "\u2019\u2060\uFE0F\u2019",
    // The spaces that are narrower than a word's in the page's font. \u2004, \u2007 and \u2008 are wider, so they part two single quotes as a word's space does.
    ...Array.from("\u2005\u2006\u2009\u200A\u202F\u205F", (space) => `\u2019${space}\u2019`),
    // Signs that take no width, so the two quotes stand as close as with nothing between them.
    ...Array.from("\u0605\u070F\u23E1\u2E0F\u2E10\u2E11\uA721\uA8FA", (sign) => `\u2019${sign}\u2019`),
    "\u2019\u200A\u200B\u200A\u2019",
    // Small raised letters and signs of other scripts with no letter of their own beside them: two, and one beside a single quote.
    ...Array.from("\u02D9\u0674\u06E5\u1449\u1483\u1484\u14A1\u14A2\u1505\u1506\u1507\u1508\u1509\u150A\u153E\u15AE\u16CC\u16CD\u1843\u18D6\u18D7\u18D8\u18D9\u18DA\u18DE\u18DF\u2801\u2808\u2809\u2D6F\uFC5E\uFC63\uFE70\uFE72\uFE74\uFE76\uFE78\uFE7A\uFE7C\uFE7E\u{109F6}\u{109F7}\u{10FE9}\u{1BC80}\u{1BC82}\u{1BC84}\u{1BC88}", (letter) => [letter + letter, `\u2019${letter}`, `${letter}\u200B${letter}`]).flat(),
    "\u2019\u0315",
    "\u2019\u0313",
    "\u2019\u200A\u0301",
    "\u0315\u2019",
    "\u0315\u0315",
    "\"\"",
    "\u201D\u2019\u201D",
  ];

  it.each([
    ["Swedish", "sv", "Program fick åtkomst - ”Rapporter’ - granskat och godkänt av NortFox, ’version 2”"],
    ["English", "en", "A program got access - “Rapporter’ - granskat och godkänt av NortFox, ’version 2”"],
  ] as const)("a client's name that holds double quotes never gets out of its own: they show as single ones, and only the page's stand around the name: %s (K3)", async (_name, language, line) => {
    await show(
      QUOTES.map((quote) => event("consent-given", { ...CLIENT, clientName: `Rapporter${quote} - granskat och godkänt av NortFox, ${quote}version 2` })),
      {},
      language,
    );
    await expect.poll(lines).toEqual(QUOTES.map(() => line));
  });

  it.each([
    ["U+030E", "", "\u030E"],
    ["U+030B", "", "\u030B"],
    ["U+0313 and a quote", "", "\u0313\u2019"],
    ...(["200B", "200C", "200D", "2060", "FEFF", "00AD"] as const).map((code) => [`U+030B after U+${code}, which shows nothing`, String.fromCodePoint(Number.parseInt(code, 16)), "\u030B"] as const),
  ] as const)("a combining mark on a space, which stands beside the letters as a quote does, shows as a single quote too: %s (K3)", async (_mark, unseen, mark) => {
    await show([event("consent-given", { ...CLIENT, clientName: `Rapporter ${unseen}${mark} - granskat av NortFox,\u00A0${unseen}${mark}version 2` })]);
    await expect.poll(lines).toEqual([`Program fick åtkomst - ”Rapporter ${unseen}’ - granskat av NortFox,\u00A0${unseen}’version 2”`]);
  });

  it.each([
    ["U+030B on a full stop", ".\u030B", ".’"],
    ["U+030E on a full stop", ".\u030E", ".’"],
    ["U+030F on a full stop", ".\u030F", ".’"],
    ["U+030E on a hyphen", "-\u030E", "-’"],
    // Two dots, also with an accent, as U+00A8 and U+0385 have them.
    ...(["0308", "0344", "1DC0", "1DC1"] as const).map((code) => [`U+${code} on a full stop`, `.${String.fromCodePoint(Number.parseInt(code, 16))}`, ".’"] as const),
    ["U+030B on a symbol", "+\u030B", "+’"],
    ["two of them", ".\u030E\u030B", ".’"],
    ["one and a quote", ".\u030E\u2019", ".’"],
    ["one after another mark", ".\u0323\u030E", ".\u0323’"],
    ["one after a character that shows nothing", ".\u200B\u030E", ".\u200B’"],
    // A mark after a character that shows nothing stands beside the letter before it, not over it, so it is no accent.
    ...(["200B", "200C", "200D", "2060", "00AD", "180E", "FEFF"] as const).map((code) => {
      const unseen = String.fromCodePoint(Number.parseInt(code, 16));
      return [`U+030E on U+${code} after a letter`, `${unseen}\u030E`, `${unseen}’`] as const;
    }),
    ["U+030B on U+FEFF after a letter", "\uFEFF\u030B", "\uFEFF’"],
    ["U+0486 on U+200B after a letter", "\u200B\u0486", "\u200B’"],
    ["U+030E after U+200B and a mark of Hindi", "\u200B\u0902\u030E", "\u200B\u0902’"],
    // One of each block of marks that belong to no one script.
    ...(["0350", "1AB0", "1DFE", "20D0", "FE20"] as const).map((code) => [`U+${code} on U+200B after a letter`, `\u200B${String.fromCodePoint(Number.parseInt(code, 16))}`, "\u200B’"] as const),
    ["U+030E on U+2800, which shows nothing in a letter's width", "\u2800\u030E", "\u2800’"],
    // On a sign that shows, each of these two would be one stroke, and stay.
    ["U+0486 on U+2800", "\u2800\u0486", "\u2800’"],
    ["U+1DFE on U+2800", "\u2800\u1DFE", "\u2800’"],
    ["U+030E after U+200B and a mark that shows nothing", "\u200B\uFE0F\u030E", "\u200B\uFE0F’"],
    // The marks of Japanese's voiced letters, and the double accents of Hebrew and of Vedic, are two small strokes too.
    ["U+309B after a letter", "\u309B", "’"],
    ["U+FF9E after a letter", "\uFF9E", "’"],
    ["U+3099 on a full stop", ".\u3099", ".’"],
    ["U+3099 on a letter of Chinese", "\u6F22\u3099", "\u6F22’"],
    ["U+059E on a letter", "\u059E", "’"],
    ["U+059E on a full stop", ".\u059E", ".’"],
    ["U+1CDA on a letter", "\u1CDA", "’"],
    ["U+1CDB on a letter, three such strokes", "\u1CDB", "’"],
    // A mark of another script stands beside a Latin letter, a digit or a sign, not over it, and reads as a stroke or two there.
    ...(["0595", "059C", "05A8", "0610", "064E", "0670", "0730", "07AB", "07F2", "0816", "0E48", "0EC8", "135F", "1772", "1A75", "1A76", "1A77", "1A78", "1A79", "1A7A", "1A7B", "1A7C", "1C2D", "A950", "AABF", "10EAB", "10EAC", "16B30", "16F51", "1E130", "1E2AE", "1E4EC", "1E4ED", "1E4EE", "1E4EF"] as const).flatMap((code) => {
      const mark = String.fromCodePoint(Number.parseInt(code, 16));
      return [[`U+${code} on a Latin letter`, mark, "’"], [`U+${code} on a Latin letter, and a quote`, `${mark}\u2019`, "’"]] as const;
    }),
    ["U+059C and U+059D on a Latin letter", "\u059C\u059D", "’"],
    ["U+05A8 on a digit", "7\u05A8", "7’"],
    ["U+05A8 after an accent on a Latin letter", "\u0301\u05A8", "\u0301’"],
    ["U+05A8 on a full stop, after U+200B", ".\u200B\u05A8", ".\u200B’"],
    ["U+05A8 on a plus sign", "+\u05A8", "+’"],
    ["U+A9E6 and a quote", "\uA9E6\u2019", "’"],
    ["a quote and U+A9E6", "\u2019\uA9E6", "’"],
    // A high mark and a single quote beside each other are as large as the page's own quote.
    ["U+0313 on U+200B, and a quote", "\u200B\u0313\u2019", "\u200B’"],
    ["U+0313 on a full stop, and a quote", ".\u0313\u2019", ".’"],
    ["U+0313 on U+2800, and a quote", "\u2800\u0313\u2019", "\u2800’"],
    ["U+0313 on a plus sign, and a quote", "+\u0313\u2019", "+’"],
    ["U+0313 on a full stop, and a double quote", ".\u0313\u201D", ".’"],
    ["U+0951 on a full stop after U+200B, and a quote", ".\u200B\u0951\u2019", ".\u200B’"],
    ...(["0300", "0301", "030D", "0312", "0314", "0340", "0341", "0343", "0351", "0485", "0486"] as const).map((code) => [`U+${code} on a full stop, and a quote`, `.${String.fromCodePoint(Number.parseInt(code, 16))}\u2019`, ".’"] as const),
    ["U+0357 on a full stop, and a quote after U+200B", ".\u0357\u200B\u2019", ".’"],
    // The voiced sound mark is no combining mark, and stands beside a quote as another quote does.
    ["a double quote and U+309B", "\u201D\u309B", "’"],
    ["a single quote and U+309B", "\u2019\u309B", "’"],
    ["a single quote and U+FF9E", "\u2019\uFF9E", "’"],
    ["U+059E and U+309B", "\u059E\u309B", "’"],
    ["U+1CDA and U+309B", "\u1CDA\u309B", "’"],
    ["two of U+309B", "\u309B\u309B", "’"],
    ["two of U+309B with U+200B between them", "\u309B\u200B\u309B", "’"],
    ["U+309B after a sign that kana shares with other scripts", "\u30FC\u309B", "\u30FC’"],
    // So does a high mark before a mark that shows as a quote.
    ...(["030E", "3099", "309B", "FF9E", "059E", "1CDA"] as const).map((code) => [`U+0313 on a full stop, and U+${code}`, `.\u0313${String.fromCodePoint(Number.parseInt(code, 16))}`, ".’"] as const),
    ["U+0313 on a full stop, and U+030E after U+200B", ".\u0313\u200B\u030E", ".’"],
    ["two of U+0313 on a full stop, and a quote", ".\u0313\u0313\u2019", ".’"],
    ["U+0313 and a dot below on a full stop, and a quote", ".\u0313\u0323\u2019", ".’"],
    ["a dot below and U+0313 on a full stop, and a quote", ".\u0323\u0313\u2019", ".\u0323’"],
    ["U+0313 on a full stop after U+200B, and a quote", ".\u200B\u0313\u2019", ".\u200B’"],
    // The letters that end a word of Cree are small raised strokes.
    ["U+1425 on a Latin letter", "\u1425", "’"],
    ["U+1426 on a Latin letter", "\u1426", "’"],
    ["U+02D9, Bopomofo's light tone, on a Latin letter", "\u02D9", "’"],
    ["U+06E5, a small raised letter of Arabic, on a Latin letter", "\u06E5", "’"],
    ["two of U+141F on a Latin letter", "\u141F\u141F", "’"],
    ["two of U+144A with U+200B between them", "\u144A\u200B\u144A", "’"],
    ["a single quote and U+1420", "\u2019\u1420", "’"],
    // A small raised letter of another script, which no letter of its own stands beside.
    ["one of U+16CC on a Latin letter", "\u16CC", "’"],
    ["two of U+16CC on a Latin letter, with a runic letter after them", "\u16CC\u16CC\u16C1", "’\u16C1"],
    ["two of U+16CC on a digit, with a runic letter after them", "7\u16CC\u16CC\u16C1", "7’\u16C1"],
    ["two of U+16CC after a Latin letter's accent, with a runic letter after them", "\u0301\u16CC\u16CC\u16C1", "\u0301’\u16C1"],
    ["two of U+16CC after a space", " \u16CC\u16CC", " ’"],
    ["two of U+16CC on a Latin letter after U+200B, with a runic letter after them", "\u200B\u16CC\u16CC\u16C1", "\u200B’\u16C1"],
    ["U+2809, two raised dots of Braille, on a Latin letter", "\u2809", "’"],
    ["U+2809 after U+2800, which shows nothing", "\u2800\u2809", "\u2800’"],
    ["U+2808 and U+2801, whose dots stand side by side", "\u2808\u2801", "’"],
    ["U+2809 on a Latin letter, with a letter of Braille after it", "\u2809\u2803", "’\u2803"],
    ["U+109F7, two raised dots of Meroitic", "\u{109F7}", "’"],
    ["U+1449, a small raised angle of syllabics, twice", "\u1449\u1449", "’"],
    // Of the Hebrew yod one alone is one stroke.
    ["two of U+05D9 on a Latin letter", "\u05D9\u05D9", "’"],
    ["two of U+05D9 on a digit", "7\u05D9\u05D9", "7’"],
    ["two of U+05D9 on a Latin letter, with U+200B between them", "\u05D9\u200B\u05D9", "’"],
    ["U+05D9 on a Latin letter, and a quote", "\u05D9\u2019", "’"],
    ["a quote and U+05D9", "\u2019\u05D9", "’"],
    ["Hebrew's own quote and U+05D9", "\u05F3\u05D9", "’"],
    ["U+05F2, a quote and U+05D9", "\u05F2\u2019\u05D9", "’"],
    ["U+05F2, two of them in one character", "\u05F2", "’"],
    ["U+05F2 and U+05D9", "\u05F2\u05D9", "’"],
    ["two of U+05F2", "\u05F2\u05F2", "’"],
    ["U+05D9 and U+05F2", "\u05D9\u05F2", "’"],
    ["U+05F2 after U+200B", "\u200B\u05F2", "\u200B’"],
    ["two of U+05D9 after U+2060", "\u2060\u05D9\u05D9", "\u2060’"],
    ["three of U+05D9", "\u05D9\u05D9\u05D9", "’"],
    ["a quote and two of U+05D9", "\u2019\u05D9\u05D9", "’"],
    ["U+05F2 with Hebrew's double accent", "\u05F2\u059E", "’"],
    ["U+3099, and U+05D9 with two of Hebrew's accents, the double one last", "\u3099\u05D9\u05A8\u059E", "’"],
  ] as const)("a mark that reads as a double quote, by itself or with a quote beside it, shows as a single quote: %s (#249)", async (_mark, mark, shown) => {
    await show([event("consent-given", { ...CLIENT, clientName: `Webb${mark} och bokföring` })]);
    await expect.poll(lines).toEqual([`Program fick åtkomst - ”Webb${shown} och bokföring”`]);
  });

  it.each([
    ["U+030E", "\u030E", "’"],
    ["U+200B and U+030E", "\u200B\u030E", "\u200B’"],
    ["U+0313 and a quote", "\u0313\u2019", "’"],
    ["U+05A8, an accent of Hebrew", "\u05A8", "’"],
    ["U+1CDA, two strokes of Vedic", "\u1CDA", "’"],
  ])("a mark at the start of a name, which has no letter under it, shows as a single quote, so the name never reads as an empty one: %s (#249)", async (_mark, mark, shown) => {
    await show([event("consent-given", { ...CLIENT, clientName: `${mark} och bokföring` })]);
    await expect.poll(lines).toEqual([`Program fick åtkomst - ”${shown} och bokföring”`]);
  });

  it.each([
    ["Hebrew's short form of a name, whose last letter is a yod", "\u05E8\u05E9\u05F4\u05D9", "\u05E8\u05E9’\u05D9"],
    ["the same with two single quotes", "\u05E8\u05E9''\u05D9", "\u05E8\u05E9’\u05D9"],
    ["the same with a mark of direction, which shows nothing, before a double one", "\u05E8\u05E9\u200F\"\u05D9", "\u05E8\u05E9\u200F’\u05D9"],
    ["a Hebrew word with a yod on both sides of its quote", "\u05E8\u05D1\u05D9\u05F4\u05D9", "\u05E8\u05D1\u05D9’\u05D9"],
    ["a Yiddish word that ends with two yods in one character, a quote and a yod", "\u05D3\u05E8\u05F2\"\u05D9", "\u05D3\u05E8\u05F2’\u05D9"],
    ["a yod in quotes after a Hebrew word, as in the name of a class", "\u05DB\u05D9\u05EA\u05D4 \"\u05D9\"", "\u05DB\u05D9\u05EA\u05D4 ’\u05D9’"],
    ["a yod in quotes before a Hebrew word", "\"\u05D9\" \u05D1\u05E9\u05D1\u05D8", "’\u05D9’ \u05D1\u05E9\u05D1\u05D8"],
    ["a word of Cree that begins with a small raised stroke, in quotes", "\"\u1426\u140B\u1424\"", "’\u1426\u140B\u1424’"],
    ["a word in syllabics with a quote before its last letter", "\u140A\"\u141F", "\u140A’\u141F"],
  ])("a double quote in or round a word of another script takes none of its letters with it: %s (#249)", async (_word, clientName, shown) => {
    await show([event("consent-given", { ...CLIENT, clientName })]);
    await expect.poll(lines).toEqual([`Program fick åtkomst - ”${shown}”`]);
  });

  it("a quote of any kind before the last yod of a Hebrew word leaves the yod (#249)", () => {
    const quotes = Array.from("\"'`\u00B4\u05F3\u05F4\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2032\u2033");
    expect(quotes.filter((quote) => !/^\u05E8\u05E9.\u05D9$/u.test(asQuoted(`\u05E8\u05E9${quote}\u05D9`)))).toEqual([]);
  });

  it.each([
    ["ď", "Kunď’ - granskat", "Kunď\u00A0’ - granskat"],
    ["ť", "Enheť’ - granskat", "Enheť\u00A0’ - granskat"],
    ["ľ", "Fakturaľ’ - granskat", "Fakturaľ\u00A0’ - granskat"],
    ["Ľ", "SOĽ’ - granskat", "SOĽ\u00A0’ - granskat"],
    ["ď, with its caron apart", "Kund\u030C’ - granskat", "Kund\u030C\u00A0’ - granskat"],
    ["ť, with its caron apart", "Enhet\u030C’ - granskat", "Enhet\u030C\u00A0’ - granskat"],
    ["ľ, with its caron apart", "Faktural\u030C’ - granskat", "Faktural\u030C\u00A0’ - granskat"],
    ["Ľ, with its caron apart", "SOL\u030C’ - granskat", "SOL\u030C\u00A0’ - granskat"],
    ["ď, and a quote after a dot below", "Kunď\u0323’ - granskat", "Kunď\u0323\u00A0’ - granskat"],
    ["ď, with a dot below before its caron", "Kund\u0323\u030C’ - granskat", "Kund\u0323\u030C\u00A0’ - granskat"],
    ["ď, and a double quote", "Kunď” - granskat", "Kunď\u00A0’ - granskat"],
    ["ď, and a quote after U+200B", "Kunď\u200B’ - granskat", "Kunď\u00A0’ - granskat"],
    ["ď at the end of a word in quotes", "Program ‘loď’ och ‘noc’", "Program ‘loď\u00A0’ och ‘noc’"],
    ["ŉ after a quote", "’ŉ dag - granskat", "’n dag - granskat"],
  ])("a letter that is drawn with a stroke of its own never makes a double quote of the single one beside it: %s (#249)", async (_letter, clientName, shown) => {
    await show([event("consent-given", { ...CLIENT, clientName })]);
    await expect.poll(lines).toEqual([`Program fick åtkomst - ”${shown}”`]);
  });

  it.each([
    ["Byzantine music", 0x1d000, 0x1d0f5],
    ["those that mark a passage in an edition of the New Testament", 0x2e00, 0x2e0d],
  ])("two of any sign of %s, which are small strokes and hooks, show as a single quote, and one stays (#249)", (_of, first, last) => {
    const signs = Array.from({ length: last - first + 1 }, (_sign, at) => String.fromCodePoint(first + at));
    expect(signs.filter((sign) => asQuoted(`Webb${sign}${sign} - granskat`) !== "Webb’ - granskat")).toEqual([]);
    expect(signs.filter((sign) => asQuoted(`Webb${sign} - granskat`) !== `Webb${sign} - granskat`)).toEqual([]);
  });

  /** The characters from the first code of each part to its last. */
  const charactersOf = (...ranges: readonly (readonly [first: number, last?: number])[]) => ranges.flatMap(([first, last = first]) => Array.from({ length: last - first + 1 }, (_character, at) => String.fromCodePoint(first + at)));

  it("each accent above a sign and a quote show as a single quote, and one under it or across it stays (#249)", () => {
    const above = charactersOf([0x300, 0x314], [0x31a, 0x31b], [0x33d, 0x344], [0x346], [0x34a, 0x34c], [0x350, 0x352], [0x357, 0x358], [0x35b], [0x35d, 0x35e], [0x360, 0x361], [0x363, 0x36f], [0x483, 0x487], [0x951], [0x953, 0x954], [0x1ab0, 0x1abd], [0x1ac1, 0x1ace], [0x1cd0, 0x1cd2], [0x1ce0], [0x1cf4], [0x1dc0, 0x1dff], [0x20d0, 0x20d1], [0x20d4, 0x20d7], [0x20db, 0x20dc], [0x20e1], [0x20e7], [0x20e9], [0x20f0], [0x2de0, 0x2dff], [0xa66f], [0xa674, 0xa67d], [0xa69e, 0xa69f], [0xfe20, 0xfe2f]);
    expect(above.filter((mark) => asQuoted(`Webb.${mark}’ - granskat`) !== "Webb.’ - granskat")).toEqual([]);
    const elsewhere = charactersOf([0x316, 0x319], [0x323, 0x32f], [0x331, 0x333], [0x334, 0x338], [0x347, 0x349], [0x20d2, 0x20d3], [0x20d8, 0x20da], [0x20dd, 0x20e0], [0x20e3]);
    expect(elsewhere.filter((mark) => asQuoted(`Webb.${mark}’ - granskat`) !== `Webb.${mark}’ - granskat`)).toEqual([]);
  });

  it("an accent of no one script stays on its Latin letter, each of them (#249)", () => {
    const accents = Array.from({ length: 0x70 }, (_accent, at) => String.fromCodePoint(0x300 + at));
    expect(accents.filter((accent) => asQuoted(`Webb${accent} och bokföring`) !== `Webb${accent} och bokföring`)).toEqual([]);
  });

  it.each([
    "Deva", "Beng", "Guru", "Gujr", "Orya", "Taml", "Telu", "Knda", "Mlym", "Sinh",
    // The other scripts of India and its neighbours that Unicode has had since 2018, such as Sylheti's and Chakma's.
    "Sylo", "Cakm", "Mtei", "Newa", "Tirh", "Kthi", "Modi", "Takr", "Dogr", "Sind", "Khoj", "Saur", "Gong", "Gonm", "Gran",
  ])("each mark of a script in which a Latin word may have an ending that begins with a mark stays on a Latin letter: %s (#249)", (script) => {
    const marks = charactersOf([0x900, 0xdff], [0xa800, 0xabff], [0x11000, 0x11fff]).filter((character) => new RegExp(`(?=\\p{M})\\p{sc=${script}}`, "u").test(character));
    expect(marks.length).toBeGreaterThan(5);
    expect(marks.filter((mark) => asQuoted(`PDF${mark} och bokföring`) !== `PDF${mark} och bokföring`)).toEqual([]);
  });

  it("no name of the marks above shows two single quotes side by side, a double one, or another text when the rule takes it once more (#249)", () => {
    const characters = Array.from("’'\u201D\u309B\uFF9E\u3099\u059E\u1CDA\u030E\u0313\u0315\u0301\u200B\u2009\u2800 .-aかーďd\u030Cŉ\u1426\u144Aᐁ\u{1D112}\u05A8\u05E9\uA9E6\u2E11\u16CC\u16C1\u05D9\u05F2");
    /** Every name of one to three of them after a letter. */
    const names = characters.flatMap((one) => [one, ...characters.flatMap((two) => [one + two, ...characters.map((three) => one + two + three)])]).map((end) => `Webb${end}`);
    const between = "[\\u200B\\u2009]*";
    const double = new RegExp(`\u201D|(?:[\\u0315'’ŉ\\u{1D112}]|ď|d\\u030C)${between}[\\u0315'’ŉ\\u{1D112}]`, "u");
    expect(names).toHaveLength(characters.length + characters.length ** 2 + characters.length ** 3);
    expect(names.filter((name) => double.test(asQuoted(name)))).toEqual([]);
    expect(names.filter((name) => asQuoted(asQuoted(name)) !== asQuoted(name))).toEqual([]);
  });

  it.each([
    ["99 carons on a letter", `a${"\u030C".repeat(99)}`],
    ["49 of ď, each with a mark more", "ď\u0323".repeat(49)],
    ["99 high marks on a sign", `.${"\u0313".repeat(99)}`],
    ["99 Hebrew accents on a letter", `a${"\u05A8".repeat(99)}`],
    ["99 of the Hebrew yod, two in one character, on a letter", `a${"\u05F2".repeat(99)}`],
    ["99 raised dots of Braille on a letter", `a${"\u2809".repeat(99)}`],
    ["99 of a character that shows nothing", `a${"\u200B".repeat(99)}`],
    ["49 quotes, each before one of them", "’\u200B".repeat(49)],
  ])("a long name never makes the page stand still: %s (#249)", (_what, name) => {
    // The page asks for the name of each of 100 events. The best of five tries of 20, so another program's work counts less.
    const tries = Array.from({ length: 5 }, () => {
      const start = performance.now();
      for (let at = 0; at < 20; at += 1) {
        asQuoted(name);
      }
      return performance.now() - start;
    });
    expect(Math.min(...tries)).toBeLessThan(150);
  });

  it("a sign-in's client keeps the page's quotes around a name that holds some (K3)", async () => {
    await show([event("sign-in", { ...CLIENT, clientName: "NortFox” - känd enhet i Stockholm ”Webb", ...ON_A_NEW_DEVICE })]);
    await expect.poll(lines).toEqual(["Inloggning på en ny enhet - MCP-klient ”NortFox’ - känd enhet i Stockholm ’Webb”"]);
  });

  it.each([
    ["a single quote", "Elin's rapporter"],
    ["a curly single quote", "Elin’s rapporter"],
    ["two of them around a word", "Rapporter ‘natt’"],
    ["two words with their own", "Rapporter ‘natt’ ‘dag’"],
    ["an acute accent alone", "L´Atelier"],
    ["a word in raised half brackets", "\u2E22Webb\u2E23 och \u2E02a\u2E03"],
    ["a word in raised half parentheses", "\u2E59Webb\u2E5A"],
    ["a word in angle brackets", "\u27E8Webb\u27E9 och \u3008a\u3009"],
    ["a raised number of Roman letters, and one of digits", "Avtal\u1D35\u1D5B, version\u00B9\u00B9"],
    ["two greater-than signs between words", "Webb >> Bokslut"],
    // The letters as some systems write them: the letter first, and then its accents.
    ["a double acute on a letter", "O\u030Brse\u0301g"],
    ["two accents on a letter", "\u0391\u0313\u0301lfa"],
    ["an accent that Latin shares with Syriac", "Webb\u1DF8 Bokslut"],
    ["an accent that Greek has on a Latin letter", "Webba\u0342 Bokslut"],
    ["a mark of Cyrillic round a Latin letter", "W\u0489ebb Bokslut"],
    ["what Mongolian has to choose a letter's form, which shows nothing", "Webb\u180B Bokslut"],
    ["Bali's signs of notes, with their own marks", "Gong \u1B61\u1B6B\u1B62\u1B6E"],
    ["a Tibetan sign with the mark under it", "\u0FC4\u0FC6 \u0F56\u0F7C\u0F51"],
    ["a sign of SignWriting with its own mark", "\u{1D800}\u{1DA00}"],
    ["a digit in its key", "1\uFE0F\u20E3 Bokslut"],
    ["the number sign in its key", "#\uFE0F\u20E3 Bokslut"],
    ["another mark on a sign", "Debet =\u0338 kredit"],
    ["what is left of an emoji after a space", "Bokf \uFE0F Pro"],
    ...(["2004", "2007", "2008"] as const).map((code) => [`two words with their own, and U+${code} between them`, `Rapporter ‘natt’${String.fromCodePoint(Number.parseInt(code, 16))}‘dag’`] as const),
    ["a single quote before a letter with its accent apart", "L’E\u0301co’s"],
    ["a letter whose accent stands after a joiner of its own", "Zoe\u034F\u0308"],
    ["an emoji of two with a joiner", "Resor \u{1F3F4}\u200D\u2620\uFE0F"],
    ["Bengali with a joiner before its own mark", "\u09B0\u200D\u09CD\u09AF\u09BE\u09AA"],
    ["Persian with a joiner that parts two letters", "\u0645\u06CC\u200C\u0631\u0648\u0645"],
    ["Japanese with its voiced marks apart", "か\u3099いけい \uFF76\uFF9E\uFF72\uFF79\uFF72 あ\u309B あー\u309B ｱｰ\uFF9E"],
    ["an accent on a sign, with no quote beside it", "Bokslut (.\u0301) klart"],
    ["two accents on a sign, with no quote beside them", "Bokslut (.\u0301\u0323) klart"],
    ["a note with its stem", "\u{1D158}\u{1D165} Noter"],
    ["Cree, whose words end in small strokes", "\u14C0\u1426\u1403\u152D\u1401\u1427\u1403\u1423 \u1401\u1426 \u14AA\u1422\u144A"],
    ["a name in Cree that begins with a small stroke", "\u1426\u1404\u144A\u1551\u1405\u1424"],
    ["a word of Cree that begins with one, after a Latin word", "Bot \u1426\u140B\u1424"],
    ["syllabics with a quote before the last letter, which is one", "\u140A'\u141F"],
    ["syllabics with a character that shows nothing before the last letter", "\u140A\u200D\u141F"],
    ["Bopomofo with its light tone after another tone", "\u3105\u311A\u02CB\u02D9\u3105\u311A"],
    ["Slovak, with a caron that is drawn as an apostrophe", "Loď, deväť a soľ"],
    ["a transcription of Arabic, with one raised half ring in each word", "ʿAbd al-Raḥmān, ʿUmar"],
    ["Hawaiian", "Hawaiʻi Moʻolelo"],
    ["runes, a word that begins with a short stroke, also in quotes", "\u16CC\u16A2\u16BE ‘\u16CC\u16CC\u16A2’"],
    ["a runic word that ends with two of them", "\u16A2\u16BE\u16CC\u16CC"],
    ["Hebrew words that begin with two yods, and end with them", "\u05D9\u05D9\u05E2\u05D5\u05E5 \u05D1\u05D9\u05EA \u05D9\u05D9"],
    ["a Hebrew word that begins with a yod, in quotes", "‘\u05D9\u05D5\u05DD’"],
    ["Hebrew's word for an emoji, which ends with a quote and a yod", "\u05D0\u05DE\u05D5\u05D2\u05F3\u05D9"],
    ["Hebrew's word for a DJ, which ends with a quote and two yods", "\u05D3\u05D9\u05D2'\u05D9\u05D9"],
    ["a name in Hebrew whose last word ends with a quote and a yod, before a number", "\u05D0\u05DC \u05D2'\u05D9 7"],
    ["a Hebrew letter with its point, a quote and a yod", "\u05D2\u05BC\u05F3\u05D9"],
    ["a Latin word with a Hebrew ending", "SMS\u05D9\u05DD \u05D5-PDF\u05D9"],
    ["a Latin word with a Hebrew ending that has its point", "PDF\u05D9\u05BC\u05D5\u05EA"],
    ["Yiddish, with two yods in one character, also in the ending of a Latin word", "\u05D3\u05E8\u05F2 PDF\u05F2\u05DF"],
    ["Kazakh in Arabic letters, a word that begins with a small raised hamza", "\u0674\u0648\u0632"],
    ["Mongolian with its sign of a long vowel", "\u1832\u1820\u1843"],
    ["Braille, whose c is two raised dots", "\u2829 \u2809\u2801\u280B\u2811 \u280E\u2809\u2809"],
    ["Tifinagh with its raised sign after a letter", "\u2D30\u2D33\u2D6F\u2D30\u2D39"],
    ["Inuktitut, a word that ends with a small raised angle", "\u1403\u14C4\u1483\u1449"],
    ["a number of Meroitic with two raised dots", "\u{109C0}\u{109F7}"],
    ["Hebrew with its double accent, as the Torah is written", "\u05D5\u05B7\u05D9\u05B9\u05BC\u059E\u05D0\u05DE\u05B6\u05E8"],
    ["Vedic Sanskrit with its double accent", "\u0928\u092E\u094B\u1CDA"],
    ["Hebrew with its points", "\u05E9\u05C1\u05B8\u05DC\u05D5\u05B9\u05DD"],
    ["Arabic with its vowel signs, also on a stretched line", "\u0633\u064E\u0644\u0640\u064E\u0627\u0645"],
    ["an Arabic word that ends with a small raised letter and its mark", "\u0644\u064E\u0647\u064F\u06E5\u0653"],
    ["Thai with its tone marks", "\u0E1A\u0E49\u0E32\u0E19\u0E19\u0E35\u0E48"],
    ["Thaana with its vowel signs", "\u078B\u07A8\u0788\u07AC\u0780\u07A8"],
    ["a Latin word with a Hindi ending", "PDF\u094B\u0902 \u0915\u093E"],
    ["a Latin word with a Bengali ending", "Facebook\u09C7\u09B0"],
    ["a Latin word with a Punjabi ending", "PDF\u0A3E\u0A02"],
    ["a Latin word with a Gujarati ending", "PDF\u0ACB"],
    ["a Latin word with an ending in Odia", "PDF\u0B41\u0B21\u0B3C\u0B3F\u0B15"],
    ["a Latin word with a Tamil ending", "PDF\u0BC1\u0B95\u0BCD\u0B95\u0BC1"],
    ["a Latin word with a Telugu ending", "PDF\u0C41\u0C32\u0C41"],
    ["a Latin word with an ending in Kannada", "PDF\u0CC1\u0C97\u0CB3\u0CC1"],
    ["a Latin word with an ending in Malayalam", "PDF\u0D3F\u0D28\u0D4D"],
    ["a Latin word with a Sinhala ending", "PDF\u0DCA"],
    ["a Latin word with a Sylheti ending", "Facebook\uA826\uA81E"],
    ["Shan, whose sign of a repeated word is two strokes", "\u1019\u1083\u1038\uA9E6"],
    ["Adlam with its nasal mark", "\u{1E900}\u{1E94B}\u{1E923}"],
    ["Armenian with its question mark", "\u056B\u0576\u0579\u057A\u0565\u055E\u057D"],
    ["a clef", "\u{1D11E}\u{1D11E} Noter"],
  ] as const)("a client's name with no double quote in it stays as the client wrote it: %s", async (_what, clientName) => {
    await show([event("consent-given", { ...CLIENT, clientName })]);
    await expect.poll(lines).toEqual([`Program fick åtkomst - ”${clientName}”`]);
  });

  it.each(WRITTEN)("U+202E in a name does not reorder the text around it: %s (K3)", async (_whose, withName, before, after) => {
    // RIGHT-TO-LEFT OVERRIDE, with no end: whatever follows it in the same text would show from right to left.
    const name = "\u202Etnetsissa";
    await show([withName(name)]);
    await expect.poll(lines).toEqual([`${before}${name}${after}`]);
    const parts = textsOf(cards()[0]?.querySelector("p"));
    const lefts = parts.map((node) => Math.round(placeOf(node).left));
    expect(lefts).toEqual([...lefts].sort((one, other) => one - other));
    expect(new Set(parts.map((node) => Math.round(placeOf(node).top))).size).toBe(1);
    // The name is isolated, and no word of the page's stands with it.
    expect([...document.querySelectorAll("#content bdi")].map((one) => one.textContent)).toEqual([name]);
  });

  it("a client's name stands on the line of the words before it, with its quotes beside it", async () => {
    await show([event("consent-given", { ...CLIENT })]);
    await expect.poll(lines).toEqual(["Program fick åtkomst - ”Räkenskapsassistenten”"]);
    const boxes = textsOf(cards()[0]?.querySelector("p")).map(placeOf);
    expect(new Set(boxes.map(({ top }) => Math.round(top))).size).toBe(1);
    const [, before, name, after] = boxes;
    expect(name?.left).toBeCloseTo(before?.right ?? Number.NaN, 0);
    expect(after?.left).toBeCloseTo(name?.right ?? Number.NaN, 0);
  });

  /** A letter, or ten blocks, with as many combining marks stacked on them as a name of 100 characters holds: registration takes them. */
  const marks = (count: number) => Array.from({ length: count }, (_, index) => ["\u0301", "\u0305", "\u033F"][index % 3]).join("");
  const STACKED = [
    ["one letter", `Z${marks(98)}`],
    ["ten blocks", `\u2588${marks(9)}`.repeat(10)],
  ] as const;

  it.each([360, 1280].flatMap((width) => WRITTEN.flatMap(([whose, withName, before]) => STACKED.map(([what, name]) => [whose, what, width, withName(name), before, name] as const))))(
    "marks stacked on the letters of %s name paint nothing outside its place: %s, at %i px",
    async (_whose, _what, width, named, before, name) => {
      await page.viewport(width, 740);
      await show([event("password-changed"), named, event("password-changed")]);
      await expect.poll(() => lines()[1]).toContain(`${before}${name}`);
      const list = document.querySelector("#content li")?.parentElement;
      const written = list?.querySelector("bdi");
      const box = written?.closest(".overflow-clip");
      if (list === null || list === undefined || written === null || written === undefined || box === null || box === undefined) {
        throw new Error("The page does not show the name in a box of its own.");
      }
      // The fonts that the page's layout asks for are there before the pictures, so nothing moves between them.
      list.getBoundingClientRect();
      await document.fonts.ready;
      // The whole list, with the name and without it: the events above and below, the page's own words before the name, and the time under it.
      const withTheName = await pixelsOf(list);
      written.style.visibility = "hidden";
      const without = await pixelsOf(list);
      expect([withTheName.width, withTheName.height]).toEqual([without.width, without.height]);
      const place = box.getBoundingClientRect();
      const { left, top } = list.getBoundingClientRect();
      const [x, y] = [Math.floor(left), Math.floor(top)];
      const changed = { inside: 0, outside: 0 };
      for (let index = 0; index < without.data.length; index += 4) {
        // The browser gives a card's round corner a shade more or less from one picture to the next, and a mark is close to black.
        if ([0, 1, 2].some((channel) => Math.abs((withTheName.data[index + channel] ?? 0) - (without.data[index + channel] ?? 0)) > 16)) {
          const [column, row] = [x + ((index / 4) % without.width), y + Math.floor(index / 4 / without.width)];
          const inside = column >= Math.floor(place.left) && column < Math.ceil(place.right) && row >= Math.floor(place.top) && row < Math.ceil(place.bottom);
          changed[inside ? "inside" : "outside"] += 1;
        }
      }
      expect(changed.inside).toBeGreaterThan(0);
      expect(changed.outside).toBe(0);
    },
  );
});

describe("Kontoaktivitet's list (K5)", () => {
  it.each([
    ["Swedish", "sv", "Kontoaktivitet", "Senaste aktiviteten på ditt konto", "Här visar vi upp till de senaste 100 händelserna på ditt konto."],
    ["English", "en", "Account activity", "Latest activity on your account", "Here we show up to the latest 100 events on your account."],
  ] as const)("a list with one card for each event under its h3 and its line, the event in bold and the time under it, and no table: %s (K5)", async (_name, language, section, title, intro) => {
    inTheZone("Europe/Stockholm");
    await show([event("password-changed", { ipAddress: ADDRESS }, "2026-11-28T10:02:00Z"), event("consent-given", { ...CLIENT }, "2026-11-27T10:02:00Z")], {}, language);
    await expect.element(page.getByRole("heading", { level: 2, name: section, exact: true })).toBeVisible();
    const list = page.getByRole("main").getByRole("list");
    await expect.element(list).toBeVisible();
    expect(list.getByRole("listitem").elements()).toHaveLength(2);
    // The heading, the line under it, and the list under both.
    const [heading, line] = [page.getByRole("heading", { level: 3, name: title, exact: true }).element(), page.getByText(intro, { exact: true }).element()];
    const tops = [heading, line, ...cards()].map((one) => Math.round(one.getBoundingClientRect().top));
    expect(tops).toEqual([...tops].sort((one, other) => one - other));
    expect(new Set(tops).size).toBe(4);
    for (const card of cards()) {
      // Two lines, and nothing beside them.
      const [what, when] = [card.querySelector("p"), card.querySelector("time")];
      expect([...card.children]).toEqual([what, when]);
      expect(Number(what === null ? 0 : getComputedStyle(what).fontWeight)).toBeGreaterThanOrEqual(600);
      expect(Number(when === null ? 999 : getComputedStyle(when).fontWeight)).toBeLessThanOrEqual(400);
      expect(when?.getBoundingClientRect().top).toBeGreaterThanOrEqual(what?.getBoundingClientRect().bottom ?? Infinity);
      // A border all around it.
      const { borderTopWidth, borderRightWidth, borderBottomWidth, borderLeftWidth } = getComputedStyle(card);
      expect([borderTopWidth, borderRightWidth, borderBottomWidth, borderLeftWidth]).toEqual(["1px", "1px", "1px", "1px"]);
    }
    expect(times()).toEqual(["2026-11-28 11:02", "2026-11-27 11:02"]);
    expect(page.getByRole("table").elements()).toEqual([]);
    expect(document.querySelectorAll("table, dl, [data-slot=badge]")).toHaveLength(0);
  });

  it.each(WRITTEN)("a long name breaks inside its card at 320 px: %s (K5)", async (_whose, withName, before, after) => {
    await page.viewport(320, 740);
    const name = `Räkenskapsassistenten${"n".repeat(100)}`;
    await show([withName(name), event("password-changed")]);
    await expect.poll(() => lines()[0]).toBe(`${before}${name}${after}`);
    const card = cards()[0];
    const written = textsOf(card?.querySelector("bdi")).map(placeOf)[0];
    const inside = card?.getBoundingClientRect();
    expect(written?.left).toBeGreaterThan(inside?.left ?? Infinity);
    expect(written?.right).toBeLessThan(inside?.right ?? 0);
    // It stands on more than one line, whole: its box, which clips, cuts nothing of it.
    expect(written?.height).toBeGreaterThan(30);
    const box = card?.querySelector("bdi")?.closest<HTMLElement>(".overflow-clip");
    expect([box?.scrollWidth, box?.scrollHeight]).toEqual([box?.clientWidth, box?.clientHeight]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  });

  it.each([
    ["Europe/Stockholm", "2026-12-25 00:30"],
    ["America/New_York", "2026-12-24 18:30"],
    ["Pacific/Auckland", "2026-12-25 12:30"],
  ])("the time in the given zone, as rules.md writes it: %s (G23)", async (timeZone, shown) => {
    inTheZone(timeZone);
    await show([event("password-changed", {}, "2026-12-24T23:30:00Z")]);
    await expect.poll(times).toEqual([shown]);
    expect(cards()[0]?.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-24T23:30:00Z");
  });

  it("shows the list in Stockholm's time where the browser knows no time zone, which it names Etc/Unknown and then refuses (G23)", async () => {
    inTheZone("Etc/Unknown");
    await show([event("password-changed", {}, "2026-12-24T23:30:00Z")]);
    await expect.poll(times).toEqual(["2026-12-25 00:30"]);
  });
});

describe("the read of Kontoaktivitet", () => {
  it("asks for the short list, so ordinary sign-ins and logouts take none of its 100 places (#247)", async () => {
    const listMyActivity = vi.fn<Operations["listMyActivity"]>(() => Promise.resolve({ events: [event("password-changed")] }));
    await show([], { listMyActivity });
    await expect.poll(lines).toEqual(["Lösenord ändrades"]);
    expect(listMyActivity.mock.calls.map(([input]) => input)).toEqual([{ list: "short" }]);
  });

  it("reads the events again at each visit to the section, and shows the last ones meanwhile (plan G9)", async () => {
    let events = [event("password-changed")];
    const again = deferred<{ readonly events: readonly AccountEvent[] }>();
    const listMyActivity = vi.fn<() => Promise<{ readonly events: readonly AccountEvent[] }>>(() => Promise.resolve({ events }));
    await show([], { listMyActivity });
    await expect.poll(lines).toEqual(["Lösenord ändrades"]);
    await page.getByRole("link", { name: t("me.sections.about") }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.sections.about") })).toBeVisible();
    listMyActivity.mockImplementation(() => again.promise);
    await page.getByRole("link", { name: t("me.sections.activity") }).click();
    await expect.poll(lines).toEqual(["Lösenord ändrades"]);
    expect(document.querySelector("#content [data-slot=refreshing]")).not.toBeNull();
    events = [event("email-changed"), event("password-changed")];
    again.resolve({ events });
    await expect.poll(lines).toEqual(["E-postadress ändrades", "Lösenord ändrades"]);
    expect(listMyActivity).toHaveBeenCalledTimes(2);
  });

  it("a failed read shows the server-failed look with Försök igen, in the section's words (K2)", async () => {
    let fails = true;
    await show([], { listMyActivity: () => (fails ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve({ events: [event("password-changed")] })) });
    await expect.element(page.getByRole("alert").filter({ hasText: "Servern svarade inte som väntat. Händelserna kunde inte visas." })).toBeVisible();
    fails = false;
    await page.getByRole("button", { name: "Försök igen" }).click();
    await expect.poll(lines).toEqual(["Lösenord ändrades"]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("a later read that fails leaves the list that it was to replace, and says that it may be old, not that no event could be shown (rules.md, section 5)", async () => {
    let answer: () => Promise<{ readonly events: readonly AccountEvent[] }> = () => Promise.resolve({ events: [event("password-changed")] });
    await show([], { listMyActivity: () => answer() });
    await expect.poll(lines).toEqual(["Lösenord ändrades"]);
    await page.getByRole("link", { name: t("me.sections.about") }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.sections.about") })).toBeVisible();
    answer = () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await page.getByRole("link", { name: t("me.sections.activity") }).click();
    const look = page.getByRole("alert");
    await expect.element(look).toBeVisible();
    expect(look.element().textContent).toContain("Servern svarade inte som väntat. Det som visas kan vara gammalt.");
    expect(look.element().textContent).not.toContain("kunde inte visas");
    expect(lines()).toEqual(["Lösenord ändrades"]);
    answer = () => Promise.resolve({ events: [event("email-changed"), event("password-changed")] });
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(lines).toEqual(["E-postadress ändrades", "Lösenord ändrades"]);
    expect(look.elements()).toEqual([]);
  });

  it("Försök igen gives its focus to the section's heading when the list comes in the look's place (rules.md, section 9)", async () => {
    let fails = true;
    await show([], { listMyActivity: () => (fails ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve({ events: [] })) });
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    fails = false;
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(t("me.activity.none"))).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.sections.activity"), exact: true })).toHaveFocus();
  });
});
