// SPDX-License-Identifier: AGPL-3.0-only

// The user menu (issue #13; plan 2.8; docs/design/app-shell.md, User menu;
// D7 and D54's fourth line; I26's screen half). Its button, at the bottom
// of the sidebar, shows the initials, the name and the current company, not
// the e-mail address. It opens upward as a menu of 272 px: the header with
// the name, the company, and "Systemadministratör" as a badge where getMe's
// membership has an admin level, so none shows before getMe answers or when
// it fails; then Språk with the current language, Kortkommandon with ?, a
// separator, and "Logga ut från NortFox". Språk expands Svenska and
// Engelska as radio items: choosing one calls updateMe with a key, loads its
// texts, and the page is in that language at once, <html lang> too, with
// the menu closed and a confirmation in the frame's status. A failure shows
// at the top of the content area, with "Försök igen" on the same key. The
// same language chosen again while its change runs sends nothing more.
// Under 768 px a language chosen in the sheet closes the sheet, so its
// confirmation or its failure is seen and read, and focus goes to "Öppna
// menyn". While offline, Språk's items and the logout say "Kräver
// anslutning". The people and companies are made up.

import type { Me, Profile, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { initialsOf } from "@nortfox/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, MY_APPEARANCE, NO_METHODS, SESSION, SESSION_IN_COMPANY, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { coveredOrHidden } from "../../test/seen.ts";
import { openUserMenu, userMenuButton } from "../../test/user-menu.ts";

const { t } = translator("sv", sv);
const english = translator("en", en);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** A name that starts with `text`, as an item's does that shows more on its right, such as Språk's language. */
const starting = (text: string) => new RegExp(`^${text}`, "u");

/** getMe of a system administrator of the session's company. */
function adminMe(session: Session): Me {
  return { ...meIn(session, []), membership: { id: "0c0ffee0-0000-4000-8000-0000000000a1", companyId: COMPANY.id, status: "active", adminLevel: "admin", idleTimeout: 120, roles: [], programs: [], programsAdministered: [] } };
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

  it("opens upward as a menu of 272 px: the name, the company, the badge of a system administrator, and Språk, Kortkommandon and Logga ut in order", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.resolve(adminMe(SESSION_IN_COMPANY))), "/");
    await openUserMenu();
    const menu = page.getByRole("menu");
    const box = menu.element().getBoundingClientRect();
    expect(box.width).toBe(272);
    expect(box.bottom).toBeLessThanOrEqual(userMenuButton().element().getBoundingClientRect().top);
    await expect.element(menu.getByText(t("companies.system-administrator"))).toBeVisible();
    expect(menu.element().textContent).toContain(SESSION.user.name);
    expect(menu.element().textContent).toContain(COMPANY.name);
    const items = menu.getByRole("menuitem").elements();
    expect(items.map((item) => item.textContent)).toEqual([`${t("user-menu.language")}${t("language.sv")}`, `${t("user-menu.shortcuts")}${t("shortcuts.key.help")}`, t("session.logout")]);
    // A separator before the logout, and none of part 5's or slice 2g's entries yet.
    const separators = menu.getByRole("separator").elements();
    expect(separators.length).toBeGreaterThan(0);
    expect(separators.at(-1)?.compareDocumentPosition(items.at(-1) as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.keyboard("{Escape}");
    await expect.element(userMenuButton()).toHaveFocus();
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
    expect(page.getByRole("menu").elements()).toEqual([]);
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    // Every text of the frame is English now: the toggle, the menu and the user menu.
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
    expect(page.getByRole("menu").elements()).toEqual([]);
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
    // The change runs: the menu still shows Svenska, and Engelska is chosen again.
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await expect.element(page.getByRole("menuitemradio", { name: t("language.sv") })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updateMe).toHaveBeenCalledTimes(1);
    first.resolve(profileIn("en"));
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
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
    await renderApp(frameClient(undefined, { updateMe, logout, getLoginMethods: () => Promise.resolve(NO_METHODS) }), "/");
    await expect.element(userMenuButton()).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await openUserMenu();
    const out = page.getByRole("menuitem", { name: t("session.logout") });
    await expect.element(out).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(out).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    const englishItem = page.getByRole("menuitemradio", { name: t("language.en") });
    await expect.element(englishItem).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(englishItem).toHaveAttribute("aria-disabled", "true");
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
