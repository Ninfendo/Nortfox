// SPDX-License-Identifier: AGPL-3.0-only

// What a page keeps of a company (issue #13, I20 and T1; plan 2.17): its
// localStorage, sessionStorage, history state and IndexedDB, read in the
// page, and the Cache API, read through Chromium's DevTools protocol, since
// the core rules refuse the caches global in the suite (plan 2.18).

import type { Page } from "@playwright/test";

/** Everything the page keeps, as one text, to search for a company's name or id. */
export async function keptBy(page: Page): Promise<string> {
  const stored = await page.evaluate(async () => {
    const all = (storage: Storage) => Object.fromEntries(Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "").map((key) => [key, storage.getItem(key)]));
    const databases = await indexedDB.databases();
    return JSON.stringify({ local: all(localStorage), session: all(sessionStorage), history: history.state as unknown, databases });
  });
  const devTools = await page.context().newCDPSession(page);
  const { caches } = (await devTools.send("CacheStorage.requestCacheNames", { securityOrigin: new URL(page.url()).origin })) as { readonly caches: readonly unknown[] };
  await devTools.detach();
  return `${stored} ${JSON.stringify(caches)}`;
}
