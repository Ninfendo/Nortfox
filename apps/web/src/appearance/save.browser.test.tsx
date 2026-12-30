// SPDX-License-Identifier: AGPL-3.0-only

// How a choice in the theme switcher is saved (issue #13, I4's screen half;
// plan 2.10; D33; docs/design/theming.md, Saving): it applies to the page at
// once, with no navigation, and is saved once, 400 ms after the last one,
// with every value and a new idempotency key. Only what the person changed is
// this window's: the rest of the values are the newest that it has read, and
// a read that runs as the 400 ms end is waited for, and made again when it
// began before the window came back, so a change saves nothing old over
// another window's save, also in the frame of another company, once the
// person has left the frame, and when the save before it answers late (#253).
// A choice that waits is sent at once when the tab goes. The status line of
// the panel's header, and of the page, says Sparar., Sparat., or that it
// could not save, and then the next change tries again. A value that the
// server refuses shows its error on its own control. "Återställ" shows the
// default at once and takes the person's own values away, after a save that
// runs and in place of a change that waits. The wait itself, the queue and
// the moves to other companies are frame/shortcuts.browser.test.tsx's.

import type { AppearanceValues, MyAppearance, Session } from "@nortfox/client";
import { APPEARANCE_SETTINGS, DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { ANOTHER_IN_COMPANY, COMPANY, COMPANY_B, NO_LINKS, NO_METHODS, SESSION_IN_B, SESSION_IN_COMPANY, companiesPage, deferred, meIn, refusal } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, option, panel, setting } from "../../test/switcher.ts";
import { chooseInUserMenu } from "../../test/user-menu.ts";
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
  // The theme colour and the chart colours are the base's own grey, and show as the new one's: the saved grey needs no change for that (theming.md).
  ["Basfärg", "Sten", { base: "stone" }],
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
  // The test's page has focus from the start: the first real click would give it, which is the tab's return, with one more read of the session than the test counts.
  window.focus();
  await expect.poll(() => document.hasFocus()).toBe(true);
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
    ["Basfärg, with a hue as the theme colour", { accent: "red" }, ["Basfärg", "Sten"], { accent: "blue", chart: "rose" }, { accent: "blue", chart: "rose", base: "stone" }],
    ["Basfärg, with its own grey as the theme colour and for the charts, where the other window chose hues", {}, ["Basfärg", "Sten"], { accent: "blue", chart: "rose" }, { accent: "blue", chart: "rose", base: "stone" }],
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
    ["over what the other window saved, when the session cannot be read, so the save reads the values", "fails", "answers", { style: "vega", singleKeyShortcuts: false }],
    ["over the values that it had, when neither can be read", "fails", "fails", {}],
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
    }
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    await pause();
    expect(server.sent()).toEqual([]);
    if (read === "fails") {
      server.read.reject(refusal(500, "internal-error", t("problem.internal-error")));
    } else {
      server.read.resolve(ownAppearance({ radius: "small", ...others }));
    }
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", ...others, mode: "dark" }]);
    // The save waited for the read that ran, or made the one that the session's answer would have brought.
    expect(server.getMyAppearance).toHaveBeenCalledTimes(2);
  });

  it.each(["the session", "the values"] as const)("keeps what another window saved when the return's read of %s failed once, some time before the choice (#253)", async (failed) => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({ radius: "small" }));
    await pageFor(server);
    const failure = refusal(500, "internal-error", t("problem.internal-error"));
    if (failed === "the values") {
      server.session.resolve(SESSION_IN_COMPANY);
      server.getMyAppearance.mockImplementationOnce(() => Promise.reject(failure));
    }
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getSession.mock.calls.length).toBe(2);
    server.session.reject(failure);
    await pause();
    // The failure itself reads nothing: a window with no network would go on asking.
    expect(server.getMyAppearance).toHaveBeenCalledTimes(failed === "the values" ? 2 : 1);
    server.read.resolve(ownAppearance({ radius: "small", style: "vega" }));
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
    await expect.element(option("Stil", "Vega")).toBeChecked();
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

  /** Moves of the person that take the frame, or its company's cache, away. */
  const LEAVES = {
    "opens Hantera NortFox ID": async () => {
      await chooseInUserMenu(t("user-menu.nortfox-id"));
      await expect.element(page.getByRole("heading", { level: 1, name: "Hantera ditt NortFox ID" })).toBeVisible();
    },
    "picks another company": async () => {
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
      await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") }).click();
      await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`, "u") })).toBeVisible();
    },
    // The server takes the choice anew, and the cache stays (session.tsx): the return's read of the session, whose answer comes after that, is dropped.
    "picks the same company": async () => {
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
      const same = page.getByRole("option", { name: new RegExp(`^${COMPANY.name}`, "u") });
      await same.click();
      // The switcher closes once the choice has its answer.
      await expect.element(same).not.toBeInTheDocument();
    },
  } as const;
  type Leave = keyof typeof LEAVES;

  /**
   * A server where another window has saved Vega since this one read the
   * values, and whose answers to this window's return are slow: the
   * session's comes when the test gives it, or the values' never does. Each
   * later read of the values takes its time too, and ends as `later` does.
   */
  function serverWithSlowReturn(slow: "the session" | "the values", later: () => Promise<MyAppearance> = () => Promise.resolve(ownAppearance({ radius: "small", style: "vega" }))) {
    const session = deferred<Session>();
    let company = SESSION_IN_COMPANY;
    const getSession = vi.fn<() => Promise<Session>>(() => Promise.resolve(company)).mockResolvedValueOnce(company);
    const getMyAppearance = vi.fn<() => Promise<MyAppearance>>(() => pause().then(later)).mockResolvedValueOnce(ownAppearance({ radius: "small" }));
    if (slow === "the session") {
      getSession.mockImplementationOnce(() => session.promise);
    } else {
      getMyAppearance.mockImplementationOnce(() => new Promise(() => undefined));
    }
    let choosing = Promise.resolve();
    const selectCompany = vi.fn<(choice: { readonly companyId: string }) => Promise<Session>>(async ({ companyId }) => {
      await choosing;
      company = companyId === COMPANY.id ? SESSION_IN_COMPANY : SESSION_IN_B;
      return company;
    });
    /** Makes the next choice of a company wait for the test. */
    const holdChoice = () => {
      const held = deferred<undefined>();
      choosing = held.promise;
      return held;
    };
    const server = appearanceServer(undefined, { getSession, getMe: () => Promise.resolve(meIn(company, [])), getMyAppearance, selectCompany, listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])), getOperatorLinks: () => Promise.resolve(NO_LINKS), getLoginMethods: () => Promise.resolve(NO_METHODS) });
    const sent = () => server.updateMyAppearance.mock.calls.map(([values]) => values);
    /** The window's return, whose slow read has left. */
    const comeBack = async () => {
      window.dispatchEvent(new Event("focus"));
      await expect.poll(() => (slow === "the session" ? getSession : getMyAppearance).mock.calls.length).toBe(2);
    };
    return { ...server, session, getSession, getMyAppearance, selectCompany, holdChoice, sent, comeBack };
  }

  it.each(
    (Object.keys(LEAVES) as Leave[]).flatMap((leave) => (["the session", "the values"] as const).flatMap((slow) => (["before", "after"] as const).map((ends) => ({ leave, slow, ends })))),
  )("keeps what another window saved when the person $leave while the return's read of $slow runs, and the 400 ms end $ends that (#253)", async ({ leave, slow, ends }) => {
    const wait = holdSaveWait();
    const server = serverWithSlowReturn(slow);
    await pageFor(server);
    await server.comeBack();
    await option("Läge", "Mörkt").click();
    if (ends === "before") {
      wait.end();
    }
    await LEAVES[leave]();
    if (ends === "after") {
      wait.end();
    }
    if (slow === "the session") {
      await pause();
      expect(server.sent()).toEqual([]);
      server.session.resolve(SESSION_IN_COMPANY);
    }
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
    await pause();
    expect(server.updateMyAppearance).toHaveBeenCalledTimes(1);
  });

  /** A server whose first save answers when the test says, though it holds that save's values at once. */
  function serverWithSlowSave() {
    const held = serverWithHeldReads(ownAppearance({}));
    const saving = deferred<MyAppearance>();
    held.updateMyAppearance.mockImplementationOnce(() => saving.promise);
    return { ...held, saving };
  }
  /** What another window made of the first save's values. */
  const OTHERS = ownAppearance({ mode: "dark", style: "vega" });

  it.each(["the session", "the values"] as const)("keeps what another window saved when the change before it is still saving at the window's return, and its answer comes while the return's read of %s runs (#253)", async (slow) => {
    const wait = holdSaveWait();
    const server = serverWithSlowSave();
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.sent().length).toBe(1);
    await option("Hörn", "Små").click();
    wait.end();
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getSession.mock.calls.length).toBe(2);
    if (slow === "the values") {
      server.session.resolve(SESSION_IN_COMPANY);
      await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    }
    server.saving.resolve(ownAppearance({ mode: "dark" }));
    await pause();
    expect(server.sent()).toHaveLength(1);
    await expect.element(status()).toHaveTextContent("Sparar.");
    server.session.resolve(SESSION_IN_COMPANY);
    server.read.resolve(OTHERS);
    await expect.poll(() => server.sent().slice(1)).toEqual([{ ...DEFAULT_APPEARANCE, mode: "dark", style: "vega", radius: "small" }]);
    await expect.element(status()).toHaveTextContent("Sparat.");
  });

  it.each<readonly [of: string, settings: readonly (readonly [string, string])[], next: "before" | "after", saved: Partial<AppearanceValues>]>([
    ["the setting that the save changed, when the next choice came before the window's return", [["Hörn", "Små"]], "before", { mode: "system", radius: "small" }],
    ["the setting that the save changed, when the next choice came after it", [["Hörn", "Små"]], "after", { mode: "system", radius: "small" }],
    ["nothing of a setting that the person chose again after the save had left", [["Läge", "Ljust"], ["Läge", "Mörkt"]], "after", { mode: "dark" }],
  ])("a choice that waits for a save whose answer comes late keeps of what another window saved meanwhile %s (#253)", async (_of, settings, next, saved) => {
    const wait = holdSaveWait();
    const server = serverWithSlowSave();
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.sent().length).toBe(1);
    const choose = async () => {
      for (const [name, choice] of settings) {
        await option(name, choice).click();
      }
      wait.end();
    };
    if (next === "before") {
      await choose();
    }
    // The other window chose Läge System after the server had this one's save.
    window.dispatchEvent(new Event("focus"));
    server.session.resolve(SESSION_IN_COMPANY);
    server.read.resolve(ownAppearance({ mode: "system" }));
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    await pause();
    if (next === "after") {
      await choose();
    }
    server.saving.resolve(ownAppearance({ mode: "dark" }));
    await expect.poll(() => server.sent().slice(1)).toEqual([{ ...DEFAULT_APPEARANCE, ...saved }]);
    await expect.element(status()).toHaveTextContent("Sparat.");
    await expect.element(option("Läge", saved.mode === "dark" ? "Mörkt" : "System")).toBeChecked();
  });

  it("sends what a save changed again with the choice that waits for it, when that save fails (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowSave();
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.sent().length).toBe(1);
    await option("Hörn", "Små").click();
    wait.end();
    server.saving.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.poll(() => server.sent().slice(1)).toEqual([{ ...DEFAULT_APPEARANCE, mode: "dark", radius: "small" }]);
    await expect.element(status()).toHaveTextContent("Sparat.");
  });

  it.each(["has brought it", "runs"])("keeps what another window saved when a save's answer comes late, once the return's read of the values %s (#253)", async (read) => {
    const wait = holdSaveWait();
    const server = serverWithSlowSave();
    // Each read after the return's own gives what the server holds.
    const again = () => pause().then(() => OTHERS);
    await pageFor(server);
    server.getMyAppearance.mockImplementationOnce(() => server.read.promise).mockImplementation(again);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.sent().length).toBe(1);
    window.dispatchEvent(new Event("focus"));
    server.session.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    if (read === "has brought it") {
      server.read.resolve(OTHERS);
      await expect.element(option("Stil", "Vega")).toBeChecked();
    }
    // What the page shows as the chosen style from now on.
    const vega = option("Stil", "Vega").element();
    const checked: (string | null)[] = [];
    const seen = new MutationObserver(() => {
      checked.push(vega.getAttribute("aria-checked"));
    });
    seen.observe(vega, { attributes: true, attributeFilter: ["aria-checked"] });
    server.saving.resolve(ownAppearance({ mode: "dark" }));
    await expect.element(status()).toHaveTextContent("Sparat.");
    await option("Hörn", "Små").click();
    wait.end();
    await expect.poll(() => server.sent().slice(1)).toEqual([{ ...DEFAULT_APPEARANCE, mode: "dark", style: "vega", radius: "small" }]);
    await expect.element(option("Stil", "Vega")).toBeChecked();
    seen.disconnect();
    // It never went back to the style from before the other window's save.
    expect(checked).toEqual(read === "has brought it" ? [] : ["true"]);
    // The values were read once more after the save's answer, which may be older than what the window had read.
    expect(server.getMyAppearance).toHaveBeenCalledTimes(3);
  });

  it("reads nothing again after a save when the window read nothing meanwhile", async () => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({}));
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    await pause();
    expect(server.getMyAppearance).toHaveBeenCalledTimes(1);
    await expect.element(option("Läge", "Mörkt")).toBeChecked();
  });

  it("keeps what another window saved when the session's answer comes while the choice of another company runs, which has it read again (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReturn("the session");
    const chosen = server.holdChoice();
    await pageFor(server);
    await server.comeBack();
    await option("Läge", "Mörkt").click();
    wait.end();
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") }).click();
    await expect.poll(() => server.selectCompany.mock.calls.length).toBe(1);
    server.session.resolve(SESSION_IN_COMPANY);
    await pause();
    expect(server.sent()).toEqual([]);
    chosen.resolve(undefined);
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`, "u") })).toBeVisible();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
  });

  it("keeps what another window saved when the person leaves the other company too, before the values have come there (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReturn("the values");
    await pageFor(server);
    await server.comeBack();
    await option("Läge", "Mörkt").click();
    wait.end();
    server.getMyAppearance.mockImplementationOnce(() => new Promise(() => undefined));
    await LEAVES["picks another company"]();
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(3);
    // The save waits for that read, which goes with the frame and has given nothing.
    await pause();
    await LEAVES["opens Hantera NortFox ID"]();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
    expect(server.getMyAppearance).toHaveBeenCalledTimes(4);
  });

  it("keeps what another window saved when another window has picked another company once the person has left the frame, so nothing has read the values there (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReturn("the session");
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    await LEAVES["opens Hantera NortFox ID"]();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    other.close();
    await expect.poll(() => server.getSession.mock.calls.length).toBe(2);
    server.session.resolve(SESSION_IN_B);
    await expect.element(page.getByRole("link", { name: `Tillbaka till ${COMPANY_B.name}` })).toBeVisible();
    expect(server.getMyAppearance).toHaveBeenCalledTimes(1);
    wait.end();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
    expect(server.getMyAppearance).toHaveBeenCalledTimes(2);
  });

  /**
   * A server whose reads of the values are slow while `slow(true)` holds: each
   * then answers when the test lets it, with what the server had as the call
   * came. Another window saves Vega with `otherSavesVega`.
   */
  function serverWithSlowReads() {
    let had = ownAppearance({ radius: "small" });
    let company = SESSION_IN_COMPANY;
    let slow = false;
    const running: (() => void)[] = [];
    const getSession = vi.fn<() => Promise<Session>>(() => Promise.resolve(company));
    const getMyAppearance = vi.fn<() => Promise<MyAppearance>>(() => {
      const then = had;
      if (!slow) {
        return Promise.resolve(then);
      }
      const answer = deferred<MyAppearance>();
      running.push(() => {
        answer.resolve(then);
      });
      return answer.promise;
    });
    const selectCompany = vi.fn<(choice: { readonly companyId: string }) => Promise<Session>>(({ companyId }) => {
      company = companyId === COMPANY.id ? SESSION_IN_COMPANY : SESSION_IN_B;
      return Promise.resolve(company);
    });
    const server = appearanceServer(undefined, { getSession, getMe: () => Promise.resolve(meIn(company, [])), getMyAppearance, selectCompany, listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])), getOperatorLinks: () => Promise.resolve(NO_LINKS), getLoginMethods: () => Promise.resolve(NO_METHODS) });
    const otherSavesVega = () => {
      had = ownAppearance({ radius: "small", style: "vega" });
    };
    /** Another window saves Vega, and this one comes back once its reads are fast again; the read of the session ends as `session` says. */
    const comeBackAfterVega = async (session: "answers" | "fails" = "answers") => {
      otherSavesVega();
      slow = false;
      if (session === "fails") {
        getSession.mockImplementationOnce(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
      }
      const reads = getSession.mock.calls.length;
      window.dispatchEvent(new Event("focus"));
      await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
      await pause();
    };
    return {
      ...server,
      getSession,
      getMyAppearance,
      running,
      slow: (now: boolean) => {
        slow = now;
      },
      /** The slow reads answer, those that count no more too. */
      answer: () => {
        for (const read of running) {
          read();
        }
      },
      sent: () => server.updateMyAppearance.mock.calls.map(([values]) => values),
      otherSavesVega,
      comeBackAfterVega,
    };
  }

  it("waits for the read that the frame makes as it opens, and keeps what another device saved while the person was on Hantera NortFox ID, though the window never left the front (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReads();
    await pageFor(server);
    await LEAVES["opens Hantera NortFox ID"]();
    server.otherSavesVega();
    server.slow(true);
    const reads = server.getSession.mock.calls.length;
    await page.getByRole("link", { name: `Tillbaka till ${COMPANY.name}` }).click();
    await expect.poll(() => server.running.length).toBe(1);
    // The page shows the values that it has meanwhile, and nothing has marked them old.
    await openPanel();
    await expect.element(option("Stil", "Nova")).toBeChecked();
    await option("Läge", "Mörkt").click();
    wait.end();
    await pause();
    expect(server.sent()).toEqual([]);
    server.answer();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
    expect([server.getSession.mock.calls.length, server.running.length]).toEqual([reads, 1]);
  });

  it("keeps what another window saved while this one's first read of the values ran, which began before the window came back (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReads();
    server.slow(true);
    await renderApp(server.client, PAGE);
    await expect.poll(() => server.running.length).toBe(1);
    await server.comeBackAfterVega();
    server.answer();
    await expect.element(option("Stil", "Vega")).toBeChecked();
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
  });

  it.each([
    ["picks another company", "answers"],
    ["opens Hantera NortFox ID", "answers"],
    ["opens Hantera NortFox ID", "fails"],
  ] as const)("keeps what another window saved while the first read of the values ran for a choice that waits, once the person %s, and the window comes back, whose read of the session %s (#253)", async (leave, session) => {
    const wait = holdSaveWait();
    const server = serverWithSlowReads();
    await pageFor(server);
    server.slow(true);
    if (leave === "opens Hantera NortFox ID") {
      // The return's read goes with the frame, so the save makes one of its own there.
      window.dispatchEvent(new Event("focus"));
      await expect.poll(() => server.running.length).toBe(1);
    }
    await option("Läge", "Mörkt").click();
    await LEAVES[leave]();
    wait.end();
    await expect.poll(() => server.running.length).toBe(leave === "opens Hantera NortFox ID" ? 2 : 1);
    await server.comeBackAfterVega(session);
    server.answer();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
  });

  it.each(["answers before the choice", "answers while the choice waits", "goes with the frame, which began it as it opened,"])("keeps what another window saved while a later read of the values ran, when the window's return cannot read the session, and that read %s (#253)", async (then) => {
    const wait = holdSaveWait();
    const server = serverWithSlowReads();
    await pageFor(server);
    if (then.startsWith("goes")) {
      await LEAVES["opens Hantera NortFox ID"]();
      server.slow(true);
      await page.getByRole("link", { name: `Tillbaka till ${COMPANY.name}` }).click();
      await openPanel();
    } else {
      server.slow(true);
      window.dispatchEvent(new Event("focus"));
    }
    await expect.poll(() => server.running.length).toBe(1);
    await server.comeBackAfterVega("fails");
    if (then === "answers before the choice") {
      server.answer();
      await pause();
    }
    await option("Läge", "Mörkt").click();
    if (then.startsWith("goes")) {
      await LEAVES["opens Hantera NortFox ID"]();
    }
    wait.end();
    server.answer();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
  });

  it("shows the person's look by the first read of the values, which goes on, when the window's return cannot read the session (#253)", async () => {
    const server = serverWithSlowReads();
    server.slow(true);
    await renderApp(server.client, PAGE);
    await expect.poll(() => server.running.length).toBe(1);
    await server.comeBackAfterVega("fails");
    server.answer();
    await expect.element(option("Hörn", "Små")).toBeChecked();
  });

  it("asks for the values once, and saves over those that the window has, when they cannot be read once the person has left the frame (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReturn("the values", () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await pageFor(server);
    await server.comeBack();
    await option("Läge", "Mörkt").click();
    wait.end();
    await LEAVES["opens Hantera NortFox ID"]();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", mode: "dark" }]);
    expect(server.getMyAppearance).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["the save's own read on Hantera NortFox ID", "answers"],
    ["the save's own read on Hantera NortFox ID", "fails"],
    ["an earlier return's read on Mitt utseende", "answers"],
    ["an earlier return's read on Mitt utseende", "fails"],
  ] as const)("keeps what another window saved when %s, which began before the window came back, fails while the return's read of the session runs, which then %s (#253)", async (of, then) => {
    const wait = holdSaveWait();
    const server = serverWithSlowReads();
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    const read = deferred<MyAppearance>();
    if (of.startsWith("the save's own")) {
      await LEAVES["opens Hantera NortFox ID"]();
      // A return marks the values old, and nothing reads them there but the save.
      window.dispatchEvent(new Event("focus"));
      await pause();
      server.getMyAppearance.mockImplementationOnce(() => read.promise);
    } else {
      server.getMyAppearance.mockImplementationOnce(() => read.promise);
      window.dispatchEvent(new Event("focus"));
      await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
      await pause();
    }
    wait.end();
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    // The save waits for that read now, before the next return.
    await pause();
    server.otherSavesVega();
    const session = deferred<Session>();
    server.getSession.mockImplementationOnce(() => session.promise);
    const reads = server.getSession.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getSession.mock.calls.length).toBe(reads + 1);
    const failure = refusal(500, "internal-error", t("problem.internal-error"));
    read.reject(failure);
    await pause();
    expect(server.sent()).toEqual([]);
    if (then === "fails") {
      session.reject(failure);
    } else {
      session.resolve(SESSION_IN_COMPANY);
    }
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
    expect(server.getMyAppearance).toHaveBeenCalledTimes(3);
  });

  it("shows what another window saved when the window's return reads the session twice, and only the second of the two fails, while the values' read runs that the first one started (#253)", async () => {
    const server = serverWithSlowReads();
    await pageFor(server);
    server.otherSavesVega();
    server.slow(true);
    const second = deferred<Session>();
    server.getSession.mockImplementationOnce(() => Promise.resolve(SESSION_IN_COMPANY)).mockImplementationOnce(() => second.promise);
    const reads = server.getSession.mock.calls.length;
    // A browser tells of a tab's return by both.
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => [server.getSession.mock.calls.length, server.running.length]).toEqual([reads + 2, 1]);
    second.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await pause();
    server.answer();
    await expect.element(option("Stil", "Vega")).toBeChecked();
    // The read that ran was made again, once: its answer is from after the return.
    expect(server.running).toHaveLength(2);
  });

  it("keeps what another window saved while the save's own read ran for a company that the person has just picked, once they have left its frame, and the window's return cannot read the session (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithSlowReads();
    await pageFor(server);
    server.slow(true);
    await option("Läge", "Mörkt").click();
    await LEAVES["picks another company"]();
    await expect.poll(() => server.running.length).toBe(1);
    // The first read of that company's cache goes with its frame, so the save's own is the first there.
    await LEAVES["opens Hantera NortFox ID"]();
    wait.end();
    await expect.poll(() => server.running.length).toBe(2);
    await server.comeBackAfterVega("fails");
    server.answer();
    await expect.poll(server.sent).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", style: "vega", mode: "dark" }]);
  });

  it("tries the save at once while the browser is offline, also when the last read of the values failed (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({ radius: "small" }));
    await pageFor(server);
    window.dispatchEvent(new Event("focus"));
    server.session.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    goOffline();
    server.read.reject(new TypeError("Failed to fetch"));
    await pause();
    server.updateMyAppearance.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.element(status()).toHaveTextContent(FAILED);
    expect(server.sent()).toEqual([{ ...DEFAULT_APPEARANCE, radius: "small", mode: "dark" }]);
  });

  /** What the browser tells the page as its tab closes, reloads or leaves. */
  const tabGoes = () => window.dispatchEvent(new PageTransitionEvent("pagehide"));
  /** The values of each save that was sent, and whether the browser sends it on after the page has gone. */
  const sentOn = (server: ReturnType<typeof appearanceServer>) => server.updateMyAppearance.mock.calls.map(([values, options]) => [values, (options as { readonly keepalive?: boolean }).keepalive]);

  it("is sent as the tab closes, when the 400 ms have not ended, and not again (#253)", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer(ownAppearance({ radius: "small" }));
    await pageFor(server);
    // With nothing to save, nothing is sent.
    tabGoes();
    expect(server.updateMyAppearance).not.toHaveBeenCalled();
    await option("Läge", "Mörkt").click();
    tabGoes();
    // In the same turn: the page has no other.
    expect(sentOn(server)).toEqual([[{ ...DEFAULT_APPEARANCE, radius: "small", mode: "dark" }, true]]);
    expect(wait.waiting()).toBe(0);
    // A page that the browser keeps for Back goes on where it was.
    await expect.element(status()).toHaveTextContent("Sparat.");
    tabGoes();
    expect(server.updateMyAppearance).toHaveBeenCalledTimes(1);
  });

  it("is sent as the tab closes, when it waits for a slow read, over the values that the window has, and not again once the read answers (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({ radius: "small" }));
    await pageFor(server);
    window.dispatchEvent(new Event("focus"));
    await option("Läge", "Mörkt").click();
    wait.end();
    await pause();
    expect(server.sent()).toEqual([]);
    tabGoes();
    expect(sentOn(server)).toEqual([[{ ...DEFAULT_APPEARANCE, radius: "small", mode: "dark" }, true]]);
    server.session.resolve(SESSION_IN_COMPANY);
    server.read.resolve(ownAppearance({ radius: "small" }));
    await pause();
    expect(server.sent()).toHaveLength(1);
  });

  it("is sent as the tab closes, when it waits for the save before it, whose late answer then changes nothing (#253)", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    const [first, second] = [deferred<MyAppearance>(), deferred<MyAppearance>()];
    server.updateMyAppearance.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.updateMyAppearance.mock.calls.length).toBe(1);
    await option("Stil", "Vega").click();
    wait.end();
    await pause();
    expect(server.updateMyAppearance).toHaveBeenCalledTimes(1);
    tabGoes();
    expect(sentOn(server)).toEqual([
      [{ ...DEFAULT_APPEARANCE, mode: "dark" }, true],
      [{ ...DEFAULT_APPEARANCE, mode: "dark", style: "vega" }, true],
    ]);
    second.resolve(ownAppearance({ mode: "dark", style: "vega" }));
    await expect.element(status()).toHaveTextContent("Sparat.");
    first.resolve(ownAppearance({ mode: "dark" }));
    await pause();
    await expect.element(option("Stil", "Vega")).toBeChecked();
    expect(server.updateMyAppearance).toHaveBeenCalledTimes(2);
  });

  it.each(["when the 400 ms have not ended", "when it waits for the save's own read of the values"])("is sent as the tab closes, though the read of the session that another tab's news started has failed, %s (#253)", async (when) => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({ radius: "small" }));
    await pageFor(server);
    await option("Läge", "Mörkt").click();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    other.close();
    await expect.poll(() => server.getSession.mock.calls.length).toBe(2);
    server.session.reject(refusal(500, "internal-error", t("problem.internal-error")));
    // The page shows no person now, and a session that could not be read is no other person's.
    await expect.element(page.getByText(t("app.session-failed"))).toBeVisible();
    if (when !== "when the 400 ms have not ended") {
      wait.end();
      await expect.poll(() => server.getMyAppearance.mock.calls.length).toBe(2);
    }
    expect(server.sent()).toEqual([]);
    tabGoes();
    expect(sentOn(server)).toEqual([[{ ...DEFAULT_APPEARANCE, radius: "small", mode: "dark" }, true]]);
  });

  it("is not sent for another person as the tab closes, when the session's answer has brought one that the page does not show yet (#253)", async () => {
    const wait = holdSaveWait();
    const server = serverWithHeldReads(ownAppearance({}));
    await pageFor(server);
    window.dispatchEvent(new Event("focus"));
    await option("Läge", "Mörkt").click();
    wait.end();
    server.session.resolve(ANOTHER_IN_COMPANY);
    // The answer goes through the page's own promises, and React renders in a task after them.
    for (let turn = 0; turn < 50; turn += 1) {
      await Promise.resolve();
    }
    expect(option("Läge", "Mörkt").element().getAttribute("aria-checked")).toBe("true");
    tabGoes();
    expect(server.sent()).toEqual([]);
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
  it("is sent as the tab closes, when it waits for the save before it (#253)", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    server.updateMyAppearance.mockImplementationOnce(() => new Promise(() => undefined));
    await openFor(server);
    await option("Läge", "Mörkt").click();
    wait.end();
    await expect.poll(() => server.updateMyAppearance.mock.calls.length).toBe(1);
    await resetButton().click();
    expect(server.resetMyAppearance).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    expect(server.resetMyAppearance.mock.calls.map(([options]) => (options as { readonly keepalive?: boolean }).keepalive)).toEqual([true]);
  });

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
