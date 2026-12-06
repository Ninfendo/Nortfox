// SPDX-License-Identifier: AGPL-3.0-only

// What a page keeps of a company (issue #13, I20 and T1; plan 2.1 and
// 2.17): its localStorage, sessionStorage and history state, as text, and
// its IndexedDB databases and the caches of the Cache API, the last read
// through Chromium's DevTools protocol, since the core rules refuse the
// caches global in the suite (plan 2.18). The browser gives the names of
// the databases and caches alone, not what they hold, so a spec checks that
// there are none: nothing of the app goes there (plan 2.1).

import type { Page } from "@playwright/test";

/** What a page keeps. */
export interface Kept {
  /** Its storage, history state, and the names of its databases and caches, as one text, to search for a company's name or id. */
  readonly text: string;
  /** Its IndexedDB databases. */
  readonly databases: readonly unknown[];
  /** The caches of its Cache API. */
  readonly caches: readonly unknown[];
}

export async function keptBy(page: Page): Promise<Kept> {
  const stored = await page.evaluate(async () => {
    const all = (storage: Storage) => Object.fromEntries(Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "").map((key) => [key, storage.getItem(key)]));
    return { text: JSON.stringify({ local: all(localStorage), session: all(sessionStorage), history: history.state as unknown }), databases: await indexedDB.databases() };
  });
  const devTools = await page.context().newCDPSession(page);
  const { caches } = (await devTools.send("CacheStorage.requestCacheNames", { securityOrigin: new URL(page.url()).origin })) as { readonly caches: readonly unknown[] };
  await devTools.detach();
  return { text: `${stored.text} ${JSON.stringify(stored.databases)} ${JSON.stringify(caches)}`, databases: stored.databases, caches };
}
