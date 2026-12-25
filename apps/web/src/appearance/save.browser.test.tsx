// SPDX-License-Identifier: AGPL-3.0-only

// How a choice in the theme switcher is saved (issue #13, I4's screen half;
// plan 2.10; D33; docs/design/theming.md, Saving): it applies to the page
// at once, with no navigation, and is saved once, 400 ms after the last
// one, with every value and a new idempotency key. The status line of the
// panel's header, and of the page, says Sparar., Sparat., or that it could
// not save, and then the next change tries again. A value that the server
// refuses shows its error on its own control. "Återställ" shows the default
// at once and takes the person's own values away, after a save that runs
// and in place of a change that waits. The wait itself, the queue and the
// moves to other companies are frame/shortcuts.browser.test.tsx's.

import type { MyAppearance } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { deferred, refusal } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, option, panel, setting } from "../../test/switcher.ts";
import { SAVE_AFTER_MS } from "../app/appearance-changes.tsx";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const FAILED = "Kunde inte spara. Ändringen gäller i den här webbläsaren tills den sparas.";

const root = () => document.documentElement;
const isDark = () => root().classList.contains("dark");
const token = (name: string) => root().style.getPropertyValue(name);
/** The status line of the save, in the panel or on the page. */
const status = () => page.getByRole("status").filter({ hasText: /^(Sparar\.|Sparat\.|Kunde inte spara\..*)$/u });
const resetButton = () => page.getByRole("button", { name: "Återställ" });

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** Opens the panel for a person who has saved `saved`. */
async function openFor(server: ReturnType<typeof appearanceServer>) {
  const app = await renderApp(server.client, "/");
  await openPanel();
  return app;
}

describe("a choice in the theme switcher", () => {
  it("applies at once with no navigation, and is saved once after 400 ms, with every value and a key (I4, D33)", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    const { location } = await openFor(server);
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
    expect(location()).toBe("/");
    expect(performance.getEntriesByType("navigation")).toHaveLength(loads);
  });

  it("saves the choice of each setting as that setting's value", async () => {
    const wait = holdSaveWait();
    const server = appearanceServer();
    await openFor(server);
    for (const [name, choice] of [
      ["Läge", "System"],
      ["Stil", "Vega"],
      ["Basfärg", "Sten"],
      ["Temafärg", "Himmelsblå"],
      ["Diagramfärger", "Ros"],
      ["Hörn", "Små"],
      ["Tabeller Täthet", "Standard"],
      ["Tabeller Radfärg", "Alla"],
      ["Meny Färg", "Inverterad"],
      ["Meny Accent", "Tydlig"],
      ["Typsnitt Brödtext", "Lora"],
      ["Typsnitt Rubriker", "Geist"],
      ["Talformat", "-1,234.50"],
    ] as const) {
      await option(name, choice).click();
      await expect.element(option(name, choice), { message: name }).toBeChecked();
    }
    wait.end();
    await expect.element(status()).toHaveTextContent("Sparat.");
    expect(server.updateMyAppearance.mock.calls.map(([values]) => values)).toEqual([
      {
        ...DEFAULT_APPEARANCE,
        mode: "system",
        style: "vega",
        base: "stone",
        accent: "sky",
        chart: "rose",
        radius: "small",
        density: "standard",
        rowTint: "all",
        menu: "inverted",
        menuAccent: "bold",
        body: "lora",
        heading: "geist",
        numberFormat: "comma-point",
      },
    ]);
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
    if (place === "the panel") {
      await openFor(server);
    } else {
      await renderApp(server.client, "/settings/appearance");
      await expect.element(setting("Stil")).toBeVisible();
    }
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
    const server = appearanceServer(ownAppearance({ mode: "dark", style: "luma", numberFormat: "comma-point" }));
    server.resetMyAppearance.mockImplementationOnce(() => gone.promise);
    await openFor(server);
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
