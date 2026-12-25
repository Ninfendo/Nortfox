// SPDX-License-Identifier: AGPL-3.0-only

// The times of Kontoaktivitet (plan G23): in the browser's own time zone,
// since the events are the person's, wherever the person is, and not in
// Stockholm, whose time the bookkeeping has. packages/i18n writes them, as
// docs/design/rules.md, section 1, does. A browser on a computer with a time
// zone that it does not know names it "Etc/Unknown", and then refuses to
// write a time in it: Stockholm's time shows there.

/** The browser's time zone, by its IANA name; undefined when the browser knows none, for the default of formatInstant. */
export function browserZone(): string | undefined {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  try {
    new Intl.DateTimeFormat("sv", { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

/** Whether an instant of the server's was ahead when the page read it, `readAt` in milliseconds. */
export function isAhead(instant: string, readAt: number): boolean {
  return Date.parse(instant) > readAt;
}
