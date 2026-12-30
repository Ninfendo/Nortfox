// SPDX-License-Identifier: AGPL-3.0-only

// A text that the server stores or looks up in PostgreSQL. PostgreSQL's text
// holds no U+0000, and a lone surrogate is not a character: the driver would
// store it as U+FFFD, a text that nobody sent, and a jsonb value refuses it.
// So such a text refuses both before the server sees it: a field problem,
// invalid-value, at its pointer, never a server failure. Every input field
// that reaches the database as text takes both checks. A person's or a
// company's name also takes singleLine, a person's first and last name are
// personNamePart, and an e-mail address takes emailAddress (address.ts). An
// account's name is accountDescription, and each of its texts takes
// accountCharacters.

import { z } from "zod";
import type { FieldText } from "./problem.ts";

/** The check of a text that the server stores or looks up: it holds no U+0000. */
export function noNul(): z.core.$ZodCheck<string> {
  return z.refine((text: string) => !text.includes("\u0000"), {
    params: { text: "nul", data: {} },
  });
}

/** The check of a text that the server stores or looks up: it holds no lone surrogate, so each of its code units is part of a character. */
export function wellFormed(): z.core.$ZodCheck<string> {
  return z.refine((text: string) => text.isWellFormed(), {
    params: { text: "lone-surrogate", data: {} },
  });
}

/**
 * The characters that a name never holds: a control character (C0 and C1,
 * with the tab, the line feed, the carriage return and the next line), the
 * line and the paragraph separator, and the controls of the text's
 * direction. A name stands on one line wherever it is shown, also in
 * a mail that the server sends, so none of them can add a line to the mail
 * or turn its text around. The database holds the same of a name
 * (db/migrations/0009_roles_programs.sql).
 */
export const NOT_IN_A_NAME = /[\p{Cc}\u2028\u2029\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

/** U+0000, which noNul refuses, so a name that holds it gets one problem. */
const NUL = String.fromCodePoint(0);

/** The check of a person's or a company's name: one line, with no control character (NOT_IN_A_NAME) but U+0000, which is noNul's. */
export function singleLine(): z.core.$ZodCheck<string> {
  return z.refine((text: string) => !NOT_IN_A_NAME.test(text.replaceAll(NUL, "")), {
    params: { text: "control-character", data: {} },
  });
}

/** A space first or last in a text: one of Unicode's space separators. A line break or a tab there is singleLine's, so it gets one problem. */
const OUTER_SPACE = /^\p{Zs}|\p{Zs}$/u;

/** The check of a text that is joined with a space to another, such as a first name: it has no space first or last. */
export function noOuterSpace(): z.core.$ZodCheck<string> {
  return z.refine((text: string) => !OUTER_SPACE.test(text), {
    params: { text: "outer-space", data: {} },
  });
}

/**
 * A person's first or last name, as a body takes it: 1 to 100 characters on
 * one line, with no space first or last. NortFox makes the whole name of the
 * two, with one space between, so it has at most 201 characters. The API
 * refuses a loose space and never takes it away: no schema changes what a
 * caller sent. The database holds the lengths and the join
 * (db/migrations/0023_two_names.sql).
 */
export function personNamePart(): z.ZodString {
  return z.string().min(1).max(100).check(noNul(), wellFormed(), singleLine(), noOuterSpace());
}

/** The check of a text that has to show as something: not only white space, by Unicode's White_Space, as the database reads it (db/migrations/0027_accounts.sql). The empty text is its length's. */
export function notBlank(): z.core.$ZodCheck<string> {
  return z.refine((text: string) => text === "" || /\P{White_Space}/u.test(text), {
    params: { text: "blank", data: {} },
  });
}

/**
 * A character that no text of an account holds: its name (Benämning) and its
 * proposed row text (Föreslå transaktionsinfo). They hold a letter of any
 * language, the combining diaeresis and ring above, a digit 0 to 9, a space,
 * a no-break space, a line feed, a carriage return, and the signs below. The
 * established system's API takes these and refuses the rest, and NortFox does
 * on every surface (issue 294, decided 4). A lone surrogate, \p{Cs}, is
 * wellFormed's, so a text with one gets one problem.
 */
const NOT_IN_AN_ACCOUNT = /[^\p{L}\p{Cs}\u0308\u030A0-9 \u00A0\n\r'"`\\–:.´’,;^¤#%§£$€¢¥©™°&/()=+\-*_!?²³®½@]/u;

/** What is wrong with the characters of an account's text: both angle brackets, whatever else it holds, or a character outside the set. */
function accountTextProblem(text: string): FieldText | undefined {
  if (text.includes("<") && text.includes(">")) {
    return "angle-brackets";
  }
  return NOT_IN_AN_ACCOUNT.test(text.replaceAll(NUL, "")) ? "characters-not-allowed" : undefined;
}

/** The characters of a text that an account's text may not hold, each once and in their order. Some of them do not show, so a surface may say which they are. */
export function charactersNotAllowed(text: string): string[] {
  return [...new Set(text)].filter((character) => character !== NUL && NOT_IN_AN_ACCOUNT.test(character));
}

/** The check of an account's text: each of its characters is one that an account's text may hold (NOT_IN_AN_ACCOUNT), but U+0000, which is noNul's. */
export function accountCharacters(): z.core.$ZodCheck<string> {
  return z.check<string>((payload) => {
    const problem = accountTextProblem(payload.value);
    if (problem !== undefined) {
      payload.issues.push({ code: "custom", params: { text: problem, data: {} }, input: payload.value, path: [] });
    }
  });
}

/** An account's name (Benämning), as a body and a chart template take it: 1 to 200 characters that an account's text may hold, and not only white space. The database holds the length and the white space (db/migrations/0027_accounts.sql). */
export function accountDescription(): z.ZodString {
  return z.string().min(1).max(200).check(noNul(), wellFormed(), notBlank(), accountCharacters());
}
