// SPDX-License-Identifier: AGPL-3.0-only

// The screens in English (issue #13, I26: "the page in English at once,
// every screen's text included"; plan 2.1). For a person whose language is
// English, each screen after the sign-in shows the English catalogue's texts
// and none of the Swedish: the switcher, Kortkommandon, the failure looks,
// the you-may-not page, the offline bar, the logout, the look of a page's
// file that is gone, and the company picker's page with a row's menu, the
// leave and a refused choice. The first test holds the
// English file while another tab changes the language: the page keeps its
// texts, and its frame, until the file has come. The people and companies
// are made up.

import type { Me, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, SESSION, SESSION_IN_COMPANY, choiceOf, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { chooseInUserMenu, userMenuButton } from "../../test/user-menu.ts";
import type { MenuItem } from "../frame/menu.ts";
import { marking, pageLoad } from "./chunk-reload.tsx";
import { englishFile } from "./texts.tsx";

const swedish = translator("sv", sv);
const { t } = translator("en", en);

/** A session of a person whose language is English. */
const inEnglish = (session: Session): Session => ({ ...session, user: { ...session.user, language: "en" } });

const FAILED = () => refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: "0c0ffee0-0000-4000-8000-0000000000e3" });

/** The frame's menu with an entry that needs users:read, which no session here has. */
const GUARDED: readonly MenuItem[] = [
  { id: "start", path: "/", label: "start.title", operation: null, keys: ["?", "Esc"] },
  { id: "users", path: "/test/users", label: "companies.all", operation: "listUsers", keys: ["?", "Esc"] },
];

/** What the page shows or reads out: each piece of its text, and each element's label, placeholder and title, but for the person's name. */
function shownWords(): string {
  const words: string[] = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode() !== null) {
    words.push(texts.currentNode.textContent ?? "");
  }
  for (const one of document.body.querySelectorAll("[aria-label], [placeholder], [title]")) {
    words.push(...["aria-label", "placeholder", "title"].map((name) => one.getAttribute(name) ?? ""));
  }
  return words.join("\n").replaceAll(SESSION.user.name, "");
}

/** Whether `words` hold `part` as words of its own, not inside another word. */
function holds(words: string, part: string): boolean {
  return new RegExp(`(?<!\\p{L})${part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?!\\p{L})`, "u").test(words);
}

/** The keys of the Swedish texts that the page shows: each text of the catalogue that is another in English, by its parts between placeholders of more than one letter. */
function swedishTexts(): string[] {
  const words = shownWords();
  return Object.entries(sv).flatMap(([key, text]) => {
    const other: unknown = en[key as keyof typeof en];
    if (typeof text !== "string" || text === other) {
      return [];
    }
    const parts = text.split(/\{[^}]+\}/u).map((part) => part.trim()).filter((part) => /\p{L}{2}/u.test(part));
    return parts.some((part) => holds(words, part)) ? [key] : [];
  });
}

/** The frame of the English person in COMPANY. */
function frameClient(more: Partial<Operations> = {}, me: () => Promise<Me> = () => Promise.resolve(meIn(inEnglish(SESSION_IN_COMPANY), []))): Operations {
  return fakeClient({
    getSession: () => Promise.resolve(inEnglish(SESSION_IN_COMPANY)),
    getMe: me,
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B], 5)),
    listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B, "admin")] }),
    ...more,
  });
}

const load = englishFile.load;

afterEach(async () => {
  vi.restoreAllMocks();
  englishFile.load = load;
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
  await page.viewport(1280, 800);
});

describe("a change of the language by another tab", () => {
  // Before any test loads the English file, which the page keeps once it has come.
  it("keeps the Swedish texts and the frame while the English file loads, and then changes them in that frame", async () => {
    await page.viewport(1280, 800);
    const file = deferred<{ readonly en: typeof en }>();
    const loads = vi.fn(() => file.promise);
    englishFile.load = loads;
    let session = SESSION_IN_COMPANY;
    await renderApp(frameClient({ getSession: () => Promise.resolve(session) }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: swedish.t("start.title") })).toBeVisible();
    const button = userMenuButton().element();
    session = inEnglish(SESSION_IN_COMPANY);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(page.getByRole("heading", { level: 1, name: swedish.t("start.title") })).toBeVisible();
    expect(userMenuButton().element()).toBe(button);
    expect(document.documentElement.lang).toBe("sv");
    file.resolve({ en });
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(userMenuButton().element()).toBe(button);
    expect(document.documentElement.lang).toBe("en");
  });
});

describe("the frame of a person whose language is English", () => {
  it("shows its heading, its menu, the switcher and a search with no match in English, and nothing in Swedish", async () => {
    await page.viewport(1280, 800);
    const listCompanies = vi.fn((options?: { readonly query?: string | undefined }) => Promise.resolve(options?.query === undefined ? companiesPage([COMPANY, COMPANY_B], 5) : companiesPage([])));
    await renderApp(frameClient({ listCompanies }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const popover = page.getByRole("dialog", { name: t("companies.switch") });
    await expect.element(popover.getByText(t("companies.recent"))).toBeVisible();
    await expect.element(popover.getByText(t("companies.system-administrator"))).toBeVisible();
    await expect.element(popover.getByRole("link", { name: t("companies.all") })).toBeVisible();
    expect(swedishTexts()).toEqual([]);
    await popover.getByRole("combobox", { name: t("companies.search") }).fill("zzz");
    await expect.element(popover.getByText(t("companies.no-match", { text: "zzz" }))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("shows Kortkommandon, with its keys, its switch and a failed save, in English, and nothing in Swedish", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient({ updateMyAppearance: () => Promise.reject(FAILED()) }), "/");
    await chooseInUserMenu(t("user-menu.shortcuts"));
    const dialog = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(dialog.getByText(t("shortcuts.intro", { page: t("start.title") }))).toBeVisible();
    await expect.element(dialog.getByText(t("shortcuts.action.help"))).toBeVisible();
    await dialog.getByRole("switch", { name: t("shortcuts.single-key") }).click();
    await expect.element(dialog.getByText(t("appearance.save-failed"))).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: t("dialog.close") })).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("shows the failures of the permissions' read, the switch's read, a Språk and a logout, and the user menu, in English, and nothing in Swedish", async () => {
    await page.viewport(1280, 800);
    await renderApp(
      frameClient({ getMyAppearance: () => Promise.reject(FAILED()), updateMe: () => Promise.reject(FAILED()), logout: () => Promise.reject(FAILED()) }, () => Promise.reject(FAILED())),
      "/",
    );
    const me = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    await expect.element(me.getByRole("button", { name: t("outside.retry") })).toBeVisible();
    await expect.element(me.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    await chooseInUserMenu(t("session.logout"));
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    await chooseInUserMenu(t("user-menu.language"));
    await page.getByRole("menuitemradio", { name: t("language.sv") }).click();
    await expect.element(page.getByRole("alert").getByText(t("user-menu.language-failed"))).toBeVisible();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(page.getByRole("dialog").getByText(t("appearance.read-failed"))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await userMenuButton().click();
    await expect.element(page.getByRole("menuitem", { name: t("session.logout") })).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("shows a failed read of the switcher's lists in English, and nothing in Swedish", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient({ listCompanies: () => Promise.reject(FAILED()) }), "/");
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    await expect.element(page.getByRole("dialog", { name: t("companies.switch") }).getByText(t("companies.list-failed"))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("shows the you-may-not page and the offline bar in English, and nothing in Swedish", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(), "/test/users", { menu: GUARDED });
    await expect.element(page.getByText(t("not-allowed.page", { page: t("companies.all") }))).toBeVisible();
    await expect.element(page.getByText(t("not-allowed.needs", { permission: t("permission.users:read") }))).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });
});

describe("a page's file that is gone, for a person whose language is English", () => {
  it("shows its look in English, and nothing in Swedish", async () => {
    await page.viewport(1280, 800);
    // A browser that keeps no mark of a reload gets the look at once (chunk-reload.tsx).
    vi.spyOn(marking, "storage").mockImplementation(() => {
      throw new Error("The browser blocks sessionStorage.");
    });
    await renderApp(frameClient(), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    const look = page.getByRole("alert").filter({ hasText: t("app.page-failed") });
    await expect.element(look.getByRole("button", { name: t("outside.retry") })).toBeVisible();
    pageLoad.failed = false;
    expect(swedishTexts()).toEqual([]);
  });
});

describe("the company picker's page of a person whose language is English", () => {
  it("shows a choice of a company that the person may no longer enter in English, and nothing in Swedish", async () => {
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(inEnglish(SESSION)),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
        selectCompany: () => Promise.reject(refusal(422, "company-not-available", "Made-up detail of company-not-available.")),
      }),
      "/companies",
    );
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await expect.element(page.getByText(t("companies.not-available"))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("shows its lists, a row's menu, the leave, its confirmation and the offline bar in English, and nothing in Swedish", async () => {
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(inEnglish(SESSION)),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B], 5)),
        listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B, "admin")] }),
        leaveCompany: () => Promise.resolve(),
      }),
      "/companies",
    );
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    await expect.element(page.getByRole("region", { name: t("companies.recent") })).toBeVisible();
    await expect.element(page.getByText(t("companies.count", { shown: 2, total: 5 }))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toBeVisible();
    await page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).click();
    await expect.element(page.getByRole("menuitem", { name: t("companies.leave") })).toBeVisible();
    expect(swedishTexts()).toEqual([]);
    await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    await expect.element(page.getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(t("companies.offline"))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });
});
