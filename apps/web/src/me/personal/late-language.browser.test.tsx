// SPDX-License-Identifier: AGPL-3.0-only

// A change of the language beside a change of the person's name (issue #148,
// U2 and U5): each is a call of its own, and each answer holds the whole
// person. So the page takes from each only what that change made, and the one
// that ends last brings no old value of the other's back. And the page of
// another person, whose texts are late, shows nothing until they have come.
// This file loads the English texts itself, once, as the page keeps them once
// they have come. The people are made up.

import type { Operations, Profile } from "@nortfox/client";
import { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, SESSION_IN_COMPANY, deferred } from "../../../test/fake-client.ts";
import { changed, field, open, personServer, profileOf, row, valueOf, verify } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, anotherTabTells } from "../../../test/profile.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { userMenuButton } from "../../../test/user-menu.ts";
import { englishFile } from "../../app/texts.tsx";

const greeting = () => page.getByText(/^(?:Välkommen|Welcome) /u).element().textContent;

async function shown(client: Operations) {
  await renderApp(client, "/me");
  await expect.poll(() => row("Namn")).toBeDefined();
}

/** Chooses Engelska in Språk. */
async function chooseEnglish() {
  await userEvent.click(page.getByRole("combobox", { name: "Språk", exact: true }));
  await userEvent.click(page.getByRole("option", { name: "Engelska", exact: true }));
}

/** Types a new first name in the row that stands open, up to the call. */
async function saveFirstName(name: string) {
  await userEvent.fill(field("Förnamn"), name);
  await userEvent.keyboard("{Enter}");
  await verify();
}

beforeEach(async () => {
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.lang = "sv";
});

// First: the page keeps the English texts once they have come, and this test never lets them come.
it("another person's page waits for the texts of that person's language, and shows nothing in the language of the one before", async () => {
  const load = vi.spyOn(englishFile, "load").mockImplementation(() => new Promise(() => undefined));
  const { client, getSession } = personServer(SESSION_IN_COMPANY);
  await shown(client(BESIDE_THE_PROFILE));
  await open("Ändra namn");
  getSession.mockImplementation(() => Promise.resolve({ ...ANOTHER_IN_COMPANY, user: { ...ANOTHER_IN_COMPANY.user, language: "en" } }));
  const names: string[] = [];
  const observer = new MutationObserver(() => {
    names.push(...[...document.querySelectorAll("header p")].map((one) => one.textContent));
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => {
    observer.disconnect();
  });
  anotherTabTells("company");
  await expect.poll(() => load.mock.calls.length).toBe(1);
  await expect.poll(() => row("Namn")).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(names.filter((name) => name.includes("Måns"))).toEqual([]);
  expect(document.body.textContent).not.toMatch(/Elin|Måns/u);
});

describe("a change of the language and one of the name", () => {
  // First of these: the page keeps the English texts once they have come.
  it("a name that is saved while the English file loads stays in the greeting and the user menu when the texts come", async () => {
    const file = deferred<{ readonly en: typeof en }>();
    const load = englishFile.load;
    englishFile.load = () => file.promise;
    onTestFinished(() => {
      englishFile.load = load;
    });
    const { client, updateMe, getSession } = personServer(SESSION_IN_COMPANY);
    await shown(client(BESIDE_THE_PROFILE));
    await open("Ändra namn");
    await chooseEnglish();
    await expect.poll(() => updateMe.mock.calls.length).toBe(1);
    await saveFirstName("Elina");
    await expect.poll(greeting).toBe("Välkommen Elina");
    const reads = getSession.mock.calls.length;
    file.resolve({ en });
    // The change of the language has ended once the page confirms it.
    await expect.element(page.getByRole("status").filter({ hasText: en["user-menu.language-is-en"] })).toBeVisible();
    expect(greeting()).toBe("Welcome Elina");
    // No read of the session has put it right.
    expect(getSession).toHaveBeenCalledTimes(reads);
    await userEvent.click(page.getByRole("link", { name: "Back to Testbolaget Lambda AB", exact: true }));
    await expect.element(userMenuButton("Elina Sten Kilvant")).toBeVisible();
  });

  it("an answer to a change of the name from before the change of the language leaves the page in the new language", async () => {
    const server = personServer(SESSION_IN_COMPANY);
    const answer = deferred<Profile>();
    server.updateMe.mockImplementationOnce((body) => {
      server.becomes(changed(server.me(), body));
      return answer.promise;
    });
    await shown(server.client(BESIDE_THE_PROFILE));
    await open("Ändra namn");
    await saveFirstName("Elina");
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    // The server has saved the name, and its answer waits on the network.
    const saved = profileOf(server.me());
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await chooseEnglish();
    await expect.poll(() => document.documentElement.lang).toBe("en");
    answer.resolve(saved);
    await expect.poll(greeting).toMatch(/ Elina$/u);
    await expect.element(page.getByRole("status").filter({ hasText: /^(?:Namnet är sparat|The name is saved)\.$/u })).toBeVisible();
    expect(document.documentElement.lang).toBe("en");
    expect(greeting()).toBe("Welcome Elina");
    expect(valueOf("Name")).toBe("Elina Sten Kilvant");
    await expect.element(page.getByRole("combobox", { name: "Language", exact: true })).toHaveTextContent("English");
  });
});
