// SPDX-License-Identifier: AGPL-3.0-only

// The times of Kontoaktivitet (plan G23): in the browser's own time zone,
// since the events are the person's, wherever the person is, and not in
// Stockholm, whose time the bookkeeping has. packages/i18n writes them, as
// docs/design/rules.md, section 1, does.

/** The browser's time zone, by its IANA name. */
export function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Whether an instant of the server's was ahead when the page read it, `readAt` in milliseconds. */
export function isAhead(instant: string, readAt: number): boolean {
  return Date.parse(instant) > readAt;
}
