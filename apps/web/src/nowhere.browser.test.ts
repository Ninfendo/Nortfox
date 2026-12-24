// SPDX-License-Identifier: AGPL-3.0-only

// The tests' check that a page keeps no token (plan 2.17; issue #13, W1):
// expectNowhere reads localStorage, sessionStorage, history.state, the name
// of each IndexedDB database and of its stores, and what each store holds,
// and a value planted in any one of them fails it. renderAppInHistory renders the app on the real window.history, so a
// value in history state is there to be found, and puts the test page's own
// address back when the test ends.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { NO_METHODS, SIGNED_OUT, fakeClient } from "../test/fake-client.ts";
import { expectNowhere, placesHolding } from "../test/nowhere.ts";
import { renderAppInHistory } from "../test/render-app.tsx";

const { t } = translator("sv", sv);

/** A made-up token, as an address of the app would hold one. */
const TOKEN = "nfq_made-up-token-of-the-nowhere-test-0000000000000";

const DATABASE = "nortfox-made-up-database-of-the-test";

/** The databases that a test made, which go when it ends. */
const made = new Set<string>();

/** An open database with the stores given, made the way a page would. */
async function madeDatabase(name: string, stores: readonly string[]): Promise<IDBDatabase> {
  made.add(name);
  const opening = indexedDB.open(name, 1);
  opening.addEventListener("upgradeneeded", () => {
    for (const store of stores) {
      opening.result.createObjectStore(store);
    }
  });
  return new Promise<IDBDatabase>((resolve, reject) => {
    opening.addEventListener("success", () => {
      resolve(opening.result);
    });
    opening.addEventListener("error", () => {
      reject(opening.error ?? new Error("The test's database did not open."));
    });
  });
}

/** A database with one store that holds the value under the key. */
async function plantInIndexedDb(key: IDBValidKey, value: unknown): Promise<void> {
  const database = await madeDatabase(DATABASE, ["kept"]);
  await new Promise<void>((resolve, reject) => {
    const writing = database.transaction("kept", "readwrite");
    writing.objectStore("kept").put(value, key);
    writing.addEventListener("complete", () => {
      resolve();
    });
    writing.addEventListener("error", () => {
      reject(writing.error ?? new Error("The test's write failed."));
    });
  });
  database.close();
}

afterEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  for (const name of made) {
    await new Promise<void>((resolve) => {
      const deleting = indexedDB.deleteDatabase(name);
      deleting.addEventListener("success", () => {
        resolve();
      });
      deleting.addEventListener("error", () => {
        resolve();
      });
    });
  }
  made.clear();
});

describe("expectNowhere (plan 2.17)", () => {
  it("passes when no place holds the value", async () => {
    localStorage.setItem("other", "a made-up value of another kind");
    await expectNowhere(TOKEN);
  });

  it.each([
    [
      "localStorage",
      () => {
        localStorage.setItem("kept", `before ${TOKEN} after`);
      },
    ],
    [
      "localStorage",
      () => {
        localStorage.setItem(TOKEN, "a key that holds it");
      },
    ],
    [
      "sessionStorage",
      () => {
        sessionStorage.setItem("kept", TOKEN);
      },
    ],
    [
      "history.state",
      () => {
        history.replaceState({ kept: { deeper: TOKEN } }, "");
      },
    ],
  ])("fails when %s holds the value", async (place, plant) => {
    const state = history.state as unknown;
    plant();
    try {
      expect(await placesHolding(TOKEN)).toEqual([place]);
      await expect(expectNowhere(TOKEN)).rejects.toThrow(place);
    } finally {
      history.replaceState(state, "");
    }
  });

  it.each([
    ["a string value", "key", `before ${TOKEN} after`],
    ["an object's field", "key", { deeper: [TOKEN] }],
    ["bytes", "key", new TextEncoder().encode(TOKEN)],
    ["bytes in an object", "key", { kept: new TextEncoder().encode(TOKEN).buffer }],
    ["a key", TOKEN, "a value of no interest"],
  ])("fails when an IndexedDB store holds the value in %s", async (_how, key, value) => {
    await plantInIndexedDb(key, value);
    expect(await placesHolding(TOKEN)).toEqual([`IndexedDB ${DATABASE}/kept`]);
    await expect(expectNowhere(TOKEN)).rejects.toThrow(DATABASE);
  });

  it.each([
    ["the name of a database", `kept-${TOKEN}`, ["kept"]],
    ["the name of a database with no store", `kept-${TOKEN}`, []],
    ["the name of a store", DATABASE, ["other", `kept-${TOKEN}`]],
  ])("fails when %s holds the value, though no store holds anything", async (_what, name, stores) => {
    (await madeDatabase(name, stores)).close();
    expect(await placesHolding(TOKEN)).toEqual([`IndexedDB ${name}`]);
    await expect(expectNowhere(TOKEN)).rejects.toThrow(name);
  });

  it("refuses to look for an empty value, which every text holds", async () => {
    await expect(placesHolding("")).rejects.toThrow("needs a value");
  });
});

describe("renderAppInHistory", () => {
  const signedOut = () => fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS) });

  it("renders the app on the real window.history, at the address given, and puts the test page's own address and state back when the test ends", async () => {
    const own = { kept: "the test page's own state" };
    history.replaceState(own, "");
    const testPage = `${location.pathname}${location.search}`;
    // What a test asks for at its end runs in reverse order, so this check comes after renderAppInHistory's own clean-up.
    onTestFinished(() => {
      const back = { address: `${location.pathname}${location.search}`, state: history.state as unknown };
      history.replaceState(null, "", testPage);
      expect(back).toEqual({ address: testPage, state: own });
    });
    const app = await renderAppInHistory(signedOut(), "/login?error=made-up-code");
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(`${location.pathname}${location.search}`).toBe("/login?error=made-up-code");
    expect(app.location()).toBe("/login?error=made-up-code");
    // The app's own moves go to the real history: an unknown address goes to the login page.
    history.pushState(null, "", "/no-such-page");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await expect.poll(() => location.pathname).toBe("/login");
  });
});
