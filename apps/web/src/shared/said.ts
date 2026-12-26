// SPDX-License-Identifier: AGPL-3.0-only

// What a page outside the app says, kept without a language (plan 2.1, D8;
// docs/design/screens/login.md, section 1): NortFox's own text by its key,
// a refusal or a field problem as the server wrote it, or what did not
// happen after the server failed. A message or a field's error can stand on
// a page while the page's language changes: the invitation page and the
// pages of sections 8 and 9 stay when another person signs in or the
// session ends, and the consent page stays when the person changes the
// language in another tab. No page shows two languages (app/texts.tsx), so
// a page keeps a Said in its state and writes it as it shows it. The
// server's own text follows the page's language with app/server-text.ts,
// once the texts of the language that it was written in have loaded: until
// then it shows as the server wrote it, as after a sign-in on the invitation
// page (invitations/existing-identity.tsx). A view whose words are in a
// catalogue of their own, as BankID's (bankid/texts.ts), writes them itself
// and gives the words.

import type { FieldProblem, Problem } from "@nortfox/client";
import type { Message, Translator } from "@nortfox/i18n";
import { serverTextIn } from "../app/server-text.ts";

/** A text that the server wrote, and how the keys of the texts that it may be written from start. */
interface Written {
  readonly written: string;
  readonly keys: string;
}

/** That the server failed or gave no answer, and what did not happen, in the action's own words. */
interface NotDone {
  readonly why: "outside.server-failed-then" | "outside.timeout-then";
  readonly notDone: Message;
}

/** What a page says, in no language yet, or in the words that a view has written with its own catalogue. */
export type Said = Message | Written | NotDone | string;

/** The server's text of a refusal. */
export function refusalSaid({ code, detail }: Problem): Said {
  return { written: detail, keys: `problem.${code}` };
}

/** The server's text of a field problem. */
export function fieldSaid({ detail }: FieldProblem): Said {
  return { written: detail, keys: "field." };
}

/** What a page says, in the language of `texts`. */
export function wordsOf(said: Said, texts: Translator): string {
  if (typeof said === "string") {
    return said;
  }
  if ("written" in said) {
    return serverTextIn(texts, said.keys, said.written);
  }
  return "why" in said ? texts.text({ key: said.why, values: { what: texts.text(said.notDone) } }) : texts.text(said);
}
