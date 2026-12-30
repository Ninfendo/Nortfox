// SPDX-License-Identifier: AGPL-3.0-only

// The page that every section of Hantera NortFox ID shares (issue #148, E3's
// screen half and E4's half; docs/design/screens/profile.md, The page):
// outside the company frame, a top bar with one link back, the greeting
// with the person's first name, or the whole name when no first name is
// known (issue #243), and "Logga ut", the heading, and the side menu, whose
// links are the issue's sections that are built, in its order, and which is
// the Select "Avsnitt" under 768 px. A name of any length
// leaves the link back and "Logga ut" their places, and with a large font
// in the browser no section scrolls the page sideways, and the page's own
// words show whole in the top bar and in "Avsnitt". A chosen section's
// heading takes focus, and the first load moves none. Focus in the side
// menu goes along when the one takes the other's place. What a logout or a
// change of the language ended with after the move from the frame shows
// here. The people and companies are made up.

import type { Company, Operations, Profile, Session } from "@nortfox/client";
import { meEn, meSv } from "@nortfox/i18n/me";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { BOTH_LINKS, COMPANY, NO_METHODS, SESSION, SESSION_IN_COMPANY, WHOLE_NAME_ONLY, refusal } from "../../test/fake-client.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { held } from "../../test/held.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, profileClient } from "../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { chooseInUserMenu, openUserMenu } from "../../test/user-menu.ts";

const { t } = ME_TEXTS.sv;
const english = ME_TEXTS.en;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** The issue's sections that are always there, in its order, as literals: the address, and the key of the name. */
const SECTIONS = [
  ["/me", "me.sections.personal"],
  ["/me/security", "me.sections.security"],
  ["/me/activity", "me.sections.activity"],
  ["/me/privacy", "me.sections.privacy"],
  ["/me/about", "me.sections.about"],
] as const;

const NAMES = ["Personuppgifter", "Säkerhet", "Kontoaktivitet", "Data och integritet", "Om NortFox ID"] as const;

/** The calls of the sections. */
const CALLS: Partial<Operations> = { listMyActivity: () => Promise.resolve({ events: [] }) };

/** Every section, with the terms, which are there when the operator has set their address (issue #245; operator-links.browser.test.tsx), and the calls that bring them. */
const ALL_SECTIONS = [...SECTIONS.slice(0, 4), ["/me/terms", "me.sections.terms"], ...SECTIONS.slice(4)] as const;
const ALL_CALLS: Partial<Operations> = { ...CALLS, getOperatorLinks: () => Promise.resolve(BOTH_LINKS) };

/** A company whose name is wider than any top bar. */
const LONG_COMPANY: Company = { ...COMPANY, name: "Testbolaget Förvaltning och Fastighetsutveckling i Mellersta Norrland och Södra Lappland AB" };

/** Waits for the look and its fonts, since a text is as wide as its font makes it. */
async function drawn() {
  await expect.poll(() => document.documentElement.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
  // The page's layout asks for its fonts, and then they load.
  document.body.getBoundingClientRect();
  await document.fonts.ready;
}

/** On how many lines each word of an element stands: on 1, unless it is broken. */
function linesOfWords(element: Element): number[] {
  const lines: number[] = [];
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    for (const { index, 0: word } of text.data.matchAll(/\S+/gu)) {
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      lines.push(new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size);
    }
  }
  return lines;
}

/** Where an element's text stands, also past the end of its box. */
function placeOfText(element: Element | null | undefined): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element ?? document.body);
  return range.getBoundingClientRect();
}

const heading = (level: number, name: string) => page.getByRole("heading", { level, name, exact: true });
const menu = () => page.getByRole("navigation", { name: t("me.page.section") });
const select = () => page.getByRole("combobox", { name: t("me.page.section") });
const back = (company = COMPANY.name) => page.getByRole("link", { name: t("me.page.back-to-company", { company }), exact: true });
const logoutButton = () => page.getByRole("button", { name: t("me.page.logout"), exact: true });
/** The top bar's greeting: with no name, that of the session's person, Elin. */
const greeting = (name = "Elin") => page.getByText(`Välkommen ${name}`, { exact: true });
const box = (part: { readonly element: () => Element }) => part.element().getBoundingClientRect();
/** What Personuppgifter's row Språk says, the last of its rows. */
const languageRow = () => [...document.querySelectorAll("#content dd")].at(-1)?.textContent;
const focus = (control: { readonly element: () => Element }) => {
  (control.element() as HTMLElement).focus();
};

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

describe("the page of Hantera NortFox ID", () => {
  it("the greeting with the person's first name, and the heading with nothing under it (E3, issue #243)", async () => {
    // getMe never answers: the name is the session's, which a change updates at once.
    await renderApp(profileClient(SESSION, { getMe: () => new Promise(() => undefined) }), "/me");
    await expect.element(heading(1, "Hantera ditt NortFox ID")).toBeVisible();
    await expect.element(greeting()).toBeVisible();
    // The top bar's words in order, and then the heading: no name, address or other line under it.
    expect(page.getByRole("banner").element().textContent).toBe("Tillbaka till Välj företagVälkommen ElinLogga utHantera ditt NortFox ID");
  });

  it("the greeting with the whole name of a person whose first name is not known, as from before the two names (issue #243)", async () => {
    await renderApp(profileClient({ ...SESSION, user: WHOLE_NAME_ONLY }), "/me");
    await expect.element(greeting("Elin Sten Kilvant")).toBeVisible();
    expect(greeting().elements()).toEqual([]);
  });

  it("the greeting stands beside Logga ut from 768 px, and on a line of its own under it below (issue, Where the pages sit 3)", async () => {
    await page.viewport(768, 800);
    await renderApp(profileClient(SESSION_IN_COMPANY), "/me");
    await expect.element(greeting()).toBeVisible();
    const middle = (part: { readonly element: () => Element }) => (box(part).top + box(part).bottom) / 2;
    expect(middle(greeting())).toBeCloseTo(middle(logoutButton()), 0);
    expect(box(greeting()).right).toBeLessThanOrEqual(box(logoutButton()).left);
    expect(box(back()).right).toBeLessThanOrEqual(box(greeting()).left);
    await page.viewport(767, 800);
    await expect.poll(() => box(greeting()).top).toBeGreaterThanOrEqual(box(logoutButton()).bottom);
    expect(middle(back())).toBeCloseTo(middle(logoutButton()), 0);
    expect(box(heading(1, t("me.page.title"))).top).toBeGreaterThanOrEqual(box(greeting()).bottom);
  });

  it.each(
    [320, 360, 768, 1280].flatMap((width) => [
      ["of one word", width, "Elin".repeat(50)] as const,
      ["of many words", width, "Elin Sten ".repeat(20).trim()] as const,
    ]),
  )("a name of 200 characters, %s, breaks in its place, scrolls nothing sideways, and leaves the link back and Logga ut theirs: at %i px (X5's half)", async (_words, width, name) => {
    await page.viewport(width, 800);
    const session: Session = { ...SESSION, company: LONG_COMPANY, user: { ...WHOLE_NAME_ONLY, name } };
    await renderApp(profileClient(session), "/me");
    await expect.element(greeting(name)).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const parts = [back(LONG_COMPANY.name), greeting(name), logoutButton()];
    for (const part of parts) {
      expect(box(part).left).toBeGreaterThanOrEqual(0);
      expect(box(part).right).toBeLessThanOrEqual(width);
      expect(part.element().scrollWidth).toBeLessThanOrEqual(part.element().clientWidth);
      for (const other of parts) {
        const apart = box(part).right <= box(other).left || box(other).right <= box(part).left || box(part).bottom <= box(other).top || box(other).bottom <= box(part).top;
        expect(part === other || apart).toBe(true);
      }
    }
    // Room for the icon and some words of the link back, however long the name is.
    expect(box(back(LONG_COMPANY.name)).width).toBeGreaterThan(150);
    // The bar's line runs under the whole name.
    expect(box(heading(1, t("me.page.title"))).top).toBeGreaterThan(box(greeting(name)).bottom);
  });

  it.each(SECTIONS.flatMap(([path]) => [320, 768].map((width) => [path, width] as const)))("a word of a section that is wider than its place, as with a browser font of 32 px, breaks there, and scrolls nothing sideways: %s at %i px", async (path, width) => {
    await setDefaultFontSize(32);
    await page.viewport(width, 800);
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), path);
    await expect.element(heading(1, t("me.page.title"))).toBeVisible();
    // What the section reads has come.
    await expect.poll(() => document.querySelectorAll("#content dl, #content p").length).toBeGreaterThan(1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it.each(
    (["sv", "en"] as const).flatMap((language) =>
      ([[320, 16], [344, 16], [320, 24], [768, 24], [320, 32], [360, 32], [768, 32]] as const).map(([width, font]) => [language, width, font] as const),
    ),
  )("the link back to the picker, whose words are the page's own, shows them whole, with Logga ut at the bar's end: in %s, at %i px, with a browser font of %i px (profile.md, The page)", async (language, width, font) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 800);
    await renderApp(profileClient({ ...SESSION, user: { ...SESSION.user, language } }), "/me");
    const link = page.getByRole("link", { name: ME_TEXTS[language].t("me.page.back-to-picker"), exact: true });
    const out = page.getByRole("button", { name: ME_TEXTS[language].t("me.page.logout"), exact: true });
    await expect.element(link).toBeVisible();
    await drawn();
    const words = link.element().querySelector("span");
    expect(words?.scrollWidth).toBeLessThanOrEqual(words?.clientWidth ?? 0);
    // Each word whole, on one line or more.
    expect(linesOfWords(link.element())).toEqual(link.element().textContent.split(" ").map(() => 1));
    expect(box(link).left).toBeGreaterThanOrEqual(0);
    expect(box(link).right <= box(out).left || box(link).bottom <= box(out).top).toBe(true);
    expect(box(out).right).toBeCloseTo(width - font, 0);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it.each([320, 768])("with a browser font of 32 px, the link back has room for some words of a long company name, which still ends in an ellipsis: at %i px (profile.md, The page)", async (width) => {
    await setDefaultFontSize(32);
    await page.viewport(width, 800);
    await renderApp(profileClient({ ...SESSION, company: LONG_COMPANY }), "/me");
    const link = back(LONG_COMPANY.name);
    await expect.element(link).toBeVisible();
    await drawn();
    const words = link.element().querySelector("span");
    expect(words?.scrollWidth).toBeGreaterThan(words?.clientWidth ?? Infinity);
    expect(getComputedStyle(words ?? document.body).textOverflow).toBe("ellipsis");
    // About eight letters.
    expect(words?.clientWidth).toBeGreaterThan(4 * 32);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it("the side menu's links are exactly the test's own list, in order, the current one with aria-current (E3)", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(menu()).toBeVisible();
    const links = () => menu().getByRole("link").elements();
    expect(links().map((link) => [link.getAttribute("href"), link.textContent])).toEqual(SECTIONS.map(([path, label]) => [path, meSv[label]]));
    for (const name of [...NAMES.slice(1), ...NAMES.slice(0, 1)]) {
      await menu().getByRole("link", { name, exact: true }).click();
      await expect.poll(() => links().filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent)).toEqual([name]);
      const current = getComputedStyle(menu().getByRole("link", { name, exact: true }).element());
      const other = getComputedStyle(links().find((link) => link.textContent !== name) ?? document.body);
      expect(current.backgroundColor).not.toBe(other.backgroundColor);
    }
  });

  it.each([
    ["/me/", NAMES[0]],
    ["/me/security/", NAMES[1]],
    ["/me/activity/", NAMES[2]],
    ["/me/privacy/", NAMES[3]],
    ["/me/about/", NAMES[4]],
  ])("an address with a slash at its end, as a person may type it, marks its section too: %s (profile.md, The page)", async (path, name) => {
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), path);
    await expect.element(menu().getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
    expect(menu().element().querySelectorAll("[aria-current]")).toHaveLength(1);
  });

  it("the first load moves no focus, and a chosen section's heading takes it (profile.md, The page)", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me/about");
    await expect.element(heading(2, t("me.sections.about"))).toBeVisible();
    expect(document.activeElement).toBe(document.body);
    await menu().getByRole("link", { name: t("me.sections.activity") }).click();
    await expect.element(heading(2, t("me.sections.activity"))).toHaveFocus();
    await menu().getByRole("link", { name: t("me.sections.personal") }).click();
    await expect.element(heading(2, t("me.personal.title"))).toHaveFocus();
  });

  it("the skip link is the first Tab stop, and leads past the top bar and the side menu to the section; then the link back, Logga ut and the sections, in order (rules.md, section 9)", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me/about");
    await expect.element(heading(2, t("me.sections.about"))).toBeVisible();
    const stops: (string | null)[] = [];
    for (let stop = 0; stop < 3 + SECTIONS.length; stop += 1) {
      await userEvent.tab();
      stops.push(document.activeElement?.textContent ?? null);
    }
    expect(stops).toEqual([t("outside.skip"), t("me.page.back-to-company", { company: COMPANY.name }), t("me.page.logout"), ...NAMES]);
    const skip = page.getByRole("link", { name: t("outside.skip") }).element();
    expect(skip.getAttribute("href")).toBe("#content");
    const content = document.querySelector("#content");
    expect(content?.tagName).toBe("MAIN");
    expect(content?.contains(heading(2, t("me.sections.about")).element())).toBe(true);
    expect(content?.contains(menu().element())).toBe(false);
  });

  it("the skip link stands over the top bar, also in a browser whose size containers are stacking contexts (#250)", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY), "/me");
    await expect.element(heading(1, "Hantera ditt NortFox ID")).toBeVisible();
    // What container-type brought with it in Chrome and Edge 111 to 128, Firefox 128 to 132 and Safari 16.4 to 18.3.
    (page.getByRole("banner").element() as HTMLElement).style.contain = "layout";
    await userEvent.tab();
    const skip = page.getByRole("link", { name: t("outside.skip") });
    await expect.element(skip).toHaveFocus();
    const { left, top, width, height } = box(skip);
    // Its first and last letters and its middle, which stand over the link back and the greeting.
    for (const part of [0.1, 0.5, 0.9]) {
      expect(document.elementFromPoint(left + width * part, top + height / 2), String(part)).toBe(skip.element());
    }
  });

  it("Tillbaka till the company goes to Startsida (E3)", async () => {
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, BESIDE_THE_PROFILE), "/me");
    await back().click();
    await expect.element(heading(1, t("start.title"))).toBeVisible();
    expect(app.location()).toBe("/");
  });

  it("Tillbaka till Välj företag goes to the picker (E3)", async () => {
    const app = await renderApp(profileClient(SESSION, BESIDE_THE_PROFILE), "/me");
    const link = page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true });
    await link.click();
    await expect.element(heading(1, t("companies.title"))).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it("Logga ut logs out with a key and shows the login page (E3)", async () => {
    const out = held<undefined>();
    const app = await renderApp(
      profileClient(SESSION_IN_COMPANY, { logout: (options) => out.call(options), getLoginMethods: () => Promise.resolve(NO_METHODS) }),
      "/me",
    );
    await logoutButton().click();
    await expect.element(logoutButton()).toHaveAttribute("aria-busy", "true");
    expect(out.keys).toHaveLength(1);
    expect(out.keys[0]).toMatch(UUID);
    out.answer().resolve(undefined);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("a failed logout shows below the top bar with Försök igen (E3)", async () => {
    const out = held<undefined>();
    await renderApp(profileClient(SESSION_IN_COMPANY, { logout: (options) => out.call(options), getLoginMethods: () => Promise.resolve(NO_METHODS) }), "/me");
    await logoutButton().click();
    out.answer().reject(refusal(500, "internal-error", t("problem.internal-error")));
    const failure = page.getByRole("alert").filter({ hasText: t("session.logout-failed") });
    await expect.element(failure).toBeVisible();
    expect(failure.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(logoutButton().element().getBoundingClientRect().bottom);
    expect(failure.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(heading(1, t("me.page.title")).element().getBoundingClientRect().top);
    const retry = page.getByRole("button", { name: t("outside.retry") });
    goOffline();
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry).toHaveAccessibleDescription(t("outside.needs-connection"));
    goOnline();
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    await retry.click();
    expect(out.keys).toHaveLength(2);
    expect(out.keys[1]).toBe(out.keys[0]);
    out.answer().resolve(undefined);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  });

  it("while the browser is offline, a bar below the top bar says so, and Logga ut says Kräver anslutning and sends nothing (rules.md, section 5)", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY), "/me");
    await expect.element(logoutButton()).toBeVisible();
    expect(page.getByText(t("me.page.offline")).elements()).toEqual([]);
    goOffline();
    await expect.element(page.getByText(t("me.page.offline"))).toBeVisible();
    await expect.element(logoutButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(logoutButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    logoutButton().element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    goOnline();
    await expect.element(logoutButton()).not.toHaveAttribute("aria-disabled");
    expect(page.getByText(t("me.page.offline")).elements()).toEqual([]);
  });

  /** Starts in the frame, chooses English there, and moves to /me while the change runs. */
  async function movedWhileItRuns() {
    const language = held<Profile>();
    await renderApp(profileClient(SESSION_IN_COMPANY, { ...BESIDE_THE_PROFILE, updateMe: (_, options) => language.call(options) }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    await chooseInUserMenu(t("user-menu.nortfox-id"));
    await expect.element(heading(1, t("me.page.title"))).toBeVisible();
    return language;
  }

  it("a change of the language that ends after the move is confirmed here, and the page is in one language, English", async () => {
    const language = await movedWhileItRuns();
    // While it runs, the row says the language that was chosen, as the user menu does.
    await expect.poll(languageRow).toBe(t("language.en"));
    language.answer().resolve({ user: { ...SESSION.user, language: "en" }, twoStep: "new_device_90_days" });
    await expect.element(heading(1, english.t("me.page.title"))).toBeVisible();
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    expect(document.documentElement.lang).toBe("en");
    // Personal information, and the other sections' names in the side menu.
    await expect.element(heading(2, meEn["me.personal.title"])).toBeVisible();
    expect(swedishTexts()).toEqual([]);
    // getMe has answered with the old language, and Språk says the new one all the same.
    expect(languageRow()).toBe(english.t("language.en"));
  });

  it("the page's own notices have a status of their own there, which is empty until a change is saved", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY), "/me");
    await expect.element(heading(1, t("me.page.title"))).toBeVisible();
    // The language's confirmation, and then the notices (shared/notices.tsx), both above the heading.
    const both = [...document.querySelectorAll("header [role=status]")];
    expect(both).toHaveLength(2);
    expect(both.map(({ textContent }) => textContent)).toEqual(["", ""]);
    expect(both.every((status) => (status.compareDocumentPosition(heading(1, t("me.page.title")).element()) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
  });

  it("a change of the language that fails after the move offers Försök igen here, with the same key", async () => {
    const language = await movedWhileItRuns();
    language.answer().reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.element(page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") })).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    expect(language.keys).toHaveLength(2);
    expect(language.keys[1]).toBe(language.keys[0]);
    language.answer().resolve({ user: { ...SESSION.user, language: "en" }, twoStep: "new_device_90_days" });
    await expect.element(heading(1, english.t("me.page.title"))).toBeVisible();
    expect(languageRow()).toBe(english.t("language.en"));
    // "Försök igen" had the focus, and has gone.
    await expect.element(heading(2, meEn["me.personal.title"])).toHaveFocus();
  });

  it("a confirmation shows in one place alone: one that the frame has shown is not here, and one from here is not in the frame", async () => {
    const said = (text: string) => page.getByRole("status").filter({ hasText: text });
    const updateMe = vi.fn((input: { readonly language?: "sv" | "en" }) => Promise.resolve<Profile>({ user: { ...SESSION.user, language: input.language ?? "sv" }, twoStep: "new_device_90_days" }));
    await renderApp(profileClient(SESSION_IN_COMPANY, { ...BESIDE_THE_PROFILE, updateMe }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(said(english.t("user-menu.language-is-en"))).toBeVisible();
    await chooseInUserMenu(english.t("user-menu.nortfox-id"));
    await expect.element(heading(1, english.t("me.page.title"))).toBeVisible();
    expect(said(english.t("user-menu.language-is-en")).elements()).toEqual([]);
    await page.getByRole("link", { name: english.t("me.page.back-to-company", { company: COMPANY.name }) }).click();
    await expect.element(heading(1, english.t("start.title"))).toBeVisible();
    expect(said(english.t("user-menu.language-is-en")).elements()).toEqual([]);
  });

  it.each([
    ["en", "/me"],
    ["en", "/me/security"],
    ["en", "/me/activity"],
    ["en", "/me/privacy"],
    ["en", "/me/about"],
  ] as const)("shows no Swedish text to a person whose language is %s: %s", async (language, path) => {
    const session: Session = { ...SESSION_IN_COMPANY, user: { ...SESSION.user, language } };
    await renderApp(profileClient(session, CALLS), path);
    await expect.element(heading(1, "Manage your NortFox ID")).toBeVisible();
    await expect.poll(() => document.querySelector("[aria-busy=true]")).toBeNull();
    expect(swedishTexts()).toEqual([]);
    await expect.element(page.getByText("Welcome Elin", { exact: true })).toBeVisible();
    // The established English names of the sections (issue #148, Words).
    expect(page.getByRole("navigation").getByRole("link").elements().map((link) => link.textContent)).toEqual(["Personal information", "Security", "Account activity", "Data and privacy", "About NortFox ID"]);
  });

  it("the back link's name holds the whole company name, and a tip shows it whole where the ellipsis cuts it, on hover and on focus", async () => {
    await page.viewport(360, 740);
    await renderApp(profileClient({ ...SESSION, company: LONG_COMPANY }), "/me");
    const link = back(LONG_COMPANY.name);
    await expect.element(link).toBeVisible();
    const text = t("me.page.back-to-company", { company: LONG_COMPANY.name });
    // The name is cut on the screen, in one line, and "Logga ut" keeps its place beside it.
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
    expect(link.element().getBoundingClientRect().right).toBeLessThanOrEqual(logoutButton().element().getBoundingClientRect().left);
    const tip = () => [...document.querySelectorAll("[data-slot=tooltip-content]")].map((one) => one.textContent);
    // The pointer may stand over the link from the test before.
    await logoutButton().hover();
    await expect.poll(tip).toEqual([]);
    await link.hover();
    await expect.poll(tip).toEqual([text]);
    // The tip stands under the link, over the heading.
    await logoutButton().hover();
    await expect.poll(tip).toEqual([]);
    await userEvent.tab();
    await userEvent.tab();
    await expect.element(link).toHaveFocus();
    await expect.poll(tip).toEqual([text]);
  });

  it("the tip of a cut company name takes no pointer, so Logga ut under it can be pressed at once (#250)", async () => {
    // A large font in a narrow window puts Logga ut under the link back, where the tip opens.
    const company = "Testbolaget Förvaltning AB";
    await setDefaultFontSize(20);
    await page.viewport(320, 740);
    await renderApp(profileClient({ ...SESSION_IN_COMPANY, company: { ...COMPANY, name: company } }), "/me");
    await expect.element(back(company)).toBeVisible();
    await drawn();
    await userEvent.hover(back(company));
    const tip = page.getByText(t("me.page.back-to-company", { company }), { exact: true }).last();
    await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")).not.toBeNull();
    const covered = box(logoutButton());
    const over = tip.element().closest("[data-slot=tooltip-content]")?.getBoundingClientRect();
    const middle = { x: covered.left + covered.width / 2, y: covered.top + covered.height / 2 };
    expect(over === undefined ? undefined : [over.left < middle.x, over.right > middle.x, over.top < middle.y, over.bottom > middle.y]).toEqual([true, true, true, true]);
    expect(document.elementFromPoint(middle.x, middle.y)?.closest("button")).toBe(logoutButton().element());
  });

  it.each([320, 360, 768].flatMap((width) => [16, 24, 32].map((font) => [width, font] as const)))("the tip of a cut company name stands inside the window, and scrolls nothing sideways: at %i px, with a browser font of %i px (profile.md, The page)", async (width, font) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 740);
    await renderApp(profileClient({ ...SESSION, company: LONG_COMPANY }), "/me");
    const link = back(LONG_COMPANY.name);
    await expect.element(link).toBeVisible();
    await drawn();
    // The pointer may stand over the link from the test before.
    await logoutButton().hover();
    await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")).toBeNull();
    focus(link);
    await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")).not.toBeNull();
    const tip = document.querySelector("[data-slot=tooltip-content]");
    // It grows as it opens.
    await Promise.all(tip?.getAnimations().map((one) => one.finished) ?? []);
    const { left, right, width: wide } = tip?.getBoundingClientRect() ?? new DOMRect(-1);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
    // It takes the room that there is, up to 20 rem.
    expect(wide).toBeGreaterThan(Math.min(20 * font, width) - 20);
    expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);
  });

  it("no tip shows over a back link whose name shows whole", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY), "/me");
    await back().hover();
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(document.querySelectorAll("[data-slot=tooltip-content]")).toHaveLength(0);
  });

  it("no sidebar and no company switcher (E4)", async () => {
    await renderApp(profileClient(SESSION_IN_COMPANY), "/me");
    await expect.element(heading(1, t("me.page.title"))).toBeVisible();
    expect(document.querySelectorAll("[data-sidebar], [data-slot^=sidebar]")).toHaveLength(0);
    expect(page.getByRole("navigation").elements()).toHaveLength(1);
    expect(page.getByRole("button", { name: new RegExp(COMPANY.name, "u") }).elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("frame.menu") }).elements()).toEqual([]);
  });

  it("the top bar does not stick, so it never covers what has focus (profile.md, The page)", async () => {
    await page.viewport(1280, 200);
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(heading(2, t("me.personal.title"))).toBeVisible();
    document.scrollingElement?.scrollTo(0, 150);
    await expect.poll(() => logoutButton().element().getBoundingClientRect().top).toBeLessThan(0);
    document.scrollingElement?.scrollTo(0, 0);
  });
});

describe("Avsnitt, under 768 px", () => {
  it("stands in the side menu's place under 768 px and not from it (issue, Where the pages sit 9)", async () => {
    await page.viewport(767, 800);
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(select()).toBeVisible();
    expect(menu().getByRole("link").elements()).toEqual([]);
    await page.viewport(768, 800);
    await expect.element(menu().getByRole("link", { name: NAMES[0], exact: true })).toBeVisible();
    expect(select().elements()).toEqual([]);
  });

  it.each([
    [959, 32, true],
    [960, 32, false],
    [768, 24, false],
    [839, 28, true],
    [840, 28, false],
  ])("stands there in a wider window too where a large font in the browser leaves the section too little room beside the side menu: at %i px, with a font of %i px: %s", async (width, font, isSelect) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 800);
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(heading(2, t("me.personal.title"))).toBeVisible();
    expect(select().elements()).toHaveLength(isSelect ? 1 : 0);
    expect(menu().getByRole("link").elements()).toHaveLength(isSelect ? 0 : NAMES.length);
    // The section is as wide as the page then, less its two gutters, and else thirteen letters' height at least.
    const { width: room } = document.querySelector("#content")?.getBoundingClientRect() ?? { width: 0 };
    if (isSelect) {
      expect(room).toBeCloseTo(width - 2 * font, 0);
    } else {
      expect(room).toBeGreaterThanOrEqual(13 * font - 1);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it("focus in the side menu goes to Avsnitt when the window goes under 768 px, and from Avsnitt, closed or open, to the current section's link from 768 px", async () => {
    await page.viewport(768, 800);
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me/about");
    const current = () => menu().getByRole("link", { name: NAMES[4], exact: true });
    await expect.element(current()).toBeVisible();
    focus(menu().getByRole("link", { name: NAMES[2], exact: true }));
    await page.viewport(767, 800);
    await expect.element(select()).toHaveFocus();
    await page.viewport(768, 800);
    await expect.element(current()).toHaveFocus();
    await page.viewport(767, 800);
    await expect.element(select()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("option", { name: NAMES[4], exact: true })).toHaveFocus();
    await page.viewport(768, 800);
    await expect.element(current()).toHaveFocus();
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
  });

  it("focus outside the side menu stays when the window crosses 768 px", async () => {
    await page.viewport(768, 800);
    await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me/about");
    await expect.element(menu().getByRole("link", { name: NAMES[4], exact: true })).toBeVisible();
    for (const width of [767, 768]) {
      focus(logoutButton());
      await page.viewport(width, 800);
      await expect.poll(() => select().elements().length).toBe(width === 767 ? 1 : 0);
      await expect.element(logoutButton()).toHaveFocus();
    }
  });

  it("below the breakpoint the Select Avsnitt, whose choice navigates and moves focus to the heading (U5)", async () => {
    await page.viewport(360, 740);
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(select()).toHaveTextContent(t("me.sections.personal"));
    await select().click();
    const options = page.getByRole("option");
    await expect.element(options.first()).toBeVisible();
    expect(options.elements().map((option) => option.textContent)).toEqual(NAMES);
    await page.getByRole("option", { name: t("me.sections.about") }).click();
    await expect.element(heading(2, t("me.sections.about"))).toBeVisible();
    expect(app.location()).toBe("/me/about");
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(heading(2, t("me.sections.about"))).toHaveFocus();
    await expect.element(select()).toHaveTextContent(t("me.sections.about"));
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
  });

  it.each((["sv", "en"] as const).flatMap((language) => [28, 32].flatMap((font) => [320, 360].map((width) => [language, font, width] as const))))(
    "with a large font in the browser, no word of Avsnitt is cut, in the control or in its list, where each option ends before the check: in %s, with a font of %i px, at %i px",
    async (language, font, width) => {
      await setDefaultFontSize(font);
      await page.viewport(width, 740);
      const texts = ME_TEXTS[language];
      await renderApp(profileClient({ ...SESSION_IN_COMPANY, user: { ...SESSION.user, language } }, ALL_CALLS), "/me");
      const control = page.getByRole("combobox", { name: texts.t("me.page.section") });
      await expect.element(control).toBeVisible();
      await drawn();
      const value = control.element().querySelector("[data-slot=select-value]");
      const icon = control.element().querySelector("svg");
      const [words, room] = [placeOfText(value), box(control)];
      expect(value?.textContent).toBe(texts.t("me.sections.personal"));
      expect(words.right).toBeLessThanOrEqual(icon?.getBoundingClientRect().left ?? 0);
      expect(words.top).toBeGreaterThanOrEqual(room.top);
      expect(words.bottom).toBeLessThanOrEqual(room.bottom);
      await control.click();
      const options = page.getByRole("option");
      await expect.element(options.first()).toBeVisible();
      expect(options.elements().map((option) => option.textContent)).toEqual(ALL_SECTIONS.map(([, key]) => texts.text({ key })));
      const check = options.first().element().querySelector("svg")?.getBoundingClientRect();
      for (const option of options.elements()) {
        const text = placeOfText(option.querySelector(".cn-select-item-text"));
        expect(text.right).toBeLessThanOrEqual(check?.left ?? 0);
        expect(text.bottom).toBeLessThanOrEqual(option.getBoundingClientRect().bottom);
      }
    },
  );

  it("with the keys: Enter opens it, Down and Enter choose, and Esc gives focus back to it and goes nowhere", async () => {
    await page.viewport(360, 740);
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(select()).toBeVisible();
    (select().element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("option", { name: NAMES[0], exact: true })).toHaveFocus();
    // The list has the control's name, which a screen reader reads as the focus comes into it.
    await expect.element(page.getByRole("listbox", { name: "Avsnitt", exact: true })).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{Escape}");
    await expect.element(select()).toHaveFocus();
    expect(app.location()).toBe("/me");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("option", { name: NAMES[0], exact: true })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("option", { name: NAMES[1], exact: true })).toHaveFocus();
    expect(app.location()).toBe("/me");
    await userEvent.keyboard("{Enter}");
    await expect.element(heading(2, t("me.sections.security"))).toHaveFocus();
    expect(app.location()).toBe("/me/security");
  });

  it("the browser's Back with the list open closes it, gives the scroll back, and the section's heading has focus", async () => {
    await page.viewport(360, 740);
    const app = await renderAppInHistory(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(select()).toBeVisible();
    const { overflow } = getComputedStyle(document.body);
    await select().click();
    await page.getByRole("option", { name: NAMES[4], exact: true }).click();
    await expect.element(heading(2, t("me.sections.about"))).toHaveFocus();
    await select().click();
    await expect.element(page.getByRole("option", { name: NAMES[4], exact: true })).toHaveFocus();
    history.back();
    await expect.element(heading(2, t("me.personal.title"))).toBeVisible();
    expect(app.location()).toBe("/me");
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
    await expect.poll(() => getComputedStyle(document.body).overflow).toBe(overflow);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(heading(2, t("me.personal.title"))).toHaveFocus();
    await expect.element(select()).toHaveTextContent(NAMES[0]);
  });

  it("a choice of the section that shows closes the list, and leaves the history as it was", async () => {
    await page.viewport(360, 740);
    const app = await renderAppInHistory(profileClient(SESSION_IN_COMPANY, CALLS), "/me/activity");
    await expect.element(select()).toBeVisible();
    const entry: unknown = history.state;
    const { length } = history;
    await select().click();
    await page.getByRole("option", { name: NAMES[2], exact: true }).click();
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
    expect(history.state).toEqual(entry);
    expect(history.length).toBe(length);
    expect(app.location()).toBe("/me/activity");
  });

  it("letters typed on the closed Avsnitt open the list on the section that they start, and Enter goes there (plan, G21)", async () => {
    await page.viewport(360, 740);
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(select()).toBeVisible();
    focus(select());
    await userEvent.keyboard("kon");
    await expect.element(page.getByRole("option", { name: NAMES[2], exact: true })).toHaveFocus();
    expect(app.location()).toBe("/me");
    await userEvent.keyboard("{Enter}");
    await expect.element(heading(2, t("me.sections.activity"))).toHaveFocus();
    expect(app.location()).toBe("/me/activity");
  });

  it.each(["{ArrowDown}", "{ArrowUp}", "{ArrowLeft}", "{ArrowRight}", "{Home}", "{End}"])("an arrow key on the closed Avsnitt navigates nowhere: %s (U5)", async (key) => {
    await page.viewport(360, 740);
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me/activity");
    await expect.element(select()).toBeVisible();
    (select().element() as HTMLElement).focus();
    await userEvent.keyboard(key);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app.location()).toBe("/me/activity");
    await expect.element(select()).toHaveTextContent(t("me.sections.activity"));
  });

  it("a letter typed on the closed Avsnitt navigates nowhere: it opens the list (U5)", async () => {
    await page.viewport(360, 740);
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, CALLS), "/me");
    await expect.element(select()).toBeVisible();
    (select().element() as HTMLElement).focus();
    await userEvent.keyboard("o");
    await expect.element(page.getByRole("listbox")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app.location()).toBe("/me");
    await userEvent.keyboard("{Escape}");
    await expect.element(select()).toHaveFocus();
    expect(app.location()).toBe("/me");
  });
});
