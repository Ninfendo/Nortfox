// SPDX-License-Identifier: AGPL-3.0-only

// Kortkommandon (issue #13, I32's screen half; plan 2.8; docs/design/
// app-shell.md, Kortkommandon; rules.md, section 9; D29 and D33). ? and
// "Kortkommandon" in the user menu open a dialog that lists the keys the
// current page serves, with focus on "Stäng"; Esc closes it, and focus goes
// back to the opener. Over the open company switcher, Esc and "Stäng" both
// leave the switcher open. ? does nothing with Ctrl, Alt or Meta, in a field, on
// a page that lists no ?, while the switch "Kortkommandon med en tangent" is
// off, and until getMyAppearance has given the switch's value, whose place
// is busy meanwhile, with a skeleton after 300 ms. A failed read shows its
// kind, with "Kopiera fel-ID" for a 500's error id; "Försök igen" stays,
// busy and focused, while it reads again, and the switch that comes takes
// its focus. The switch is
// on by default; a change works at once, and is saved through
// updateMyAppearance with every value, 400 ms after the last change, with a
// new key, one save at a time. A change holds in the frame of another
// company too, whether it waits, is being saved or was saved there meanwhile
// (appearance-changes.tsx). A failed save says so under the switch, in
// theming.md's words, and the next change tries again. Another tab's save
// holds once the tab gains focus again and the session has been read (D33,
// D41).
// Under 768 px, from the sheet and with ? while it is open, the sheet closes
// and the dialog opens, and when it closes focus goes to "Öppna menyn", as it
// does when the window went under 768 px meanwhile and took the opener away.
// A ? while the dialog closes opens it again with the opener it had. In
// forced colours the switch's knob stands out from its track. The people and
// companies are made up.

import type { AppearanceValues, MyAppearance, Session } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ANOTHER_IN_COMPANY, MY_APPEARANCE, SYSTEM_APPEARANCE, SESSION_IN_B, SESSION_IN_COMPANY, companiesPage, COMPANY, COMPANY_B, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { chooseInUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { useFrameAppearance } from "../app/appearance.ts";
import { SAVE_AFTER_MS, useAppearanceChanges } from "../app/appearance-changes.tsx";
import { usePersonLook } from "../app/person-look.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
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

/** A pattern of a company's name at the start of a button's, which shows more after it. */
const startOfCompany = (name: string) => new RegExp(`^${name}`, "u");

/** Turns the switch in Kortkommandon, and closes the dialog. */
async function turnOff(): Promise<void> {
  await chooseInUserMenu(t("user-menu.shortcuts"));
  await singleKey().click();
  await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog()).not.toBeInTheDocument();
}

/** Presses ? where focus is in no field, and expects no dialog. */
async function expectNoHelp(): Promise<void> {
  document.body.focus();
  await userEvent.keyboard("?");
  await pause(100);
  expect(dialog().elements()).toEqual([]);
}

/** Switches to COMPANY_B with the switcher. */
async function switchToB(): Promise<void> {
  await page.getByRole("button", { name: startOfCompany(COMPANY.name) }).click();
  await page.getByRole("option", { name: startOfCompany(COMPANY_B.name) }).click();
  await expect.element(page.getByRole("button", { name: startOfCompany(COMPANY_B.name) })).toBeVisible();
}

/** A client whose session moves: to COMPANY_B by the switcher, and to another session, or a failed read, by another tab's news. The server's values are the defaults until the test says that a save has committed. */
function movingClient(save: Save) {
  let session: () => Promise<Session> = () => Promise.resolve(SESSION_IN_COMPANY);
  // A read that begins after a save's answer gives what the server saved.
  let saved = MY_APPEARANCE;
  const updateMyAppearance = vi.fn<Save>(async (...sent) => {
    saved = await save(...sent);
    return saved;
  });
  const getMyAppearance = vi.fn(() => Promise.resolve(saved));
  const tell = (next: () => Promise<Session>) => {
    session = next;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    other.close();
  };
  return {
    updateMyAppearance,
    getMyAppearance,
    become: (next: Session) => {
      tell(() => Promise.resolve(next));
    },
    fail: () => {
      tell(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    },
    client: fakeClient({
      getSession: () => session(),
      getMe: () => session().then((now) => meIn(now, [])),
      getMyAppearance,
      updateMyAppearance,
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: () => {
        session = () => Promise.resolve(SESSION_IN_B);
        return Promise.resolve(SESSION_IN_B);
      },
    }),
  };
}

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

  it.each([
    ["a click on Stäng", () => close().click()],
    ["Enter on Stäng", () => userEvent.keyboard("{Enter}")],
    ["Esc", () => userEvent.keyboard("{Escape}")],
    [
      "Esc after a click in the dialog",
      async () => {
        await dialog().getByRole("heading", { name: t("shortcuts.title") }).click();
        await userEvent.keyboard("{Escape}");
      },
    ],
  ] as const)("leaves the company switcher open when it came over it and %s closes it, with focus back on the link that had it", async (_how, closes) => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    await page.getByRole("button", { name: startOfCompany(COMPANY.name) }).click();
    const switcher = page.getByRole("dialog", { name: t("companies.switch"), exact: true });
    await expect.element(page.getByRole("combobox", { name: t("companies.search") })).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    const link = switcher.getByRole("link", { name: t("companies.all") });
    await expect.element(link).toHaveFocus();
    await userEvent.keyboard("?");
    await expect.element(close()).toHaveFocus();
    await closes();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(link).toHaveFocus();
    await pause(100);
    await expect.element(switcher).toBeVisible();
    await expect.element(link).toHaveFocus();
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
    // The switch's place loads: busy at once. The skeleton's 300 ms are loading.browser.test.tsx's, with a fake clock.
    expect(place()).not.toBeNull();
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
    failure = refusal(403, "permission-missing", "Made-up detail of permission-missing.", { permission: "users:read" });
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(dialog().getByRole("alert").getByText(t("not-allowed.needs", { permission: t("permission.users:read") }))).toBeVisible();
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

  it("keeps its saved values when a read that the server answered before the save comes after it", async () => {
    await page.viewport(1280, 800);
    const held = deferred<MyAppearance>();
    const save = deferred<MyAppearance>();
    // The return's read is held, and one that begins after the save gives what the server saved.
    const getMyAppearance = vi.fn(() => save.promise);
    getMyAppearance.mockResolvedValueOnce(MY_APPEARANCE).mockReturnValueOnce(held.promise);
    const { client, updateMyAppearance } = shortcutsClient(getMyAppearance, () => save.promise);
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    // The tab comes back while the save runs, and reads the values again.
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getMyAppearance.mock.calls.length).toBeGreaterThan(1);
    save.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false } });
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
    expect(wait.lengths()).toEqual([400, 400, 400]);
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

  it("saves the person's other values as they were, not the default ones, since the save replaces them all (D33)", async () => {
    await page.viewport(1280, 800);
    const own: AppearanceValues = { ...DEFAULT_APPEARANCE, style: "lyra", mode: "dark", density: "standard", numberFormat: "comma-point" };
    for (const key of ["style", "mode", "density", "numberFormat"] as const) {
      expect(own[key]).not.toBe(DEFAULT_APPEARANCE[key]);
    }
    const { client, updateMyAppearance } = shortcutsClient(() => Promise.resolve({ source: "own", values: own }));
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    expect(updateMyAppearance.mock.calls[0]?.[0]).toEqual({ ...own, singleKeyShortcuts: false });
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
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

  it("gives focus to Öppna menyn when the window went under 768 px while the dialog was open, which took the user menu away", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(close()).toHaveFocus();
    await page.viewport(500, 800);
    // The dialog, a modal one, hides the page behind it from getByRole.
    await expect.poll(() => document.querySelector("[data-sidebar=footer]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: t("frame.open-menu") })).toHaveFocus();
  });

  it("opens again with ? while it closes, and still gives focus back to what opened it first", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    // Not the menu's toggle, which takes the focus of an opener that has gone.
    const opener = userMenuButton();
    (opener.element() as HTMLElement).focus();
    await userEvent.keyboard("?");
    await expect.element(close()).toHaveFocus();
    // The dialog closes once its fade has ended: one that runs for a minute holds it there, however loaded the machine is.
    const held = dialog().element().animate([{ opacity: 1 }, { opacity: 0.5 }], 60_000);
    const closing = () => document.querySelector("[data-slot=dialog-content][data-closed]");
    await userEvent.keyboard("{Escape}");
    await expect.poll(closing).not.toBeNull();
    // It still has the focus when ? comes.
    expect(closing()?.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("?");
    await expect.poll(closing).toBeNull();
    held.cancel();
    await expect.element(close()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(opener).toHaveFocus();
  });

  it.each(["light", "dark"] as const)("draws the switch's knob in another colour than its track in a %s contrast theme, on and off, so its side can be seen", async (scheme) => {
    await page.viewport(1280, 800);
    await setColourScheme(scheme);
    await setForcedColours("active");
    try {
      const { client } = shortcutsClient(() => Promise.resolve(SYSTEM_APPEARANCE));
      await frameAt("/", client);
      await chooseInUserMenu(t("user-menu.shortcuts"));
      await expect.element(singleKey()).toBeVisible();
      const track = singleKey().element();
      const knob = track.querySelector("[data-slot=switch-thumb]") ?? track;
      const sides: number[] = [];
      for (const checked of ["true", "false"]) {
        await expect.element(singleKey()).toHaveAttribute("aria-checked", checked);
        await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running").length).toBe(0);
        expect(getComputedStyle(knob).backgroundColor).not.toBe(getComputedStyle(track).backgroundColor);
        expect(getComputedStyle(knob).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
        sides.push(knob.getBoundingClientRect().left);
        await singleKey().click();
      }
      expect(sides[0]).toBeGreaterThan(sides[1] ?? 0);
    } finally {
      await setForcedColours("none");
      await setColourScheme("light");
    }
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

  it("keeps a change that waits for its 400 ms when the tab goes to the company picker's page, and saves it from there, so none is lost", async () => {
    await page.viewport(1280, 800);
    const { client, updateMyAppearance } = shortcutsClient();
    await frameAt("/", client);
    const wait = holdSaveWait();
    await turnOff();
    await page.getByRole("button", { name: startOfCompany(COMPANY.name) }).click();
    await page.getByRole("link", { name: t("companies.all") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    expect(wait.waiting()).toBe(1);
    expect(updateMyAppearance).not.toHaveBeenCalled();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    expect(updateMyAppearance.mock.calls[0]?.[0]).toEqual({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: false });
  });

  it("holds the switch off in the frame of another company while its save runs, and once it has succeeded there, though that frame's read was answered before the save", async () => {
    await page.viewport(1280, 800);
    const save = deferred<MyAppearance>();
    const { client, updateMyAppearance, getMyAppearance } = movingClient(() => save.promise);
    await frameAt("/", client);
    const wait = holdSaveWait();
    await turnOff();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    await switchToB();
    // The server answers the new frame's read with the values from before the save, which has not committed.
    await expect.poll(() => getMyAppearance.mock.calls.length).toBe(2);
    await expectNoHelp();
    save.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false } });
    await pause(100);
    await expectNoHelp();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    expect(updateMyAppearance).toHaveBeenCalledTimes(1);
  });

  it("sends one save at a time: the last change goes once the running save has ended, with a key of its own, so the last change is what the server holds", async () => {
    await page.viewport(1280, 800);
    const saves = [deferred<MyAppearance>(), deferred<MyAppearance>()];
    let calls = 0;
    const { client, updateMyAppearance } = shortcutsClient(undefined, () => {
      calls += 1;
      return saves[calls - 1]?.promise ?? Promise.reject(new Error("One save too many."));
    });
    await frameAt("/", client);
    const wait = holdSaveWait();
    await turnOff();
    wait.end();
    await expect.poll(() => calls).toBe(1);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await pause(100);
    // The first save runs: the second waits for it.
    expect(calls).toBe(1);
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saving"));
    saves[0]?.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false } });
    await expect.poll(() => calls).toBe(2);
    expect(updateMyAppearance.mock.calls[1]?.[0]).toEqual(DEFAULT_APPEARANCE);
    expect(updateMyAppearance.mock.calls[1]?.[1].idempotencyKey).not.toBe(updateMyAppearance.mock.calls[0]?.[1].idempotencyKey);
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saving"));
    saves[1]?.resolve({ source: "own", values: DEFAULT_APPEARANCE });
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
  });

  it("sends the last of three changes alone after the running save, though the second had waited for that save already", async () => {
    await page.viewport(1280, 800);
    const saves = [deferred<MyAppearance>(), deferred<MyAppearance>()];
    let calls = 0;
    const off = { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false };
    const { client, updateMyAppearance } = shortcutsClient(undefined, () => {
      calls += 1;
      return saves[calls - 1]?.promise ?? Promise.reject(new Error("One save too many."));
    });
    await frameAt("/", client);
    const wait = holdSaveWait();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await expect.poll(() => calls).toBe(1);
    // On again, whose 400 ms end while the first save runs, and then off, whose 400 ms still run when that save ends.
    await singleKey().click();
    wait.end();
    await singleKey().click();
    saves[0]?.resolve({ source: "own", values: off });
    await pause(100);
    expect(calls).toBe(1);
    wait.end();
    await expect.poll(() => calls).toBe(2);
    saves[1]?.resolve({ source: "own", values: off });
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    await pause(100);
    expect(updateMyAppearance.mock.calls.map(([values]) => values)).toEqual([off, off]);
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "false");
  });

  it("sends a change that waits for a running save when that save fails too", async () => {
    await page.viewport(1280, 800);
    const first = deferred<MyAppearance>();
    let calls = 0;
    const { client, updateMyAppearance } = shortcutsClient(undefined, (values) => {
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
    wait.end();
    first.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.poll(() => calls).toBe(2);
    expect(updateMyAppearance.mock.calls[1]?.[0]).toEqual(DEFAULT_APPEARANCE);
    await expect.element(dialog().getByRole("status")).toHaveTextContent(t("appearance.saved"));
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
  });

  it("drops a change that waits, and what a running save answers, once another person has signed in: nothing of the last person's is sent for them", async () => {
    await page.viewport(1280, 800);
    const save = deferred<MyAppearance>();
    const { client, updateMyAppearance, become } = movingClient(() => save.promise);
    await frameAt("/", client);
    const wait = holdSaveWait();
    await turnOff();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    // One change more waits for the running save, and one for its 400 ms.
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await singleKey().click();
    wait.end();
    await singleKey().click();
    expect(wait.waiting()).toBe(1);
    become(ANOTHER_IN_COMPANY);
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    expect(wait.waiting()).toBe(0);
    save.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false } });
    await pause(100);
    expect(updateMyAppearance).toHaveBeenCalledTimes(1);
    await chooseInUserMenu(t("user-menu.shortcuts"), ANOTHER_IN_COMPANY.user.name);
    await expect.element(singleKey()).toHaveAttribute("aria-checked", "true");
    await expect.element(dialog().getByRole("status")).toHaveTextContent("");
  });

  it("goes on with a change that waits while the session could not be read, which is no change of the person", async () => {
    await page.viewport(1280, 800);
    const { client, updateMyAppearance, fail, become } = movingClient((values) => Promise.resolve({ source: "own", values }));
    await frameAt("/", client);
    const wait = holdSaveWait();
    await turnOff();
    fail();
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    expect(wait.waiting()).toBe(1);
    // The next news brings a read that succeeds, and the same person's frame.
    become(SESSION_IN_COMPANY);
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await expectNoHelp();
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
  });

  it("can be read to its end in a low window: Stäng scrolls into view at 640 x 360, as in a window of 1280 x 720 at 200 %", async () => {
    await page.viewport(640, 360);
    const { client } = shortcutsClient(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"), { errorId: "0c0ffee0-0000-4000-8000-0000000000e5" })));
    await frameAt("/", client);
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await expect.element(close()).toHaveFocus();
    close().element().scrollIntoView({ block: "nearest" });
    // The dialog's opening ends first: it zooms from 95 %.
    await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running").length).toBe(0);
    const button = close().element().getBoundingClientRect();
    expect(button.top).toBeGreaterThanOrEqual(0);
    expect(button.bottom).toBeLessThanOrEqual(360);
    const box = dialog().element();
    expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(360);
    expect(box.scrollWidth).toBe(box.clientWidth);
    // Its start is still there above it.
    box.scrollTo({ top: 0 });
    expect(dialog().getByRole("heading").element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  });

  it("does nothing on ? while it is open, so Esc still gives focus back to what opened it", async () => {
    await page.viewport(1280, 800);
    const { client } = shortcutsClient();
    await frameAt("/", client);
    (userMenuButton().element() as HTMLElement).focus();
    await userEvent.keyboard("?");
    await expect.element(close()).toHaveFocus();
    await userEvent.keyboard("?");
    await pause(100);
    expect(dialog().elements()).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(userMenuButton()).toHaveFocus();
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

  it("needs an AppearanceChangesProvider for a change of the switch, which keeps it above the routes", async () => {
    function Lost() {
      useAppearanceChanges();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const shown = await render(
      <Caught>
        <Lost />
      </Caught>,
    );
    expect(shown.container.querySelector("output[data-error]")?.getAttribute("data-error")).toBe("useAppearanceChanges needs an AppearanceChangesProvider.");
  });

  it("needs the frame around what shows or puts on the page the person's appearance", async () => {
    function LostControls() {
      useFrameAppearance();
      return null;
    }
    function LostLook() {
      usePersonLook("made-up", undefined, true);
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const shown = await render(
      <>
        <Caught>
          <LostControls />
        </Caught>
        <Caught>
          <LostLook />
        </Caught>
      </>,
    );
    expect([...shown.container.querySelectorAll("output[data-error]")].map((output) => output.getAttribute("data-error"))).toEqual([
      "useFrameAppearance needs the frame's AppearanceContext.",
      "usePersonLook needs a PersonLookProvider.",
    ]);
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
