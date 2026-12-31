// SPDX-License-Identifier: AGPL-3.0-only

// Data och integritet and Avtal och villkor (issues #245 and #148; docs/
// design/screens/profile.md, sections 4 and 5): each shows the operator's
// text and link when the operator has set its address. Avtal och villkor is
// there only then, in the side menu, in "Avsnitt" and at its own address.
// Data och integritet is always there, with the deletion under the block
// (privacy/delete.browser.test.tsx). While there is no answer, the section
// that the address names is there, as the current one, with its heading and
// title, and only the place under them waits. An answer that the terms are
// not set goes to Personuppgifter. After a call that failed, each choice of
// a section makes it again, so one failure does not hide the notice for the
// whole visit. The people, the companies and the addresses are made up.

import type { OperatorLinks, Operations, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { BOTH_LINKS, NO_LINKS, SESSION, SESSION_IN_COMPANY, deferred, refusal } from "../../test/fake-client.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { ME_TEXTS, profileClient } from "../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { resize } from "../../test/window-size.ts";

const { t } = ME_TEXTS.sv;

/** The two sections' words, as the issue writes them. */
const WORDS = {
  sv: {
    menu: "Avsnitt",
    title: "Hantera NortFox ID",
    names: ["Personuppgifter", "Säkerhet", "Kontoaktivitet", "Data och integritet", "Avtal och villkor", "Om NortFox ID"],
    newTab: "öppnas i en ny flik",
    privacy: [
      "Data och integritet",
      "Integritetsmeddelande",
      "Här kan du läsa hur dina personuppgifter behandlas. Integritetsmeddelandet kommer från den som driver den här installationen av NortFox.",
      "Läs hela integritetsmeddelandet",
      "Radera NortFox ID",
    ],
    terms: ["Avtal och villkor", "Här hittar du villkoren för att använda NortFox. De kommer från den som driver den här installationen.", "Läs villkoren"],
  },
  en: {
    menu: "Section",
    title: "Manage NortFox ID",
    names: ["Personal information", "Security", "Account activity", "Data and privacy", "Terms and conditions", "About NortFox ID"],
    newTab: "opens in a new tab",
    privacy: [
      "Data and privacy",
      "Privacy notice",
      "Here you can read how your personal data is handled. The privacy notice comes from whoever runs this installation of NortFox.",
      "Read the full privacy notice",
      "Delete NortFox ID",
    ],
    terms: ["Terms and conditions", "Here you find the terms for using NortFox. They come from whoever runs this installation.", "Read the terms"],
  },
} as const;

const PATHS = ["/me", "/me/security", "/me/activity", "/me/privacy", "/me/terms", "/me/about"] as const;
const [PERSONAL, SECURITY, ACTIVITY, PRIVACY, TERMS, ABOUT] = WORDS.sv.names;
/** The sections that are there whatever the operator has set, and the whole list, with the terms. */
const ALWAYS = [PERSONAL, SECURITY, ACTIVITY, PRIVACY, ABOUT];
const ALL = WORDS.sv.names;

/** The two addresses under /me that show the operator's links: the path, its name, its link's words and address, what says that the call failed, and what the menu lists there with no answer. */
const SHOW_LINKS = [
  ["/me/privacy", PRIVACY, WORDS.sv.privacy[3], BOTH_LINKS.privacyNotice, "Servern svarade inte som väntat. Det gick inte att se om det finns ett integritetsmeddelande.", ALWAYS],
  ["/me/terms", TERMS, WORDS.sv.terms[2], BOTH_LINKS.terms, "Servern svarade inte som väntat. Avsnittet kunde inte visas.", ALL],
] as const;

/** A client whose getOperatorLinks is the test's, with the calls of the other sections. */
const clientWith = (getOperatorLinks: Operations["getOperatorLinks"], session: Session = SESSION_IN_COMPANY) =>
  profileClient(session, { listMyActivity: () => Promise.resolve({ events: [] }), getOperatorLinks });
const answers = (links: OperatorLinks) => () => Promise.resolve(links);
const failure = () => refusal(500, "internal-error", t("problem.internal-error"));

const heading = (level: number, name: string) => page.getByRole("heading", { level, name, exact: true });
const menu = (name: string = WORDS.sv.menu) => page.getByRole("navigation", { name, exact: true });
const select = () => page.getByRole("combobox", { name: WORDS.sv.menu, exact: true });
const names = () => menu().getByRole("link").elements().map((link) => link.textContent);
const current = () => [...document.querySelectorAll("nav [aria-current]")].map((link) => [link.getAttribute("aria-current"), link.textContent]);
const operatorLink = (words: string, newTab: string = WORDS.sv.newTab) => page.getByRole("link", { name: `${words} ${newTab}`, exact: true });
const retry = () => page.getByRole("button", { name: t("outside.retry"), exact: true });
const focus = (control: { readonly element: () => Element }) => {
  (control.element() as HTMLElement).focus();
};

/** Opens "Avsnitt", gives its options' names, and closes it. */
async function options(): Promise<string[]> {
  focus(select());
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("listbox")).toBeVisible();
  const found = page.getByRole("option").elements().map((option) => option.textContent);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
  return found;
}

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

describe("the sections of the operator's links", () => {
  it.each(["sv", "en"] as const)("with both set, both stand between Kontoaktivitet and Om NortFox ID, each with its heading, text, link and document title: in %s", async (language) => {
    const words = WORDS[language];
    const app = await renderApp(clientWith(answers(BOTH_LINKS), { ...SESSION_IN_COMPANY, user: { ...SESSION.user, language } }), "/me");
    await expect.poll(() => menu(words.menu).getByRole("link").elements().map((link) => [link.getAttribute("href"), link.textContent])).toEqual(PATHS.map((path, index) => [path, words.names[index]]));

    const [privacy, notice, text, read, deletion] = words.privacy;
    await menu(words.menu).getByRole("link", { name: privacy, exact: true }).click();
    await expect.element(heading(2, privacy)).toHaveFocus();
    expect(app.location()).toBe("/me/privacy");
    expect(document.title).toBe(`${privacy} | ${words.title}`);
    await expect.element(heading(3, notice)).toBeVisible();
    await expect.element(page.getByText(text, { exact: true })).toBeVisible();
    await expect.element(operatorLink(read, words.newTab)).toHaveAttribute("href", BOTH_LINKS.privacyNotice);
    // Nothing more before the deletion: no word of the terms, nor of who has read what.
    const block = `${privacy}${notice}${text}${read} ${words.newTab}${deletion}`;
    expect(document.querySelector("#content")?.textContent.slice(0, block.length)).toBe(block);
    expect(document.querySelector("#content")?.textContent).not.toContain(words.terms[0]);
    if (language === "en") {
      expect(swedishTexts()).toEqual([]);
    }

    const [terms, about, readTerms] = words.terms;
    await menu(words.menu).getByRole("link", { name: terms, exact: true }).click();
    await expect.element(heading(2, terms)).toHaveFocus();
    expect(app.location()).toBe("/me/terms");
    expect(document.title).toBe(`${terms} | ${words.title}`);
    await expect.element(operatorLink(readTerms, words.newTab)).toHaveAttribute("href", BOTH_LINKS.terms);
    // Nothing about accepting them, a version or a date.
    expect(document.querySelector("#content")?.textContent).toBe(`${terms}${about}${readTerms} ${words.newTab}`);
    if (language === "en") {
      expect(swedishTexts()).toEqual([]);
    }
  });

  it("under 768 px, Avsnitt lists both in their places, and a choice goes there", async () => {
    await resize(360, 740);
    const app = await renderApp(clientWith(answers(BOTH_LINKS)), "/me");
    await expect.element(select()).toBeVisible();
    await expect.poll(options).toEqual(WORDS.sv.names);
    await select().click();
    await page.getByRole("option", { name: TERMS, exact: true }).click();
    await expect.element(heading(2, TERMS)).toHaveFocus();
    expect(app.location()).toBe("/me/terms");
    await expect.element(select()).toHaveTextContent(TERMS);
    await expect.element(operatorLink(WORDS.sv.terms[2])).toBeVisible();
  });

  it("with neither set, the side menu has no terms, and their address goes to /me in its place in the history", async () => {
    const { length } = history;
    const getOperatorLinks = vi.fn(answers(NO_LINKS));
    const app = await renderAppInHistory(clientWith(getOperatorLinks), "/me/terms");
    await expect.element(heading(2, t("me.personal.title"))).toBeVisible();
    expect(app.location()).toBe("/me");
    expect(history.length).toBe(length);
    expect(document.title).toBe(`${PERSONAL} | ${WORDS.sv.title}`);
    expect(names()).toEqual(ALWAYS);
    expect(current()).toEqual([["page", PERSONAL]]);
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
    await page.viewport(360, 740);
    await expect.element(select()).toHaveTextContent(PERSONAL);
    expect(await options()).toEqual(ALWAYS);
  });

  it("with neither set, Data och integritet is in the side menu and at its own address all the same, and shows no link", async () => {
    const app = await renderApp(clientWith(answers(NO_LINKS)), "/me/privacy");
    await expect.element(heading(3, WORDS.sv.privacy[4])).toBeVisible();
    await expect.element(heading(2, PRIVACY)).toBeVisible();
    expect(app.location()).toBe("/me/privacy");
    expect(document.title).toBe(`${PRIVACY} | ${WORDS.sv.title}`);
    expect(names()).toEqual(ALWAYS);
    expect(current()).toEqual([["page", PRIVACY]]);
    expect(document.querySelectorAll("#content a")).toHaveLength(0);
    await page.viewport(360, 740);
    await expect.element(select()).toHaveTextContent(PRIVACY);
    expect(await options()).toEqual(ALWAYS);
  });

  it.each([
    ["the notice", { privacyNotice: BOTH_LINKS.privacyNotice }, ALWAYS, "/me/privacy", PRIVACY, "/me/terms", "/me", t("me.personal.title")],
    ["the terms", { terms: BOTH_LINKS.terms }, ALL, "/me/terms", TERMS, "/me/privacy", "/me/privacy", PRIVACY],
  ] as const)("with %s alone set, only its link shows: the address of the terms goes to /me without them, and Data och integritet stays", async (_which, links, listed, path, name, other, goesTo, shows) => {
    const own = await renderApp(clientWith(answers(links)), path);
    await expect.poll(names).toEqual(listed);
    await expect.element(heading(2, name)).toBeVisible();
    await expect.element(page.getByRole("link", { name: new RegExp(WORDS.sv.newTab, "u") })).toBeVisible();
    expect(own.location()).toBe(path);
    await own.shown.unmount();
    const app = await renderApp(clientWith(answers(links)), other);
    await expect.element(heading(2, shows)).toBeVisible();
    await expect.poll(names).toEqual(listed);
    expect(app.location()).toBe(goesTo);
    expect(page.getByRole("link", { name: new RegExp(WORDS.sv.newTab, "u") }).elements()).toEqual([]);
  });

  it.each([320, 768])("a word of the two sections that is wider than its place, as with a browser font of 32 px, breaks there, and scrolls nothing sideways: at %i px", async (width) => {
    await setDefaultFontSize(32);
    await page.viewport(width, 800);
    for (const [path, , words] of SHOW_LINKS) {
      const app = await renderApp(clientWith(answers(BOTH_LINKS)), path);
      const link = operatorLink(words);
      await expect.element(link).toBeVisible();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      expect(link.element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
      await app.shown.unmount();
    }
  });
});

describe("while there is no answer", () => {
  /** What a visit straight to the section shows, whatever the answer does: the section as the current one, with its heading and title. */
  async function expectCurrent(path: (typeof PATHS)[number], name: string, listed: readonly string[]) {
    expect(document.title).toBe(`${name} | ${WORDS.sv.title}`);
    await page.viewport(767, 800);
    await expect.element(select()).toHaveTextContent(name);
    expect(select().element().textContent).not.toContain(path);
    expect(await options()).toEqual(listed);
    // The focus of "Avsnitt" goes to the section's link over 768 px, and back.
    focus(select());
    await page.viewport(768, 800);
    const link = menu().getByRole("link", { name, exact: true });
    await expect.element(link).toHaveFocus();
    expect(names()).toEqual(listed);
    expect(current()).toEqual([["page", name]]);
    await page.viewport(767, 800);
    await expect.element(select()).toHaveFocus();
    await page.viewport(1280, 800);
    await expect.element(link).toHaveFocus();
    await expect.element(heading(2, name)).toBeVisible();
  }

  it.each(SHOW_LINKS)("a late answer: the section is the current one, its place waits, and then it comes: %s", async (path, name, words, address, _failed, listed) => {
    const answer = deferred<OperatorLinks>();
    const getOperatorLinks = vi.fn(() => answer.promise);
    const app = await renderApp(clientWith(getOperatorLinks), path);
    await expect.element(heading(2, name)).toBeVisible();
    // The loading look, once the read has taken 300 ms.
    await expect.poll(() => document.querySelector("#content [data-slot=loading]")).not.toBeNull();
    expect(document.querySelectorAll("#content [aria-busy=true]")).toHaveLength(1);
    await expectCurrent(path, name, listed);
    answer.resolve(BOTH_LINKS);
    await expect.element(operatorLink(words)).toHaveAttribute("href", address);
    expect(document.querySelector("#content [data-slot=loading], #content [aria-busy=true]")).toBeNull();
    expect(names()).toEqual(WORDS.sv.names);
    expect(current()).toEqual([["page", name]]);
    expect(app.location()).toBe(path);
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
  });

  it("a late answer on another section: the other sections show at once, and the terms come with the answer, also into an open Avsnitt", async () => {
    await resize(360, 740);
    const answer = deferred<OperatorLinks>();
    await renderApp(clientWith(() => answer.promise), "/me/about");
    await expect.element(select()).toHaveTextContent(ABOUT);
    focus(select());
    await userEvent.keyboard("{Enter}");
    const option = page.getByRole("option", { name: ABOUT, exact: true });
    await expect.element(option).toHaveFocus();
    const listed = () => page.getByRole("option").elements().map((one) => one.textContent);
    expect(listed()).toEqual(ALWAYS);
    answer.resolve(BOTH_LINKS);
    await expect.poll(listed).toEqual(WORDS.sv.names);
    await expect.element(option).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await expect.element(heading(2, TERMS)).toHaveFocus();
  });

  it.each(SHOW_LINKS)("a call that fails: the section is the current one, and says what could not be shown, and Försök igen shows it: %s", async (path, name, words, address, failed, listed) => {
    const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.reject(failure()));
    const app = await renderApp(clientWith(getOperatorLinks), path);
    const alert = page.getByRole("alert").filter({ hasText: failed });
    await expect.element(alert).toBeVisible();
    await expectCurrent(path, name, listed);
    getOperatorLinks.mockImplementation(answers(BOTH_LINKS));
    await retry().click();
    await expect.element(operatorLink(words)).toHaveAttribute("href", address);
    expect(alert.elements()).toEqual([]);
    // "Försök igen" had the focus, and has gone.
    await expect.element(heading(2, name)).toHaveFocus();
    expect(names()).toEqual(WORDS.sv.names);
    expect(app.location()).toBe(path);
    expect(getOperatorLinks).toHaveBeenCalledTimes(2);
  });

  it("the failure's words in English", async () => {
    await renderApp(clientWith(() => Promise.reject(failure()), { ...SESSION, user: { ...SESSION.user, language: "en" } }), "/me/terms");
    await expect.element(page.getByText("The server did not answer as expected. The section could not be shown.", { exact: true })).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it.each([
    ["the terms' goes to /me", "/me/terms", "/me", t("me.personal.title")],
    ["Data och integritet's stays", "/me/privacy", "/me/privacy", PRIVACY],
  ] as const)("Försök igen that learns that it is not set: %s, and the heading takes the focus", async (_which, path, goesTo, shows) => {
    const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.reject(failure()));
    const app = await renderApp(clientWith(getOperatorLinks), path);
    await expect.element(retry()).toBeVisible();
    getOperatorLinks.mockImplementation(answers(NO_LINKS));
    focus(retry());
    await userEvent.keyboard("{Enter}");
    await expect.element(heading(2, shows)).toHaveFocus();
    expect(app.location()).toBe(goesTo);
    expect(names()).toEqual(ALWAYS);
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(getOperatorLinks).toHaveBeenCalledTimes(2);
  });

  it("a call that fails on another section shows no sign, and each choice of a section makes it again until it answers", async () => {
    const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.reject(failure()));
    await renderApp(clientWith(getOperatorLinks), "/me");
    await expect.poll(() => getOperatorLinks.mock.calls.length).toBe(1);
    const choose = (name: string) => menu().getByRole("link", { name, exact: true }).click();
    const shows = async (name: string) => {
      await expect.element(heading(2, name)).toHaveFocus();
      expect(page.getByRole("alert").elements()).toEqual([]);
    };
    await choose(ABOUT);
    await shows(ABOUT);
    await expect.poll(() => getOperatorLinks.mock.calls.length).toBe(2);
    expect(names()).toEqual(ALWAYS);
    getOperatorLinks.mockImplementation(answers(BOTH_LINKS));
    await choose(ACTIVITY);
    await shows(ACTIVITY);
    await expect.poll(names).toEqual(WORDS.sv.names);
    expect(getOperatorLinks).toHaveBeenCalledTimes(3);
    // It has answered: no choice makes it again.
    for (const name of [PRIVACY, TERMS, ABOUT]) {
      await choose(name);
      await shows(name);
    }
    expect(getOperatorLinks).toHaveBeenCalledTimes(3);
  });

  it.each(SHOW_LINKS)("a choice of another section after a failure here makes the call again, and the terms come: %s", async (path) => {
    const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.reject(failure()));
    await renderApp(clientWith(getOperatorLinks), path);
    await expect.element(retry()).toBeVisible();
    getOperatorLinks.mockImplementation(answers(BOTH_LINKS));
    await menu().getByRole("link", { name: ABOUT, exact: true }).click();
    await expect.element(heading(2, ABOUT)).toHaveFocus();
    await expect.poll(names).toEqual(WORDS.sv.names);
    expect(getOperatorLinks).toHaveBeenCalledTimes(2);
  });

  it.each(SHOW_LINKS)("offline, the place says Kräver anslutning, and the section comes once the browser is back: %s", async (path, name, words, _address, _failed, listed) => {
    const first = deferred<OperatorLinks>();
    const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => first.promise);
    await renderApp(clientWith(getOperatorLinks), path);
    await expect.poll(() => getOperatorLinks.mock.calls.length).toBe(1);
    goOffline();
    first.reject(dropped());
    await expect.poll(() => document.querySelector("#content [role=status]")?.textContent).toBe("Kräver anslutning");
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(heading(2, name)).toBeVisible();
    expect(names()).toEqual(listed);
    getOperatorLinks.mockImplementation(answers(BOTH_LINKS));
    goOnline();
    await expect.element(operatorLink(words)).toBeVisible();
    expect(document.querySelector("#content [role=status]")).toBeNull();
    expect(names()).toEqual(WORDS.sv.names);
  });
});
