// SPDX-License-Identifier: AGPL-3.0-only

// Språk, the row of Kontoinställningar (issue #148, U5; docs/design/screens/
// profile.md, section 1): a Select whose choice saves at once, with a key
// and no verification. The page changes language, the document's lang
// follows, and the user menu's own words confirm it in the new language, in
// one place. No key on the closed control sends anything. The person is
// made up.

import type { Operations, Profile, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, SESSION_IN_COMPANY, deferred, refusal } from "../../../test/fake-client.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { button, field, open, personServer } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS } from "../../../test/profile.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { swedishTexts } from "../../../test/swedish-texts.ts";
import { openUserMenu } from "../../../test/user-menu.ts";

const { t } = ME_TEXTS.sv;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const select = (name = "Språk") => page.getByRole("combobox", { name, exact: true });
const option = (name: string) => page.getByRole("option", { name, exact: true });

async function shown(client: Operations, session: Session = SESSION) {
  const app = await renderApp(client, "/me");
  await expect.element(select(session.user.language === "sv" ? "Språk" : "Language")).toBeVisible();
  return app;
}

/** Opens the list and chooses the option. */
async function choose(name: string) {
  await userEvent.click(select());
  await userEvent.click(option(name));
}

beforeEach(async () => {
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
});

describe("Språk", () => {
  it("is the Select, with the session's language and its label's name, and its options Svenska and Engelska", async () => {
    const { client } = personServer();
    await shown(client());
    expect(select().element().textContent).toBe("Svenska");
    expect(document.querySelector("#content dl:last-of-type dt label")?.textContent).toBe("Språk");
    // The label opens nothing and gives the control the focus, as a label does.
    await userEvent.click(select());
    await expect.element(page.getByRole("listbox", { name: "Språk", exact: true })).toBeVisible();
    expect(page.getByRole("option").elements().map((one) => one.textContent)).toEqual(["Svenska", "Engelska"]);
  });

  it("choosing saves with a key and no verification, and with no Spara", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    await choose("Engelska");
    await expect.poll(() => updateMe.mock.calls.length).toBe(1);
    expect(updateMe.mock.calls[0]?.[0]).toEqual({ language: "en" });
    expect(updateMe.mock.calls[0]?.[1].idempotencyKey).toMatch(UUID);
    await expect.element(select("Language")).toBeVisible();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect([button("Spara"), button("Save")].flatMap((one) => one.elements())).toEqual([]);
    // The list closed, and the focus is on the control.
    await expect.element(select("Language")).toHaveFocus();
    expect(select("Language").element().textContent).toBe("English");
  });

  it("html lang follows, and the page is in one language", async () => {
    const { client } = personServer();
    await shown(client());
    expect(document.documentElement.lang).toBe("sv");
    await choose("Engelska");
    await expect.poll(() => document.documentElement.lang).toBe("en");
    await expect.element(page.getByRole("heading", { level: 2, name: "Personal information & settings", exact: true })).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("the user menu's words confirm it, in the new language, once on the page", async () => {
    const { client } = personServer();
    await shown(client());
    await choose("Engelska");
    const said = "The language is English. It applies in every company.";
    await expect.element(page.getByRole("status").filter({ hasText: said })).toBeVisible();
    expect(page.getByText(said).elements()).toHaveLength(1);
    expect(page.getByRole("status").elements().map((one) => one.textContent).filter((text) => text !== "")).toEqual([said]);
    // And back, in Swedish.
    await userEvent.click(select("Language"));
    await userEvent.click(option("Swedish"));
    await expect.element(page.getByRole("status").filter({ hasText: "Språket är svenska. Det gäller i alla företag." })).toBeVisible();
    expect(page.getByText(said).elements()).toEqual([]);
  });

  it("the user menu shows the same value, which the frame has from the session", async () => {
    const { client } = personServer(SESSION_IN_COMPANY);
    await shown(client(BESIDE_THE_PROFILE), SESSION_IN_COMPANY);
    await choose("Engelska");
    await userEvent.click(page.getByRole("link", { name: "Back to Testbolaget Lambda AB", exact: true }));
    await openUserMenu();
    await expect.element(page.getByRole("menuitem", { name: /^Language/u })).toHaveTextContent("LanguageEnglish");
  });

  it("a failed change keeps the old value, and Försök igen sends the same key", async () => {
    const { client, updateMe } = personServer();
    updateMe.mockImplementationOnce(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await shown(client());
    await choose("Engelska");
    await expect.element(page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") })).toBeVisible();
    expect(select().element().textContent).toBe("Svenska");
    expect(document.documentElement.lang).toBe("sv");
    await userEvent.click(button("Försök igen"));
    await expect.element(select("Language")).toBeVisible();
    const keys = updateMe.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  /** Why the last change of the language failed, at the top of the page. */
  const why = () => page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") });
  const failed = () => refusal(500, "internal-error", t("problem.internal-error"));
  /** What has the focus, when it is the place of a look. */
  const focusedLook = () => (document.activeElement === document.body ? null : (document.activeElement?.firstElementChild ?? null));

  it.each([
    [320, 640],
    [360, 740],
    [1280, 800],
  ])("a failed change shows why inside the window, with the focus on it, also the second time: %i x %i", async (width, height) => {
    await page.viewport(width, height);
    const { client, updateMe } = personServer();
    updateMe.mockImplementation(() => Promise.reject(failed()));
    await shown(client());
    for (const times of [1, 2]) {
      await choose("Engelska");
      await expect.poll(() => updateMe.mock.calls.length).toBe(times);
      await expect.element(why()).toBeVisible();
      await expect.poll(focusedLook).toBe(why().element());
      const { top, bottom } = why().element().getBoundingClientRect();
      expect([top >= 0, bottom <= height]).toEqual([true, true]);
      await expect.element(button("Försök igen")).not.toHaveAttribute("aria-busy", "true");
    }
    // "Försök igen" keeps the focus when it fails.
    await userEvent.click(button("Försök igen"));
    await expect.poll(() => updateMe.mock.calls.length).toBe(3);
    await expect.element(button("Försök igen")).not.toHaveAttribute("aria-busy", "true");
    await expect.element(button("Försök igen")).toHaveFocus();
  });

  it("the focus goes from Språk to why a change failed, also when the list has closed long before", async () => {
    const { client, updateMe } = personServer();
    const answer = deferred<Profile>();
    updateMe.mockImplementationOnce(() => answer.promise);
    await shown(client());
    await choose("Engelska");
    await expect.poll(() => page.getByRole("listbox").elements()).toEqual([]);
    await expect.element(select()).toHaveFocus();
    answer.reject(failed());
    await expect.element(why()).toBeVisible();
    await expect.poll(focusedLook).toBe(why().element());
  });

  it("the focus stays where the person has gone while the change runs that then fails", async () => {
    const { client, updateMe } = personServer();
    const answer = deferred<Profile>();
    updateMe.mockImplementationOnce(() => answer.promise);
    await shown(client());
    await choose("Engelska");
    await open("Ändra mobilnummer");
    await expect.element(field("Mobilnummer")).toHaveFocus();
    answer.reject(failed());
    await expect.element(why()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(field("Mobilnummer")).toHaveFocus();
  });

  it.each([
    [320, 568],
    [1280, 800],
  ])("the focus stays in the list that the person has opened again before the change failed, and the list works on: %i x %i", async (width, height) => {
    await page.viewport(width, height);
    const { client, updateMe } = personServer();
    const answer = deferred<Profile>();
    updateMe.mockImplementationOnce(() => answer.promise);
    await shown(client());
    await choose("Engelska");
    const list = () => page.getByRole("listbox").elements();
    await expect.poll(list).toEqual([]);
    await expect.element(select()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    // The option that is chosen while the change runs.
    await expect.element(option("Engelska")).toHaveFocus();
    const before = window.scrollY;
    answer.reject(failed());
    // The list hides the page behind it from the accessibility tree.
    await expect.poll(() => document.querySelector("header [role=alert]")?.textContent).toContain(t("user-menu.language-failed"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(list()).toHaveLength(1);
    expect(list()[0]?.contains(document.activeElement)).toBe(true);
    // The page did not go to the message at its top. The browser may scroll by that message's height, so what the person sees stands still.
    expect(window.scrollY).toBeGreaterThanOrEqual(before);
    // The keys move in the list still, and a choice tries again and closes it.
    await userEvent.keyboard("{Home}");
    await expect.element(option("Svenska")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(option("Engelska")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(select("Language")).toHaveFocus();
    expect(updateMe).toHaveBeenCalledTimes(2);
  });

  it("a change that finds the browser offline leaves the focus on Språk, since the offline bar says why", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    updateMe.mockImplementationOnce(() => {
      goOffline();
      return Promise.reject(dropped());
    });
    await choose("Engelska");
    await expect.element(page.getByText(t("me.page.offline"), { exact: true })).toBeVisible();
    await expect.element(select()).toHaveAccessibleDescription("Kräver anslutning");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(select()).toHaveFocus();
    expect(why().elements()).toEqual([]);
  });

  it.each(["{ArrowDown}", "{ArrowUp}", "{Home}", "{End}"])("an arrow key on the closed Select sends nothing, and moving in the list it opens changes nothing: %s", async (key) => {
    const { client, updateMe } = personServer();
    await shown(client());
    (select().element() as HTMLElement).focus();
    await userEvent.keyboard(`${key}{ArrowDown}{ArrowUp}{ArrowDown}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updateMe).not.toHaveBeenCalled();
    expect(select().element().textContent).toBe("Svenska");
    expect(document.documentElement.lang).toBe("sv");
  });

  it("a letter typed on the closed Select changes nothing and sends nothing", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    (select().element() as HTMLElement).focus();
    await userEvent.keyboard("e");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updateMe).not.toHaveBeenCalled();
    expect(select().element().textContent).toBe("Svenska");
    // Esc closes the list that the letter opened, and changes nothing either.
    await userEvent.keyboard("{Escape}");
    await expect.element(select()).toHaveAttribute("aria-expanded", "false");
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("offline, Språk says Kräver anslutning, keeps its place in the Tab order, and an option in its list sends nothing", async () => {
    const { client, updateMe } = personServer();
    await shown(client());
    goOffline();
    await expect.element(select()).toHaveAccessibleDescription("Kräver anslutning");
    await expect.element(select()).toHaveAttribute("aria-readonly", "true");
    (select().element() as HTMLElement).focus();
    await expect.element(select()).toHaveFocus();
    // A press and Enter, on the option that is not chosen.
    await choose("Engelska");
    await userEvent.keyboard("{Enter}{Escape}");
    await expect.element(select()).toHaveAttribute("aria-expanded", "false");
    expect(select().element().textContent).toBe("Svenska");
    expect(updateMe).not.toHaveBeenCalled();
    goOnline();
    await expect.element(select()).not.toHaveAccessibleDescription();
    await choose("Engelska");
    await expect.poll(() => updateMe.mock.calls.length).toBe(1);
  });

  it.each([320, 767, 768])("the Select stands in its row at %i px, and nothing scrolls sideways", async (width) => {
    await page.viewport(width, 740);
    const { client } = personServer();
    await shown(client());
    const { left, right } = select().element().getBoundingClientRect();
    expect([left >= 0, right <= width]).toEqual([true, true]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
});
