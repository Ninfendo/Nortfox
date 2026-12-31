// SPDX-License-Identifier: AGPL-3.0-only

// Kopplade konton, the last card of Säkerhet (issue #148, S7 and S8, and its
// halves of V1, O1, O6 and X3; docs/design/screens/profile.md, section 2):
// a row for each provider that the install has and for each account that the
// person has linked, "Koppla", which leaves for the provider at once, and
// "Koppla bort", which the password verifies. The page never navigates in
// the test: `leaving.to` is replaced. The people, the passwords and the
// providers' accounts are made up, and so is the provider's address.

import type { LoginMethods, Me, OidcLinkStart, Operations, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { seeCaches } from "../../../test/cached.ts";
import { setColourScheme } from "../../../test/colour-scheme.ts";
import { SESSION, SESSION_IN_B, SESSION_IN_COMPANY, deferred, meIn, refusal } from "../../../test/fake-client.ts";
import { held } from "../../../test/held.ts";
import { heldByReact, watched } from "../../../test/in-memory.ts";
import { RING, inWindow, placeLow } from "../../../test/in-window.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { PASSWORD, cancel, dialog, field, notice, password, verify } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, anotherTabTells } from "../../../test/profile.ts";
import { renderAppInHistory } from "../../../test/render-app.tsx";
import { LINK_LOCATION, LINK_STATE, PROVIDERS, callbackOf, card, comesBack, leavesProfile, linkOf, securityServer, showSecurity, watchesRow } from "../../../test/security-cards.ts";
import { leaving } from "../../api/navigate.ts";
import { forgetNotes } from "./notes.ts";

const CARD = "Kopplade konton";
const LABEL = "elin.sten@example.com";
const DETAIL = "Made-up detail of the server.";
const LINKED = `Kopplat till ${LABEL}`;
const NOT_LINKED = "Inte kopplat";
const UNLINKED = "Google-kontot är bortkopplat.";
const UNSURE = "Det är inte säkert att kontot är bortkopplat.";
const NOT_STARTED = "Servern svarade inte som väntat. Kontot är inte kopplat.";
const SHOWN_ONCE = "Adressen till leverantören kan inte visas igen. Välj Koppla igen.";
const OFFLINE = "Kräver anslutning";
/** What the card says of a link, once the link page has made it. */
const LINKED_NOW = `Google-kontot ${LABEL} är kopplat.`;
const GONE_ALREADY = "Kontot är inte kopplat längre.";
/** A provider that the install listed once. */
const GONE = "gamla-inloggningen";

/** Where the browser went, which is no vi.fn's: that one would keep more than the test reads. */
let went: string[] = [];
const to = leaving.to;

const button = (name: string) => page.getByRole("button", { name, exact: true });
const heading = (level: number, name: string) => page.getByRole("heading", { level, name, exact: true });
/** What the card's own status says, under its rows. */
const status = (text: string) => card(CARD).getByRole("status").filter({ hasText: text });
/** What every status of the page says. */
const allStatuses = () => page.getByRole("status").elements().map((one) => one.textContent).join("");
/** Each row of the card: its name, its state, and its button's words and whole name. */
const rows = () =>
  [...document.querySelectorAll("#content li")].map((row) => {
    const [name, state] = [...row.querySelectorAll("p")].map((one) => one.textContent);
    const press = row.querySelector("button");
    return [name, state, press?.textContent, press?.getAttribute("aria-label")];
  });
const GOOGLE_LINKED = ["Google", LINKED, "Koppla bort", "Koppla bort Google"];
const GOOGLE = ["Google", NOT_LINKED, "Koppla", "Koppla Google"];
const MICROSOFT = ["Microsoft", NOT_LINKED, "Koppla", "Koppla Microsoft"];
const OWN = ["Bolagets inloggning", NOT_LINKED, "Koppla", "Koppla Bolagets inloggning"];
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
const wrong = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });
const shownOnce = () => refusal(409, "answer-shown-once", DETAIL);
const toSection = (name: string) => page.getByRole("link", { name, exact: true }).click();

/** The made-up server of a person with these accounts linked, by the provider, on an install with these providers. */
function serverWith(accounts: Readonly<Record<string, string>> = {}, methods: LoginMethods = PROVIDERS, session: Session = SESSION) {
  const server = securityServer(session, { oidcLinks: Object.entries(accounts).map(([id, label]) => linkOf(id, label)) });
  return { ...server, client: (more: Partial<Operations> = {}) => server.client({ getLoginMethods: () => Promise.resolve(methods), ...more }) };
}
const NO_PROVIDER: LoginMethods = { bankId: true, oidcProviders: [], logos: ["bankid", "google"] };

/** Shows Säkerhet with the card. */
async function shows(client: Operations) {
  const app = await showSecurity(client);
  await expect.element(card(CARD)).toBeVisible();
  return app;
}

/** Opens the dialog of "Koppla bort" at the row. */
async function asks(name: string) {
  await userEvent.click(button(`Koppla bort ${name}`));
  await expect.element(password()).toHaveFocus();
}

beforeEach(async () => {
  await page.viewport(1280, 800);
  went = [];
  leaving.to = (address) => {
    went.push(address);
  };
});

afterEach(async () => {
  leaving.to = to;
  forgetNotes();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
  await setColourScheme("light");
});

describe("the card", () => {
  it("has one row per provider of getLoginMethods, in its order, with its state, the account's label and its button (S7)", async () => {
    await shows(serverWith({ google: LABEL }).client());
    expect(rows()).toEqual([GOOGLE_LINKED, MICROSOFT, OWN]);
    await expect.element(card(CARD).getByRole("heading", { level: 3, name: CARD, exact: true })).toBeVisible();
    await expect.element(card(CARD).getByText("Ett kopplat konto kan logga in i stället för lösenordet. Att koppla kräver ditt lösenord.", { exact: true })).toBeVisible();
    expect(heading(3, CARD).elements()).toHaveLength(1);
    expect(page.getByRole("heading", { level: 3 }).elements().map((one) => one.textContent)).toEqual(["Byt lösenord", "Tvåstegsverifiering", "Autentiseringsapp", "Återställning", CARD]);
  });

  it("has a logo, on a white tile, only where logos names it, and else key-round, in the same place with no white (S7)", async () => {
    await setColourScheme("dark");
    await shows(serverWith().client());
    const tiles = [...document.querySelectorAll("#content li [data-slot=provider-logo]")];
    expect(tiles.map((tile) => tile.querySelector("img")?.getAttribute("src"))).toEqual(["/brand-logos/google.svg", undefined, undefined]);
    expect(tiles.map((tile) => tile.querySelector("svg.lucide-key-round") !== null)).toEqual([false, true, true]);
    expect(tiles.map((tile) => getComputedStyle(tile).backgroundColor === "rgb(255, 255, 255)")).toEqual([true, false, false]);
    for (const tile of tiles) {
      const { width, height } = tile.getBoundingClientRect();
      expect([width, height]).toEqual([40, 40]);
    }
  });

  it("has no row for BankID (S7)", async () => {
    await shows(serverWith({ google: LABEL }).client());
    expect(PROVIDERS.bankId).toBe(true);
    expect(card(CARD).element().textContent).not.toContain("BankID");
  });

  it("has a row for a link of a provider that the install no longer lists, with key-round and Koppla bort only (S7)", async () => {
    await shows(serverWith({ [GONE]: "elin", google: LABEL }).client());
    expect(rows()).toEqual([GOOGLE_LINKED, MICROSOFT, OWN, [GONE, "Kopplat till elin", "Koppla bort", `Koppla bort ${GONE}`]]);
    expect(document.querySelectorAll("#content li:last-child svg.lucide-key-round")).toHaveLength(1);
    expect(document.querySelectorAll("#content li:last-child button")).toHaveLength(1);
  });

  it("does not show with no provider and no link (S7)", async () => {
    const methods = vi.fn(() => Promise.resolve(NO_PROVIDER));
    await showSecurity(serverWith().client({ getLoginMethods: methods }));
    await expect.poll(() => methods.mock.calls).toHaveLength(1);
    await aWhile();
    expect(card(CARD).elements()).toEqual([]);
    expect(page.getByRole("heading", { level: 3 }).elements()).toHaveLength(4);
    expect(document.body.textContent).not.toContain(CARD);
  });

  it("shows only the person's links when getLoginMethods fails, and nothing of the failure (S7)", async () => {
    const failed: Partial<Operations> = { getLoginMethods: () => Promise.reject(refusal(500, "internal-error", DETAIL)) };
    const { shown } = await shows(serverWith({ google: LABEL }).client(failed));
    expect(rows()).toEqual([GOOGLE_LINKED]);
    // Which logos the install serves is not known.
    expect(document.querySelectorAll("#content li svg.lucide-key-round")).toHaveLength(1);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await shown.unmount();
    await showSecurity(serverWith().client(failed));
    await aWhile();
    expect(card(CARD).elements()).toEqual([]);
  });

  it.each([
    ["with a link, whose row would else jump", serverWith({ google: LABEL }), GOOGLE_LINKED],
    ["with an answer of getMe that has no links, so nothing is linked", securityServer(), GOOGLE],
  ])("waits for getLoginMethods: %s", async (_, server, google) => {
    const methods = deferred<LoginMethods>();
    await showSecurity(server.client({ getLoginMethods: () => methods.promise }));
    await aWhile();
    expect(card(CARD).elements()).toEqual([]);
    methods.resolve(PROVIDERS);
    await expect.element(card(CARD)).toBeVisible();
    expect(rows()).toEqual([google, MICROSOFT, OWN]);
  });

  it("shows the person's links while getLoginMethods waits for the connection, and stays while it is read then, with a dialog that the person opens meanwhile", async () => {
    const methods = deferred<LoginMethods>();
    const reads = vi.fn<Operations["getLoginMethods"]>(() => methods.promise);
    // The connection goes with the first read's answer.
    reads.mockImplementationOnce(async () => {
      await aWhile();
      goOffline();
      throw dropped();
    });
    await showSecurity(serverWith({ google: LABEL }).client({ getLoginMethods: reads }));
    await expect.element(card(CARD)).toBeVisible();
    expect(rows()).toEqual([GOOGLE_LINKED]);
    goOnline();
    await expect.poll(() => reads.mock.calls).toHaveLength(2);
    await aWhile();
    expect(rows()).toEqual([GOOGLE_LINKED]);
    await asks("Google");
    await userEvent.fill(password(), PASSWORD);
    methods.resolve(PROVIDERS);
    await expect.poll(rows).toEqual([GOOGLE_LINKED, MICROSOFT, OWN]);
    await expect.element(password()).toHaveValue(PASSWORD);
  });

  it("isolates an account's label, which the provider wrote, so no character in it reorders the card's words", async () => {
    const label = "\u202Eelin\u05D0\u05D1 (admin)";
    await shows(serverWith({ google: label }).client());
    const written = document.querySelector("#content li bdi");
    expect(written?.textContent).toBe(label);
    expect(rows()[0]?.[1]).toBe(`Kopplat till ${label}`);
    expect(getComputedStyle(written ?? document.body).overflow).toBe("clip");
  });

  it("speaks the person's language", async () => {
    const session: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };
    const server = serverWith({ google: LABEL }, PROVIDERS, session);
    server.startOidcLink.mockRejectedValueOnce(shownOnce());
    await renderAppInHistory(server.client(), "/me/security");
    await expect.element(card("Linked accounts")).toBeVisible();
    await expect.element(card("Linked accounts").getByText("A linked account can sign in instead of the password. Linking needs your password.", { exact: true })).toBeVisible();
    expect(rows().slice(0, 2)).toEqual([
      ["Google", `Linked to ${LABEL}`, "Unlink", "Unlink Google"],
      ["Microsoft", "Not linked", "Link", "Link Microsoft"],
    ]);
    await userEvent.click(button("Link Microsoft"));
    await expect.element(card("Linked accounts").getByRole("alert")).toHaveTextContent("The address to the provider cannot be shown again. Choose Link again.");
    await userEvent.click(button("Unlink Google"));
    await userEvent.fill(page.getByLabelText("Password", { exact: true }), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(card("Linked accounts").getByRole("status")).toHaveTextContent("The Google account is unlinked.");
  });

  it.each([320, 360, 1280])("fits a window of %d px, also with a name of 100 characters and a label with no space in it (X5's half)", async (width) => {
    await page.viewport(width, 800);
    const name = "Moderbolagetsinloggning".repeat(5).slice(0, 100);
    await shows(serverWith({ google: `${"elin".repeat(70)}@example.com` }, { ...PROVIDERS, oidcProviders: [...PROVIDERS.oidcProviders, { id: "moderbolaget", name, kind: "oidc" }] }).client());
    expect(rows()).toHaveLength(4);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const edge = card(CARD).element().getBoundingClientRect().right;
    for (const part of document.querySelectorAll("#content li *")) {
      expect(part.getBoundingClientRect().right, part.outerHTML.slice(0, 80)).toBeLessThanOrEqual(edge);
    }
  });

  it("offline, each of its buttons says Kräver anslutning (X3's half)", async () => {
    await shows(serverWith({ google: LABEL }).client());
    goOffline();
    for (const name of ["Koppla bort Google", "Koppla Microsoft", "Koppla Bolagets inloggning"]) {
      await expect.element(button(name)).toHaveAccessibleDescription(OFFLINE);
      await expect.element(button(name)).toHaveAttribute("aria-disabled", "true");
    }
    goOnline();
    await expect.element(button("Koppla Microsoft")).not.toHaveAttribute("aria-disabled");
  });

  it("shows what another tab has linked and unlinked, and the button of the row keeps the focus as its words change", async () => {
    const server = serverWith();
    await shows(server.client());
    (button("Koppla Google").element() as HTMLElement).focus();
    server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
    window.dispatchEvent(new Event("focus"));
    await expect.element(button("Koppla bort Google")).toHaveFocus();
    expect(rows()[0]).toEqual(GOOGLE_LINKED);
    server.becomes({ ...server.me(), oidcLinks: [] });
    window.dispatchEvent(new Event("focus"));
    await expect.element(button("Koppla Google")).toHaveFocus();
  });
});

describe("what the card says of an account that another tab then changes", () => {
  const OTHER = "sten.elin@example.com";
  /** Another tab leaves the person with these links, and the page reads them as it gets the focus. */
  async function anotherTab(server: ReturnType<typeof serverWith>, oidcLinks: NonNullable<Me["oidcLinks"]>, google: readonly string[]) {
    server.becomes({ ...server.me(), oidcLinks });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => rows()[0]).toEqual(google);
  }

  it.each([
    ["unlinks it", [], GOOGLE],
    ["links another account in its place", [linkOf("google", OTHER)], ["Google", `Kopplat till ${OTHER}`, "Koppla bort", "Koppla bort Google"]],
  ])("goes, when it says that the account is linked and the other tab %s, and does not come back", async (_, links, google) => {
    const server = serverWith();
    await renderAppInHistory(server.client(), callbackOf());
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(status(LINKED_NOW)).toBeVisible();
    // A change of another account says nothing of this one.
    await anotherTab(server, [linkOf("google", LABEL), linkOf("microsoft", "elin")], GOOGLE_LINKED);
    await expect.poll(() => rows()[1]?.[1]).toBe("Kopplat till elin");
    expect(allStatuses()).toBe(LINKED_NOW);
    await anotherTab(server, links, google);
    expect(allStatuses()).toBe("");
    await anotherTab(server, [linkOf("google", LABEL)], GOOGLE_LINKED);
    await aWhile();
    expect(allStatuses()).toBe("");
  });

  it("goes, when it says that the account is unlinked and the other tab links it, and does not come back", async () => {
    const server = serverWith({ google: LABEL });
    await shows(server.client());
    await asks("Google");
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await anotherTab(server, [linkOf("google", LABEL)], GOOGLE_LINKED);
    expect(allStatuses()).toBe("");
    await anotherTab(server, [], GOOGLE);
    await aWhile();
    expect(allStatuses()).toBe("");
  });
});

describe("Koppla", () => {
  it("calls startOidcLink and leaves for its location at once, with no verification (S8)", async () => {
    const { client, startOidcLink } = serverWith();
    await shows(client());
    expect(startOidcLink).not.toHaveBeenCalled();
    await userEvent.click(button("Koppla Microsoft"));
    await expect.poll(() => went).toEqual([LINK_LOCATION]);
    expect(startOidcLink.mock.calls.map(([body]) => body)).toEqual([{ provider: "microsoft" }]);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    // The provider's page is on its way.
    await expect.element(button("Koppla Microsoft")).toHaveAttribute("aria-busy", "true");
    await userEvent.click(button("Koppla Google"), { force: true });
    await aWhile();
    expect(startOidcLink).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await expect.element(button("Koppla Microsoft")).not.toHaveAttribute("aria-busy");
  });

  it("leaves nothing of the location in the page: no storage, no history, no cache, no attribute, no text, no console and no memory (O1)", async () => {
    const caches = seeCaches();
    const said = (["log", "info", "warn", "error", "debug"] as const).map((how) => vi.spyOn(console, how));
    const answer = watched<OidcLinkStart>(() => ({ location: LINK_LOCATION }));
    await renderAppInHistory(serverWith().client({ startOidcLink: answer.call }), "/me/security");
    await expect.element(card(CARD)).toBeVisible();
    await userEvent.click(button("Koppla Google"));
    await expect.poll(() => went).toEqual([LINK_LOCATION]);
    await expect.poll(answer.alive).toBe(0);
    await expectNowhere(LINK_STATE);
    await caches.expectNotCached(LINK_STATE);
    expect(document.documentElement.outerHTML).not.toContain(LINK_STATE);
    expect(heldByReact(LINK_STATE)).toEqual([]);
    expect(said.flatMap((one) => one.mock.calls)).toEqual([]);
    expect(location.href).not.toContain(LINK_STATE);
  });

  it("whose address cannot be shown again says so at its row, with the focus on the text and nothing of the server's, and leaves for nothing; the next press sends a new key, with no verification (O6)", async () => {
    const { client, startOidcLink } = serverWith();
    startOidcLink.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(shownOnce());
    await shows(client());
    await userEvent.click(button("Koppla Microsoft"));
    const row = card(CARD).getByRole("listitem").nth(1);
    await expect.element(row.getByRole("alert").getByText(NOT_STARTED, { exact: true })).toBeVisible();
    await userEvent.click(button("Försök igen"));
    await expect.element(row.getByRole("alert")).toHaveTextContent(SHOWN_ONCE);
    await expect.element(row.getByRole("alert")).toHaveFocus();
    expect(document.body.textContent).not.toContain(DETAIL);
    expect(row.getByRole("alert").element().getAttribute("data-look")).toBe("refusal");
    expect(went).toEqual([]);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(button("Koppla Microsoft"));
    await expect.poll(() => went).toEqual([LINK_LOCATION]);
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
    const keys = startOidcLink.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("of a provider that the install has no more says so at its row, in the page's own words, and takes the focus there (X3's half)", async () => {
    const { client, startOidcLink } = serverWith();
    startOidcLink.mockRejectedValueOnce(refusal(422, "oidc-not-configured", DETAIL));
    await shows(client());
    await userEvent.click(button("Koppla Google"));
    const row = card(CARD).getByRole("listitem").nth(0);
    await expect.element(row.getByRole("alert")).toHaveTextContent("Den här installationen har inte den leverantören längre.");
    expect(document.body.textContent).not.toContain(DETAIL);
    await expect.poll(() => row.element().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.contains(row.getByRole("alert").element())).toBe(true);
    // Another row's press takes it away.
    await userEvent.click(button("Koppla Microsoft"));
    await expect.poll(() => went).toHaveLength(1);
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
  });

  it("that fails says that nothing is linked, and Försök igen sends the same key", async () => {
    const { client, startOidcLink } = serverWith();
    startOidcLink.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await shows(client());
    await userEvent.click(button("Koppla Google"));
    await expect.element(card(CARD).getByRole("alert").getByText(NOT_STARTED, { exact: true })).toBeVisible();
    await userEvent.click(button("Försök igen"));
    await expect.poll(() => went).toEqual([LINK_LOCATION]);
    expect(new Set(startOidcLink.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
    // The look has gone, with its button.
    await expect.element(button("Koppla Google")).toHaveFocus();
  });

  it("whose failure shows says nothing more once another tab has linked the account", async () => {
    const server = serverWith();
    server.startOidcLink.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await shows(server.client());
    await userEvent.click(button("Koppla Google"));
    await expect.element(card(CARD).getByRole("alert")).toBeVisible();
    server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => rows()[0]).toEqual(GOOGLE_LINKED);
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
    await expect.element(button("Koppla bort Google")).toHaveFocus();
  });

  it("whose answer goes with the connection says nothing but the offline bar's text, and the next press may find that the address was given", async () => {
    const { client, startOidcLink } = serverWith();
    startOidcLink.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    });
    startOidcLink.mockRejectedValueOnce(shownOnce());
    await shows(client());
    await userEvent.click(button("Koppla Google"));
    await expect.element(button("Koppla Google")).toHaveAccessibleDescription(OFFLINE);
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
    goOnline();
    await expect.element(button("Koppla Google")).not.toHaveAttribute("aria-disabled");
    await userEvent.click(button("Koppla Google"));
    await expect.element(card(CARD).getByRole("alert")).toHaveTextContent(SHOWN_ONCE);
    await expect.element(card(CARD).getByRole("alert")).toHaveFocus();
  });

  it.each([
    ["a failure", () => refusal(500, "internal-error", DETAIL), NOT_STARTED],
    ["an address that cannot be shown again", shownOnce, SHOWN_ONCE],
  ])("whose late answer is %s takes no focus from what the person types in another card", async (_, failure, text) => {
    const { client } = serverWith();
    const start = held<OidcLinkStart>();
    await shows(client({ startOidcLink: (__, options) => start.call(options) }));
    await userEvent.click(button("Koppla Google"));
    await userEvent.click(field("Nuvarande lösenord"));
    await userEvent.keyboard("made");
    start.answer().reject(failure());
    await expect.element(card(CARD).getByRole("alert").getByText(text, { exact: true })).toBeVisible();
    await userEvent.keyboard("-up");
    await expect.element(field("Nuvarande lösenord")).toHaveFocus();
    await expect.element(field("Nuvarande lösenord")).toHaveValue("made-up");
  });

  it("whose answer comes once the person has gone to another section sends nobody away, and says nothing", async () => {
    const { client } = serverWith();
    const start = held<OidcLinkStart>();
    await shows(client({ startOidcLink: (_, options) => start.call(options) }));
    await userEvent.click(button("Koppla Google"));
    await toSection("Om NortFox ID");
    await expect.element(heading(2, "Om NortFox ID")).toHaveFocus();
    start.answer().resolve({ location: LINK_LOCATION });
    await aWhile();
    expect(went).toEqual([]);
    expect(allStatuses()).toBe("");
  });

  it("says that it waits while the server works on an earlier try", async () => {
    const { client, startOidcLink } = serverWith();
    startOidcLink.mockRejectedValueOnce(refusal(409, "idempotency-key-in-use", DETAIL));
    await shows(client());
    await userEvent.click(button("Koppla Google"));
    await expect.element(status("Ändringen pågår redan. Vänta en stund.")).toBeVisible();
    await expect.poll(() => went, { timeout: 5000 }).toEqual([LINK_LOCATION]);
  });
});

describe("Koppla bort", () => {
  it("asks the verification, calls unlinkOidc, and the row shows unlinked with its notice, with the focus on its button (S8)", async () => {
    const { client, unlinkOidc, getMe } = serverWith({ google: LABEL });
    const app = await shows(client());
    await asks("Google");
    const reads = getMe.mock.calls.length;
    expect(unlinkOidc).not.toHaveBeenCalled();
    expect(dialog().getByRole("button").elements().map((one) => one.getAttribute("aria-label") ?? one.textContent)).toEqual(["Visa lösenord", "Avbryt", "Verifiera"]);
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(unlinkOidc.mock.calls.map(([body]) => body)).toEqual([{ provider: "google", verification: { password: PASSWORD } }]);
    expect(rows()).toEqual([GOOGLE, MICROSOFT, OWN]);
    await expect.element(button("Koppla Google")).toHaveFocus();
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    expect(allStatuses()).toBe(UNLINKED);
    expect(app.location()).toBe("/me/security");
    expect(went).toEqual([]);
  });

  it.each([
    ["the card, whose row then says so", serverWith({ google: LABEL }), "Google", NOT_LINKED],
    ["the page's notice alone, once the card has gone with its last row", serverWith({ [GONE]: "elin" }, NO_PROVIDER), GONE, "no row"],
  ])("is said once, and never beside a row that says that the account is linked: by %s", async (_, { client }, name, row) => {
    await shows(client());
    await asks(name);
    const seen = watchesRow(name);
    await verify();
    await expect.poll(allStatuses).toBe(`${name}-kontot är bortkopplat.`);
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(seen.filter(([, said]) => said !== "")).toEqual([[row, `${name}-kontot är bortkopplat.`]]);
  });

  it("is said with the row's change also when getMe has failed since the page showed the account", async () => {
    const server = serverWith({ google: LABEL });
    let fails = false;
    await shows(server.client({ getMe: () => (fails ? Promise.reject(refusal(500, "internal-error", DETAIL)) : Promise.resolve(server.me())) }));
    fails = true;
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("alert").filter({ hasText: "Det som visas kan vara gammalt." })).toBeVisible();
    await asks("Google");
    const seen = watchesRow("Google");
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(seen.filter(([, said]) => said !== "")).toEqual([[NOT_LINKED, UNLINKED]]);
  });

  it("shows a wrong password on Lösenord, changes nothing, and the right one then sends the same change with its key (V1's half)", async () => {
    const { client, unlinkOidc } = serverWith({ google: LABEL });
    unlinkOidc.mockRejectedValueOnce(wrong());
    await shows(client());
    await asks("Google");
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(rows()[0]).toEqual(GOOGLE_LINKED);
    expect(allStatuses()).toBe("");
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(unlinkOidc.mock.calls.map(([{ verification }]) => verification)).toEqual([{ password: "another-made-up-password" }, { password: PASSWORD }]);
    expect(new Set(unlinkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["Avbryt", () => userEvent.click(cancel())],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("%s changes nothing, and gives the focus back to the row's button", async (_, closes) => {
    const { client, unlinkOidc } = serverWith({ google: LABEL });
    await shows(client());
    await asks("Google");
    await closes();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(button("Koppla bort Google")).toHaveFocus();
    expect(rows()[0]).toEqual(GOOGLE_LINKED);
    expect(unlinkOidc).not.toHaveBeenCalled();
  });

  it("offers BankID too, and does not say that the change needs the password, in a session from a BankID login alone (verification/bankid-choice.browser.test.tsx)", async () => {
    await shows(serverWith({ google: LABEL }, PROVIDERS, { ...SESSION, method: "bankid" }).client());
    await asks("Google");
    await expect.element(password()).not.toHaveAccessibleDescription();
    await expect.element(dialog().getByRole("button", { name: "Verifiera med BankID", exact: true })).toBeVisible();
  });

  it.each([
    ["has not come", undefined],
    ["fails", () => refusal(500, "internal-error", DETAIL)],
  ] as const)("shows the row unlinked at once, also while getMe's next answer %s", async (_, failure) => {
    const { client, getMe } = serverWith({ google: LABEL });
    await shows(client());
    await asks("Google");
    const again = deferred<Me>();
    getMe.mockImplementation(() => again.promise);
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(rows()[0]).toEqual(GOOGLE);
    if (failure !== undefined) {
      again.reject(failure());
      await expect.element(page.getByRole("alert")).toBeVisible();
    }
    await aWhile();
    expect(rows()[0]).toEqual(GOOGLE);
    expect(status(UNLINKED).elements()).toHaveLength(1);
  });

  it("an answer of getMe that began before the change does not bring the link back", async () => {
    const { client, getMe, me } = serverWith({ google: LABEL });
    await shows(client());
    await asks("Google");
    const before = me();
    const early = deferred<Me>();
    getMe.mockImplementationOnce(() => early.promise);
    const reads = getMe.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    early.resolve(before);
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 2);
    await aWhile();
    expect(rows()[0]).toEqual(GOOGLE);
  });

  it("shows the row unlinked while another tab's news has emptied getMe's answer, and a read that began before the change does not bring the link back then either", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const { client, getMe, me } = serverWith({ google: LABEL }, PROVIDERS, SESSION_IN_COMPANY);
    await shows(client({ getSession: () => Promise.resolve(session) }));
    await asks("Google");
    const inB = (): Me => ({ ...meIn(SESSION_IN_B, []), oidcLinks: me().oidcLinks ?? [] });
    const before = inB();
    const early = deferred<Me>();
    const reads = getMe.mock.calls.length;
    getMe.mockImplementation(() => Promise.resolve(inB())).mockImplementationOnce(() => early.promise);
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(rows()[0]).toEqual(GOOGLE);
    early.resolve(before);
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 2);
    await aWhile();
    expect(rows()[0]).toEqual(GOOGLE);
  });

  it("of an account that another tab has unlinked, in an answer of getMe with no links, is unlinked all the same", async () => {
    const server = serverWith({ google: LABEL });
    server.unlinkOidc.mockImplementationOnce(() => Promise.resolve());
    await shows(server.client());
    await asks("Google");
    const { oidcLinks, ...without } = server.me();
    expect(oidcLinks).toHaveLength(1);
    server.becomes(without);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => rows()[0]).toEqual(GOOGLE);
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(rows()[0]).toEqual(GOOGLE);
  });

  it("of an account that is not linked any more closes the dialog and says so in the card, in the page's own words; the row is unlinked, and getMe is read again (X3's half)", async () => {
    const server = serverWith({ google: LABEL });
    await shows(server.client());
    await asks("Google");
    server.becomes({ ...server.me(), oidcLinks: [] });
    const reads = server.getMe.mock.calls.length;
    await verify();
    await expect.element(status(GONE_ALREADY)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Made-up detail.");
    expect(rows()[0]).toEqual(GOOGLE);
    await expect.element(button("Koppla Google")).toHaveFocus();
    await expect.poll(() => server.getMe.mock.calls.length).toBe(reads + 1);
    expect(server.unlinkOidc).toHaveBeenCalledTimes(1);
  });

  it("leaves another refusal in the dialog", async () => {
    const { client, unlinkOidc } = serverWith({ google: LABEL });
    unlinkOidc.mockRejectedValueOnce(refusal(429, "too-many-attempts", DETAIL));
    await shows(client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert")).toHaveTextContent("För många försök. Vänta en stund och försök igen.");
    expect(rows()[0]).toEqual(GOOGLE_LINKED);
  });

  it("gives the focus to the heading Kopplade konton when the row goes, as that of a provider that the install no longer lists", async () => {
    await shows(serverWith({ [GONE]: "elin" }).client());
    await asks(GONE);
    await verify();
    await expect.element(status(`${GONE}-kontot är bortkopplat.`)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(rows()).toEqual([GOOGLE, MICROSOFT, OWN]);
    await expect.element(heading(3, CARD)).toHaveFocus();
    await aWhile();
    await expect.element(heading(3, CARD)).toHaveFocus();
  });

  it("gives the focus to the section's heading when the card goes with its last row, and the page's notice says it, which a card that comes later does not", async () => {
    const server = serverWith({ [GONE]: "elin" }, NO_PROVIDER);
    await shows(server.client());
    await asks(GONE);
    await verify();
    await expect.element(notice(`${GONE}-kontot är bortkopplat.`)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(card(CARD).elements()).toEqual([]);
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    await aWhile();
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    expect(allStatuses()).toBe(`${GONE}-kontot är bortkopplat.`);
    server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
    window.dispatchEvent(new Event("focus"));
    await expect.element(card(CARD)).toBeVisible();
    expect(allStatuses()).toBe(`${GONE}-kontot är bortkopplat.`);
  });

  it("a row that goes with the focus on its button, as when another tab unlinks the account, gives it to the heading Kopplade konton, and the card to the section's", async () => {
    const server = serverWith({ [GONE]: "elin", google: LABEL }, NO_PROVIDER);
    await shows(server.client());
    (button(`Koppla bort ${GONE}`).element() as HTMLElement).focus();
    server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
    window.dispatchEvent(new Event("focus"));
    await expect.element(heading(3, CARD)).toHaveFocus();
    server.becomes({ ...server.me(), oidcLinks: [] });
    window.dispatchEvent(new Event("focus"));
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    expect(card(CARD).elements()).toEqual([]);
  });

  it.each([
    { width: 320, height: 640 },
    { width: 1280, height: 720 },
  ])("shows the notice and the row's button in the window: $width x $height", async ({ width, height }) => {
    await page.viewport(width, height);
    await shows(serverWith({ google: LABEL }).client());
    placeLow(button("Koppla bort Google").element());
    await userEvent.click(button("Koppla bort Google"));
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(button("Koppla Google")).toHaveFocus();
    await expect.poll(() => inWindow(button("Koppla Google").element(), RING)).toBe(true);
    expect(inWindow(status(UNLINKED).element())).toBe(true);
  });

  it("the second half of an Enter pressed twice in Lösenord starts no link on the button that the row then has, and leaves the text; a later press does", async () => {
    const { client, startOidcLink } = serverWith({ google: LABEL });
    await shows(client());
    await asks("Google");
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    await expect.element(button("Koppla Google")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(startOidcLink).not.toHaveBeenCalled();
    expect(status(UNLINKED).elements()).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 700));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => went).toEqual([LINK_LOCATION]);
    expect(status(UNLINKED).elements()).toEqual([]);
  });

  it("that has gone may be linked again, and what the card said goes as the person asks to unlink another", async () => {
    const { client } = serverWith({ google: LABEL, microsoft: "elin" });
    await shows(client());
    await asks("Google");
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await asks("Microsoft");
    expect(card(CARD).element().textContent).not.toContain(UNLINKED);
    await verify();
    await expect.element(status("Microsoft-kontot är bortkopplat.")).toBeVisible();
    expect(rows()).toEqual([GOOGLE, MICROSOFT, OWN]);
    await expect.element(button("Koppla Microsoft")).toHaveFocus();
  });
});

describe("a Koppla bort that got no answer", () => {
  it("says in the dialog that it is not certain, and Försök igen settles it with the same key", async () => {
    const { client, unlinkOidc } = serverWith({ google: LABEL });
    unlinkOidc.mockRejectedValueOnce(dropped());
    await shows(client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert").getByText(`Servern svarade inte som väntat. ${UNSURE}`, { exact: true })).toBeVisible();
    await userEvent.click(button("Försök igen"));
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(new Set(unlinkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
  });

  it("says so with no look of a failure when the connection went with the answer", async () => {
    const { client, unlinkOidc } = serverWith({ google: LABEL });
    unlinkOidc.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    });
    await shows(client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("status")).toHaveTextContent(UNSURE);
    expect(dialog().getByRole("alert").elements()).toEqual([]);
  });

  /** The server hears of the unlink, and its answer is lost: the account is unlinked, or not, and getMe waits until `tells` lets it answer. */
  function losesAnswer(unlinks: boolean, more: Readonly<Record<string, string>> = {}) {
    const server = serverWith({ google: LABEL, ...more });
    const reads: (() => void)[] = [];
    server.unlinkOidc.mockImplementationOnce(() => {
      if (unlinks) {
        server.becomes({ ...server.me(), oidcLinks: (server.me().oidcLinks ?? []).filter(({ provider }) => provider !== "google") });
      }
      server.getMe.mockImplementation(
        () =>
          new Promise((resolve) => {
            reads.push(() => {
              resolve(server.me());
            });
          }),
      );
      return Promise.reject(dropped());
    });
    return {
      ...server,
      /** Answers the reads of getMe that wait, and those that come. */
      tells: () => {
        server.getMe.mockImplementation(() => Promise.resolve(server.me()));
        for (const read of reads.splice(0)) {
          read();
        }
      },
    };
  }

  it("and that the person gives up on says so in the card, and that the account is unlinked as soon as getMe tells", async () => {
    const server = losesAnswer(true);
    await shows(server.client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(button("Koppla bort Google")).toHaveFocus();
    server.tells();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(allStatuses()).toBe(UNLINKED);
    expect(rows()[0]).toEqual(GOOGLE);
    await expect.element(button("Koppla Google")).toHaveFocus();
  });

  it("and that the server had made says that the account is unlinked when the person tries again, not that it was linked no more", async () => {
    const server = losesAnswer(true);
    await shows(server.client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await asks("Google");
    const seen = watchesRow("Google");
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(server.unlinkOidc).toHaveBeenCalledTimes(2);
    expect(seen.map(([, said]) => said).join()).not.toContain(GONE_ALREADY);
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(allStatuses()).toBe(UNLINKED);
    expect(rows()[0]).toEqual(GOOGLE);
  });

  it("stays uncertain when the person unlinks another account, and the card says that it is made too as soon as getMe tells", async () => {
    const server = losesAnswer(true, { microsoft: "elin" });
    await shows(server.client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await asks("Microsoft");
    await verify();
    await expect.element(status("Microsoft-kontot är bortkopplat.")).toBeVisible();
    expect(rows().slice(0, 2)).toEqual([GOOGLE_LINKED, MICROSOFT]);
    server.tells();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(rows().slice(0, 2)).toEqual([GOOGLE, MICROSOFT]);
  });

  it("and did not unlink says so in the card until an answer tells, but not while the dialog is open", async () => {
    const server = losesAnswer(false);
    await shows(server.client());
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.click(cancel());
    server.tells();
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(dialog()).not.toBeInTheDocument();
    await asks("Google");
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    await verify();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(allStatuses()).toBe(UNLINKED);
  });

  it("and whose person has gone to another section says so there, and the card shows what is so on the next visit", async () => {
    const server = losesAnswer(true);
    server.tells();
    await renderAppInHistory(server.client(), "/me/about");
    await toSection("Säkerhet");
    await expect.element(card(CARD)).toBeVisible();
    await asks("Google");
    await verify();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    history.back();
    await expect.element(heading(2, "Om NortFox ID")).toBeVisible();
    await expect.element(notice(UNSURE)).toBeVisible();
    server.tells();
    await toSection("Säkerhet");
    await expect.poll(() => rows()[0]).toEqual(GOOGLE);
    expect(allStatuses()).toBe("");
  });
});

describe("a Koppla bort whose dialog closed while it ran", () => {
  /** The unlink is on its way, with its dialog closed. `answers` makes it, and lets its answer come. */
  async function runs(accounts: Readonly<Record<string, string>>, name: string, methods = PROVIDERS) {
    const server = serverWith(accounts, methods);
    const out = held<undefined>();
    await shows(server.client({ ...BESIDE_THE_PROFILE, unlinkOidc: (_, options) => out.call(options) }));
    await asks(name);
    await verify();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    return {
      server,
      answers: () => {
        server.becomes({ ...server.me(), oidcLinks: [] });
        out.answer().resolve(undefined);
      },
      refuses: () => {
        out.answer().reject(refusal(422, "oidc-link-not-found", DETAIL));
      },
    };
  }

  it("is said in the card once it is made, and moves no focus", async () => {
    const { answers } = await runs({ google: LABEL }, "Google");
    await userEvent.click(field("Nuvarande lösenord"));
    answers();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(rows()[0]).toEqual(GOOGLE);
    await expect.element(field("Nuvarande lösenord")).toHaveFocus();
  });

  it("is said in the section that the person has gone to", async () => {
    const { answers } = await runs({ google: LABEL }, "Google");
    await toSection("Om NortFox ID");
    await expect.element(heading(2, "Om NortFox ID")).toHaveFocus();
    answers();
    await expect.element(notice(UNLINKED)).toBeVisible();
    await toSection("Säkerhet");
    await expect.poll(() => rows()[0]).toEqual(GOOGLE);
  });

  it("is said nowhere when it was refused: closing the dialog was giving up on it", async () => {
    const { refuses } = await runs({ google: LABEL }, "Google");
    refuses();
    await aWhile();
    expect(allStatuses()).toBe("");
  });

  it("is said in the card at the next visit when the person had left Hantera NortFox ID, until another tab links the account again", async () => {
    const { answers, server } = await runs({ google: LABEL }, "Google");
    await leavesProfile();
    answers();
    await aWhile();
    await comesBack();
    await expect.element(status(UNLINKED)).toBeVisible();
    expect(allStatuses()).toBe(UNLINKED);
    expect(rows()[0]).toEqual(GOOGLE);
    server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => rows()[0]).toEqual(GOOGLE_LINKED);
    expect(allStatuses()).toBe("");
  });

  it("is said in the page's notice at that visit when no card is left to say it", async () => {
    const { answers } = await runs({ [GONE]: "elin" }, GONE, NO_PROVIDER);
    await leavesProfile();
    answers();
    await aWhile();
    await comesBack();
    await expect.element(notice(`${GONE}-kontot är bortkopplat.`)).toBeVisible();
    expect(allStatuses()).toBe(`${GONE}-kontot är bortkopplat.`);
    expect(card(CARD).elements()).toEqual([]);
  });
});
