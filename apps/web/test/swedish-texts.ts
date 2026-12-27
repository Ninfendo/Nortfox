// SPDX-License-Identifier: AGPL-3.0-only

// The Swedish texts that the page shows, for a test of a screen in English:
// no page shows two languages (src/app/texts.tsx). The words of the pages
// of /me and of the BankID view, which load with those, are among them.

import { sv } from "@nortfox/i18n";
import { bankidEn, bankidSv } from "@nortfox/i18n/bankid";
import { en } from "@nortfox/i18n/en";
import { meEn, meSv } from "@nortfox/i18n/me";
import { SESSION } from "./fake-client.ts";

const SWEDISH = { ...sv, ...meSv, ...bankidSv };
const ENGLISH = { ...en, ...meEn, ...bankidEn };

/** What the page shows or reads out: each piece of its text, and each element's label, placeholder and title, but for the person's name. */
function shownWords(): string {
  const words: string[] = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode() !== null) {
    words.push(texts.currentNode.textContent ?? "");
  }
  for (const one of document.body.querySelectorAll("[aria-label], [placeholder], [title]")) {
    words.push(...["aria-label", "placeholder", "title"].map((name) => one.getAttribute(name) ?? ""));
  }
  return words.join("\n").replaceAll(SESSION.user.name, "");
}

/** Whether `words` hold `part` as words of its own, not inside another word. */
function holds(words: string, part: string): boolean {
  return new RegExp(`(?<!\\p{L})${part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?!\\p{L})`, "u").test(words);
}

/** The keys of the Swedish texts that the page shows: each text of the catalogues that is another in English, by its parts between placeholders of more than one letter. */
export function swedishTexts(): string[] {
  const words = shownWords();
  return Object.entries(SWEDISH).flatMap(([key, text]) => {
    const other: unknown = ENGLISH[key as keyof typeof ENGLISH];
    if (typeof text !== "string" || text === other) {
      return [];
    }
    const parts = text.split(/\{[^}]+\}/u).map((part) => part.trim()).filter((part) => /\p{L}{2}/u.test(part));
    return parts.some((part) => holds(words, part)) ? [key] : [];
  });
}
