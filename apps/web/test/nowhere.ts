// SPDX-License-Identifier: AGPL-3.0-only

// No token from an address, login challenge, recovery code, otpauth URI or
// redirect back to an MCP client goes to storage or history state (plan
// 2.17; issue #13, W1). expectNowhere reads each place where a page could
// keep a value: localStorage, sessionStorage, history.state, the name of
// each IndexedDB database and of its stores, and what each store holds, its
// keys and its values. It reads
// no Cache API: the core rules refuse the caches global in the tests, so
// the browser suite reads it through the DevTools protocol
// (e2e/support/traces.ts). A page whose test reads history.state runs
// through renderAppInHistory (render-app.tsx), on the real window.history:
// renderApp's memory router writes none, so a value passed as router state
// would pass unseen there. Slices 2f and 2g use it too.

import { expect } from "vitest";

/** JSON.stringify, which gives undefined for undefined, though its type says that it always gives a string. */
const stringify: (value: unknown, replacer: (key: string, inner: unknown) => unknown) => string | undefined = JSON.stringify;

/** Text of a value that IndexedDB gives back: a string as it is, bytes as UTF-8, anything else as JSON. */
function textOf(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return new TextDecoder().decode(bytes);
  }
  return stringify(value, (_key, inner: unknown) => (inner instanceof ArrayBuffer || ArrayBuffer.isView(inner) ? textOf(inner) : inner)) ?? "";
}

/** A request of IndexedDB, as a promise. */
function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(request.error ?? new Error("An IndexedDB request failed."));
    });
  });
}

/** The names of every IndexedDB database of the page and its stores, by the database, and what each store holds, by the database and the store, all as text. */
async function indexedText(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const { name } of await indexedDB.databases()) {
    if (name === undefined) {
      continue;
    }
    // Opened with no version, an existing database opens as it is, with no upgrade.
    const database = await settled(indexedDB.open(name));
    try {
      found.set(`IndexedDB ${name}`, [name, ...Array.from(database.objectStoreNames)].join("\n"));
      for (const store of Array.from(database.objectStoreNames)) {
        const read = database.transaction(store, "readonly").objectStore(store);
        const [keys, values] = await Promise.all([settled(read.getAllKeys()), settled<unknown[]>(read.getAll())]);
        found.set(`IndexedDB ${name}/${store}`, [...keys, ...values].map(textOf).join("\n"));
      }
    } finally {
      database.close();
    }
  }
  return found;
}

/** The text of each storage's keys and values. */
function storageText(storage: Storage): string {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index) ?? "";
    return `${key}\n${storage.getItem(key) ?? ""}`;
  }).join("\n");
}

/** The places that hold `value`: localStorage, sessionStorage, history.state, and each IndexedDB database's names and stores, by name. */
export async function placesHolding(value: string): Promise<string[]> {
  if (value === "") {
    throw new Error("expectNowhere needs a value to look for: every text holds the empty one.");
  }
  const places = new Map<string, string>([
    ["localStorage", storageText(localStorage)],
    ["sessionStorage", storageText(sessionStorage)],
    ["history.state", textOf(history.state as unknown)],
    ...(await indexedText()),
  ]);
  return [...places].filter(([, text]) => text.includes(value)).map(([place]) => place);
}

/** Fails the test when any place that a page could keep a value in holds `value` (plan 2.17). */
export async function expectNowhere(value: string): Promise<void> {
  const places = await placesHolding(value);
  expect(places, `the value is kept in ${places.join(", ")}`).toEqual([]);
}
