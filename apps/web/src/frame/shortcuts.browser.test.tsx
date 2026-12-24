// SPDX-License-Identifier: AGPL-3.0-only

// Kortkommandon (issue #13, I32's screen half; plan 2.8; docs/design/
// app-shell.md, Kortkommandon; rules.md, section 9; D29 and D33). ? and
// "Kortkommandon" in the user menu open a dialog that lists the keys the
// current page serves, with focus on "Stäng"; Esc closes it, and focus goes
// back to the opener. ? does nothing with Ctrl, Alt or Meta, in a field, on
// a page that lists no ?, while the switch "Kortkommandon med en tangent" is
// off, and until getMyAppearance has given the switch's value, whose place
// is busy meanwhile, with a skeleton after 300 ms. A failed read shows its
// kind, with "Kopiera fel-ID" for a 500's error id; "Försök igen" stays,
// busy and focused, while it reads again, and the switch that comes takes
// its focus. The switch is
// on by default; a change works at once, and is saved through
// updateMyAppearance with every value, 400 ms after the last change, with a
// new key. A failed save says so under the switch, in theming.md's words,
// and the next change tries again. Another tab's save holds once the tab
// gains focus again and the session has been read (D33, D41).
// Under 768 px, from the sheet and with ? while it is open, the sheet closes
// and the dialog opens, and when it closes focus goes to "Öppna menyn". The
// people and companies are made up.

import type { AppearanceValues, MyAppearance } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { MY_APPEARANCE, SESSION_IN_COMPANY, companiesPage, COMPANY, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { chooseInUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { SAVE_AFTER_MS } from "../app/appearance.ts";
import { MENU, type MenuItem } from "./menu.ts";
import { useOpenShortcuts } from "./shortcuts.tsx";

const { t } = translator("sv", sv);

/** The menu with a test page whose spec lists no ?: only Esc. */
const NO_HELP_MENU: readonly MenuItem[] = [...MENU, { id: "quiet", path: "/test/quiet", label: "companies.all", operation: null, keys: ["Esc"] }];

type Save = (values: AppearanceValues, options: { readonly idempotencyKey: string }) => Promise<MyAppearance>;

function shortcutsClient(appearance: () => Promise<MyAppearance> = () => Promise.resolve(MY_APPEARANCE), save?: Save) {
  const updateMyAppearance = vi.fn<Save>(save ?? ((values) => Promise.resolve({ source: "own", values })));
  const client = fakeClient({
    getSession: () => Promise.resolve(SESSION_IN_COMPANY),
    getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
    getMyAppearance: appearance,
    updateMyAppearance,
    listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
  });
  return { client, updateMyAppearance };
}

const dialog = () => page.getByRole("dialog", { name: t("shortcuts.title") });
const singleKey = () => dialog().getByRole("switch", { name: t("shortcuts.single-key") });
const close = () => dialog().getByRole("button", { name: t("dialog.close") });

/** Waits for the frame and its read of the appearance. */
async function frameAt(path: string, client: ReturnType<typeof fakeClient>, menu: readonly MenuItem[] = MENU) {
  const { shown } = await renderApp(client, path, { menu });
  await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return shown;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Shows the message of an error that its children throw. */
class Caught extends Component<{ readonly children: ReactNode }, { readonly error?: string }> {
  override state: { readonly error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : "" };
  }
  override render() {
    return this.state.error === undefined ? this.props.children : <output data-error={this.state.error} />;
  }
}

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
});

describe("Kortkommandon", () => {
  it("opens with ? and lists the page's keys, focus on Stäng, and Esc gives focus back to what had it (I32)", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    const opener = userMenuButton();
    opener.element().focus();
    await userEvent.keyboard("?");
    await expect.element(dialog()).toBeVisible();
    await expect.element(close()).toHaveFocus();
    await expect.element(dialog().getByText(t("shortcuts.intro", { page: t("start.title") }))).toBeVisible();
    const pairs = [...dialog().element().querySelectorAll("dt, dd")].map((cell) => cell.textContent);
    expect(pairs).toEqual([t("shortcuts.key.help"), t("shortcuts.action.help"), t("shortcuts.key.close"), t("shortcuts.action.close")]);
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
    // The dialog is 440 px wide and 12 % from the top, once its opening has run.
    await expect.poll(() => dialog().element().getBoundingClientRect().width).toBe(440);
    expect(Math.round(dialog().element().getBoundingClientRect().top)).toBe(Math.round(800 * 0.12));
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(opener).toHaveFocus();
  });

  it("opens from the user menu, and Stäng gives focus back to the user menu's button", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(close()).toHaveFocus();
    await close().click();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(userMenuButton()).toHaveFocus();
  });

  it("does nothing on ? in a field, and on a page whose keys list no ?", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    const first = await frameAt("/", client);
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const search = page.getByRole("combobox", { name: t("companies.search") });
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard("?");
    await expect.element(search).toHaveValue("?");
    expect(dialog().elements()).toEqual([]);
    await userEvent.keyboard("{Escape}");
    await first.unmount();
    await renderApp(client, "/test/quiet", { menu: NO_HELP_MENU });
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.all") })).toBeVisible();
    await pause(50);
    document.body.focus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    // The page's own keys are what the dialog lists, opened from the user menu.
    await chooseInUserMenu(t("user-menu.shortcuts"));
    const pairs = [...dialog().element().querySelectorAll("dt, dd")].map((cell) => cell.textContent);
    expect(pairs).toEqual([t("shortcuts.key.close"), t("shortcuts.action.close")]);
  });

  it("does nothing on ? with the switch off, while the dialog still opens from the user menu and Esc still closes it (WCAG 2.1.4)", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient(() => Promise.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false } }));
    await frameAt("/", client);
    document.body.focus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
  });

  it("works no one-key shortcut until getMyAppearance answers, and none when it fails, where the dialog offers Försök igen", async () => {
    await page.viewport(1280, 800);
    const appearance = deferred<MyAppearance>();
    const getMyAppearance = vi.fn(() => appearance.promise);
    const { client } = shortcutsClient(getMyAppearance);
    await frameAt("/", client);
    document.body.focus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    // Opened from the user menu meanwhile, the dialog lists the keys and shows no switch.
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(close()).toHaveFocus();
    expect(dialog().getByRole("switch").elements()).toEqual([]);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    appearance.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await pause(100);
    document.body.focus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(dialog().getByRole("alert").getByText(t("appearance.read-failed"))).toBeVisible();
    expect(dialog().getByRole("switch").elements()).toEqual([]);
    // Försök igen reads it again, and the switch shows.
    getMyAppearance.mockImplementation(() => Promise.resolve(MY_APPEARANCE));
    await dialog().getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
  });

  it("shows a skeleton where the switch goes once its read has run 300 ms, keeps Försök igen busy and focused while it reads again, and gives focus to the switch when it comes (rules.md, section 5)", async () => {
    await page.viewport(1280, 800);
    let appearance = deferred<MyAppearance>();
    const getMyAppearance = vi.fn(() => appearance.promise);
    const { client } = shortcutsClient(getMyAppearance);
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(close()).toHaveFocus();
    const place = () => dialog().element().querySelector("[aria-busy=true]");
    // The switch's place loads: busy at once, and its skeleton only after 300 ms.
    expect(place()).not.toBeNull();
    expect(dialog().element().querySelector("[data-slot=loading]")).toBeNull();
    await expect.poll(() => place()?.querySelector("[data-slot=loading]")).not.toBeNull();
    appearance.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const look = dialog().getByRole("alert");
    await expect.element(look.getByText(t("appearance.read-failed"))).toBeVisible();
    expect(place()).toBeNull();
    // Försök igen reads again: the look stays, and its button keeps its label and focus, busy until the read answers.
    appearance = deferred<MyAppearance>();
    const retry = look.getByRole("button", { name: t("outside.retry") });
    await retry.click();
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await expect.element(retry).toHaveFocus();
    await pause(400);
    await expect.element(look.getByText(t("appearance.read-failed"))).toBeVisible();
    await expect.element(retry).toHaveFocus();
    expect(dialog().element().querySelector("[data-slot=loading]")).toBeNull();
    expect(getMyAppearance).toHaveBeenCalledTimes(2);
    appearance.resolve(MY_APPEARANCE);
    await expect.element(singleKey()).toHaveFocus();
    expect(dialog().getByRole("alert").elements()).toEqual([]);
  });

  it("leaves focus where the person moved it while the read again ran, once the switch comes", async () => {
    await page.viewport(1280, 800);
    let appearance = deferred<MyAppearance>();
    const { client } = shortcutsClient(() => appearance.promise);
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    appearance.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const retry = dialog().getByRole("alert").getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    appearance = deferred<MyAppearance>();
    await retry.click();
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await userEvent.keyboard("{Tab}");
    await expect.element(close()).toHaveFocus();
    appearance.resolve(MY_APPEARANCE);
    await expect.element(singleKey()).toBeVisible();
    await expect.element(close()).toHaveFocus();
  });

  it("keeps the failure while a read again fails too, with Försök igen focused and no longer busy", async () => {
    await page.viewport(1280, 800);
    let appearance = deferred<MyAppearance>();
    const { client } = shortcutsClient(() => appearance.promise);
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    appearance.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const retry = dialog().getByRole("alert").getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    appearance = deferred<MyAppearance>();
    await retry.click();
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    appearance.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.poll(() => retry.element().getAttribute("aria-busy")).toBeNull();
    await expect.element(retry).toHaveFocus();
    await expect.element(dialog().getByRole("alert").getByText(t("appearance.read-failed"))).toBeVisible();
  });

  it("shows the kind of a failed read of the switch: Kopiera fel-ID copies the error id of a 500, and a 403 offers no Försök igen", async () => {
    await page.viewport(1280, 800);
    const errorId = "0c0ffee0-0000-4000-8000-0000000000e4";
    let failure = refusal(500, "internal-error", t("problem.internal-error"), { errorId });
    const { client } = shortcutsClient(() => Promise.reject(failure));
    const first = await frameAt("/", client);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    const look = dialog().getByRole("alert");
    await expect.element(look.getByText(t("appearance.read-failed"))).toBeVisible();
    await look.getByRole("button", { name: t("outside.copy-error-id") }).click();
    expect(writeText).toHaveBeenCalledWith(errorId);
    // In the dialog, Försök igen stays an outline button.
    expect(look.getByRole("button", { name: t("outside.retry") }).element().classList.contains("cn-button-variant-outline")).toBe(true);
    await first.unmount();
    const detail = "Made-up detail of permission-missing.";
    failure = refusal(403, "permission-missing", detail);
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(dialog().getByRole("alert").getByText(detail)).toBeVisible();
    expect(dialog().getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
  });

  it("takes the values that another tab saved when the tab gains focus again, once the session is read (D33, D41)", async () => {
    await page.viewport(1280, 800);
    const calls: string[] = [];
    let saved: AppearanceValues = DEFAULT_APPEARANCE;
    const client = fakeClient({
      getSession: () => {
        calls.push("getSession");
        return Promise.resolve(SESSION_IN_COMPANY);
      },
      getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
      getMyAppearance: () => {
        calls.push("getMyAppearance");
        return Promise.resolve({ source: "own", values: saved });
      },
    });
    await frameAt("/", client);
    calls.length = 0;
    // Another tab saved the switch off.
    saved = { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false };
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => calls).toEqual(["getSession", "getMyAppearance"]);
    await pause(50);
    document.body.focus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
  });

  it("takes another tab's later save on its return after its own change was saved, and keeps the values when that read fails", async () => {
    await page.viewport(1280, 800);
    let saved: AppearanceValues = DEFAULT_APPEARANCE;
    let fail = false;
    const getMyAppearance = vi.fn(() => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve<MyAppearance>({ source: "own", values: saved })));
    const { client } = shortcutsClient(getMyAppearance, (values) => {
      saved = values;
      return Promise.resolve({ source: "own", values });
    });
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    // Another tab saved the switch on again, after this tab's save.
    saved = DEFAULT_APPEARANCE;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMyAppearance.mock.calls.length).toBe(2);
    await pause(50);
    document.body.focus();
    await userEvent.keyboard("?");
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    // A read on the next return that fails keeps the values, as the session's read on a return does.
    fail = true;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMyAppearance.mock.calls.length).toBe(3);
    await pause(50);
    document.body.focus();
    await userEvent.keyboard("?");
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
    expect(dialog().getByRole("alert").elements()).toEqual([]);
  });

  it("keeps its saved values when a read that began before the save answers after it", async () => {
    await page.viewport(1280, 800);
    const held = deferred<MyAppearance>();
    const getMyAppearance = vi.fn(() => (getMyAppearance.mock.calls.length === 1 ? Promise.resolve(MY_APPEARANCE) : held.promise));
    const { client } = shortcutsClient(getMyAppearance);
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    // The tab comes back while the change waits: the read again runs, and every read after the first is held.
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMyAppearance.mock.calls.length).toBeGreaterThan(1);
    wait.end();
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    // The server read the values before the save.
    held.resolve(MY_APPEARANCE);
    await pause(100);
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
  });

  it("turns the one-key shortcuts off at once, and saves every value through updateMyAppearance 400 ms after the last change, with a new key (D33)", async () => {
    await page.viewport(1280, 800);
    const { client, updateMyAppearance } = shortcutsClient();
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    await singleKey().click();
    await singleKey().click();
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saving"));
    // Each change starts the wait of 400 ms again: one save waits, after the last change.
    expect(wait.lengths()).toEqual([SAVE_AFTER_MS, SAVE_AFTER_MS, SAVE_AFTER_MS]);
    expect(wait.waiting()).toBe(1);
    expect(updateMyAppearance).not.toHaveBeenCalled();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    expect(updateMyAppearance.mock.calls[0]?.[0]).toEqual({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: false });
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    document.body.focus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    // A second change is a new save, with a key of its own.
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(2);
    expect(updateMyAppearance.mock.calls[1]?.[0]).toEqual(DEFAULT_APPEARANCE);
    expect(updateMyAppearance.mock.calls[1]?.[1].idempotencyKey).not.toBe(updateMyAppearance.mock.calls[0]?.[1].idempotencyKey);
  });

  it("saves with the page's own wait, once it has run", async () => {
    await page.viewport(1280, 800);
    const { client, updateMyAppearance } = shortcutsClient();
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    await expect.poll(() => updateMyAppearance.mock.calls.length, { timeout: SAVE_AFTER_MS + 2000 }).toBe(1);
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
  });

  it("says under the switch that a failed save could not save, keeps the change in the browser, and tries again at the next change", async () => {
    await page.viewport(1280, 800);
    let fail = true;
    const { client, updateMyAppearance } = shortcutsClient(undefined, (values) => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve({ source: "own", values })));
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    const status = dialog().getByRole("status");
    await expect.element(status).toHaveTextContent(t("appearance.save-failed"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
    fail = false;
    await singleKey().click();
    await singleKey().click();
    wait.end();
    await expect.element(status).toHaveTextContent(t("appearance.saved"));
    expect(updateMyAppearance).toHaveBeenCalledTimes(2);
    expect(updateMyAppearance.mock.calls[1]?.[0]).toEqual({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: false });
  });

  it.each(["the user menu", "?"] as const)("closes the sheet under 768 px and opens the dialog from %s, and gives focus to Öppna menyn when it closes", async (how) => {
    await page.viewport(360, 740);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    const toggle = page.getByRole("button", { name: t("frame.open-menu"), exact: true });
    if (how === "?") {
      await toggle.click();
      await expect.element(page.getByRole("dialog", { name: t("frame.menu") })).toBeVisible();
      await userEvent.keyboard("?");
    } else {
      await chooseInUserMenu(t("user-menu.shortcuts"));
    }
    await expect.element(close()).toHaveFocus();
    // The sheet has closed: dialogs never stack.
    await expect.poll(() => document.querySelector("[data-mobile=true]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(toggle).toHaveFocus();
  });

  it("opens with ? while no control has focus, and gives focus back to the page as it was", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("?");
    await expect.element(close()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    // No control had focus, and none has it now.
    expect(document.activeElement).toBe(document.body);
  });

  it.each(["{Control>}?{/Control}", "{Alt>}?{/Alt}", "{Meta>}?{/Meta}"])("does nothing on ? with a modifier, %s, since a one-key shortcut is one character alone (rules.md, section 9)", async (keys) => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    document.body.focus();
    await userEvent.keyboard(keys);
    await pause(100);
    expect(dialog().elements()).toEqual([]);
    // The same ? alone opens it, so the switch is on and the page lists ?.
    await userEvent.keyboard("?");
    await expect.element(dialog()).toBeVisible();
  });

  it("sends a change that waits for its 400 ms at once when the frame goes, so none is lost", async () => {
    await page.viewport(1280, 800);
    const { client, updateMyAppearance } = shortcutsClient();
    const shown = await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    expect(wait.waiting()).toBe(1);
    await shown.unmount();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    expect(updateMyAppearance.mock.calls[0]?.[0]).toEqual({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: false });
  });

  it("keeps the status of the later change when an earlier save answers after it", async () => {
    await page.viewport(1280, 800);
    const first = deferred<MyAppearance>();
    let calls = 0;
    const { client } = shortcutsClient(undefined, (values) => {
      calls += 1;
      return calls === 1 ? first.promise : Promise.resolve({ source: "own", values });
    });
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await expect.poll(() => calls).toBe(1);
    await singleKey().click();
    first.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false } });
    await pause(100);
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saving"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
    wait.end();
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
  });

  it("needs the frame's Shortcuts to open Kortkommandon", async () => {
    function Lost() {
      useOpenShortcuts();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const shown = await render(
      <Caught>
        <Lost />
      </Caught>,
    );
    expect(shown.container.querySelector("output[data-error]")?.getAttribute("data-error")).toBe("useOpenShortcuts needs the frame's Shortcuts.");
  });
});
