// SPDX-License-Identifier: AGPL-3.0-only

// What the caches of the app keep of a change (issue #148, O3): once the
// dialog, or the code step of a new address, has closed, neither the cache
// of the reads nor that of the writes holds a password or a code. Each
// change of Personuppgifter and Säkerhet is made here, and given up, and the
// two secrets that Säkerhet shows once are shown. Once the person has
// logged out, the tab has nothing in its memory of what the server told of
// them, whatever became of a change (app/session.tsx, D19). The people are
// made up, with the test values of scripts/fixtures/test-values.txt.

import type { LoginMethods, Me, Operations } from "@nortfox/client";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { NO_METHODS, SESSION, refusal } from "../../test/fake-client.ts";
import { watched } from "../../test/in-memory.ts";
import { dropped } from "../../test/online.ts";
import { CODE, PASSWORD, button, dialog, field, notice, open, password, personServer, row, verify } from "../../test/personal-rows.ts";
import { ME_TEXTS } from "../../test/profile.ts";
import { renderApp } from "../../test/render-app.tsx";
import { CODES, GROUPED_KEY, KEYS, NEW_PASSWORD, card, linkOf, securityServer } from "../../test/security-cards.ts";

const PIN = "19900101-2385";
const BANKID: LoginMethods = { ...NO_METHODS, bankId: true };

/** The person before the change, with a mobile number and a linked account that can go. */
const BEFORE: Partial<Me> = { mobile: "070-174 06 07", oidcLinks: [linkOf("google", "elin.sten@example.com")] };

/** What every cache that the app has made holds: of each read what it was asked for and its answer, and of each write all. */
function cached(clients: readonly unknown[]): string {
  const caches = new Set(clients.filter((one) => one instanceof QueryClient));
  return JSON.stringify([...caches].map((one) => [one.getQueryCache().getAll().map(({ queryKey, state: { data, error } }) => [queryKey, data, error]), one.getMutationCache().getAll().map(({ state }) => state)]));
}

/** Opens a row and changes its one field, up to the dialog. */
const changes = (name: string, label: string, to: string) => async () => {
  await open(name);
  await userEvent.fill(field(label), to);
  await userEvent.keyboard("{Enter}");
};

/** Goes from Personuppgifter, which every test here opens, to Säkerhet. */
async function toSecurity() {
  await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
  await expect.element(card("Byt lösenord")).toBeVisible();
}

const CHANGES = [
  { what: "the name", asks: changes("Ändra namn", "Förnamn", "Elina"), said: "Namnet är sparat.", kept: "Elina" },
  { what: "the mobile number", asks: changes("Ändra mobilnummer", "Mobilnummer", "070-174 06 08"), said: "Mobilnumret är sparat.", kept: "070-174 06 08" },
  {
    what: "the mobile number that goes",
    asks: async () => {
      await open("Ändra mobilnummer");
      await userEvent.click(button("Ta bort mobilnummer"));
    },
    said: "Mobilnumret är borttaget.",
    kept: SESSION.user.email,
  },
  { what: "the e-mail address, with its code", asks: changes("Ändra personlig e-post", "Personlig e-post", "elin.ny@example.org"), said: "Den personliga e-posten är ändrad.", kept: "elin.ny@example.org" },
  {
    what: "the personnummer",
    asks: async () => {
      await userEvent.click(button("Lägg till personnummer"));
      await userEvent.fill(field("Personnummer"), PIN);
      await userEvent.click(password());
    },
    said: "Personnumret är tillagt.",
    kept: "19900101",
  },
  {
    what: "the two-step choice",
    asks: async () => {
      await toSecurity();
      await userEvent.click(page.getByRole("radio", { name: "Vid varje inloggning", exact: true }));
      await userEvent.click(button("Spara"));
    },
    said: "Tvåstegsverifieringen är sparad.",
    kept: "every_login",
  },
  {
    what: "the linked account",
    asks: async () => {
      await toSecurity();
      await userEvent.click(button("Koppla bort Google"));
    },
    said: "Google-kontot är bortkopplat.",
    kept: '"oidcLinks":[]',
  },
];

/** Shows Personuppgifter with a changeable person, and says what the caches hold. */
async function shown(more: Partial<Operations> = {}) {
  const mounted = vi.spyOn(QueryClient.prototype, "mount");
  const { client } = securityServer(undefined, BEFORE);
  await renderApp(client({ getLoginMethods: () => Promise.resolve(BANKID), ...more }), "/me");
  await expect.poll(() => row("Namn")).toBeDefined();
  await expect.element(button("Lägg till personnummer")).toBeVisible();
  return () => cached(mounted.mock.contexts);
}

beforeEach(async () => {
  // The side menu shows its links.
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it.each(CHANGES)("once $what is changed, the caches hold what the server answered, and no password and no code", async ({ asks, said, kept }) => {
  const caches = await shown();
  await asks();
  await verify();
  if (said === "Den personliga e-posten är ändrad.") {
    await expect.element(field("Verifieringskod")).toHaveFocus();
    expect(caches()).not.toContain(PASSWORD);
    await userEvent.fill(field("Verifieringskod"), CODE);
    await userEvent.keyboard("{Enter}");
  }
  await expect.element(notice(said)).toBeVisible();
  expect(caches()).toContain(kept);
  expect(caches()).not.toContain(PASSWORD);
  expect(caches()).not.toContain(CODE);
});

it.each(CHANGES)("a dialog that closes with no change of $what leaves nothing of it in the caches", async ({ asks }) => {
  const caches = await shown();
  await asks();
  await userEvent.fill(password(), PASSWORD);
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(caches()).toContain(SESSION.user.email);
  expect(caches()).not.toContain(PASSWORD);
  expect(caches()).not.toContain(PIN);
});

it.each<readonly [string, Partial<Operations>, () => Promise<void>]>([
  ["once the password is changed", {}, () => expect.element(notice("Lösenordet är bytt.")).toBeVisible()],
  [
    "once the section goes with a change that got no answer",
    { changePassword: () => Promise.reject(refusal(500, "internal-error", "Made-up detail.")) },
    async () => {
      await expect.element(card("Byt lösenord").getByRole("alert")).toBeVisible();
      await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
      await expect.element(card("Byt lösenord")).not.toBeInTheDocument();
    },
  ],
])("%s, the caches hold neither the current nor the new one", async (_, more, ends) => {
  const caches = await shown(more);
  await toSecurity();
  await userEvent.fill(field("Nuvarande lösenord"), PASSWORD);
  await userEvent.fill(field("Nytt lösenord"), NEW_PASSWORD);
  await userEvent.keyboard("{Enter}");
  await ends();
  expect(caches()).toContain(SESSION.user.email);
  expect(caches()).not.toContain(PASSWORD);
  expect(caches()).not.toContain(NEW_PASSWORD);
});

it("the new authenticator app's address and key, its code and the password are in no cache: not while the secret shows, not once it is confirmed, and not after Avbryt", async () => {
  const caches = await shown();
  const holdNone = () => {
    expect(caches()).toContain(SESSION.user.email);
    for (const secret of ["otpauth", ...KEYS, GROUPED_KEY, CODE, PASSWORD]) {
      expect(caches()).not.toContain(secret);
    }
  };
  await toSecurity();
  for (const ends of [() => userEvent.keyboard("{Enter}"), () => userEvent.click(button("Avbryt"))]) {
    await userEvent.click(button("Byt autentiseringsapp"));
    await verify();
    await expect.element(card("Autentiseringsapp").getByRole("heading", { level: 4 })).toHaveFocus();
    holdNone();
    await userEvent.fill(field("Kod"), CODE);
    await ends();
    await expect.element(button("Byt autentiseringsapp")).toHaveFocus();
    holdNone();
  }
});

it("the new recovery code and the password are in no cache: not while the code shows, and not once its dialog has closed", async () => {
  const caches = await shown();
  const holdNone = () => {
    expect(caches()).toContain(SESSION.user.email);
    for (const secret of [CODES[0], CODES[0].replaceAll("-", ""), PASSWORD]) {
      expect(caches()).not.toContain(secret);
    }
  };
  await toSecurity();
  await userEvent.click(button("Skapa en ny återställningskod"));
  await verify();
  const code = page.getByRole("dialog", { name: "Återställningskod", exact: true });
  await expect.element(code.getByText(CODES[0], { exact: true })).toBeVisible();
  holdNone();
  await userEvent.click(code.getByRole("checkbox"));
  await userEvent.click(code.getByRole("button", { name: "Fortsätt", exact: true }));
  await expect.element(button("Skapa en ny återställningskod")).toHaveFocus();
  holdNone();
});

/** What the server says of a try of the change, or that no answer comes. */
const TRIES: readonly { readonly what: string; readonly tries: readonly (() => Error)[] }[] = [
  { what: "a saved change", tries: [] },
  { what: "a wrong password", tries: [() => refusal(422, "verification-failed", "Made-up detail.", { pointer: "/verification" })] },
  { what: "a change that got no answer", tries: [dropped] },
];

it.each(TRIES)("once the person has logged out, nothing that the server told of them is in the tab's memory, also after $what", async ({ tries }) => {
  const server = personServer(undefined, { ...BEFORE, personalIdentityNumber: PIN });
  const me = watched(server.me);
  const session = watched(() => ({ ...SESSION, user: server.me().user }));
  // Plain functions, not vi.fn's, which keep the answers that they gave.
  const answers = [...tries];
  const updateMe: Operations["updateMe"] = () => {
    const failure = answers.shift()?.();
    return failure === undefined ? Promise.resolve({ user: { ...SESSION.user }, twoStep: "new_device_90_days", mobile: "070-174 06 08" }) : Promise.reject(failure);
  };
  await renderApp(server.client({ getMe: me.call, getSession: session.call, updateMe, logout: () => Promise.resolve() }), "/me");
  await expect.poll(() => row("Mobilnummer")).toBeDefined();
  await open("Ändra mobilnummer");
  await userEvent.fill(field("Mobilnummer"), "070-174 06 08");
  await userEvent.keyboard("{Enter}");
  await verify();
  if (tries.length > 0) {
    await expect.element(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    await userEvent.keyboard("{Escape}");
  }
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(await me.alive()).toBeGreaterThan(0);
  await userEvent.click(button("Logga ut"));
  await expect.element(page.getByLabelText(ME_TEXTS.sv.t("login.identifier"), { exact: true })).toBeVisible();
  await expect.poll(async () => [await me.alive(), await session.alive()]).toEqual([0, 0]);
});
