// SPDX-License-Identifier: AGPL-3.0-only

// What a tab tells the browser's other tabs on their channel
// (apps/web/src/app/tabs.ts): news of the session, the idle time of each
// read of it, and each step of a call that counts for that idle time, which
// the idle warning of the whole app tells (idle.browser.test.tsx).

/** Whether a message on the channel is news of the session. */
export function isNews(data: unknown): boolean {
  return typeof data === "object" && data !== null && "news" in data;
}
