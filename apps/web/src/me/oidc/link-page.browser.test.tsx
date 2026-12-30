// SPDX-License-Identifier: AGPL-3.0-only

// The link page, where a provider sends the person back to (issue #148, The
// link page, L1 to L3, and its halves of E2, X1, V1, O1, O5, O6, X3, X5 and
// X8; docs/design/screens/profile.md, section 2), on the browser's own
// history: what it takes from its address and how long, the password that it
// asks for, what each answer brings, and the way back to Kopplade konton. The
// people, the passwords, the providers, their accounts and what they send
// the person back with are made up. No test calls a real provider.

import type { LoginMethods, Operations, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { seeCaches } from "../../../test/cached.ts";
import { setColourScheme } from "../../../test/colour-scheme.ts";
import { ANOTHER_IN_COMPANY, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { held } from "../../../test/held.ts";
import { heldByReact, inMemory } from "../../../test/in-memory.ts";
import { RING, inWindow } from "../../../test/in-window.ts";
import { expectNowhere, textOf } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { PASSWORD, button, cancel, field, notice, password } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, anotherTabTells } from "../../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";
import { CALLBACK, PROVIDERS, callbackOf, card, comesBack, leavesProfile, linkOf, securityServer, watchesRow } from "../../../test/security-cards.ts";
import { doubleClickAt, placeIn } from "../../../test/still-press.ts";
import { forgetReload, reloading, reloadsForLook } from "../../app/chunk-reload.tsx";
import { forgetNotes } from "../security/notes.ts";

/** What the page took from its address the last time, as a weak reference: a test sees whether the tab's memory has it still. */
const taken = vi.hoisted(() => ({ values: undefined as WeakRef<object> | undefined }));
vi.mock(import("./callback-address.ts"), async (importOriginal) => {
  const { readCallback } = await importOriginal();
  return {
    readCallback: (search: string) => {
      const values = readCallback(search);
      taken.values = values && new WeakRef(values);
      return values;
    },
  };
});

const PATH = "/me/oidc/google/callback";
const { code: CODE, state: STATE, iss: ISS } = CALLBACK;
/** Every value of the made-up addresses, and the password. */
const VALUES = [CODE, STATE, ISS, PASSWORD];
const LINKS = "Kopplade konton";
const LABEL = "elin.sten@example.com";
const TITLE = "Koppla Google-kontot";
const INTRO = "Ange ditt lösenord för att koppla ditt Google-konto till ditt NortFox ID.";
const FAILED = "Kopplingen kunde inte slutföras. Börja om från Hantera NortFox ID.";
const LINKED = `Google-kontot ${LABEL} är kopplat.`;
const LINKED_ALONE = "Google-kontot är kopplat.";
const UNSURE = "Det är inte säkert att kontot är kopplat.";
const WAITS = "Ändringen pågår redan. Vänta en stund.";
const OFFLINE = "Kräver anslutning";
const DETAIL = "Made-up detail of the server.";
/** The four codes of a refused link, each with its own text. */
const REFUSED = [
  ["oidc-link-failed", "Kopplingen gick inte att slutföra. Den gäller i 10 minuter och bara en gång."],
  ["oidc-account-taken", "Kontot är redan kopplat till ett annat NortFox ID."],
  ["oidc-provider-linked", "Du har redan kopplat ett konto hos den här leverantören. Koppla bort det först."],
  ["oidc-not-configured", "Den här installationen har inte den leverantören längre."],
] as const;

const heading = (level: number, name: string) => page.getByRole("heading", { level, name, exact: true });
const alert = (text: string) => page.getByRole("alert").filter({ hasText: text });
/** What the card of Säkerhet says under its rows. */
const said = (text: string) => card(LINKS).getByRole("status").filter({ hasText: text });
const allStatuses = () => page.getByRole("status").elements().map((one) => one.textContent).join("");
/** The state and the button of the provider's row on Säkerhet. */
const rowOf = (name: string) => {
  const row = [...document.querySelectorAll("#content li")].find((one) => one.querySelector("p")?.textContent === name);
  return [row?.querySelectorAll("p")[1]?.textContent, row?.querySelector("button")?.textContent];
};
const IS_LINKED = [`Kopplat till ${LABEL}`, "Koppla bort"];
const NOT_LINKED = ["Inte kopplat", "Koppla"];
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
const wrong = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });
const toSection = (name: string) => page.getByRole("link", { name, exact: true }).click();
const leaves = () => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
/** What the page's document holds, its attributes too. */
const html = () => document.documentElement.outerHTML;

/** The made-up server of the person on an install with these providers. */
function serverWith(methods: LoginMethods = PROVIDERS, session: Session = SESSION) {
  const server = securityServer(session);
  return { ...server, client: (more: Partial<Operations> = {}) => server.client({ getLoginMethods: () => Promise.resolve(methods), ...more }) };
}

/** Shows the link page with its form. */
async function shows(client: Operations, address = callbackOf()) {
  const app = await renderAppInHistory(client, address);
  await expect.element(password()).toBeVisible();
  return app;
}

/** Types the password and sends the form with Enter. */
async function sends(typed: string = PASSWORD) {
  await userEvent.fill(password(), typed);
  await userEvent.keyboard("{Enter}");
}

/** The link page whose linkOidc the test answers, once the password is sent. */
async function runs(server = serverWith(), more: Partial<Operations> = {}) {
  const out = held<undefined>();
  const app = await shows(server.client({ ...BESIDE_THE_PROFILE, linkOidc: (_, options) => out.call(options), ...more }));
  await sends();
  await expect.poll(() => out.keys).toHaveLength(1);
  return {
    ...app,
    server,
    keys: out.keys,
    /** The server makes the link, and answers. */
    answers: () => {
      server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
      out.answer().resolve(undefined);
    },
    refuses: (error: Error) => {
      out.answer().reject(error);
    },
  };
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  forgetNotes();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
  await setColourScheme("light");
  await setDefaultFontSize(16);
});

describe("the link page's address", () => {
  it.each([
    ["the provider's answer", callbackOf({ code: CODE, state: STATE, iss: ISS })],
    ["a provider's error", callbackOf({ error: "access_denied", error_description: "Made-up-description" })],
    ["a fragment", `${PATH}#made-up`],
  ])("is clean before the page's first call, in the same place of the history: %s (L1)", async (_what, address) => {
    const before = history.length;
    const at: string[] = [];
    const app = await renderAppInHistory(
      serverWith().client({
        getLoginMethods: () => {
          at.push(`${location.pathname}${location.search}${location.hash}`);
          return Promise.resolve(PROVIDERS);
        },
      }),
      address,
    );
    await expect.element(heading(1, TITLE)).toBeVisible();
    expect(at).toEqual([PATH]);
    await expect.poll(app.address).toBe(PATH);
    expect(location.pathname + location.search + location.hash).toBe(PATH);
    expect(history.length).toBe(before);
  });

  it("goes in no state of the history, no storage, no cache, no attribute and no line of the console, while the form shows and after the link (O1, O5)", async () => {
    const caches = seeCaches();
    const lines = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
    await shows(serverWith().client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    for (const value of [CODE, STATE, ISS]) {
      await expectNowhere(value);
      await caches.expectNotCached(value);
      expect(html()).not.toContain(value);
    }
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    for (const value of VALUES) {
      await expectNowhere(value);
      await caches.expectNotCached(value);
      expect(html()).not.toContain(value);
      expect(JSON.stringify(lines.map(({ mock }) => mock.calls))).not.toContain(value);
    }
    // What the card says came by no state of the history either: a reload would say it again.
    await expectNowhere(LABEL);
    expect(await textOf(history.state)).not.toMatch(/Google|kopplat|linked/iu);
  });

  it("is kept by React alone while the form shows, and by nothing once the link is made (O1)", async () => {
    await shows(serverWith().client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    // The form needs them: the walk finds what the page holds.
    expect(heldByReact(CODE)).toHaveLength(1);
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    await expect.poll(() => VALUES.map(heldByReact)).toEqual([[], [], [], []]);
  });

  it("is kept in one place alone while the list of providers loads too: React keeps no address from before (O1)", async () => {
    const list = deferred<LoginMethods>();
    const getLoginMethods = vi.fn(() => list.promise);
    await renderAppInHistory(serverWith().client({ getLoginMethods }), callbackOf());
    await expect.poll(() => getLoginMethods.mock.calls).toHaveLength(1);
    // The moves in the history are made by then, and React has drawn the last one.
    await aWhile();
    expect(heldByReact(CODE)).toHaveLength(1);
    expect(page.getByRole("heading").elements()).toEqual([]);
    list.resolve(PROVIDERS);
    await expect.element(password()).toBeVisible();
    expect(heldByReact(CODE)).toHaveLength(1);
  });

  it("is gone from the page's memory once the person has left, also while the link still runs (O1)", async () => {
    await runs();
    const values = taken.values;
    if (values === undefined) {
      throw new Error("The page took no values from its address.");
    }
    expect(await inMemory(values)).toBe(true);
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await expect.poll(() => inMemory(values)).toBe(false);
  });

  it("that the app cannot go to in the page's place leads to Säkerhet", async () => {
    const app = await renderApp(serverWith().client(), "/me/oidc/goo\\gle/callback?code=made-up");
    await expect.element(heading(2, "Säkerhet")).toBeVisible();
    expect(app.address()).toBe("/me/security");
  });
});

describe("the form of the link page", () => {
  it("says who is signed in, then the heading, which has the focus, the line, Lösenord, Avbryt and Koppla, on a page with no frame and no menu", async () => {
    await shows(serverWith().client());
    const main = page.getByRole("main").element();
    expect(main.textContent.replaceAll(/\s+/gu, " ")).toContain(`Inloggad som Elin Sten Kilvant${SESSION.user.email}`);
    const order = [page.getByText("Inloggad som Elin Sten Kilvant"), heading(1, TITLE), page.getByText(INTRO, { exact: true }), password(), cancel(), button("Koppla")].map((one) => one.element());
    for (const [index, one] of order.slice(1).entries()) {
      expect(order[index]?.compareDocumentPosition(one)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    await expect.element(heading(1, TITLE)).toHaveFocus();
    expect(document.title).toBe("Koppla Google-kontot | Hantera NortFox ID");
    expect(page.getByRole("navigation").elements()).toEqual([]);
    expect(password().element().getAttribute("autocomplete")).toBe("current-password");
    await expect.element(button("Visa lösenord")).toBeVisible();
    // Tab takes the password, its toggle, "Avbryt" and "Koppla" in turn (X6).
    const stops: (string | null | undefined)[] = [];
    for (let stop = 0; stop < 4; stop += 1) {
      await userEvent.keyboard("{Tab}");
      stops.push(document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
    }
    expect(stops).toEqual(["", "Visa lösenord", "Avbryt", "Koppla"]);
  });

  it("makes no call but getSession and getLoginMethods as it loads, with a company and with none (O6)", async () => {
    for (const session of [SESSION, SESSION_IN_COMPANY]) {
      const { client, linkOidc, getMe } = serverWith(PROVIDERS, session);
      const app = await shows(client({ getOperatorLinks: () => Promise.reject(new Error("The link page has no use for the operator's links.")) }));
      await aWhile();
      expect(linkOidc).not.toHaveBeenCalled();
      expect(getMe).not.toHaveBeenCalled();
      await app.shown.unmount();
    }
  });

  it("is in the person's language (X8)", async () => {
    const english = { ...SESSION, user: { ...SESSION.user, language: "en" as const } };
    await renderAppInHistory(serverWith(PROVIDERS, english).client(), callbackOf());
    await expect.element(heading(1, "Link the Google account")).toBeVisible();
    await expect.element(page.getByText("Enter your password to link your Google account to your NortFox ID.", { exact: true })).toBeVisible();
    expect(document.title).toBe("Link the Google account | Manage NortFox ID");
    await userEvent.fill(page.getByLabelText("Password", { exact: true }), PASSWORD);
    await userEvent.click(button("Link"));
    await expect.element(page.getByRole("status").filter({ hasText: `The Google account ${LABEL} is linked.` })).toBeVisible();
  });

  it("names a provider of the install's own by its name", async () => {
    await shows(serverWith().client(), callbackOf(undefined, "bolaget"));
    await expect.element(heading(1, "Koppla Bolagets inloggning-kontot")).toBeVisible();
  });

  it("shows nothing, and then a skeleton, while the providers are read", async () => {
    const methods = deferred<LoginMethods>();
    await renderAppInHistory(serverWith().client({ getLoginMethods: () => methods.promise }), callbackOf());
    await expect.element(page.getByText("NortFox", { exact: true })).not.toBeInTheDocument();
    await expect.poll(() => document.querySelectorAll("[data-slot=page-loading] [data-slot=loading]").length).toBe(1);
    expect(page.getByRole("heading").elements()).toEqual([]);
    methods.resolve(PROVIDERS);
    await expect.element(heading(1, TITLE)).toHaveFocus();
    expect(document.querySelectorAll("[data-slot=page-loading]")).toHaveLength(0);
  });

  it.each([
    [599, "column", 0],
    [600, "row", 1],
  ])("has a card, and its buttons side by side, from 600 px alone: at %i px (X5)", async (width, direction, border) => {
    await page.viewport(width, 800);
    await shows(serverWith().client());
    const box = document.querySelector("#content > div");
    expect(getComputedStyle(box ?? document.body).borderTopWidth).toBe(`${String(border)}px`);
    expect(getComputedStyle(button("Koppla").element().parentElement ?? document.body).flexDirection).toBe(direction);
    const [first, second] = [cancel(), button("Koppla")].map((one) => one.element().getBoundingClientRect());
    expect((second?.top ?? 0) >= (first?.bottom ?? 0)).toBe(direction === "column");
    expect(first?.height).toBeGreaterThanOrEqual(40);
  });

  it.each([
    [320, 16],
    [360, 16],
    [320, 32],
    [1280, 32],
  ])("scrolls nothing sideways at %i px with a font of %i px, also with a refusal (X5)", async (width, font) => {
    await page.viewport(width, 800);
    await setDefaultFontSize(font);
    const { client, linkOidc } = serverWith({ ...PROVIDERS, oidcProviders: [{ id: "google", name: "EttMycketLångtNamnPåEnLeverantörSomIngenRadHarPlatsFör", kind: "google" }] });
    linkOidc.mockRejectedValueOnce(wrong()).mockRejectedValueOnce(refusal(422, "oidc-provider-linked", DETAIL));
    const fits = () => document.documentElement.scrollWidth <= window.innerWidth;
    await shows(client());
    expect(fits()).toBe(true);
    await sends();
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(fits()).toBe(true);
    await sends();
    await expect.element(button("Börja om")).toBeVisible();
    expect(fits()).toBe(true);
  });
});

describe("Koppla on the link page", () => {
  it.each([
    ["with iss when it came", { code: CODE, state: STATE, iss: ISS }],
    ["and with no iss when none came", { code: CODE, state: STATE }],
  ])("sends the code and the state with the password, %s, and Kopplade konton shows the row linked with its label and the notice (L1)", async (_what, values) => {
    const before = history.length;
    const { client, linkOidc, getMe } = serverWith();
    const app = await shows(client(), callbackOf({ ...values, scope: "openid" }));
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc.mock.calls.map(([body]) => body)).toEqual([{ provider: "google", ...values, verification: { password: PASSWORD } }]);
    expect(linkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/u)]);
    expect(rowOf("Google")).toEqual(IS_LINKED);
    expect(app.address()).toBe("/me/security");
    expect(history.length).toBe(before);
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(allStatuses()).toBe(LINKED);
    await expect.element(button("Koppla bort Google")).toHaveFocus();
    expect(inWindow(button("Koppla bort Google").element(), RING)).toBe(true);
    expect(inWindow(said(LINKED).element())).toBe(true);
  });

  it("shows the label isolated in the notice, as in the row", async () => {
    const server = serverWith();
    const label = "\u{202E}elin\u{202C} sten";
    server.linkOidc.mockImplementationOnce(() => {
      server.becomes({ ...server.me(), oidcLinks: [linkOf("google", label)] });
      return Promise.resolve();
    });
    await shows(server.client());
    await sends();
    await expect.element(said("är kopplat.")).toBeVisible();
    expect(said("är kopplat.").element().querySelector("bdi")?.textContent).toBe(label);
  });

  it("asks for the password in a session from a BankID login too, with no word of BankID (V1)", async () => {
    const { client, linkOidc } = serverWith(PROVIDERS, { ...SESSION, method: "bankid" });
    await shows(client());
    expect(page.getByRole("main").element().textContent).not.toContain("BankID");
    await expect.element(password()).not.toHaveAccessibleDescription();
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc.mock.calls.map(([{ verification }]) => verification)).toEqual([{ password: PASSWORD }]);
  });

  it("sends nothing with an empty password, says so on Lösenord and gives it the focus (L2)", async () => {
    const { client, linkOidc } = serverWith();
    await shows(client());
    await userEvent.click(button("Koppla"));
    await expect.element(password()).toHaveAccessibleDescription("Ange ditt lösenord.");
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(linkOidc).not.toHaveBeenCalled();
  });

  it("shows a wrong password on Lösenord, and the right one then sends the same code and state with the same key (L2, V1)", async () => {
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(wrong());
    const app = await shows(client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    await sends("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await expect.element(password()).toHaveFocus();
    expect(document.body.textContent).not.toContain(DETAIL);
    expect(page.getByRole("alert").elements().filter((one) => one.closest("[data-slot=field]") === null)).toEqual([]);
    expect(app.address()).toBe(PATH);
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc.mock.calls.map(([body]) => body)).toEqual(["another-made-up-password", PASSWORD].map((typed) => ({ provider: "google", code: CODE, state: STATE, iss: ISS, verification: { password: typed } })));
    expect(new Set(linkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
  });

  it.each(REFUSED)("a link refused with %s shows its own text, which names no provider, and Börja om leads to Kopplade konton (L2)", async (code, text) => {
    const before = history.length;
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(refusal(422, code, DETAIL));
    const app = await shows(client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    await sends();
    await expect.element(alert(text)).toBeVisible();
    await expect.element(alert(text)).toHaveFocus();
    expect(text).not.toMatch(/google/iu);
    await expect.element(heading(1, TITLE)).toBeVisible();
    expect(document.body.textContent).not.toContain(DETAIL);
    expect(page.getByLabelText("Lösenord", { exact: true }).elements()).toEqual([]);
    expect(page.getByText(INTRO).elements()).toEqual([]);
    expect(button("Koppla").elements()).toEqual([]);
    // Its values can link nothing any more, and neither can the password.
    await expect.poll(() => VALUES.map(heldByReact)).toEqual([[], [], [], []]);
    await userEvent.click(button("Börja om"));
    await expect.element(heading(3, LINKS)).toHaveFocus();
    expect(inWindow(heading(3, LINKS).element())).toBe(true);
    expect(app.address()).toBe("/me/security");
    expect(history.length).toBe(before);
    expect(rowOf("Google")).toEqual(NOT_LINKED);
    expect(allStatuses()).toBe("");
    expect(linkOidc).toHaveBeenCalledTimes(1);
  });

  it("a refusal that the page has no text of its own for gets the fixed text, never the server's", async () => {
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(refusal(400, "validation-failed", DETAIL, { errors: [{ pointer: "/code", code: "too-long", detail: DETAIL }] }));
    await shows(client());
    await sends();
    await expect.element(alert(FAILED)).toHaveFocus();
    expect(document.body.textContent).not.toContain(DETAIL);
    await expect.element(button("Börja om")).toBeVisible();
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ])("a %i shows its text over the form with no countdown, and the same values then work with the same key (V1)", async (status, code, text) => {
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(refusal(status, code, DETAIL, {}, 40));
    await shows(client());
    await sends();
    await expect.element(alert(text)).toBeVisible();
    expect(page.getByRole("main").element().textContent).not.toMatch(/40/u);
    await expect.element(password()).toHaveValue(PASSWORD);
    await userEvent.click(button("Koppla"));
    await expect.element(said(LINKED)).toBeVisible();
    expect(new Set(linkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
    expect(new Set(linkOidc.mock.calls.map(([{ code: sent }]) => sent))).toEqual(new Set([CODE]));
  });

  it("a 401 shows the login page, with no link page left in the address, and keeps no code (L2)", async () => {
    const { client, linkOidc, getSession } = serverWith();
    linkOidc.mockImplementationOnce(() => {
      getSession.mockRejectedValue(SIGNED_OUT());
      return Promise.reject(SIGNED_OUT());
    });
    const app = await shows(client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    await sends();
    await expect.element(button("Logga in")).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(location.href).not.toContain("oidc");
    for (const value of VALUES) {
      await expectNowhere(value);
      expect(html()).not.toContain(value);
    }
    await expect.poll(() => VALUES.map(heldByReact)).toEqual([[], [], [], []]);
  });

  it("says that it waits while the server works on an earlier try, and goes on with the same key", async () => {
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(refusal(409, "idempotency-key-in-use", DETAIL));
    await shows(client());
    await sends();
    await expect.element(notice(WAITS)).toBeVisible();
    await expect.element(said(LINKED), { timeout: 5000 }).toBeVisible();
    expect(new Set(linkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
  });

  it("is unavailable with its reason while the browser is offline, with the page's bar, and Avbryt still works (X3)", async () => {
    const { client, linkOidc } = serverWith();
    await shows(client());
    await userEvent.fill(password(), PASSWORD);
    goOffline();
    await expect.element(page.getByText("Du är offline. Att ändra dina uppgifter kräver anslutning.", { exact: true })).toBeVisible();
    await expect.element(button("Koppla")).toHaveAttribute("aria-disabled", "true");
    await expect.element(button("Koppla")).toHaveAccessibleDescription(OFFLINE);
    await userEvent.click(password());
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(linkOidc).not.toHaveBeenCalled();
    goOnline();
    await userEvent.click(button("Koppla"));
    await expect.element(said(LINKED)).toBeVisible();
  });

  it("a double press on it links once, and presses nothing of Säkerhet", async () => {
    const { client, linkOidc, unlinkOidc, startOidcLink } = serverWith();
    await shows(client());
    await userEvent.fill(password(), PASSWORD);
    await doubleClickAt(placeIn(button("Koppla").element()));
    await expect.element(said(LINKED)).toBeVisible();
    await aWhile();
    expect(linkOidc).toHaveBeenCalledTimes(1);
    expect(unlinkOidc).not.toHaveBeenCalled();
    expect(startOidcLink).not.toHaveBeenCalled();
    await expect.element(button("Koppla bort Google")).toHaveFocus();
    expect(page.getByRole("dialog").elements()).toEqual([]);
  });

  it("the second half of an Enter pressed twice in Lösenord opens no dialog on the row's button, and leaves the text", async () => {
    await shows(serverWith().client());
    await sends();
    await expect.element(button("Koppla bort Google")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(said(LINKED).elements()).toHaveLength(1);
  });
});

describe("a visit that can link nothing", () => {
  const BAD_STATE = "nff_made-up-and-too-short";
  it.each([
    ["an error of the provider's", callbackOf({ error: "made-up-error", error_description: "Made-up-description", state: STATE }), ["made-up-error", "Made-up-description", STATE]],
    ["no value, as after a reload", PATH, []],
    ["a malformed state", callbackOf({ code: CODE, state: BAD_STATE }), [CODE, BAD_STATE]],
    ["no code", callbackOf({ state: STATE }), [STATE]],
  ])("shows the fixed text, no value of its address and no password field, and calls no linkOidc: %s (L3)", async (_what, address, values) => {
    const { client, linkOidc } = serverWith();
    const app = await renderAppInHistory(client(), address);
    await expect.element(alert(FAILED)).toBeVisible();
    await expect.element(heading(1, TITLE)).toHaveFocus();
    await expect.element(page.getByText("Inloggad som Elin Sten Kilvant")).toBeVisible();
    expect(page.getByLabelText("Lösenord", { exact: true }).elements()).toEqual([]);
    expect(app.address()).toBe(PATH);
    for (const value of values) {
      expect(html()).not.toContain(value);
      expect(document.title).not.toContain(value);
      await expectNowhere(value);
      expect(heldByReact(value)).toEqual([]);
    }
    await userEvent.click(button("Börja om"));
    await expect.element(heading(3, LINKS)).toHaveFocus();
    expect(app.address()).toBe("/me/security");
    expect(linkOidc).not.toHaveBeenCalled();
  });

  it.each(["made-up-provider", "GOOGLE", "%67oogle"])("so does a provider that the install does not list, %s, which the page does not name: its heading is that of the card (L3)", async (provider) => {
    const { client, linkOidc } = serverWith();
    await renderAppInHistory(client(), callbackOf({ code: CODE, state: STATE }, provider));
    await expect.element(alert(FAILED)).toBeVisible();
    await expect.element(heading(1, LINKS)).toHaveFocus();
    expect(document.title).toBe("Kopplade konton | Hantera NortFox ID");
    expect(document.body.textContent).not.toContain(provider);
    expect(page.getByLabelText("Lösenord", { exact: true }).elements()).toEqual([]);
    await expect.poll(() => [CODE, STATE].map(heldByReact)).toEqual([[], []]);
    expect(linkOidc).not.toHaveBeenCalled();
  });

  it("gives Kopplade konton no focus once the person has moved it while Säkerhet was read", async () => {
    const server = serverWith();
    const me = deferred<ReturnType<typeof server.me>>();
    await renderAppInHistory(server.client({ getMe: () => me.promise }), PATH);
    await userEvent.click(button("Börja om"));
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    const link = page.getByRole("link", { name: "Om NortFox ID", exact: true });
    (link.element() as HTMLElement).focus();
    me.resolve(server.me());
    await expect.element(card(LINKS)).toBeVisible();
    await aWhile();
    await expect.element(link).toHaveFocus();
  });

  it("gives the focus to the section's heading while Säkerhet has no card for it, and moves it at no later visit", async () => {
    const methods = { ...PROVIDERS, oidcProviders: [] };
    await renderAppInHistory(serverWith(methods).client(), PATH);
    await userEvent.click(button("Börja om"));
    await expect.element(card("Byt lösenord")).toBeVisible();
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    expect(card(LINKS).elements()).toEqual([]);
    await toSection("Om NortFox ID");
    await toSection("Säkerhet");
    await expect.element(card("Byt lösenord")).toBeVisible();
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
  });
});

describe("the list of providers that cannot be read", () => {
  it("shows the server-failed look with its Försök igen, and the values still work once it has come", async () => {
    const { client, linkOidc } = serverWith();
    const getLoginMethods = vi.fn<Operations["getLoginMethods"]>(() => Promise.resolve(PROVIDERS)).mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await renderAppInHistory(client({ getLoginMethods }), callbackOf());
    await expect.element(alert("Servern svarade inte som väntat. Sidan kunde inte visas.")).toBeVisible();
    await expect.element(heading(1, LINKS)).toHaveFocus();
    expect(page.getByLabelText("Lösenord", { exact: true }).elements()).toEqual([]);
    expect(document.body.textContent).not.toContain(DETAIL);
    await userEvent.click(button("Försök igen"));
    await expect.element(heading(1, TITLE)).toHaveFocus();
    expect(document.title).toBe("Koppla Google-kontot | Hantera NortFox ID");
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc).toHaveBeenCalledTimes(1);
  });

  it("offers Avbryt too, which leads back to Säkerhet and drops the values", async () => {
    const { client, linkOidc } = serverWith();
    const app = await renderAppInHistory(client({ getLoginMethods: () => Promise.reject(refusal(429, "too-many-attempts", DETAIL)) }), callbackOf());
    await expect.element(heading(1, LINKS)).toHaveFocus();
    await userEvent.click(cancel());
    await expect.element(card("Byt lösenord")).toBeVisible();
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    expect(app.address()).toBe("/me/security");
    await expect.poll(() => [CODE, STATE].map(heldByReact)).toEqual([[], []]);
    expect(linkOidc).not.toHaveBeenCalled();
  });

  it("shows the fixed text, and nothing to try again, when the address can link nothing", async () => {
    await renderAppInHistory(serverWith().client({ getLoginMethods: () => Promise.reject(refusal(500, "internal-error", DETAIL)) }), PATH);
    await expect.element(alert(FAILED)).toBeVisible();
    await expect.element(heading(1, LINKS)).toBeVisible();
    expect(button("Försök igen").elements()).toEqual([]);
  });

  it("waits for the connection while the browser is offline, and shows the form then (X3)", async () => {
    const getLoginMethods = vi.fn<Operations["getLoginMethods"]>(() => Promise.resolve(PROVIDERS));
    // The connection goes with the first read's answer.
    getLoginMethods.mockImplementationOnce(async () => {
      await aWhile();
      goOffline();
      throw dropped();
    });
    const { client, linkOidc } = serverWith();
    await renderAppInHistory(client({ getLoginMethods }), callbackOf());
    await expect.element(page.getByText(OFFLINE, { exact: true })).toBeVisible();
    expect(page.getByRole("heading").elements()).toEqual([]);
    goOnline();
    await expect.element(heading(1, TITLE)).toHaveFocus();
    await sends();
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc).toHaveBeenCalledTimes(1);
  });

  it("holds the values no longer once the browser leaves the page", async () => {
    const { client } = serverWith();
    const getLoginMethods = vi.fn<Operations["getLoginMethods"]>(() => Promise.resolve(PROVIDERS)).mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await renderAppInHistory(client({ getLoginMethods }), callbackOf());
    await expect.element(button("Försök igen")).toBeVisible();
    leaves();
    expect([CODE, STATE].map(heldByReact)).toEqual([[], []]);
    await expect.element(alert(FAILED)).toBeVisible();
  });
});

describe("a link that got no answer", () => {
  it("says that it is not certain, and Försök igen settles it with the same key and the same values", async () => {
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(dropped());
    await shows(client());
    await sends();
    await expect.element(alert(`Servern svarade inte som väntat. ${UNSURE}`)).toBeVisible();
    await userEvent.click(button("Försök igen"));
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc.mock.calls.map(([{ code, state }]) => [code, state])).toEqual([
      [CODE, STATE],
      [CODE, STATE],
    ]);
    expect(new Set(linkOidc.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(1);
  });

  it("keeps saying so while Försök igen runs", async () => {
    const { refuses, keys } = await runs();
    refuses(dropped());
    await expect.element(alert(UNSURE)).toBeVisible();
    await userEvent.click(button("Försök igen"));
    await expect.poll(() => keys).toHaveLength(2);
    await aWhile();
    await expect.element(alert(UNSURE)).toBeVisible();
  });

  it("says so with no look of a failure when the connection went with the answer (X3)", async () => {
    const { client, linkOidc } = serverWith();
    linkOidc.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    });
    await shows(client());
    await sends();
    await expect.element(notice(UNSURE)).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  /** The answer of the link is lost, and so are those of getMe until `tells`. */
  async function losesAnswer(links: boolean) {
    const server = serverWith();
    const reads: (() => void)[] = [];
    server.linkOidc.mockImplementationOnce(() => {
      if (links) {
        server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
      }
      return Promise.reject(dropped());
    });
    const before = server.me();
    let known = false;
    const app = await shows(
      server.client({
        ...BESIDE_THE_PROFILE,
        getMe: () => (known ? Promise.resolve(server.me()) : reads.length === 0 ? (reads.push(() => undefined), Promise.resolve(before)) : new Promise((resolve) => reads.push(() => { resolve(server.me()); }))),
      }),
    );
    await sends();
    await expect.element(alert(UNSURE)).toBeVisible();
    return {
      ...app,
      server,
      tells: () => {
        known = true;
        for (const read of reads.splice(0)) {
          read();
        }
      },
    };
  }

  it("and that the person gives up on says so in Kopplade konton, whose heading has the focus, and that it is linked as soon as getMe tells", async () => {
    const { tells } = await losesAnswer(true);
    await userEvent.click(cancel());
    await expect.element(said(UNSURE)).toBeVisible();
    expect(rowOf("Google")).toEqual(NOT_LINKED);
    await expect.element(heading(3, LINKS)).toHaveFocus();
    const seen = watchesRow("Google");
    tells();
    await expect.element(said(LINKED)).toBeVisible();
    expect(allStatuses()).toBe(LINKED);
    expect(rowOf("Google")).toEqual(IS_LINKED);
    await expect.element(heading(3, LINKS)).toHaveFocus();
    // The row and the text change as one.
    expect(seen).toEqual([
      [NOT_LINKED[0], UNSURE],
      [IS_LINKED[0], LINKED],
    ]);
  });

  it("and that the server had made is never said to be uncertain beside a row that says that it is linked", async () => {
    const server = serverWith();
    server.linkOidc.mockImplementationOnce(() => {
      server.becomes({ ...server.me(), oidcLinks: [linkOf("google", LABEL)] });
      return Promise.reject(dropped());
    });
    await shows(server.client());
    await sends();
    await expect.element(alert(UNSURE)).toBeVisible();
    const seen = watchesRow("Google");
    await userEvent.click(cancel());
    await expect.element(said(LINKED)).toBeVisible();
    await aWhile();
    expect(seen.filter(([row, text]) => row === IS_LINKED[0] && text !== "")).toEqual([[IS_LINKED[0], LINKED]]);
  });

  it("and that the server did not make stays uncertain there, until the person starts again", async () => {
    const { tells } = await losesAnswer(false);
    await userEvent.click(cancel());
    tells();
    await expect.element(said(UNSURE)).toBeVisible();
    await aWhile();
    expect(allStatuses()).toBe(UNSURE);
  });
});

describe("Avbryt on the link page", () => {
  it("leads back to Säkerhet, sends nothing, and drops the values, with the focus on the section's heading", async () => {
    const before = history.length;
    const { client, linkOidc } = serverWith();
    const app = await shows(client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await expect.element(heading(2, "Säkerhet")).toHaveFocus();
    expect(app.address()).toBe("/me/security");
    expect(history.length).toBe(before);
    expect(rowOf("Google")).toEqual(NOT_LINKED);
    expect(allStatuses()).toBe("");
    expect(linkOidc).not.toHaveBeenCalled();
    await expect.poll(() => VALUES.map(heldByReact)).toEqual([[], [], [], []]);
    expect(document.title).toBe("Säkerhet | Hantera NortFox ID");
  });

  it("while the link runs lets Kopplade konton say it once it is made, and moves no focus", async () => {
    const { answers } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await userEvent.click(field("Nuvarande lösenord"));
    expect(allStatuses()).toBe("");
    answers();
    await expect.element(said(LINKED)).toBeVisible();
    expect(rowOf("Google")).toEqual(IS_LINKED);
    await expect.element(field("Nuvarande lösenord")).toHaveFocus();
  });

  it.each([
    { width: 320, height: 640 },
    { width: 1280, height: 800 },
  ])("while the link may be made leads to the heading Kopplade konton, so what became of it stands in the window: $width x $height", async ({ width, height }) => {
    await page.viewport(width, height);
    const { answers } = await runs();
    await userEvent.click(cancel());
    await expect.element(heading(3, LINKS)).toHaveFocus();
    answers();
    await expect.element(said(LINKED)).toBeVisible();
    expect(inWindow(said(LINKED).element())).toBe(true);
    expect(inWindow(heading(3, LINKS).element())).toBe(true);
  });

  it.each([
    { width: 320, height: 640 },
    { width: 1280, height: 800 },
  ])("after a try with no answer leads there too, and the text that it is not certain stands in the window: $width x $height", async ({ width, height }) => {
    await page.viewport(width, height);
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(dropped());
    await shows(client());
    await sends();
    await expect.element(alert(UNSURE)).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(heading(3, LINKS)).toHaveFocus();
    await expect.element(said(UNSURE)).toBeVisible();
    expect(inWindow(said(UNSURE).element())).toBe(true);
    expect(inWindow(heading(3, LINKS).element())).toBe(true);
  });

  it("while the link runs is said as the row says so, and not before", async () => {
    const { answers } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    const seen = watchesRow("Google");
    answers();
    await expect.element(said(LINKED)).toBeVisible();
    expect(seen.filter(([, text]) => text !== "")).toEqual([[IS_LINKED[0], LINKED]]);
  });

  it("while the link runs waits for getMe's answer with the label, also when the session reads getMe once more in between", async () => {
    const server = serverWith();
    const reads: (() => void)[] = [];
    let slow = false;
    const { answers } = await runs(server, { getMe: () => (slow ? new Promise((resolve) => reads.push(() => { resolve(server.me()); })) : Promise.resolve(server.me())) });
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    slow = true;
    answers();
    await expect.poll(() => reads.length).toBe(2);
    await aWhile();
    expect(allStatuses()).toBe("");
    reads[1]?.();
    await expect.element(said(LINKED)).toBeVisible();
  });

  it("while the link runs lets another section say it, with no label", async () => {
    const { answers } = await runs();
    await userEvent.click(cancel());
    await toSection("Om NortFox ID");
    await expect.element(heading(2, "Om NortFox ID")).toHaveFocus();
    answers();
    await expect.element(notice(LINKED_ALONE)).toBeVisible();
    expect(document.body.textContent).not.toContain(LABEL);
    await toSection("Säkerhet");
    await expect.poll(() => rowOf("Google")).toEqual(IS_LINKED);
    expect(allStatuses()).toBe("");
  });

  it("while the link runs lets the next visit to Säkerhet say it, once the person had left Hantera NortFox ID, until another tab unlinks the account", async () => {
    const { answers, server } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await leavesProfile();
    answers();
    await aWhile();
    await comesBack();
    await expect.element(said(LINKED_ALONE)).toBeVisible();
    expect(rowOf("Google")).toEqual(IS_LINKED);
    server.becomes({ ...server.me(), oidcLinks: [] });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    expect(allStatuses()).toBe("");
  });

  it("while the link runs says nothing at the next visit of a link that another tab has taken away by then", async () => {
    const { answers, server } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await leavesProfile();
    answers();
    await aWhile();
    server.becomes({ ...server.me(), oidcLinks: [] });
    await comesBack();
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    await aWhile();
    expect(allStatuses()).toBe("");
  });

  it("while the link runs says nothing of one that another tab takes away before getMe is read again", async () => {
    const { answers, server } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    const reads = server.getMe.mock.calls.length;
    answers();
    server.becomes({ ...server.me(), oidcLinks: [] });
    await expect.poll(() => server.getMe.mock.calls.length).toBeGreaterThan(reads);
    await aWhile();
    expect(rowOf("Google")).toEqual(NOT_LINKED);
    expect(allStatuses()).toBe("");
  });

  it("while the link runs lets the visit that the browser's Back leads to say it as the row says so, and not beside what the page had read before", async () => {
    const server = serverWith();
    const reads: (() => void)[] = [];
    let slow = false;
    const { answers } = await runs(server, { getMe: () => (slow ? new Promise((resolve) => reads.push(() => { resolve(server.me()); })) : Promise.resolve(server.me())) });
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    await leavesProfile();
    slow = true;
    answers();
    await aWhile();
    history.back();
    await expect.element(card(LINKS)).toBeVisible();
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    const seen = watchesRow("Google");
    await expect.poll(() => reads.length).toBeGreaterThan(0);
    await aWhile();
    expect(allStatuses()).toBe("");
    for (const read of reads) {
      read();
    }
    await expect.element(said(LINKED_ALONE)).toBeVisible();
    expect(seen.filter(([, text]) => text !== "")).toEqual([[IS_LINKED[0], LINKED_ALONE]]);
  });

  it("while the link runs says nothing of one that is then refused: the person gave up on it", async () => {
    const { refuses } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    refuses(refusal(422, "oidc-link-failed", DETAIL));
    await aWhile();
    expect(allStatuses()).toBe("");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("while the link runs lets Kopplade konton say that it is not certain, once it got no answer, and a person who has left hears nothing", async () => {
    const { refuses } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    refuses(dropped());
    await expect.element(said(UNSURE)).toBeVisible();
    await leavesProfile();
    await comesBack();
    await expect.element(card(LINKS)).toBeVisible();
    expect(allStatuses()).toBe("");
  });

  it("and then out of Hantera NortFox ID, while a link runs that gets no answer, says nothing at the next visit", async () => {
    const { refuses } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await leavesProfile();
    refuses(dropped());
    await aWhile();
    await comesBack();
    await expect.element(card(LINKS)).toBeVisible();
    expect(allStatuses()).toBe("");
  });
});

describe("getMe that fails after the link", () => {
  it("leaves Säkerhet with its failure and the page's notice with no label, and the row shows once Försök igen has worked", async () => {
    const server = serverWith();
    const getMe = vi.fn<Operations["getMe"]>(() => Promise.resolve(server.me())).mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await shows(server.client({ getMe }));
    await sends();
    await expect.element(notice(LINKED_ALONE)).toBeVisible();
    await expect.element(alert("Servern svarade inte som väntat. Avsnittet kunde inte visas.")).toBeVisible();
    await userEvent.click(button("Försök igen"));
    await expect.poll(() => rowOf("Google")).toEqual(IS_LINKED);
    expect(allStatuses()).toBe(LINKED_ALONE);
  });

  it("lets Kopplade konton say it with no label, when it had read the person before the link was made", async () => {
    const server = serverWith();
    let fails = false;
    const { answers } = await runs(server, { getMe: () => (fails ? Promise.reject(refusal(500, "internal-error", DETAIL)) : Promise.resolve(server.me())) });
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    fails = true;
    answers();
    await expect.element(said(LINKED_ALONE)).toBeVisible();
    expect(allStatuses()).toBe(LINKED_ALONE);
  });

  it("lets Kopplade konton say it with no label while the browser is offline, and no longer once getMe tells that another tab has unlinked it", async () => {
    const { answers, server } = await runs();
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    await expect.poll(() => rowOf("Google")).toEqual(NOT_LINKED);
    goOffline();
    answers();
    await expect.element(said(LINKED_ALONE)).toBeVisible();
    expect(rowOf("Google")).toEqual(NOT_LINKED);
    server.becomes({ ...server.me(), oidcLinks: [] });
    const reads = server.getMe.mock.calls.length;
    goOnline();
    await expect.poll(() => server.getMe.mock.calls.length).toBeGreaterThan(reads);
    await aWhile();
    expect(rowOf("Google")).toEqual(NOT_LINKED);
    expect(allStatuses()).toBe("");
  });

  it("lets the section that the person goes to meanwhile say it", async () => {
    const server = serverWith();
    const second = deferred<ReturnType<typeof server.me>>();
    const getMe = vi.fn<Operations["getMe"]>(() => second.promise).mockImplementationOnce(() => Promise.resolve(server.me()));
    const { answers } = await runs(server, { getMe });
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    answers();
    await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(1);
    await toSection("Om NortFox ID");
    await expect.element(heading(2, "Om NortFox ID")).toHaveFocus();
    second.resolve(server.me());
    await expect.element(notice(LINKED_ALONE)).toBeVisible();
    expect(document.body.textContent).not.toContain(LABEL);
  });

  it("is said once alone, by the card, when another tab has chosen a company whose cache then fails to read the person", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const server = serverWith(PROVIDERS, SESSION_IN_COMPANY);
    let fails = false;
    const { answers } = await runs(server, {
      getSession: () => Promise.resolve(session),
      getMe: () => (fails ? Promise.reject(refusal(500, "internal-error", DETAIL)) : Promise.resolve(server.me())),
    });
    await userEvent.click(cancel());
    await expect.element(card(LINKS)).toBeVisible();
    fails = true;
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.element(alert("Det som visas kan vara gammalt.")).toBeVisible();
    answers();
    await expect.element(said(LINKED_ALONE)).toBeVisible();
    await aWhile();
    expect(allStatuses()).toBe(LINKED_ALONE);
  });
});

describe("the link page that the browser leaves", () => {
  it("holds neither the values nor the password from then on, and shows the fixed text to a person who comes back (O1)", async () => {
    await shows(serverWith().client(), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    await userEvent.fill(password(), PASSWORD);
    leaves();
    expect(VALUES.map(heldByReact)).toEqual([[], [], [], []]);
    expect(html()).not.toContain(PASSWORD);
    await expect.element(alert(FAILED)).toBeVisible();
    await expect.element(alert(FAILED)).toHaveFocus();
    expect(page.getByLabelText("Lösenord", { exact: true }).elements()).toEqual([]);
  });

  it("while its link runs says that it is not certain, and Kopplade konton shows what became of it", async () => {
    const { answers } = await runs();
    leaves();
    expect([CODE, STATE].map(heldByReact)).toEqual([[], []]);
    await expect.element(alert(UNSURE)).toBeVisible();
    expect(alert(FAILED).elements()).toEqual([]);
    answers();
    await aWhile();
    await userEvent.click(button("Börja om"));
    await expect.element(said(LINKED)).toBeVisible();
    expect(rowOf("Google")).toEqual(IS_LINKED);
  });

  it("after a refusal keeps that refusal's text", async () => {
    const { refuses } = await runs();
    refuses(refusal(422, "oidc-account-taken", DETAIL));
    await expect.element(alert(REFUSED[1][1])).toBeVisible();
    leaves();
    await expect.element(alert(REFUSED[1][1])).toBeVisible();
  });

  it("sends nothing more of a link that waited for an earlier try", async () => {
    const { refuses, keys } = await runs();
    refuses(refusal(409, "idempotency-key-in-use", DETAIL));
    await expect.element(notice(WAITS)).toBeVisible();
    leaves();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(keys).toHaveLength(1);
    await expect.element(alert(UNSURE)).toBeVisible();
  });
});

describe("the session that changes under the link page", () => {
  it("stays as it stands, with the password typed, when another tab chooses a company", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const { client, linkOidc } = serverWith(PROVIDERS, SESSION_IN_COMPANY);
    await shows(client({ getSession: () => Promise.resolve(session) }));
    await userEvent.fill(password(), PASSWORD);
    session = SESSION_IN_B;
    anotherTabTells("company");
    await aWhile();
    await expect.element(password()).toHaveValue(PASSWORD);
    await userEvent.click(button("Koppla"));
    await expect.element(said(LINKED)).toBeVisible();
    expect(linkOidc).toHaveBeenCalledTimes(1);
  });

  it("gives another person who signs in in another tab the fixed text, and nothing of the values", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const { client, linkOidc } = serverWith(PROVIDERS, SESSION_IN_COMPANY);
    await shows(client({ getSession: () => Promise.resolve(session) }), callbackOf({ code: CODE, state: STATE, iss: ISS }));
    await userEvent.fill(password(), PASSWORD);
    session = ANOTHER_IN_COMPANY;
    anotherTabTells("signed-in");
    await expect.element(page.getByText("Inloggad som Måns Ek Fjällsta")).toBeVisible();
    await expect.element(alert(FAILED)).toBeVisible();
    await expect.poll(() => VALUES.map(heldByReact)).toEqual([[], [], [], []]);
    expect(linkOidc).not.toHaveBeenCalled();
  });

  it("Logga ut från NortFox shows the login page, and drops the values", async () => {
    const { client, getSession } = serverWith();
    await shows(
      client({
        logout: () => {
          getSession.mockRejectedValue(SIGNED_OUT());
          return Promise.resolve();
        },
      }),
      callbackOf({ code: CODE, state: STATE, iss: ISS }),
    );
    await userEvent.click(button("Logga ut från NortFox"));
    await expect.element(button("Logga in")).toBeVisible();
    await expect.poll(() => VALUES.map(heldByReact)).toEqual([[], [], [], []]);
  });

  it("a file of the app that fails reloads the page only once it holds the values no longer: a reload would lose them", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const { client, linkOidc } = serverWith();
    linkOidc.mockRejectedValueOnce(refusal(422, "oidc-link-failed", DETAIL));
    await shows(client());
    const again = vi.fn();
    expect(reloadsForLook(again)).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(again).not.toHaveBeenCalled();
    await sends();
    await expect.element(button("Börja om")).toBeVisible();
    await expect.poll(() => again.mock.calls.length).toBe(1);
    forgetReload();
  });
});
