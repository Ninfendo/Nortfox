// SPDX-License-Identifier: AGPL-3.0-only

// A saved change of Personuppgifter is announced (issue #148, U2;
// docs/design/screens/profile.md, The page): its notice comes into the
// page's status while a screen reader hears that status. An open dialog
// hides the rest of the page from a screen reader, by aria-hidden, and it
// closes only as the change is saved, or stays when it is another row's. A
// text that comes into a hidden status is told to nobody. The people are
// made up, with the test values of scripts/fixtures/test-values.txt.

import type { Me, Profile } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { NO_METHODS, SESSION, deferred, refusal } from "../../../test/fake-client.ts";
import { CODE, EXPIRES_AT, PASSWORD, button, changed, field, open, password, personServer, profileOf, row, save, verify } from "../../../test/personal-rows.ts";
import { renderApp } from "../../../test/render-app.tsx";

const MOBILE = "070-174 06 07";
const STATUS = "header [role=status], main [role=status]";

/** Each text that comes into a status of the page from now on, and whether the status was hidden from a screen reader right then. */
function told() {
  const texts: { readonly text: string | null; readonly hidden: boolean }[] = [];
  const observer = new MutationObserver((changes) => {
    for (const [index, { target, addedNodes }] of changes.entries()) {
      const status = (target as Element).closest(STATUS);
      if (status !== null && addedNodes.length > 0) {
        // The page is given back right after, in the same turn: the record of that says how it was.
        const givenBack = changes.slice(index).some((later) => later.oldValue === "true" && later.target.contains(status));
        texts.push({ text: status.textContent, hidden: givenBack || status.closest("[aria-hidden=true]") !== null });
      }
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ["aria-hidden"], attributeOldValue: true });
  onTestFinished(() => {
    observer.disconnect();
  });
  return texts;
}

/** The page's statuses that a screen reader does not hear now. */
const hidden = () => [...document.querySelectorAll(STATUS)].filter((status) => status.closest("[aria-hidden=true]") !== null);

/** Shows Personuppgifter to a person with a mobile number, on an install with BankID. */
async function shown(more: Partial<Me> = {}) {
  const server = personServer(SESSION, { mobile: MOBILE, ...more });
  await renderApp(server.client({ getLoginMethods: () => Promise.resolve({ ...NO_METHODS, bankId: true }) }), "/me");
  await expect.poll(() => row("Mobilnummer")).toBeDefined();
  return server;
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.lang = "sv";
});

describe("a saved change", () => {
  it.each([
    {
      says: "Namnet är sparat.",
      ask: async () => {
        await open("Ändra namn");
        await userEvent.fill(field("Förnamn"), "Elina");
        await userEvent.click(save());
      },
    },
    {
      says: "Mobilnumret är sparat.",
      ask: async () => {
        await open("Ändra mobilnummer");
        await userEvent.fill(field("Mobilnummer"), "070-174 06 08");
        await userEvent.click(save());
      },
    },
    {
      says: "Mobilnumret är borttaget.",
      ask: async () => {
        await open("Ändra mobilnummer");
        await userEvent.click(button("Ta bort mobilnummer"));
      },
    },
    {
      says: "Personnumret är tillagt.",
      ask: async () => {
        await userEvent.click(button("Lägg till personnummer"));
        await userEvent.fill(field("Personnummer"), "19900101-2385");
        password().element().focus();
      },
    },
  ])("is announced as its dialog closes: $says", async ({ says, ask }) => {
    await shown();
    await ask();
    await expect.element(password()).toHaveFocus();
    // The rest of the page is hidden while the dialog is open.
    expect(document.querySelector("h1")?.closest("[aria-hidden=true]")).not.toBeNull();
    expect(document.querySelector("main dl")?.closest("[aria-hidden=true]")).not.toBeNull();
    expect(hidden()).toEqual([]);
    const texts = told();
    await verify();
    await expect.poll(() => texts).toEqual([{ text: says, hidden: false }]);
  });

  it("is announced while another row's dialog is open", async () => {
    const server = await shown();
    const answer = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => answer.promise);
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(save()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await open("Ändra mobilnummer");
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    const texts = told();
    server.becomes(changed(server.me(), { firstName: "Elina", lastName: "Sten Kilvant" }));
    answer.resolve(profileOf(server.me()));
    await expect.poll(() => texts).toEqual([{ text: "Namnet är sparat.", hidden: false }]);
    await expect.element(password()).toHaveFocus();
  });

  it("is announced when it is a language, chosen just before a dialog opened", async () => {
    const server = await shown();
    const answer = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => answer.promise);
    await userEvent.click(page.getByRole("combobox", { name: "Språk", exact: true }));
    await userEvent.click(page.getByRole("option", { name: "Engelska", exact: true }));
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(1);
    await open("Ändra mobilnummer");
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    const texts = told();
    server.becomes(changed(server.me(), { language: "en" }));
    answer.resolve(profileOf(server.me()));
    await expect.poll(() => texts).toEqual([{ text: "The language is English. It applies in every company.", hidden: false }]);
  });

  it("that takes its time says so behind another row's dialog too: the code of a new address", async () => {
    const server = await shown({ emailChange: { email: "elin.ny@example.org", expiresAt: EXPIRES_AT } });
    const answer = deferred<Profile>();
    server.confirmPersonalEmail.mockImplementationOnce(() => answer.promise);
    await userEvent.fill(field("Verifieringskod"), CODE);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.confirmPersonalEmail.mock.calls.length).toBe(1);
    await open("Ändra mobilnummer");
    await userEvent.click(button("Ta bort mobilnummer"));
    await expect.element(password()).toHaveFocus();
    const texts = told();
    answer.reject(refusal(409, "idempotency-key-in-use", "Made-up detail."));
    await expect.poll(() => texts[0]).toEqual({ text: "Ändringen pågår redan. Vänta en stund.", hidden: false });
  });
});
