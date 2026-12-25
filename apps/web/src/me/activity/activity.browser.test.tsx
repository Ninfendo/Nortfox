// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (issue #148, K2, K3 and K5; docs/design/screens/
// profile.md, section 3): each kind of event with its words and its
// details, as the issue's table gives them; the names of the providers and
// the companies, which other calls give; an MCP client's name, which the
// client gave itself, quoted and isolated, so it never reads as the web app
// and reorders nothing around it; every name that somebody else wrote, in a
// box that it paints nothing outside; the table's column headers, and its
// stacked cells under 768 px, each with its header as a label; and the time
// in the browser's time zone (plan G23). The people, the companies, the
// clients and the addresses are made up.

import type { AccountEvent, AccountEventDetails, LoginMethods, Me, OidcLink, Operations } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, NO_METHODS, SESSION, SESSION_IN_COMPANY, companiesPage, deferred, madeUpCompanies, meIn, refusal } from "../../../test/fake-client.ts";
import { ME_TEXTS, profileClient } from "../../../test/profile.ts";
import { renderApp } from "../../../test/render-app.tsx";

const { t } = ME_TEXTS.sv;

/** An address of the block that is kept for documents (RFC 5737). */
const ADDRESS = "192.0.2.7";
const AT = "2026-11-28T10:02:00Z";
/** An MCP client, as it named itself. */
const CLIENT = { application: "mcp-client", clientId: "nfk_AAAAAAAAAAAAAAAAAAAAAA", clientName: "Räkenskapsassistenten" } as const;
const CLIENT_LINE = "MCP-klient ”Räkenskapsassistenten”";
const IDS = { tokenId: "0c0ffee0-0000-4000-8000-0000000000b1", consentId: "0c0ffee0-0000-4000-8000-0000000000b2" } as const;
const GOOGLE: LoginMethods = { bankId: false, oidcProviders: [{ id: "google", name: "Google", kind: "google" }], logos: [] };

const event = (kind: AccountEvent["kind"], details: AccountEventDetails = {}, at = AT): AccountEvent => ({ kind, at, details });

/** Shows Kontoaktivitet with the events, to a person of one company, on an install with one provider. */
async function show(events: readonly AccountEvent[], more: Partial<Operations> = {}) {
  return renderApp(
    profileClient(SESSION_IN_COMPANY, {
      listMyActivity: () => Promise.resolve({ events }),
      getLoginMethods: () => Promise.resolve(GOOGLE),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      ...more,
    }),
    "/me/activity",
  );
}

interface ShownEvent {
  readonly time: string;
  readonly event: string;
  readonly details: readonly (readonly [string, string])[];
}

/** The rows of the table, as it shows them, without the labels of stacked cells, which aria-hidden marks. */
function rows(): ShownEvent[] {
  const words = (cell: Element | null | undefined) => {
    const copy = cell?.cloneNode(true) as Element | undefined;
    copy?.querySelectorAll("[data-slot=cell-label]").forEach((label) => {
      label.remove();
    });
    return copy?.textContent ?? "";
  };
  return [...document.querySelectorAll("[data-slot=table-body] [data-slot=table-row]")].map((row) => {
    const [time, what, details] = row.querySelectorAll("[data-slot=table-cell]");
    return { time: words(time), event: words(what), details: [...(details?.querySelectorAll("dl > div") ?? [])].map((line) => [line.querySelector("dt")?.textContent ?? "", line.querySelector("dd")?.textContent ?? ""] as const) };
  });
}

/** The details of the only event. */
const details = () => rows()[0]?.details;

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

const IP = ["IP-adress", ADDRESS] as const;

/** Each kind of event of the issue's table, one line each: its facts, its words, and its details in order. */
const KINDS: readonly (readonly [AccountEvent["kind"], AccountEventDetails, string, readonly (readonly [string, string])[]])[] = [
  ["sign-in", { method: "password-email", secondStep: "totp", application: "web", ipAddress: ADDRESS, outcome: "succeeded" }, "Inloggning via NortFox IDLyckades", [["Identifiering", "Lösenord"], ["Andra steget", "Kod från appen"], ["Applikation", "Webb"], IP]],
  ["sign-in", { method: "password-personnummer", secondStep: "known-device", application: "web", ipAddress: ADDRESS, outcome: "succeeded" }, "Inloggning via NortFox IDLyckades", [["Identifiering", "Lösenord"], ["Andra steget", "Känd enhet"], ["Applikation", "Webb"], IP]],
  ["sign-in", { method: "password-email", application: "web", ipAddress: ADDRESS, outcome: "failed" }, "Inloggning via NortFox IDMisslyckades", [["Identifiering", "Lösenord"], ["Andra steget", "Inget"], ["Applikation", "Webb"], IP]],
  ["sign-in", { method: "bankid", ...CLIENT, outcome: "succeeded" }, "Inloggning via NortFox IDLyckades", [["Identifiering", "BankID"], ["Andra steget", "Inget"], ["Applikation", CLIENT_LINE]]],
  ["sign-in-locked", { step: "totp", until: "2020-01-02T10:17:00Z" }, "Inloggning spärrad", [["Steg", "Kod från appen"], ["Spärren upphörde", "2020-01-02 11:17"]]],
  ["verification-locked", { until: "2020-01-02T10:17:00Z" }, "Verifiering spärrad", [["Spärren upphörde", "2020-01-02 11:17"]]],
  ["recovery-locked", { until: "2020-01-02T10:17:00Z" }, "Återställning spärrad", [["Spärren upphörde", "2020-01-02 11:17"]]],
  ["logout", {}, "Utloggning", []],
  ["password-changed", { ipAddress: ADDRESS }, "Lösenordet ändrat", [IP]],
  ["password-reset", { ipAddress: ADDRESS }, "Lösenordet återställt", [IP]],
  ["email-changed", { ipAddress: ADDRESS }, "Personlig e-post ändrad", [IP]],
  ["mobile-changed", { ipAddress: ADDRESS }, "Mobilnummer ändrat", [IP]],
  ["personal-identity-number-added", { ipAddress: ADDRESS }, "Personnummer tillagt", [IP]],
  ["totp-changed", { ipAddress: ADDRESS }, "Autentiseringsapp bytt", [IP]],
  ["two-step-changed", { twoStep: "every_login", ipAddress: ADDRESS }, "Tvåstegsverifiering ändrad", [["Fråga efter koden från appen", "Vid varje inloggning"], IP]],
  ["two-step-changed", { twoStep: "new_device_90_days", ipAddress: ADDRESS }, "Tvåstegsverifiering ändrad", [["Fråga efter koden från appen", "På nya enheter och var 90:e dag på en känd enhet"], IP]],
  ["recovery-code-made", { ipAddress: ADDRESS }, "Återställningskod skapad", [IP]],
  ["recovery-code-used", { ipAddress: ADDRESS }, "Återställningskod använd", [IP]],
  ["api-token-created", { companyId: COMPANY.id, tokenId: IDS.tokenId, name: "Nattens export", scopes: ["bookkeeping", "settings"] }, "API-nyckel skapad", [["Företag", COMPANY.name], ["Namn", "Nattens export"], ["Behörigheter", "Bokföring, Inställningar"]]],
  ["api-token-revoked", { companyId: COMPANY.id, tokenId: IDS.tokenId, name: "Nattens export", scopes: ["bookkeeping"] }, "API-nyckel återkallad", [["Företag", COMPANY.name], ["Namn", "Nattens export"], ["Behörigheter", "Bokföring"]]],
  ["consent-given", { companyId: COMPANY.id, consentId: IDS.consentId, scopes: ["bookkeeping"], ...CLIENT }, "Program fick åtkomst", [["Företag", COMPANY.name], ["Applikation", CLIENT_LINE], ["Behörigheter", "Bokföring"]]],
  ["consent-revoked", { companyId: COMPANY.id, consentId: IDS.consentId, scopes: ["bookkeeping"], ...CLIENT }, "Programmets åtkomst återkallad", [["Företag", COMPANY.name], ["Applikation", CLIENT_LINE], ["Behörigheter", "Bokföring"]]],
  ["mcp-token-revoked", { companyId: COMPANY.id, consentId: IDS.consentId, ...CLIENT, token: "access", ipAddress: ADDRESS }, "Programmets nyckel återkallad", [["Företag", COMPANY.name], ["Applikation", CLIENT_LINE], ["Nyckel", "Åtkomstnyckel"], IP]],
  ["mcp-token-revoked", { companyId: COMPANY.id, consentId: IDS.consentId, ...CLIENT, token: "refresh", ipAddress: ADDRESS }, "Programmets nyckel återkallad", [["Företag", COMPANY.name], ["Applikation", CLIENT_LINE], ["Nyckel", "Förnyelsenyckel"], IP]],
  ["refresh-token-reused", { clientId: CLIENT.clientId, clientName: CLIENT.clientName, ipAddress: ADDRESS }, "Återanvänd nyckel stoppad", [["Applikation", CLIENT_LINE], IP]],
  ["company-created", { companyId: COMPANY_B.id, name: COMPANY_B.name }, "Företag skapat", [["Företag", COMPANY_B.name]]],
  ["company-left", { companyId: COMPANY_B.id, name: COMPANY_B.name }, "Lämnade företag", [["Företag", COMPANY_B.name]]],
  ["oidc-linked", { provider: "google", accountLabel: "elin@example.com", ipAddress: ADDRESS }, "Konto kopplat", [["Konto", "Google, elin@example.com"], IP]],
  ["oidc-unlinked", { provider: "google", accountLabel: "elin@example.com", ipAddress: ADDRESS }, "Konto bortkopplat", [["Konto", "Google, elin@example.com"], IP]],
];

describe("Kontoaktivitet's events", () => {
  it("each kind's words and details (K2)", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...new Intl.DateTimeFormat("sv").resolvedOptions(), timeZone: "Europe/Stockholm" });
    await show(KINDS.map(([kind, facts]) => event(kind, facts)));
    await expect.poll(() => rows()).toHaveLength(KINDS.length);
    // The names of the company and the provider come after the events.
    await expect.poll(() => rows().map(({ event: words, details: lines }) => [words, lines])).toEqual(KINDS.map(([, , words, lines]) => [words, lines]));
  });

  it("has a fixture of each kind of the issue's table", () => {
    expect(new Set(KINDS.map(([kind]) => kind)).size).toBe(24);
  });

  it("a sign-in's outcome is a badge in words, ok or destructive (rules.md, section 6)", async () => {
    await show([event("sign-in", { outcome: "succeeded" }), event("sign-in", { outcome: "failed" }), event("logout")]);
    await expect.element(page.getByText("Lyckades")).toBeVisible();
    const tints = document.createElement("div");
    tints.innerHTML = '<i class="bg-ok-tint text-ok-ink"></i><i class="bg-destructive-tint text-destructive-ink"></i>';
    document.body.append(tints);
    const looks = [...tints.children].map((one) => [getComputedStyle(one).backgroundColor, getComputedStyle(one).color]);
    tints.remove();
    const badges = [...document.querySelectorAll("[data-slot=badge]")];
    expect(badges.map((badge) => badge.textContent)).toEqual(["Lyckades", "Misslyckades"]);
    expect(badges.map((badge) => [getComputedStyle(badge).backgroundColor, getComputedStyle(badge).color])).toEqual(looks);
  });

  it("a lock's step and its end, upphör ahead and upphörde after (K2)", async () => {
    await show([event("sign-in-locked", { step: "password", until: "2999-01-02T10:17:00Z" }), event("sign-in-locked", { step: "totp", until: "2020-01-02T10:17:00Z" })]);
    await expect.poll(() => rows().map(({ details: lines }) => lines.map(([term]) => term))).toEqual([
      ["Steg", "Spärren upphör"],
      ["Steg", "Spärren upphörde"],
    ]);
    expect(rows().map(({ details: lines }) => lines[0]?.[1])).toEqual(["Lösenord", "Kod från appen"]);
    // "Spärren upphör 2999-01-02 11:17" is a sentence, and every other term has its colon.
    const ends = (term: string) => getComputedStyle(page.getByText(term, { exact: true }).first().element(), "::after").content;
    expect(ends("Steg")).toBe('":"');
    expect(ends("Spärren upphör")).toBe("none");
    expect(ends("Spärren upphörde")).toBe("none");
  });

  it("the empty state (K2)", async () => {
    // No event names a provider or a company, so no name is read.
    await renderApp(profileClient(SESSION, { listMyActivity: () => Promise.resolve({ events: [] }) }), "/me/activity");
    await expect.element(page.getByText("Inga händelser ännu.")).toBeVisible();
    await expect.element(page.getByText("De 100 senaste händelserna för ditt NortFox ID, i alla företag. Nyast först.")).toBeVisible();
    expect(document.querySelector("[data-slot=table]")).toBeNull();
  });

  it("OIDC events and an OIDC sign-in show the provider's name and the label, isolated (K2)", async () => {
    await show([
      event("sign-in", { method: "oidc", application: "web", provider: "google", accountLabel: "karin.ek@example.com", outcome: "succeeded" }),
      event("oidc-linked", { provider: "google", accountLabel: "karin.ek@example.com" }),
      event("oidc-unlinked", { provider: "google", accountLabel: "karin.ek@example.com" }),
    ]);
    await expect.poll(() => rows().map(({ details: lines }) => lines[0])).toEqual([
      ["Identifiering", "Google, karin.ek@example.com"],
      ["Konto", "Google, karin.ek@example.com"],
      ["Konto", "Google, karin.ek@example.com"],
    ]);
    expect([...document.querySelectorAll("bdi")].map((one) => one.textContent)).toEqual(Array.from({ length: 3 }, () => "karin.ek@example.com"));
  });

  const LINKS: readonly OidcLink[] = [{ provider: "forna", name: "Forna kontot", kind: "oidc", accountLabel: "elin", linkedAt: AT }];
  const named = (provider: string) => event("oidc-linked", { provider, accountLabel: "elin" });

  it("a provider's name from the login methods, else the links, else its id (K2)", async () => {
    const getMe = vi.fn(() => Promise.resolve<Me>({ ...meIn(SESSION_IN_COMPANY, []), oidcLinks: LINKS }));
    await show([named("google"), named("forna"), named("borta")], { getMe });
    await expect.poll(() => rows().map(({ details: lines }) => lines[0]?.[1])).toEqual(["Google, elin", "Forna kontot, elin", "borta, elin"]);
  });

  it.each([
    ["no event names a provider", [event("logout")], undefined, [0, 0]],
    ["the login methods have it", [named("google")], "Google, elin", [1, 0]],
    ["the login methods lack it", [named("google"), named("forna")], "Google, elin", [1, 1]],
  ] as const)("reads getLoginMethods and getMe for a provider's name only when it needs them: %s (K2)", async (_case, events, shown, calls) => {
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    const getLoginMethods = vi.fn(() => Promise.resolve(GOOGLE));
    await show(events, { getMe, getLoginMethods });
    await expect.poll(() => rows()).toHaveLength(events.length);
    await expect.poll(() => details()?.[0]?.[1]).toBe(shown);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([getLoginMethods.mock.calls.length, getMe.mock.calls.length]).toEqual(calls);
  });

  it("reads no list of companies for a company that was made or left, whose event holds its name (K2)", async () => {
    const listCompanies = vi.fn(() => Promise.resolve(companiesPage([COMPANY])));
    await show([event("company-created", { companyId: COMPANY.id, name: COMPANY.name }), event("company-left", { companyId: COMPANY_B.id, name: COMPANY_B.name })], { listCompanies });
    await expect.poll(() => rows().map(({ details: lines }) => lines)).toEqual([[["Företag", COMPANY.name]], [["Företag", COMPANY_B.name]]]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(listCompanies).not.toHaveBeenCalled();
  });

  it("shows the events, with a provider's id and no Företag line, when the calls that give the names fail (K2)", async () => {
    const failed = () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await show([named("google"), event("consent-given", { companyId: COMPANY.id, scopes: ["bookkeeping"], ...CLIENT })], { getLoginMethods: failed, getMe: failed, listCompanies: failed });
    await expect.poll(() => rows().map(({ details: lines }) => lines)).toEqual([[["Konto", "google, elin"]], [["Applikation", CLIENT_LINE], ["Behörigheter", "Bokföring"]]]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("token and consent events name the company only when listCompanies lists it (K2)", async () => {
    const left = madeUpCompanies(1)[0]?.id ?? "";
    const listCompanies = vi.fn(() => Promise.resolve(companiesPage([COMPANY])));
    const facts = (companyId: string) => ({ companyId, name: "Nattens export", scopes: ["bookkeeping"] });
    await show(
      [event("api-token-created", facts(COMPANY.id)), event("api-token-created", facts(left)), event("consent-given", { companyId: left, scopes: ["bookkeeping"], ...CLIENT }), event("mcp-token-revoked", { companyId: left, ...CLIENT, token: "access" })],
      { listCompanies },
    );
    await expect.poll(() => rows().map(({ details: lines }) => lines.map(([term]) => term))).toEqual([
      ["Företag", "Namn", "Behörigheter"],
      ["Namn", "Behörigheter"],
      ["Applikation", "Behörigheter"],
      ["Applikation", "Nyckel"],
    ]);
    expect(details()?.[0]).toEqual(["Företag", COMPANY.name]);
    expect(listCompanies).toHaveBeenCalledTimes(1);
    expect(listCompanies).toHaveBeenCalledWith({ limit: 500 }, expect.anything());
  });

  it("finds a company that the list's first page lacks on the next one, from its cursor (K2)", async () => {
    const [far = COMPANY] = madeUpCompanies(1);
    const listCompanies = vi.fn((input: Parameters<Operations["listCompanies"]>[0]) => Promise.resolve(input?.cursor === undefined ? companiesPage([COMPANY], 2, "the-next-page") : companiesPage([far], 2)));
    await show([event("api-token-created", { companyId: far.id, name: "Nattens export", scopes: ["bookkeeping"] })], { listCompanies });
    await expect.poll(() => details()?.[0]).toEqual(["Företag", far.name]);
    expect(listCompanies.mock.calls.map(([input]) => input)).toEqual([{ limit: 500 }, { limit: 500, cursor: "the-next-page" }]);
  });

  it("no event shows a personnummer (K2)", async () => {
    // A sign-in with a personnummer says "Lösenord", as one with the e-mail address does.
    await show(KINDS.map(([kind, facts]) => event(kind, facts)));
    await expect.poll(() => rows()).toHaveLength(KINDS.length);
    expect(document.body.textContent).not.toMatch(/\d{6,8}-?\d{4}(?!\d)/u);
    expect(document.body.textContent).not.toContain("password-personnummer");
  });

  it("Behörigheter shows each scope's label, and a name with no label as it is, in bdi (K2)", async () => {
    await show([event("api-token-created", { name: "Nattens export", scopes: ["bookkeeping", "made-up-scope", "toString", "settings"] })]);
    await expect.poll(details).toEqual([["Namn", "Nattens export"], ["Behörigheter", "Bokföring, made-up-scope, toString, Inställningar"]]);
    const scopes = [...document.querySelectorAll("dl > div")].at(-1);
    expect([...(scopes?.querySelectorAll("bdi") ?? [])].map((one) => one.textContent)).toEqual(["made-up-scope", "toString"]);
  });

  it("a kind or a value that this page has no words for, as after an upgrade, shows as the server names it", async () => {
    await show([event("made-up-kind" as AccountEvent["kind"], { ipAddress: ADDRESS }), event("toString" as AccountEvent["kind"]), event("sign-in", { method: "made-up-method", secondStep: "constructor", application: "made-up-application" as "web" })]);
    await expect.poll(() => rows().map(({ event: words, details: lines }) => [words, lines])).toEqual([
      ["made-up-kind", []],
      ["toString", []],
      ["Inloggning via NortFox ID", [["Identifiering", "made-up-method"], ["Andra steget", "constructor"], ["Applikation", "made-up-application"]]],
    ]);
  });

  it("an event that lacks a fact shows no line for it", async () => {
    await show([
      event("sign-in"),
      event("sign-in-locked"),
      event("two-step-changed"),
      event("api-token-created"),
      event("consent-given"),
      event("mcp-token-revoked"),
      event("refresh-token-reused"),
      event("company-created"),
      event("oidc-linked"),
      event("consent-given", { application: "mcp-client" }),
      event("sign-in", { method: "oidc" }),
      event("oidc-linked", { provider: "google" }),
    ]);
    await expect.poll(() => rows().map(({ details: lines }) => lines)).toEqual([
      [["Andra steget", "Inget"]], [], [], [], [], [], [], [], [],
      [["Applikation", "MCP-klient"]],
      [["Identifiering", "Kopplat konto"], ["Andra steget", "Inget"]],
      [["Konto", "Google"]],
    ]);
  });
});

describe("the name of an MCP client (K3)", () => {
  /** The value of the line "Applikation". */
  const application = (row: number) => document.querySelectorAll("[data-slot=table-body] [data-slot=table-row]").item(row).querySelector("dd");

  /** The texts under an element, in order, but for the spaces between them. */
  const textsOf = (element: Element | null | undefined) => {
    const texts: Node[] = [];
    const walker = document.createTreeWalker(element ?? document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() !== null) {
      if (walker.currentNode.textContent?.trim() !== "") {
        texts.push(walker.currentNode);
      }
    }
    return texts;
  };

  it("a client named Webb reads apart from the web app (K3)", async () => {
    await show([event("consent-given", { ...CLIENT, clientName: "Webb" }), event("sign-in", { application: "web" })]);
    await expect.poll(() => rows()[0]?.details).toEqual([["Applikation", "MCP-klient ”Webb”"]]);
    expect(rows()[1]?.details).toContainEqual(["Applikation", "Webb"]);
    expect(application(0)?.querySelector("bdi")?.textContent).toBe("Webb");
  });

  it("U+202E in a client's name does not reorder the text around it (K3)", async () => {
    // RIGHT-TO-LEFT OVERRIDE, with no end: whatever follows it in the same text would show from right to left.
    const name = "\u202Etnetsissa";
    await show([event("refresh-token-reused", { clientId: CLIENT.clientId, clientName: name, ipAddress: ADDRESS })]);
    await expect.poll(() => application(0)?.textContent).toBe(`MCP-klient ”${name}”`);
    const parts = textsOf(application(0));
    const lefts = parts.map((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Math.round(range.getBoundingClientRect().left);
    });
    expect(parts.map((node) => node.textContent)).toEqual(["MCP-klient", "”", name, "”"]);
    expect(lefts).toEqual([...lefts].sort((one, other) => one - other));
    // The next fact's line starts to the right of it, or on a line below.
    expect(rows()[0]?.details[1]).toEqual(IP);
  });

  it("stands on the line of the words before it, with its quotes beside it", async () => {
    await show([event("consent-given", { ...CLIENT })]);
    await expect.poll(() => application(0)?.textContent).toBe(CLIENT_LINE);
    const boxes = textsOf(application(0)).map((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    });
    expect(new Set(boxes.map(({ top }) => Math.round(top))).size).toBe(1);
    const [, before, name, after] = boxes;
    expect(name?.left).toBeCloseTo(before?.right ?? Number.NaN, 0);
    expect(after?.left).toBeCloseTo(name?.right ?? Number.NaN, 0);
  });
});

describe("a name that somebody else wrote", () => {
  it("the names of a company and of a token are isolated, as profile.md, section 3, says", async () => {
    const [company, token] = ["\u202EgalobtseT", "\u202EtropxE"];
    await show([event("api-token-created", { companyId: COMPANY.id, name: token, scopes: ["bookkeeping"] }), event("company-left", { companyId: COMPANY_B.id, name: company })], {
      listCompanies: () => Promise.resolve(companiesPage([{ ...COMPANY, name: company }])),
    });
    await expect.poll(() => rows()[0]?.details.slice(0, 2)).toEqual([["Företag", company], ["Namn", token]]);
    expect([...document.querySelectorAll("bdi")].map((one) => one.textContent)).toEqual([company, token, company]);
  });

  /** A letter, or ten blocks, with as many combining marks stacked on them as a name of 100 characters holds: registration takes them. */
  const marks = (count: number) => Array.from({ length: count }, (_, index) => ["\u0301", "\u0305", "\u033F"][index % 3]).join("");
  const LETTER = `Z${marks(98)}`;
  const BLOCKS = `\u2588${marks(9)}`.repeat(10);
  const facts = { companyId: COMPANY.id, scopes: ["bookkeeping"] } as const;

  it.each(
    [360, 1280].flatMap((width) => [
      ["an MCP client", LETTER, width, event("consent-given", { ...facts, ...CLIENT, clientName: LETTER })] as const,
      ["an MCP client", BLOCKS, width, event("consent-given", { ...facts, ...CLIENT, clientName: BLOCKS })] as const,
      ["a token", LETTER, width, event("api-token-created", { ...facts, name: LETTER })] as const,
      ["an account", BLOCKS, width, event("oidc-linked", { provider: "google", accountLabel: BLOCKS, ipAddress: ADDRESS })] as const,
    ]),
  )("marks stacked on the letters of the name of %s paint nothing outside its place: %s, at %i px", async (_whose, name, width, named) => {
    await page.viewport(width, 740);
    await show([event("sign-in", { method: "password-email", application: "web", ipAddress: ADDRESS, outcome: "succeeded" }), named]);
    await expect.poll(() => rows()[1]?.details.some(([, value]) => value.includes(name))).toBe(true);
    await expect.poll(() => rows()[1]?.details[0]?.[1]).toMatch(/^(Testbolaget Lambda AB$|Google)/u);
    await document.fonts.ready;
    const [above, row] = document.querySelectorAll<HTMLElement>("[data-slot=table-body] [data-slot=table-row]");
    const written = [...(row?.querySelectorAll("bdi") ?? [])].find((one) => one.textContent === name);
    if (above === undefined || row === undefined || written === undefined) {
      throw new Error("The page does not show the name.");
    }
    // The event above, the other facts, and in the name's own line its term and the page's own words before it.
    const own = [above, ...[...row.querySelectorAll("dl > div")].flatMap((one) => (one.contains(written) ? [...one.querySelectorAll("dt, [data-slot=own-words]")] : [one]))];
    const looks = () => Promise.all(own.map((element) => page.screenshot({ element, save: false })));
    const withName = await looks();
    written.style.visibility = "hidden";
    const without = await looks();
    // Those that look another way without the name.
    expect(own.filter((_one, index) => withName[index] !== without[index]).map((one) => one.textContent)).toEqual([]);
  });
});

describe("Kontoaktivitet's table (K5)", () => {
  const FACTS = { method: "password-email", secondStep: "totp", application: "web", ipAddress: ADDRESS, outcome: "succeeded" } as const;

  it("a table with column headers (K5)", async () => {
    await show([event("sign-in", FACTS), event("logout")]);
    const table = page.getByRole("table");
    await expect.element(table).toBeVisible();
    expect(table.getByRole("columnheader").elements().map((head) => head.textContent)).toEqual(["Tid", "Händelse", "Detaljer"]);
    expect(table.getByRole("row").elements()).toHaveLength(3);
    expect(table.getByRole("row").nth(1).getByRole("cell").elements()).toHaveLength(3);
    // From 768 px the headers are the columns', and no cell has a label of its own.
    expect([...document.querySelectorAll("[data-slot=cell-label]")].filter((label) => label.checkVisibility())).toEqual([]);
  });

  it.each([360, 767])("below the breakpoint each stacked cell keeps its header as a visible label: at %i px (K5)", async (width) => {
    await page.viewport(width, 740);
    await show([event("sign-in", FACTS)]);
    const cells = page.getByRole("table").getByRole("cell");
    await expect.element(cells.first()).toBeVisible();
    const boxes = cells.elements().map((cell) => cell.getBoundingClientRect());
    expect(boxes).toHaveLength(3);
    // Each stands under the one before it.
    expect(boxes[1]?.top).toBeGreaterThanOrEqual(boxes[0]?.bottom ?? Infinity);
    expect(boxes[2]?.top).toBeGreaterThanOrEqual(boxes[1]?.bottom ?? Infinity);
    const labels = cells.elements().map((cell) => cell.querySelector("[data-slot=cell-label]"));
    expect(labels.map((label) => [label?.textContent, label?.checkVisibility(), label?.getAttribute("aria-hidden")])).toEqual([
      ["Tid", true, "true"],
      ["Händelse", true, "true"],
      ["Detaljer", true, "true"],
    ]);
    // The columns' headers stay for a screen reader, and take no place on the screen.
    expect(page.getByRole("columnheader").elements().map((head) => head.textContent)).toEqual(["Tid", "Händelse", "Detaljer"]);
    expect(document.querySelector("[data-slot=table-header]")?.getBoundingClientRect().height).toBeLessThanOrEqual(1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it.each([320, 1280])("never scrolls sideways, also with a long name of a client and a long address, at %i px (X5's half)", async (width) => {
    await page.viewport(width, 740);
    await show([
      event("consent-given", { companyId: COMPANY.id, ...CLIENT, clientName: `Räkenskapsassistenten${"n".repeat(100)}`, scopes: ["bookkeeping", "settings", "companyinformation", "supplierinvoice"] }),
      event("sign-in", { method: "oidc", provider: "google", accountLabel: `${"elin.".repeat(12)}ek@example.com`, application: "web", ipAddress: "2001:db8:1234:5678:9abc:def0:1234:5678" }),
    ]);
    await expect.poll(() => rows()[0]?.details[0]).toEqual(["Företag", COMPANY.name]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const box = document.querySelector("[data-slot=table-container]");
    expect(box?.scrollWidth).toBeLessThanOrEqual(box?.clientWidth ?? 0);
  });

  it.each([
    ["Europe/Stockholm", "2026-12-25 00:30"],
    ["America/New_York", "2026-12-24 18:30"],
    ["Pacific/Auckland", "2026-12-25 12:30"],
  ])("the time in the given zone, as rules.md writes it: %s (G23)", async (timeZone, shown) => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...new Intl.DateTimeFormat("sv").resolvedOptions(), timeZone });
    await show([event("sign-in-locked", { step: "totp", until: "2026-12-24T23:30:00Z" }, "2026-12-24T23:30:00Z")]);
    await expect.poll(() => rows()[0]?.time).toBe(shown);
    expect(details()?.[1]?.[1]).toBe(shown);
    const at = document.querySelector("[data-slot=table-body] time");
    expect(at?.getAttribute("datetime")).toBe("2026-12-24T23:30:00Z");
  });

  it("shows the list in Stockholm's time where the browser knows no time zone, which it names Etc/Unknown and then refuses (G23)", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...new Intl.DateTimeFormat("sv").resolvedOptions(), timeZone: "Etc/Unknown" });
    await show([event("logout", {}, "2026-12-24T23:30:00Z")]);
    await expect.poll(() => rows()[0]?.time).toBe("2026-12-25 00:30");
  });
});

describe("the read of Kontoaktivitet", () => {
  it("reads the events again at each visit to the section, and shows the last ones meanwhile (plan G9)", async () => {
    let events = [event("logout")];
    const again = deferred<{ readonly events: readonly AccountEvent[] }>();
    const listMyActivity = vi.fn<() => Promise<{ readonly events: readonly AccountEvent[] }>>(() => Promise.resolve({ events }));
    await show([], { listMyActivity });
    await expect.poll(() => rows().map(({ event: words }) => words)).toEqual(["Utloggning"]);
    await page.getByRole("link", { name: t("me.sections.about") }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.sections.about") })).toBeVisible();
    listMyActivity.mockImplementation(() => again.promise);
    await page.getByRole("link", { name: t("me.sections.activity") }).click();
    await expect.poll(() => rows().map(({ event: words }) => words)).toEqual(["Utloggning"]);
    expect(document.querySelector("#content [data-slot=refreshing]")).not.toBeNull();
    events = [event("password-changed"), event("logout")];
    again.resolve({ events });
    await expect.poll(() => rows().map(({ event: words }) => words)).toEqual(["Lösenordet ändrat", "Utloggning"]);
    expect(listMyActivity).toHaveBeenCalledTimes(2);
  });

  it("a failed read shows the server-failed look with Försök igen, in the section's words", async () => {
    let fails = true;
    await show([], { listMyActivity: () => (fails ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve({ events: [event("logout")] })) });
    await expect.element(page.getByRole("alert").filter({ hasText: "Servern svarade inte som väntat. Händelserna kunde inte visas." })).toBeVisible();
    fails = false;
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => rows().map(({ event: words }) => words)).toEqual(["Utloggning"]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it.each(["comes", "fails"])("the names of companies that show stay while the names are read again for a list with one more company, and when that read %s (rules.md, section 5)", async (end) => {
    const facts = (companyId: string) => ({ companyId, name: "Nattens export", scopes: ["bookkeeping"] });
    let events = [event("api-token-created", facts(COMPANY.id))];
    const again = deferred<ReturnType<typeof companiesPage>>();
    const listCompanies = vi.fn(() => Promise.resolve(companiesPage([COMPANY])));
    await show([], { listMyActivity: () => Promise.resolve({ events }), listCompanies });
    const companies = () => rows().map(({ details: lines }) => lines.find(([term]) => term === "Företag")?.[1]);
    await expect.poll(companies).toEqual([COMPANY.name]);
    await page.getByRole("link", { name: t("me.sections.about") }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.sections.about") })).toBeVisible();
    events = [event("api-token-created", facts(COMPANY_B.id)), ...events];
    listCompanies.mockImplementation(() => again.promise);
    await page.getByRole("link", { name: t("me.sections.activity") }).click();
    await expect.poll(() => rows()).toHaveLength(2);
    expect(companies()).toEqual([undefined, COMPANY.name]);
    await expect.poll(() => listCompanies.mock.calls.length).toBeGreaterThan(1);
    if (end === "comes") {
      again.resolve(companiesPage([{ ...COMPANY, name: "Testbolaget Lambda Nya AB" }, COMPANY_B]));
      await expect.poll(companies).toEqual([COMPANY_B.name, "Testbolaget Lambda Nya AB"]);
      return;
    }
    again.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(companies()).toEqual([undefined, COMPANY.name]);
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

  it("shows no login methods of an install with none, but the event's own id", async () => {
    await show([event("oidc-unlinked", { provider: "forna", accountLabel: "elin" })], { getLoginMethods: () => Promise.resolve(NO_METHODS), getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])) });
    await expect.poll(details).toEqual([["Konto", "forna, elin"]]);
  });
});
