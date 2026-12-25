// SPDX-License-Identifier: AGPL-3.0-only

// How a choice in the theme switcher is saved (issue #13, I4's screen half;
// plan 2.10; D33; docs/design/theming.md, Saving): it applies to the page
// at once, with no navigation, and is saved once, 400 ms after the last
// one, with every value and a new idempotency key. Only what the person
// changed is this window's: the rest of the values are the newest that it
// has read, and a read that runs as the 400 ms end is waited for, so a
// change saves nothing old over another window's save, also in the frame of
// another company. The status line of the panel's header, and of the page,
// says Sparar., Sparat., or that it could not save, and then the next change
// tries again. A value that the server
// refuses shows its error on its own control. "Återställ" shows the default
// at once and takes the person's own values away, after a save that runs
// and in place of a change that waits. The wait itself, the queue and the
// moves to other companies are frame/shortcuts.browser.test.tsx's.

import type { AppearanceValues, MyAppearance, Session } from "@nortfox/client";
import { APPEARANCE_SETTINGS, DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { ANOTHER_IN_COMPANY, COMPANY_B, SESSION_IN_B, SESSION_IN_COMPANY, deferred, meIn, refusal } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, option, panel, setting } from "../../test/switcher.ts";
import { SAVE_AFTER_MS } from "../app/appearance-changes.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const FAILED = "Kunde inte spara. Ändringen gäller i den här webbläsaren tills den sparas.";

const root = () => document.documentElement;
const isDark = () => root().classList.contains("dark");
/** The address of "Mitt utseende". */
const PAGE = "/settings/appearance";
const token = (name: string) => root().style.getPropertyValue(name);
/** The status line of the save, in the panel or on the page. */
const status = () => page.getByRole("status").filter({ hasText: /^(Sparar\.|Sparat\.|Kunde inte spara\..*)$/u });
const resetButton = () => page.getByRole("button", { name: "Återställ" });

/** A choice of each setting of the switcher, and what it saves. */
const CHOICES: readonly (readonly [name: string, choice: string, changed: Partial<AppearanceValues>])[] = [
  ["Läge", "System", { mode: "system" }],
  ["Stil", "Vega", { style: "vega" }],
  // The base colour's own grey, which the theme colour and the chart colours are, moves with it (theming.md).
  ["Basfärg", "Sten", { base: "stone", accent: "stone", chart: "stone" }],
  ["Temafärg", "Himmelsblå", { accent: "sky" }],
  ["Diagramfärger", "Ros", { chart: "rose" }],
  ["Hörn", "Små", { radius: "small" }],
  ["Tabeller Täthet", "Standard", { density: "standard" }],
  ["Tabeller Radfärg", "Alla", { rowTint: "all" }],
  ["Meny Färg", "Inverterad", { menu: "inverted" }],
  ["Meny Accent", "Tydlig", { menuAccent: "bold" }],
  ["Typsnitt Brödtext", "Lora", { body: "lora" }],
  ["Typsnitt Rubriker", "Geist", { heading: "geist" }],
  ["Talformat", "-1,234.50", { numberFormat: "comma-point" }],
];

// The first page of the file loads the app's files and the style's, which Tailwind compiles then, and draws every
// control for the first time. On a busy machine that alone takes longer than a test may, so no test pays for it.
beforeAll(async () => {
  const { shown } = await renderApp(appearanceServer().client, PAGE);
  await vi.waitFor(
    () => {
      expect(setting("Läge").elements()).toHaveLength(1);
      expect([...root().classList]).toContain("style-nova");
    },
    { timeout: 50_000 },
  );
  await shown.unmount();
}, 60_000);

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** Opens the panel for a person of `server`. */
async function openFor(server: ReturnType<typeof appearanceServer>) {
  const app = await renderApp(server.client, "/");
  await openPanel();
  return app;
}

/** Shows "Mitt utseende" for a person of `server`: the same controls, with no menu to open first, which a busy machine takes seconds for. */
async function pageFor(server: ReturnType<typeof appearanceServer>) {
  const app = await renderApp(server.client, PAGE);
  await expect.element(setting("Läge")).toBeVisible();
  return app;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

/** A server whose reads after the first are the test's to answer: the session's, and the values'. */
function serverWithHeldReads(saved: MyAppearance) {
  const session = deferred<Session>();
  const read = deferred<MyAppearance>();
  const getSession = vi.fn<() => Promise<Session>>(() => session.promise).mockResolvedValueOnce(SESSION_IN_COMPANY);
  const getMyAppearance = vi.fn<() => Promise<MyAppearance>>(() => read.promise).mockResolvedValueOnce(saved);
  const server = appearanceServer(saved, { getSession, getMe: () => (getSession.mock.calls.length === 1 ? Promise.resolve(meIn(SESSION_IN_COMPANY, [])) : session.promise.then((now) => meIn(now, []))), getMyAppearance });
  /** The values of each save that was sent. */
  const sent = () => server.updateMyAppearance.mock.calls.map(([values]) => values);
  return { ...server, session, read, getSession, getMyAppearance, sent };
}

describe("a choice in the theme switcher", () => {
  it("applies at once with no navigation, and is saved once after 400 ms, with every value and a key (I4, D33)", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    const { location } = await pageFor(server);
    const loads = performance.getEntriesByType("navigation").length;
    await option("Läge", "Mörkt").click();
    expect(isDark()).toBe(true);
    await option("Hörn", "Stora").click();
    expect(token("--radius")).toBe("0.875rem");
    const before = token("--primary");
    await option("Temafärg", "Grön").click();
    expect(token("--primary")).not.toBe(before);
    await expect.element(status()).toHaveTextContent("Sparar.");
    // Three changes, each with a wait of 400 ms of its own that the next one ended: nothing is sent yet.
    expect(wait.lengths()).toEqual([SAVE_AFTER_MS, SAVE_AFTER_MS, SAVE_AFTER_MS]);
    expect(SAVE_AFTER_MS).toBe(400);
    expect(wait.waiting()).toBe(1);
    expect(server.updateMyAppearance).not.toHaveBeenCalled();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance).toHaveBeenCalledTimes(1);
    const [values, options] = server.updateMyAppearance.mock.calls[0] ?? [];
    expect(values).toEqual({ ...DEFAULT_APPEARANCE, mode: "dark", radius: "large", accent: "green" });
    expect(options?.idempotencyKey).toMatch(UUID);
    expect(location()).toBe(PAGE);
    expect(performance.getEntriesByType("navigation")).toHaveLength(loads);
  });

  // A test for each setting: a choice changes the look of the whole page, and thirteen of them in one test take a busy
  // machine longer than a test may. The one-key shortcuts, which the switcher does not show, are off from the start.
  it.each(CHOICES)("saves the choice of %s, %s, as its value, and every other value as it was", async (name, choice, changed) => {
    const wait = holdSaveWait();
    const server = appearanceServer(ownAppearance({ singleKeyShortcuts: false }));
    await pageFor(server);
    await option(name, choice).click();
    await expect.element(option(name, choice)).toBeChecked();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.map(([values]) => values)).toEqual([{ ...DEFAULT_APPEARANCE, singleKeyShortcuts: false, ...changed }]);
  });

  it.each<readonly [of: string, saved: Partial<AppearanceValues>, choice: readonly [string, string], others: Partial<AppearanceValues>, both: Partial<AppearanceValues>]>([
    ["Läge", {}, ["Läge", "Mörkt"], { style: "vega", singleKeyShortcuts: false }, { style: "vega", singleKeyShortcuts: false, mode: "dark" }],
    ["Basfärg, with a hue as the theme colour", { accent: "red" }, ["Basfärg", "Sten"], { accent: "blue", chart: "rose" }, { accent: "blue", chart: "stone", base: "stone" }],
  ])("saves the change alone over what another window saved, when a read brings that before the 400 ms end (D33): %s", async (_of, saved, [name, choice], others, both) => {
    const wait = holdSaveWait();
    const server = appearanceServer(ownAppearance(saved));
    await pageFor(server);
    // The other window has saved, and the click that brings this one to the front comes before the reads that its focus starts.
    await server.updateMyAppearance({ ...DEFAULT_APPEARANCE, ...saved, ...others }, { idempotencyKey: "made-up" });
    await option(name, choice).click();
    window.dispatchEvent(new Event("focus"));
    await expect.element(option("Stil", others.style === undefined ? "Nova" : "Vega")).toBeChecked();
    await expect.element(option("Temafärg", others.accent === undefined ? "Neutral" : "Blå")).toBeChecked();
    // The change still shows over what the read brought.
    await expect.element(option(name, choice)).toBeChecked();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.slice(1).map(([values]) => values)).toEqual([{ ...DEFAULT_APPEARANCE, ...both }]);
  });

  it.each<readonly [of: string, session: "answers" | "fails", read: "answers" | "fails", others: Partial<AppearanceValues>]>([
    ["over what the other window saved", "answers", "answers", { style: "vega", singleKeyShortcuts: false }],
    ["over the values that it had, when they cannot be read", "answers", "fails", {}],
    ["over the values that it had, when the session cannot be read", "fails", "answers", {}],
  ])("waits for the reads that the window's return started, when the 400 ms end before them, and saves the change %s (D33)", async (_of, session, read, others) => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({ radius: "small" }));
    await pageFor(server);
    window.dispatchEvent(new Event("focus"));
    await option("Läge", "Mörkt").click();
    await expect.poll(() => server.getSession.mock.calls.length).toBe(2);
    wait.end();
    await pause();
    expect(server.sent()).toEqual([]);
    await expect.element(status()).toHaveTextContent("Sparar.");
    if (session === "fails") {
      server.session.reject(refusal(500, "internal-error", t("problem.internal-error")));
    } else {
      server.session.resolve(SESSION_IN_COMPANY);
      await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
      await pause();
      expect(server.sent()).toEqual([]);
      if (read === "fails") {
        server.read.reject(refusal(500, "internal-error", t("problem.internal-error")));
      } else {
        server.read.resolve(ownAppearance({ radius: "small", ...others }));
      }
    }
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", ...others, mode: "dark" }]);
    // The save waited for the read that ran, and made none of its own.
    expect(server.getMyAppearance).toHaveBeenCalledTimes(session === "fails" ? 1 : 2);
  });

  it("sends one save for two changes when the second comes while the first one's save waits for a read, 400 ms after the second", async () => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({}));
    await pageFor(server);
    window.dispatchEvent(new Event("focus"));
    await option("Läge", "Mörkt").click();
    wait.end();
    await option("Hörn", "Inga").click();
    server.session.resolve(SESSION_IN_COMPANY);
    server.read.resolve(ownAppearance({ style: "vega" }));
    await expect.element(option("Stil", "Vega")).toBeChecked();
    await pause();
    expect(server.sent()).toEqual([]);
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, style: "vega", mode: "dark", radius: "none" }]);
  });

  it.each(["before that read's answer", "after its answer, but before the page shows it"])("sends nothing of the last person's when the read of the session finds another person, and the 400 ms end %s", async (when) => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({}));
    await pageFor(server);
    window.dispatchEvent(new Event("focus"));
    await option("Läge", "Mörkt").click();
    if (when === "before that read's answer") {
      wait.end();
      server.session.resolve(ANOTHER_IN_COMPANY);
    } else {
      server.session.resolve(ANOTHER_IN_COMPANY);
      // The answer goes through the page's own promises, and React renders in a task after them.
      for (let turn = 0; turn < 50; turn += 1) {
        await Promise.resolve();
      }
      expect(option("Läge", "Mörkt").element().getAttribute("aria-checked")).toBe("true");
      wait.end();
    }
    server.read.resolve(ownAppearance({ style: "vega" }));
    await expect.element(option("Stil", "Vega")).toBeChecked();
    await expect.element(option("Läge", "Ljust")).toBeChecked();
    await pause();
    expect(server.sent()).toEqual([]);
  });

  it("sends nothing once the app has left the page, while the save waits for a read", async () => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({}));
    const { shown } = await pageFor(server);
    server.session.resolve(SESSION_IN_COMPANY);
    window.dispatchEvent(new Event("focus"));
    await option("Läge", "Mörkt").click();
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    wait.end();
    await shown.unmount();
    server.read.resolve(ownAppearance({}));
    await pause();
    expect(server.sent()).toEqual([]);
  });

  it.each<readonly [of: string, read: "answers" | "fails", others: Partial<AppearanceValues>]>([
    ["over what the page showed, when the values cannot be read there", "fails", {}],
    ["over what another window saved, once they are read there", "answers", { style: "maia" }],
  ])("saves a change from the frame of another company, whose read has not answered as the 400 ms end, %s", async (_of, read, others) => {
    const wait = holdSaveWait();
    const own = { style: "vega", accent: "blue", numberFormat: "space-comma", singleKeyShortcuts: false } as const;
    const server = serverWithHeldReads(ownAppearance(own));
    server.session.resolve(SESSION_IN_B);
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    // Another window chose the other company.
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    other.close();
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`, "u") })).toBeVisible();
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    // The page shows the person's own values meanwhile, with the change.
    await expect.element(option("Stil", "Vega")).toBeChecked();
    await expect.element(option("Läge", "Mörkt")).toBeChecked();
    wait.end();
    await pause();
    expect(server.sent()).toEqual([]);
    if (read === "fails") {
      server.read.reject(refusal(500, "internal-error", t("problem.internal-error")));
    } else {
      server.read.resolve(ownAppearance({ ...own, ...others }));
    }
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, ...own, ...others, mode: "dark" }]);
  });

  it("keeps a change that could not be saved over what another window saved meanwhile, and saves both with the next change", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await pageFor(server);
    server.updateMyAppearance.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent(FAILED);
    await server.updateMyAppearance({ ...DEFAULT_APPEARANCE, style: "vega" }, { idempotencyKey: "made-up" });
    window.dispatchEvent(new Event("focus"));
    await expect.element(option("Stil", "Vega")).toBeChecked();
    expect(isDark()).toBe(true);
    await expect.element(status()).toHaveTextContent(FAILED);
    await option("Hörn", "Inga").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.at(-1)?.[0]).toEqual({ ...DEFAULT_APPEARANCE, style: "vega", mode: "dark", radius: "none" });
  });

  it("holds a change no more once it is saved: another window's later value of the same setting goes with this one's next save", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    await server.updateMyAppearance({ ...DEFAULT_APPEARANCE, mode: "system" }, { idempotencyKey: "made-up" });
    window.dispatchEvent(new Event("focus"));
    await expect.element(option("Läge", "System")).toBeChecked();
    await option("Hörn", "Inga").click();
    wait.end();
    await expect.poll(() => server.updateMyAppearance.mock.calls.at(-1)?.[0]).toEqual({ ...DEFAULT_APPEARANCE, mode: "system", radius: "none" });
  });

  it("has such a test for each of its settings", () => {
    expect(new Set(CHOICES.flatMap(([, , changed]) => Object.keys(changed)))).toEqual(new Set(Object.keys(APPEARANCE_SETTINGS)));
    expect(CHOICES).toHaveLength(Object.keys(APPEARANCE_SETTINGS).length);
  });

  it("gives each save a key of its own", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await openFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    await option("Läge", "Ljust").click();
    wait.end();
    await expect.poll(() => server.updateMyAppearance.mock.calls.length).toBe(2);
    const [first, second] = server.updateMyAppearance.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(second).toMatch(UUID);
    expect(second).not.toBe(first);
  });

  it.each(["the panel", "Mitt utseende"] as const)("shows the error of a refused value on its own control in %s, with the change kept, until the next change", async (place) => {
    const wait = holdSaveWait();
    const detail = "Fältet /style måste vara ett av: vega, nova.";
    const updateMyAppearance = vi.fn<() => Promise<MyAppearance>>(() => Promise.reject(refusal(400, "invalid-value", "Made up", { errors: [{ pointer: "/style", code: "invalid-value", detail }] })));
    const server = appearanceServer(undefined, { updateMyAppearance });
    await (place === "the panel" ? openFor(server) : pageFor(server));
    await option("Stil", "Maia").click();
    wait.end();
    const alert = page.getByRole("alert");
    await expect.element(alert).toHaveTextContent(detail);
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    const style = setting("Stil");
    await expect.element(style).toHaveAttribute("aria-invalid", "true");
    expect((style.element().getAttribute("aria-describedby") ?? "").split(" ")).toContain(alert.element().id);
    await expect.element(setting("Läge")).not.toHaveAttribute("aria-invalid", "true");
    await expect.element(status()).toHaveTextContent(FAILED);
    await expect.element(option("Stil", "Maia")).toBeChecked();
    // The next change tries again, and the old error goes with it.
    await option("Stil", "Vega").click();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await expect.element(style).not.toHaveAttribute("aria-invalid", "true");
    updateMyAppearance.mockImplementation(() => Promise.resolve(ownAppearance({ style: "vega" })));
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
  });

  it("keeps a change that the server refuses for no field of its own, and says that it could not save", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await openFor(server);
    server.updateMyAppearance.mockImplementationOnce(() => Promise.reject(refusal(422, "contrast-too-low", "Made up")));
    await option("Temafärg", "Gul").click();
    wait.end();
    await expect.element(status()).toHaveTextContent(FAILED);
    await expect.element(option("Temafärg", "Gul")).toBeChecked();
    expect(document.querySelectorAll("[role=radiogroup][aria-invalid]")).toHaveLength(0);
  });

  it("keeps a change that cannot be saved, says so with an icon in the error's colour, and saves it with the next one", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await openFor(server);
    server.updateMyAppearance.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent(FAILED);
    expect(status().element().querySelectorAll("svg[aria-hidden]")).toHaveLength(1);
    expect(getComputedStyle(status().element()).color).toBe(getComputedStyle(Object.assign(document.body.appendChild(document.createElement("i")), { className: "text-destructive-ink" })).color);
    document.body.querySelector(":scope > i")?.remove();
    expect(isDark()).toBe(true);
    await option("Hörn", "Inga").click();
    await expect.element(status()).toHaveTextContent("Sparar.");
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.at(-1)?.[0]).toMatchObject({ mode: "dark", radius: "none" });
  });

  it("says that it could not save while the browser is offline, and saves with the next change once it is online", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await openFor(server);
    goOffline();
    server.updateMyAppearance.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent(FAILED);
    goOnline();
    await option("Tabeller Radfärg", "Alla").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.at(-1)?.[0]).toMatchObject({ mode: "dark", rowTint: "all" });
  });
});

describe("Återställ", () => {
  it("shows the default at once, sends one reset with a key and no save of the change that waited (I5)", async () => {
    const wait = holdSaveWait();
    const gone = deferred<undefined>();
    const server = appearanceServer(ownAppearance({ mode: "dark", style: "luma", numberFormat: "comma-point", singleKeyShortcuts: false }));
    server.resetMyAppearance.mockImplementationOnce(() => gone.promise);
    await openFor(server);
    const shortcuts = page.getByRole("dialog", { name: t("shortcuts.title") });
    await userEvent.keyboard("?");
    expect(shortcuts.elements()).toEqual([]);
    await option("Hörn", "Inga").click();
    expect(wait.waiting()).toBe(1);
    await resetButton().click();
    expect(isDark()).toBe(false);
    await expect.element(option("Stil", "Nova")).toBeChecked();
    await expect.element(option("Hörn", "Stilens")).toBeChecked();
    await expect.element(status()).toHaveTextContent("Sparar.");
    expect(server.resetMyAppearance).toHaveBeenCalledTimes(1);
    expect(server.resetMyAppearance.mock.calls[0]?.[0].idempotencyKey).toMatch(UUID);
    gone.resolve(undefined);
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(wait.waiting()).toBe(0);
    expect(server.updateMyAppearance).not.toHaveBeenCalled();
    await expect.element(panel().getByText("Följer företagets stil")).toBeVisible();
    await expect.element(resetButton()).toHaveFocus();
    // The one-key shortcuts are the default's too: on.
    await userEvent.keyboard("?");
    await expect.element(shortcuts).toBeVisible();
  });

  it("waits for the save that runs, so the reset is the one that the server holds", async () => {
    const wait = holdSaveWait();
    const saving = deferred<MyAppearance>();
    const server = appearanceServer();
    server.updateMyAppearance.mockImplementationOnce(() => saving.promise);
    await openFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.updateMyAppearance.mock.calls.length).toBe(1);
    await resetButton().click();
    expect(isDark()).toBe(false);
    expect(server.resetMyAppearance).not.toHaveBeenCalled();
    saving.resolve(ownAppearance({ mode: "dark" }));
    await expect.poll(() => server.resetMyAppearance.mock.calls.length).toBe(1);
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(isDark()).toBe(false);
    await expect.element(option("Läge", "Ljust")).toBeChecked();
  });

  it("says when it could not reset, keeps the default on the page, and the next change saves over the person's own", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer(ownAppearance({ mode: "dark" }));
    server.resetMyAppearance.mockImplementationOnce(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await openFor(server);
    await resetButton().click();
    await expect.element(status()).toHaveTextContent(FAILED);
    expect(isDark()).toBe(false);
    await option("Temafärg", "Blå").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.at(-1)?.[0]).toEqual({ ...DEFAULT_APPEARANCE, accent: "blue" });
  });
});
