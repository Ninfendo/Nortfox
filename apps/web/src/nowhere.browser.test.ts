// SPDX-License-Identifier: AGPL-3.0-only

// The tests' check that a page keeps no token (plan 2.17; issue #13, W1):
// expectNowhere reads localStorage, sessionStorage, history.state, the name
// of each IndexedDB database and of its stores, and what each store holds,
// and a value planted in any one of them fails it, whatever kind of object
// holds it. renderAppInHistory renders the app on the real window.history,
// so a value in history state is there to be found, and puts the test
// page's own address back when the test ends.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { NO_LINKS, NO_METHODS, SIGNED_OUT, fakeClient } from "../test/fake-client.ts";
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

/** An object that holds itself, and the token beside. */
function round(): object {
  const own: Record<string, unknown> = { kept: TOKEN };
  own["self"] = own;
  return own;
}

/** The kinds of value that history.state and an IndexedDB store keep, each with the token inside. */
const KINDS: readonly (readonly [string, unknown])[] = [
  ["an object's field", { deeper: [TOKEN] }],
  ["an object's key", { [TOKEN]: true }],
  ["an object that holds itself", round()],
  ["a String object", Object(TOKEN)],
  ["bytes", new TextEncoder().encode(TOKEN)],
  ["bytes in an object", { kept: new TextEncoder().encode(TOKEN).buffer }],
  ["a part of some bytes", new DataView(new TextEncoder().encode(`before ${TOKEN} after`).buffer, 7, TOKEN.length)],
  ["a map's value", new Map([["kept", TOKEN]])],
  ["a map's key", new Map([[TOKEN, true]])],
  ["bytes in a map in an object", { kept: new Map([[1, new TextEncoder().encode(TOKEN)]]) }],
  ["a set", new Set([1, TOKEN])],
  ["an error's message", new TypeError(`before ${TOKEN} after`)],
  ["an error's cause", new Error("a made-up error", { cause: { kept: TOKEN } })],
  ["a DOMException", new DOMException(TOKEN, "AbortError")],
  ["a regular expression", new RegExp(TOKEN, "u")],
  ["a blob", new Blob(["before ", TOKEN])],
  ["a file's name", new File(["a made-up file"], `${TOKEN}.txt`)],
  ["a file's bytes", new File([TOKEN], "made-up.txt")],
];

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
  ])("fails when %s holds the value", async (place, plant) => {
    plant();
    expect(await placesHolding(TOKEN)).toEqual([place]);
    await expect(expectNowhere(TOKEN)).rejects.toThrow(place);
  });

  it.each([["a string", `before ${TOKEN} after`] as const, ...KINDS])("fails when history.state holds the value in %s", async (_kind, value) => {
    const state = history.state as unknown;
    history.replaceState(value, "");
    try {
      expect(await placesHolding(TOKEN)).toEqual(["history.state"]);
      await expect(expectNowhere(TOKEN)).rejects.toThrow("history.state");
    } finally {
      history.replaceState(state, "");
    }
  });

  it.each([["a string", "key", `before ${TOKEN} after`] as const, ...KINDS.map(([kind, value]) => [kind, "key", value] as const), ["a key", TOKEN, "a value of no interest"] as const])(
    "fails when an IndexedDB store holds the value in %s",
    async (_how, key, value) => {
      await plantInIndexedDb(key, value);
      expect(await placesHolding(TOKEN)).toEqual([`IndexedDB ${DATABASE}/kept`]);
      await expect(expectNowhere(TOKEN)).rejects.toThrow(DATABASE);
    },
  );

  it("passes over values of every plain kind that do not hold it", async () => {
    await plantInIndexedDb("key", { none: null, missing: undefined, yes: true, count: 7, big: 7n, day: new Date(0), list: [1, true] });
    await expectNowhere(TOKEN);
  });

  it("fails on a kind of object that it cannot read, and names it, so nothing passes unread", async () => {
    await plantInIndexedDb("key", { kept: await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]) });
    await expect(expectNowhere(TOKEN)).rejects.toThrow("CryptoKey");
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
  const signedOut = () => fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) });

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
