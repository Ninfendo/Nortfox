// SPDX-License-Identifier: AGPL-3.0-only

// No token from an address, login challenge, recovery code, otpauth URI or
// redirect back to an MCP client goes to storage or history state (plan
// 2.17; issue #13, W1). expectNowhere reads each place where a page could
// keep a value: localStorage, sessionStorage, history.state, the name of
// each IndexedDB database and of its stores, and what each store holds, its
// keys and its values. history.state and the stores keep copies of a value
// with everything in it (the structured clone), so it walks every kind of
// object that a page writes: plain objects and arrays, maps, sets, errors,
// regular expressions, dates, blobs, files and bytes. It fails on any other
// kind, by its name, so nothing passes unread. It reads
// no Cache API: the core rules refuse the caches global in the tests, so
// the browser suite reads it through the DevTools protocol
// (e2e/support/traces.ts). A page whose test reads history.state runs
// through renderAppInHistory (render-app.tsx), on the real window.history:
// renderApp's memory router writes none, so a value passed as router state
// would pass unseen there. Slices 2f and 2g use it too.

import { expect } from "vitest";

/** What an object holds, one level down, as history.state and IndexedDB give it back: text, or values to walk on. */
async function partsOf(value: object): Promise<readonly unknown[]> {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return [new TextDecoder().decode(value)];
  }
  if (value instanceof Map) {
    return [...(value as Map<unknown, unknown>)].flat();
  }
  if (value instanceof Set) {
    return [...(value as Set<unknown>)];
  }
  if (value instanceof Error) {
    // A failed call's error has fields of its own, such as the server's problem details (ApiError).
    return [value.name, value.message, value.stack, value.cause, ...Object.entries(value as object as Record<string, unknown>).flat()];
  }
  if (value instanceof Blob) {
    return [value instanceof File ? value.name : "", await value.text()];
  }
  if (value instanceof RegExp || value instanceof Date || value instanceof String || value instanceof Number || value instanceof Boolean) {
    return [String(value)];
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype === Object.prototype || prototype === Array.prototype) {
    return Object.entries(value as Record<string, unknown>).flat();
  }
  throw new Error(`expectNowhere cannot read what ${Object.prototype.toString.call(value)} holds: teach it that kind (apps/web/test/nowhere.ts).`);
}

/** The text of a value and of everything in it, each object once, one line for each part. */
export async function textOf(value: unknown, seen = new Set<object>()): Promise<string> {
  if (typeof value !== "object" || value === null) {
    return String(value);
  }
  if (seen.has(value)) {
    return "";
  }
  seen.add(value);
  const texts: string[] = [];
  for (const part of await partsOf(value)) {
    texts.push(await textOf(part, seen));
  }
  return texts.join("\n");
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
        found.set(`IndexedDB ${name}/${store}`, await textOf([...keys, ...values]));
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
    ["history.state", await textOf(history.state as unknown)],
    ...(await indexedText()),
  ]);
  return [...places].filter(([, text]) => text.includes(value)).map(([place]) => place);
}

/** Fails the test when any place that a page could keep a value in holds `value` (plan 2.17). */
export async function expectNowhere(value: string): Promise<void> {
  const places = await placesHolding(value);
  expect(places, `the value is kept in ${places.join(", ")}`).toEqual([]);
}
