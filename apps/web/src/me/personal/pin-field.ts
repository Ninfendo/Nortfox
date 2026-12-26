// SPDX-License-Identifier: AGPL-3.0-only

// A personnummer as a person types it in "Lägg till personnummer" (docs/
// design/rules.md, section 3; plan 2.7, G20; issue #148, Personnummer): its
// twelve digits, with or without the hyphen before the last four. Ten digits
// do not say which century, and any other text is no personnummer. Whether
// the date and the check digit are right is for the server to say.

const TWELVE_DIGITS = /^(\d{8})-?(\d{4})$/u;

/** The number as the server takes it, ÅÅÅÅMMDD-NNNN, or undefined for a text that is not its twelve digits. */
export function personalIdentityNumberOf(typed: string): string | undefined {
  const [, date, end] = TWELVE_DIGITS.exec(typed.trim()) ?? [];
  return date === undefined || end === undefined ? undefined : `${date}-${end}`;
}
