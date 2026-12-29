// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's errors (issue #14, Errors; plan 2.4): each code of
// slice 2e, and each that slice 3a's shared rules add (issue #294, The new
// codes), with its status, its shape and its message, as the established API
// gives them. There are four shapes:
//
// - upper: a 404, and the 403 of a request with no token,
//   {"ErrorInformation":{"Error":1,"Message":...,"Code":...}};
// - lower: a 400 for a query parameter, a value, a body, a scope or the
//   format, and the 500 of a server error,
//   {"ErrorInformation":{"error":1,"message":...,"code":...}};
// - bare: no route, and a path id that is not an integer,
//   {"error":1,"message":...,"code":...};
// - gateway: the 401 of a token that names nothing, {"message":"unauthorized"},
//   with no code.
//
// The messages are the established API's fixed texts, Swedish or English as
// it writes each one. They are the same whatever the person's language, and
// never the texts of packages/i18n, which /v1 writes in the person's
// language (plan D8). A message names a value of the request in braces, such
// as {value}, which the answer fills in, whole and as it is: the writer
// escapes it (wire/json.ts), and nothing cuts it. A message that counts, such
// as an account's vouchers, has one text for 1 and one for every other count,
// as Swedish does. Each later slice adds the codes of its endpoints, and a
// test may pass in a row of its own (plan D44).

import type { CompatibleAnswer } from "../wire/json.ts";

/** The shapes of an error that has a code. */
export type ErrorShape = "bare" | "lower" | "upper";

/** A message whose words follow its value count: the text for 1, and the text for every other count. */
export interface CountedMessage {
  readonly one: string;
  readonly other: string;
}

/** An error with a code: its status, its shape and its message, with a {name} for each value of the request it names. */
export interface CodedEntry {
  readonly code: number;
  readonly status: number;
  readonly shape: ErrorShape;
  readonly message: string | CountedMessage;
}

/** The 401 of a token that names nothing: no code, and the gateway's own body. */
export interface GatewayEntry {
  readonly shape: "gateway";
  readonly status: 401;
  readonly message: "unauthorized";
}

export type CatalogueEntry = CodedEntry | GatewayEntry;

/** A wrong, expired or revoked token, or one of another surface (plan D57). */
export const UNAUTHORIZED: GatewayEntry = { shape: "gateway", status: 401, message: "unauthorized" };

/** A 400 with lower-case keys, unless the status and shape say otherwise. */
function row(code: number, message: string, shape: ErrorShape = "lower", status = 400): CodedEntry {
  return { code, status, shape, message };
}

/** The codes of slice 2e (issue #14, the table of errors; plan D40), and those of slice 3a's shared rules (issue #294, The new codes). */
export const CATALOGUE = {
  /** No route, a path in the wrong case, or a method the path does not take. */
  noSuchRoute: row(2000764, "No such route.(method: {method}, path: {path})", "bare"),
  /** A path id that must be an integer and is not. */
  idNotInteger: row(2004968, "Fältet id är inte ett heltal", "bare"),
  /** A path number of more characters than its route takes, as an account's four. */
  numberLength: row(2001452, "Kontot måste vara numeriskt och mellan ett till fyra tecken långt."),
  /** An unknown query parameter, or one in another case. */
  unknownParameter: row(2000588, "Ogiltig parameter i anropet."),
  /** A limit, page or offset that is not an integer, and a route's own whole number. */
  notAnInteger: row(2002585, "Värdet måste vara ett heltal ({value})."),
  /** A limit, page or offset past PostgreSQL's bigint, and a route's own whole number. */
  tooLarge: row(2001357, "Värdet har ett för stort värde (9223372036854775807)"),
  badSortOrder: row(2000866, "Felaktig sorteringsordning har angivits."),
  badSortField: row(2000865, "Ett felaktigt fält för sortering har använts."),
  badFilter: row(2000587, "Ett ogiltigt filter har använts."),
  /** A page past the last, on a list that refuses it. */
  pageNotFound: row(2001889, "Angiven sida hittades ej ({page})."),
  /** A lastmodified in a form it does not take. */
  badTimestamp: row(2000734, "Ogiltig tidstämpel."),
  /** An impossible date, or a date parameter that is not a date. */
  badDate: row(2000302, "Failed to format date. Not given in any of the valid formats."),
  /** A financialyear that is not an integer. */
  yearNotNumeric: row(2000647, "Endast numeriskt id är tillåtet."),
  /** A financialyear that names no year of the company. */
  yearNotFound: row(2000689, "Bokföringsåret existerar inte."),
  /** A financialyear past PostgreSQL's integer, as the established API answers it. */
  internalError: row(1000029, "Internal error"),
  /** A financialyeardate without dashes. */
  yearDateForm: row(2000690, "Felaktigt datumformat för GET-parameter financialyeardate."),
  /** A financialyeardate in no year of the company. */
  noYearForDate: row(2001415, "Inget bokföringsår existerar för valt datum."),
  /** A token without the endpoint's scope, and a call that the person's role may not make (check point 15). */
  scopeMissing: row(2000663, "Har inte behörighet för scope."),
  /** A request with no token. */
  noToken: row(2000311, "Kan inte logga in, access-token eller client-secret saknas.", "upper", 403),
  /** A body that is empty or lacks its wrapper. */
  noData: row(2001392, "Ingen eller felaktig typ av data."),
  unknownField: row(2001399, "Felaktigt fältnamn ({field})"),
  /** A number that is not one, in a field that takes one. */
  notAFloat: row(2000996, "Fältet är av typen float. ({field})"),
  readOnlyOnCreate: row(2000321, "Fältet {field} är endast läsbart."),
  readOnlyOnChange: row(2000320, "Fältet {field} är endast läsbart."),
  /** A key field with another number than the path's. */
  keyChanged: row(2000342, "Nyckelfältet {field} får inte ändras."),
  /** A whole number that is not one, in a field that takes one. */
  notWhole: row(2000995, "Fältet får endast innehålla numeriska värden utan decimaler. ({field})"),
  /** A value that is no boolean, in a field that takes one. */
  notABoolean: row(2000134, "Värdet måste vara en boolean ({value})"),
  /** A field that the endpoint needs and the body lacks. It stands for a wrong value too, where the established answer was not seen (issue #294, To check 13). */
  missingField: row(0, "Fältet {field} saknas"),
  /** A text that is longer than its field takes. */
  valueTooLong: row(2000107, "Värdet är för långt ({value})"),
  /** A text with a character that its field does not take. */
  badCharacters: row(2000359, "Värdet innehåller ej tillåtna tecken. ({value})"),
  /** A text with both < and >. */
  riskyCharacters: row(1000002, "Ett av fälten innehåller ej tillåtna tecken eller klassas som riskfylld."),
  /** A body that is not JSON. */
  notJson: row(2002115, "Error deserializing JSON: JSON_ERROR_SYNTAX"),
  /** An Accept that allows no JSON. */
  invalidResponseType: row(1000030, "Invalid response type"),
  /** A body with a Content-Type that is not JSON. */
  invalidContentType: row(1000031, "Invalid content type"),
  /** An error of the server. */
  systemException: row(1000003, "System exception", "lower", 500),
} as const satisfies Readonly<Record<string, CodedEntry>>;

/** A {name} in a message. */
const PLACEHOLDER = /\{([a-z]+)\}/g;

/** The message's text: a counted one's by its value count, where any other value than 1, and none, takes the text for the others. */
function textOf(message: string | CountedMessage, values: Readonly<Record<string, string>>): string {
  if (typeof message === "string") {
    return message;
  }
  return values["count"] === "1" ? message.one : message.other;
}

/** The message with each {name} filled with its value, once. A name with no value is a fault of the server. */
function filled(entry: CodedEntry, values: Readonly<Record<string, string>>): string {
  return textOf(entry.message, values).replace(PLACEHOLDER, (_whole, name: string) => {
    if (!Object.hasOwn(values, name)) {
      throw new Error(`The message of ${String(entry.code)} needs the value ${name}, and the call gave none.`);
    }
    return String(values[name]);
  });
}

/** The answer of an error, in its shape, with its message's values. */
export function compatibleError(entry: CatalogueEntry, values: Readonly<Record<string, string>> = {}): CompatibleAnswer {
  if (entry.shape === "gateway") {
    return { status: entry.status, body: { message: entry.message } };
  }
  const message = filled(entry, values);
  switch (entry.shape) {
    case "bare":
      return { status: entry.status, body: { error: 1, message, code: entry.code } };
    case "lower":
      return { status: entry.status, body: { ErrorInformation: { error: 1, message, code: entry.code } } };
    case "upper":
      return { status: entry.status, body: { ErrorInformation: { Error: 1, Message: message, Code: entry.code } } };
  }
}
