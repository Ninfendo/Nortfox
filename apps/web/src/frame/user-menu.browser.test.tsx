// SPDX-License-Identifier: AGPL-3.0-only

// The user menu (issue #13; plan 2.8; docs/design/app-shell.md, User menu;
// D7 and D54's fourth line; I26's screen half). Its button, at the bottom
// of the sidebar, shows the initials, the name and the current company, not
// the e-mail address. It opens upward as a menu of 272 px, with focus on its
// first item after a click or a key: the header with the name, the company,
// and "Systemadministratör" as a badge where getMe's membership has an admin
// level, so none shows before getMe answers, when it fails, or for a member
// who is none; then Hantera NortFox ID, which opens /me (slice 2g),
// Utseende, which opens the side panel (appearance/panel.browser.test.tsx),
// Språk with the current language, Kortkommandon with ?, a separator, and
// "Logga ut från NortFox". Språk expands Svenska and
// Engelska as radio items: choosing one calls updateMe with a key, loads its
// texts, and the page is in that language at once, <html lang> too, with
// the menu closed and a confirmation in the frame's status. A failure shows
// at the top of the content area, with "Försök igen" on the same key, also
// in the frame that a move to another company brings while it runs, and so
// does a failed logout, whose "Försök igen" sends a new key there
// (login.md, section 1). The same language chosen again while its change
// runs sends nothing more, and the other one is sent after it. Another
// tab's language, read on the tab's return, leaves no confirmation or
// failure that it makes untrue.
// Under 768 px a language chosen in the sheet closes the sheet, so its
// confirmation or its failure is seen and read, and focus goes to "Öppna
// menyn". While offline, Språk's items and the logout say "Kräver
// anslutning". The people and companies are made up.

import type { Me, Profile, ProgramGrant, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { initialsOf } from "@nortfox/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, NO_LINKS, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { FOCUS_RING, focusRingOf } from "../../test/focus-ring.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { renderApp } from "../../test/render-app.tsx";
import { coveredOrHidden } from "../../test/seen.ts";
import { openUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../me/routes.tsx";

const { t } = translator("sv", sv);
const english = translator("en", en);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** A name that starts with `text`, as an item's does that shows more on its right, such as Språk's language. */
const starting = (text: string) => new RegExp(`^${text}`, "u");

/** getMe of a system administrator of the session's company. */
function adminMe(session: Session): Me {
  return { ...meIn(session, []), membership: { id: "0c0ffee0-0000-4000-8000-0000000000a1", companyId: COMPANY.id, status: "active", adminLevel: "admin", idleTimeout: 120, roles: [], programs: [], programsAdministered: [] } };
}

/** getMe of a member of the session's company who is no system administrator there: a plain member, or one with the auditor program. */
function memberMe(session: Session, programs: readonly ProgramGrant[]): Me {
  return { ...meIn(session, []), membership: { id: "0c0ffee0-0000-4000-8000-0000000000a2", companyId: COMPANY.id, status: "active", idleTimeout: 120, roles: [], programs, programsAdministered: [] } };
}

/** updateMe's answer: the person with the language given. */
function profileIn(language: "sv" | "en"): Profile {
  return { user: { ...SESSION.user, language }, twoStep: "new_device_90_days", oidcLinks: [] } as unknown as Profile;
}

function frameClient(me: () => Promise<Me> = () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), more: Parameters<typeof fakeClient>[0] = {}) {
  return fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: me, getMyAppearance: () => Promise.resolve(MY_APPEARANCE), ...more });
}

afterEach(async () => {
  vi.restoreAllMocks();
  // The data cache hears the browser's online event too, and pauses its reads while offline: the next test starts online.
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

describe("the user menu", () => {
  it("shows the initials, the name and the current company on its button, not the e-mail address (D54)", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(), "/");
    const button = userMenuButton();
    await expect.element(button).toBeVisible();
    const text = button.element().textContent;
    expect(text).toContain(initialsOf(SESSION.user.name));
    expect(text).toContain(SESSION.user.name);
    expect(text).toContain(COMPANY.name);
    expect(text).not.toContain(SESSION.user.email);
    expect(document.querySelector("[data-sidebar=footer]")?.contains(button.element())).toBe(true);
  });

  it("opens upward as a menu of 272 px: the name, the company, the badge of a system administrator, and Hantera NortFox ID, Utseende, Språk, Kortkommandon and Logga ut in order", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.resolve(adminMe(SESSION_IN_COMPANY))), "/");
    await openUserMenu();
    const menu = page.getByRole("menu");
    const box = menu.element().getBoundingClientRect();
    expect(box.width).toBe(272);
    expect(box.bottom).toBeLessThanOrEqual(userMenuButton().element().getBoundingClientRect().top);
    await expect.element(menu.getByText(t("companies.system-administrator"))).toBeVisible();
    // The header, the first of the menu's parts, holds these alone: no e-mail address, as on the button (D54).
    expect(menu.element().firstElementChild?.textContent).toBe(`${SESSION.user.name}${COMPANY.name}${t("companies.system-administrator")}`);
    expect(menu.element().textContent).not.toContain(SESSION.user.email);
    // A separator under the header and one before the logout, and none between the entries.
    const parts = [...menu.element().querySelectorAll("[role=separator], [role=menuitem]")];
    expect(parts.map((part) => (part.getAttribute("role") === "separator" ? "a separator" : part.textContent))).toEqual([
      "a separator",
      "Hantera NortFox ID",
      t("appearance.title"),
      `${t("user-menu.language")}${t("language.sv")}`,
      `${t("user-menu.shortcuts")}${t("shortcuts.key.help")}`,
      "a separator",
      t("session.logout"),
    ]);
    await userEvent.keyboard("{Escape}");
    await expect.element(userMenuButton()).toHaveFocus();
  });

  it.each(["a click", "Enter"] as const)("opens with focus on its first item, Hantera NortFox ID, after %s, and the arrows move on from there (app-shell.md)", async (how) => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(), "/");
    const button = userMenuButton();
    await expect.element(button).toBeVisible();
    if (how === "a click") {
      await button.click();
    } else {
      button.element().focus();
      await userEvent.keyboard("{Enter}");
    }
    await expect.element(page.getByRole("menu")).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: t("user-menu.nortfox-id"), exact: true })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: t("appearance.title") })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: starting(t("user-menu.language")) })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    await expect.element(page.getByRole("menuitem", { name: t("user-menu.nortfox-id"), exact: true })).toHaveFocus();
  });

  it.each([
    [1280, "a click"],
    [1280, "Enter"],
    [360, "a click"],
  ] as const)("Hantera NortFox ID is the first entry, with its icon, and opens /me: at %i px, with %s (slice 2g, E1)", async (width, how) => {
    await page.viewport(width, 740);
    const app = await renderApp(frameClient(undefined, { getOperatorLinks: () => Promise.resolve(NO_LINKS), getLoginMethods: () => Promise.resolve(NO_METHODS) }), "/");
    await openUserMenu();
    const first = page.getByRole("menu").getByRole("menuitem").first();
    expect(first.element().textContent).toBe("Hantera NortFox ID");
    expect(first.element().querySelector("svg.lucide-user-round-cog")?.getAttribute("aria-hidden")).toBe("true");
    if (how === "a click") {
      await first.click();
    } else {
      await expect.element(first).toHaveFocus();
      await userEvent.keyboard("{Enter}");
    }
    await expect.element(page.getByRole("heading", { level: 1, name: "Hantera ditt NortFox ID", exact: true })).toBeVisible();
    expect(app.location()).toBe("/me");
    // The menu, and the sheet under 768 px, go with the frame.
    expect(page.getByRole("menu").elements()).toEqual([]);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(document.querySelector("[data-sidebar]")).toBeNull();
  });

  it.each([360, 1280])("opens the side panel Utseende from its second item at %i px, with the menu closed", async (width) => {
    await page.viewport(width, 800);
    await renderApp(frameClient(), "/");
    await openUserMenu();
    await expect.element(page.getByRole("menuitem", { name: t("user-menu.nortfox-id"), exact: true })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: t("appearance.title") })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const panel = page.getByRole("dialog", { name: t("appearance.title"), exact: true });
    await expect.element(panel).toBeVisible();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(panel.getByRole("button", { name: t("dialog.close") })).toHaveFocus();
  });

  it("shows no badge before getMe answers, and none when it fails", async () => {
    await page.viewport(1280, 800);
    const me = deferred<Me>();
    await renderApp(frameClient(() => me.promise), "/");
    await openUserMenu();
    expect(page.getByRole("menu").getByText(t("companies.system-administrator")).elements()).toEqual([]);
    me.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.element(page.getByRole("alert").getByText(t("frame.me-failed"))).toBeVisible();
    expect(page.getByRole("menu").getByText(t("companies.system-administrator")).elements()).toEqual([]);
  });

  const AUDITOR: ProgramGrant = { program: "auditor", permissions: [], full: true, grantedAt: "2026-01-05T09:00:00Z", expiresAt: "2026-02-04T09:00:00Z" };

  it.each([
    ["a plain member", []],
    ["a member with the auditor program", [AUDITOR]],
  ] as const)("shows no badge to %s, who is no system administrator, once getMe has answered", async (_who, programs) => {
    await page.viewport(1280, 800);
    const getMe = vi.fn(() => Promise.resolve(memberMe(SESSION_IN_COMPANY, programs)));
    await renderApp(frameClient(getMe), "/");
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    // getMe has answered: the frame's menu no longer loads.
    const nav = page.getByRole("navigation", { name: t("frame.menu") });
    await expect.element(nav).toBeVisible();
    await expect.poll(() => nav.element().getAttribute("aria-busy")).toBeNull();
    await openUserMenu();
    expect(page.getByRole("menu").element().firstElementChild?.textContent).toBe(`${SESSION.user.name}${COMPANY.name}`);
    expect(page.getByRole("menu").element().textContent).not.toContain(SESSION.user.email);
    expect(page.getByRole("menu").getByText(t("companies.system-administrator")).elements()).toEqual([]);
  });

  it("shows the app's one focus ring on its button and on the menu's entries: the outline in --ring, and no ring of the sidebar's own (rules.md, section 9; #207)", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(), "/");
    await expect.element(userMenuButton()).toBeVisible();
    (userMenuButton().element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    const entry = page.getByRole("navigation", { name: t("frame.menu") }).getByRole("link", { name: "Mitt utseende" });
    await expect.element(entry).toHaveFocus();
    await expect.poll(() => focusRingOf(entry.element())).toEqual(FOCUS_RING);
    await userEvent.keyboard("{Tab}");
    await expect.element(userMenuButton()).toHaveFocus();
    await expect.poll(() => focusRingOf(userMenuButton().element())).toEqual(FOCUS_RING);
  });

  it("shows the focus of its button with an outline in the system's own colour in a contrast theme (rules.md, section 9)", async () => {
    await page.viewport(1280, 800);
    await setForcedColours("active");
    try {
      await renderApp(frameClient(), "/");
      await expect.element(userMenuButton()).toBeVisible();
      (userMenuButton().element() as HTMLElement).focus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Tab}");
      await expect.element(userMenuButton()).toHaveFocus();
      const style = getComputedStyle(userMenuButton().element());
      expect([style.outlineStyle, style.outlineWidth, style.boxShadow]).toEqual(["solid", "2px", "none"]);
      // Without focus, no entry of the menu has an outline that looks as focus does.
      const start = page.getByRole("navigation", { name: t("frame.menu") }).getByRole("link", { name: t("start.title") });
      const still = getComputedStyle(start.element());
      expect(still.outlineStyle === "none" || still.outlineWidth === "0px").toBe(true);
    } finally {
      await setForcedColours("none");
    }
  });

  it("switches the language with Språk at once: updateMe with a key, the page in English, lang too, the menu closed and the change confirmed (I26)", async () => {
    await page.viewport(1280, 800);
    const updateMe = vi.fn<(input: { readonly language?: "sv" | "en" }, options: { readonly idempotencyKey: string }) => Promise<Profile>>(() => Promise.resolve(profileIn("en")));
    await renderApp(frameClient(undefined, { updateMe }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await openUserMenu();
    const language = page.getByRole("menuitem", { name: starting(t("user-menu.language")) });
    await expect.element(language).toHaveAttribute("aria-expanded", "false");
    await language.click();
    await expect.element(language).toHaveAttribute("aria-expanded", "true");
    await expect.element(page.getByRole("menuitemradio", { name: t("language.sv") })).toHaveAttribute("aria-checked", "true");
    await expect.element(page.getByRole("menuitemradio", { name: t("language.en") })).toHaveAttribute("aria-checked", "false");
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    expect(updateMe).toHaveBeenCalledTimes(1);
    expect(updateMe.mock.calls[0]?.[0]).toEqual({ language: "en" });
    expect(updateMe.mock.calls[0]?.[1].idempotencyKey).toMatch(UUID);
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    // The toggle, the menu and the user menu are English now; english.browser.test.tsx reads every other screen.
    await expect.element(page.getByRole("button", { name: english.t("frame.menu"), exact: true })).toBeVisible();
    await expect.element(page.getByRole("navigation", { name: english.t("frame.menu") })).toBeVisible();
    await openUserMenu();
    await expect.element(page.getByRole("menuitem", { name: `${english.t("user-menu.language")} ${english.t("language.en")}` })).toBeVisible();
    expect(page.getByRole("menu").element().textContent).not.toContain(t("user-menu.language"));
  });

  it("shows a failed Språk at the top of the content area once the menu has closed, and Försök igen sends the same key", async () => {
    await page.viewport(1280, 800);
    const keys: string[] = [];
    const updateMe = vi.fn((_input: { readonly language?: "sv" | "en" }, { idempotencyKey }: { readonly idempotencyKey: string }) => {
      keys.push(idempotencyKey);
      return keys.length === 1 ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(profileIn("en"));
    });
    await renderApp(frameClient(undefined, { updateMe }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    const failed = page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") });
    await expect.element(failed).toBeVisible();
    expect(document.querySelector("#content")?.contains(failed.element())).toBe(true);
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    expect(document.documentElement.lang).toBe("sv");
    await failed.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("sends no second change of the language while the first runs, so no refusal stays once it has succeeded", async () => {
    await page.viewport(1280, 800);
    const first = deferred<Profile>();
    const running = new Set<string>();
    // The server refuses a key that a request still runs with (docs/api.md).
    const updateMe = vi.fn((_input: { readonly language?: "sv" | "en" }, { idempotencyKey }: { readonly idempotencyKey: string }) => {
      if (running.has(idempotencyKey)) {
        return Promise.reject(refusal(409, "idempotency-key-in-use", "Made-up detail of idempotency-key-in-use."));
      }
      running.add(idempotencyKey);
      return first.promise;
    });
    await renderApp(frameClient(undefined, { updateMe }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    // The change runs: Språk is busy with a spinner in place of its icon, and still takes a click (rules.md, section 5). The
    // menu shows Engelska, the language chosen, and Engelska is chosen again.
    await openUserMenu();
    const entry = page.getByRole("menuitem", { name: starting(t("user-menu.language")) });
    await expect.element(entry).toHaveAttribute("aria-busy", "true");
    expect([...entry.element().querySelectorAll("svg")].map((icon) => icon.getAttribute("data-slot"))).toEqual(["spinner"]);
    await entry.click();
    await expect.element(page.getByRole("menuitemradio", { name: t("language.en") })).toHaveAttribute("aria-checked", "true");
    await expect.element(page.getByRole("menuitemradio", { name: t("language.sv") })).toHaveAttribute("aria-checked", "false");
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updateMe).toHaveBeenCalledTimes(1);
    first.resolve(profileIn("en"));
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await openUserMenu();
    const done = page.getByRole("menuitem", { name: starting(english.t("user-menu.language")) });
    await expect.element(done).not.toHaveAttribute("aria-busy");
    expect(done.element().querySelector("[data-slot=spinner]")).toBeNull();
  });

  it.each(["fails", "succeeds"] as const)("closes the sheet under 768 px when Språk %s from it, so its look is seen and heard, and gives focus to Öppna menyn", async (how) => {
    await page.viewport(360, 740);
    const updateMe = vi.fn(() => (how === "fails" ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(profileIn("en"))));
    await renderApp(frameClient(undefined, { updateMe }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    const look =
      how === "fails" ? page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") }) : page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") });
    await expect.element(look).toBeVisible();
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    expect(coveredOrHidden(look.element())).toEqual([]);
    const toggle = page.getByRole("button", { name: (how === "fails" ? t : english.t)("frame.open-menu"), exact: true });
    await expect.element(toggle).toHaveFocus();
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("says Kräver anslutning on Språk's items and the logout while offline, and sends nothing", async () => {
    await page.viewport(1280, 800);
    const updateMe = vi.fn(() => Promise.resolve(profileIn("en")));
    const logout = vi.fn(() => Promise.resolve());
    await renderApp(frameClient(undefined, { updateMe, logout, getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) }), "/");
    await expect.element(userMenuButton()).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await openUserMenu();
    const out = page.getByRole("menuitem", { name: t("session.logout") });
    await expect.element(out).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(out).toHaveAttribute("aria-disabled", "true");
    // The words show beside the entry too, not only to a screen reader.
    await expect.element(out.getByText(t("outside.needs-connection"))).toBeVisible();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    const englishItem = page.getByRole("menuitemradio", { name: t("language.en") });
    for (const item of [page.getByRole("menuitemradio", { name: t("language.sv") }), englishItem]) {
      await expect.element(item).toHaveAccessibleDescription(t("outside.needs-connection"));
      await expect.element(item).toHaveAttribute("aria-disabled", "true");
      await expect.element(item.getByText(t("outside.needs-connection"))).toBeVisible();
    }
    await englishItem.click({ force: true });
    await out.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updateMe).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it("sends nothing for the language it has, and confirms Svenska in Swedish after a change back", async () => {
    await page.viewport(1280, 800);
    let language: "sv" | "en" = "en";
    const updateMe = vi.fn((input: { readonly language?: "sv" | "en" }) => Promise.resolve(profileIn(input.language ?? language)));
    await renderApp(frameClient(undefined, { updateMe }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.sv") }).click();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    expect(updateMe).not.toHaveBeenCalled();
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    language = "sv";
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(english.t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: english.t("language.sv") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await expect.element(page.getByRole("status").filter({ hasText: t("user-menu.language-is-sv") })).toBeVisible();
    expect(updateMe.mock.calls.map(([input]) => input)).toEqual([{ language: "en" }, { language: "sv" }]);
    expect(document.documentElement.lang).toBe("sv");
  });

  it("drops the answer of a change of the language that comes after the tab's own logout", async () => {
    await page.viewport(1280, 800);
    const answer = deferred<Profile>();
    let signedIn = true;
    await renderApp(
      frameClient(undefined, {
        getSession: () => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(refusal(401, "authentication-required", t("problem.authentication-required")))),
        getLoginMethods: () => Promise.resolve(NO_METHODS),
        getOperatorLinks: () => Promise.resolve(NO_LINKS),
        updateMe: () => answer.promise,
        logout: () => {
          signedIn = false;
          return Promise.resolve();
        },
      }),
      "/",
    );
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await openUserMenu();
    await page.getByRole("menuitem", { name: t("session.logout") }).click();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    answer.resolve(profileIn("en"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(document.documentElement.lang).toBe("sv");
  });
});

/** The person as getSession gives them in `session`, in the language that the last change saved. */
function sessionIn(session: Session, language: "sv" | "en"): Session {
  return { ...session, user: { ...session.user, language } };
}

describe("a change of the language while another change, another tab or a move comes", () => {
  it("sends a later choice of the other language once the running change ends, with a key of its own, so the later choice wins", async () => {
    await page.viewport(1280, 800);
    const first = deferred<Profile>();
    let saved: "sv" | "en" = "sv";
    const calls: { readonly language: "sv" | "en" | undefined; readonly key: string }[] = [];
    const updateMe = vi.fn((input: { readonly language?: "sv" | "en" }, { idempotencyKey }: { readonly idempotencyKey: string }) => {
      calls.push({ language: input.language, key: idempotencyKey });
      if (calls.length === 1) {
        return first.promise;
      }
      saved = input.language ?? saved;
      return Promise.resolve(profileIn(saved));
    });
    await renderApp(frameClient(undefined, { updateMe, getSession: () => Promise.resolve(sessionIn(SESSION_IN_COMPANY, saved)) }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    // While Engelska runs, the menu shows it as chosen, and Svenska is chosen after it.
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await expect.element(page.getByRole("menuitemradio", { name: t("language.en") })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("menuitemradio", { name: t("language.sv") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updateMe).toHaveBeenCalledTimes(1);
    saved = "en";
    first.resolve(profileIn("en"));
    await expect.poll(() => updateMe.mock.calls.length).toBe(2);
    await expect.poll(() => document.documentElement.lang).toBe("sv");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(calls.map(({ language }) => language)).toEqual(["en", "sv"]);
    expect(calls[1]?.key).not.toBe(calls[0]?.key);
    await expect.element(page.getByRole("status").filter({ hasText: t("user-menu.language-is-sv") })).toBeVisible();
    expect(document.body.textContent).not.toContain(english.t("user-menu.language-is-en"));
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("drops the confirmation once the tab reads another tab's change of the language, so no status says English on a Swedish page (D41)", async () => {
    await page.viewport(1280, 800);
    let saved: "sv" | "en" = "sv";
    const updateMe = vi.fn((input: { readonly language?: "sv" | "en" }) => {
      saved = input.language ?? saved;
      return Promise.resolve(profileIn(saved));
    });
    await renderApp(frameClient(undefined, { updateMe, getSession: () => Promise.resolve(sessionIn(SESSION_IN_COMPANY, saved)) }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    // Another tab sets Svenska, and this tab reads the session when it gains focus.
    saved = "sv";
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await expect.poll(() => document.documentElement.lang).toBe("sv");
    const said = page
      .getByRole("status")
      .elements()
      .map((status) => status.textContent);
    expect(said.filter((text) => text.includes(t("user-menu.language-is-en")) || text.includes(english.t("user-menu.language-is-en")))).toEqual([]);
    // The other tab sets Engelska again: this tab's confirmation of its own earlier change does not come back.
    saved = "en";
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.body.textContent).not.toContain(english.t("user-menu.language-is-en"));
  });

  it("drops a failed change of the language once the tab reads another tab's change to that language", async () => {
    await page.viewport(1280, 800);
    let saved: "sv" | "en" = "sv";
    const updateMe = vi.fn(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(frameClient(undefined, { updateMe, getSession: () => Promise.resolve(sessionIn(SESSION_IN_COMPANY, saved)) }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") })).toBeVisible();
    // Another tab sets Engelska, and this tab reads the session when it gains focus.
    saved = "en";
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    // The other tab sets Svenska again: the failure of the earlier try does not come back.
    saved = "sv";
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  const MOVES = ["the tab's own switch", "another tab's switch"] as const;

  /** A client in COMPANY whose session moves to COMPANY_B at the switcher's choice, or at `elsewhere()`, as when another tab chose it, and back at `back()`. */
  function movingClient(more: Parameters<typeof fakeClient>[0]) {
    let session = SESSION_IN_COMPANY;
    let language: "sv" | "en" = "sv";
    const client = frameClient(undefined, {
      getSession: () => Promise.resolve(sessionIn(session, language)),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: () => {
        session = SESSION_IN_B;
        return Promise.resolve(sessionIn(session, language));
      },
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      ...more,
    });
    return {
      client,
      elsewhere: () => {
        session = SESSION_IN_B;
      },
      back: () => {
        session = SESSION_IN_COMPANY;
      },
      saved: (to: "sv" | "en") => {
        language = to;
      },
    };
  }

  /** Moves the tab to COMPANY_B, through its own switcher or through another tab's news, and waits for the new frame. */
  async function moveToB(how: (typeof MOVES)[number], elsewhere: () => void): Promise<BroadcastChannel | undefined> {
    let other: BroadcastChannel | undefined;
    if (how === "the tab's own switch") {
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
      await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") }).first().click();
    } else {
      elsewhere();
      other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
    }
    await expect.poll(() => userMenuButton().element().textContent).toContain(COMPANY_B.name);
    return other;
  }

  it.each(MOVES)("shows a Språk that fails after %s at the top of the new company's content area, and Försök igen sends the same key", async (how) => {
    await page.viewport(1280, 800);
    const first = deferred<Profile>();
    const keys: string[] = [];
    // The server keeps the language once the second try succeeds, which the client made below holds.
    const server: { saved?: (to: "sv" | "en") => void } = {};
    const updateMe = vi.fn((_input: { readonly language?: "sv" | "en" }, { idempotencyKey }: { readonly idempotencyKey: string }) => {
      keys.push(idempotencyKey);
      if (keys.length === 1) {
        return first.promise;
      }
      server.saved?.("en");
      return Promise.resolve(profileIn("en"));
    });
    const moving = movingClient({ updateMe });
    server.saved = moving.saved;
    await renderApp(moving.client, "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    const other = await moveToB(how, moving.elsewhere);
    first.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const failed = page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") });
    await expect.element(failed).toBeVisible();
    expect(document.querySelector("#content")?.contains(failed.element())).toBe(true);
    expect(document.documentElement.lang).toBe("sv");
    await failed.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    other?.close();
  });

  it.each(MOVES)("confirms a Språk that succeeds after %s in the new company's frame", async (how) => {
    await page.viewport(1280, 800);
    const first = deferred<Profile>();
    const moving = movingClient({ updateMe: () => first.promise });
    await renderApp(moving.client, "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    const other = await moveToB(how, moving.elsewhere);
    moving.saved("en");
    first.resolve(profileIn("en"));
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    expect(userMenuButton().element().textContent).toContain(COMPANY_B.name);
    other?.close();
  });

  it.each(MOVES)("shows a logout that fails after %s at the top of the new company's content area, and Försök igen sends a new key, since the tab has read the session again (login.md, section 1)", async (how) => {
    await page.viewport(1280, 800);
    const first = deferred<undefined>();
    const keys: string[] = [];
    const logout = vi.fn(({ idempotencyKey }: { readonly idempotencyKey: string }) => {
      keys.push(idempotencyKey);
      return keys.length === 1 ? first.promise : Promise.resolve(undefined);
    });
    const moving = movingClient({ logout });
    await renderApp(moving.client, "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: t("session.logout") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    const other = await moveToB(how, moving.elsewhere);
    // The logout still runs: the new frame's entry is busy, with its label, a spinner in place of its icon, and its full look.
    await openUserMenu();
    const entry = page.getByRole("menuitem", { name: t("session.logout") });
    await expect.element(entry).toHaveAttribute("aria-busy", "true");
    await expect.element(entry).toHaveAttribute("aria-disabled", "true");
    expect(entry.element().querySelector("[data-slot=spinner]")).not.toBeNull();
    expect(entry.element().querySelector(".lucide-log-out")).toBeNull();
    expect(getComputedStyle(entry.element()).opacity).toBe("1");
    await userEvent.keyboard("{Escape}");
    first.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const failed = page.getByRole("alert").filter({ hasText: t("session.logout-failed") });
    await expect.element(failed).toBeVisible();
    expect(document.querySelector("#content")?.contains(failed.element())).toBe(true);
    await failed.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toMatch(UUID);
    expect(keys[1]).not.toBe(keys[0]);
    other?.close();
  });

  it("leaves a failure that ended before the move behind for good, also when the tab comes back to that company, and gives the next logout a new key", async () => {
    await page.viewport(1280, 800);
    const keys: string[] = [];
    const logout = vi.fn(({ idempotencyKey }: { readonly idempotencyKey: string }) => {
      keys.push(idempotencyKey);
      return keys.length === 1 ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(undefined);
    });
    const moving = movingClient({ logout, updateMe: () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) });
    await renderApp(moving.client, "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") })).toBeVisible();
    await openUserMenu();
    await page.getByRole("menuitem", { name: t("session.logout") }).click();
    await expect.element(page.getByRole("alert").filter({ hasText: t("session.logout-failed") })).toBeVisible();
    await moveToB("the tab's own switch", moving.elsewhere);
    await expect.poll(() => page.getByRole("alert").elements()).toEqual([]);
    // Another tab chooses the first company again, and this tab follows it back: its frame is a new one there too.
    moving.back();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    await expect.poll(() => userMenuButton().element().textContent).toContain(COMPANY.name);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.getByRole("alert").elements()).toEqual([]);
    other.close();
    await openUserMenu();
    await page.getByRole("menuitem", { name: t("session.logout") }).click();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
});
