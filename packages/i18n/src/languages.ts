// SPDX-License-Identifier: AGPL-3.0-only

// The languages of NortFox's screens and of the server's texts: Swedish, the
// source of every text, and English. The contract offers the same two as a
// person's Språk (`language`), and the server's tests check that the lists
// are equal, so no other language reaches a screen, a mail or a record.

/** The languages, Swedish first. */
export const LANGUAGES = ["sv", "en"] as const;

export type Language = (typeof LANGUAGES)[number];

/** Whether `value` is one of the languages, written exactly as LANGUAGES writes it. */
export function isLanguage(value: string): value is Language {
  return (LANGUAGES as readonly string[]).includes(value);
}
