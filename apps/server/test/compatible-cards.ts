// SPDX-License-Identifier: AGPL-3.0-only

// Test-only operations over numbered cards, with their handlers and their
// compatible routes, for the shared rules of the compatible API that the
// endpoints of the accounts need (issue #294, How it is built 2). They live
// here, outside src, so no build holds them. compatible.ts adds them to its
// registry, its handlers and its routes.
//
// A card stands in for an account: a number of one to four digits, which
// the path holds as text and which never changes, a name, a VAT code of a
// short list, a rule of three, a size, and whether it is active. It is
// made, changed and deleted. The handlers keep the cards in the app's
// memory, so the app runs them on the fake database, and record the input
// they got. They refuse as the operations of the accounts will: with the
// request's own value as a fact, or with the number of a card and how many
// vouchers use it. The rows of these refusals have the codes and the texts
// of issue #294's table, which ships them with the accounts' endpoints.

import { NoBody, defineOperation, type Operation } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { z } from "zod";
import { handleData, ok, refused, type Answer, type Handler } from "../src/api/operation.ts";
import type { BodyRules, BodyValues, FieldValue } from "../src/modules/compatible-api/body/fields.ts";
import { CATALOGUE, type CodedEntry } from "../src/modules/compatible-api/errors/catalogue.ts";
import { compatibleRoute, type CompatibleRoute } from "../src/modules/compatible-api/route.ts";
import { NO_BODY } from "../src/modules/compatible-api/wire/json.ts";

/** A card's number in a path, as an account's: one to four digits. */
const CardNumber = z.strictObject({ number: z.string().regex(/^[0-9]{1,4}$/).meta({ description: "The card's number, one to four digits." }) });

/** Two checks of a card's name, whose problems have one code, invalid-value, and a text each, as the contract's own checks of a text have (packages/contract/src/text.ts). */
const NO_TAB = z.refine<string>((text: string) => !text.includes("\t"), { params: { text: "control-character", data: {} } });
const NO_OUTER_SPACE = z.refine<string>((text: string) => text === text.trim() || text.includes("\t"), { params: { text: "outer-space", data: {} } });

/** The fields that a change may set, and that a new card takes beside its number. */
const CARD_FIELDS = {
  name: z.string().min(1).max(20).check(NO_TAB, NO_OUTER_SPACE).meta({ description: "The card's name." }),
  active: z.boolean().optional().meta({ description: "Whether the card is active." }),
  vatCode: z.string().min(1).nullable().optional().meta({ description: "The card's VAT code." }),
  rule: z.enum(["allowed", "mandatory", "not-allowed"]).optional().meta({ description: "The card's rule." }),
  size: z.int().min(1).max(2147483647).nullable().optional().meta({ description: "The card's size." }),
};

/** What a new card takes. */
export const TestNewCard = z.strictObject({ number: z.int().min(1).max(9999).meta({ description: "The card's number." }), ...CARD_FIELDS });

/** What a change of a card takes: a field left out stays, and null clears the VAT code and the size. */
export const TestCardChange = z.strictObject({ ...CARD_FIELDS, name: CARD_FIELDS.name.optional() });

/** A card as the test-only operations give it. */
export const TestCard = z.strictObject({
  number: z.int().meta({ description: "The card's number." }),
  name: z.string().meta({ description: "The card's name." }),
  active: z.boolean().meta({ description: "Whether the card is active." }),
  vatCode: z.string().nullable().meta({ description: "The card's VAT code." }),
  rule: z.enum(["allowed", "mandatory", "not-allowed"]).meta({ description: "The card's rule." }),
  size: z.int().nullable().meta({ description: "The card's size." }),
});

type Card = z.infer<typeof TestCard>;

const SHARED = { tags: ["test"], scope: "bookkeeping" } as const;

/** A write that makes a card, only for the tests. */
export const testCreateCard = defineOperation({
  ...SHARED,
  id: "testCreateCard",
  method: "post",
  path: "/v1/test-cards",
  summary: "Make a card",
  description: "Makes a card. Only the tests serve it.",
  body: TestNewCard,
  output: TestCard,
  status: 201,
  permission: "test:write",
  tool: "Makes a card. Only the tests serve it.",
  writes: true,
});

/** A write that changes a card by its number, only for the tests. */
export const testChangeCard = defineOperation({
  ...SHARED,
  id: "testChangeCard",
  method: "patch",
  path: "/v1/test-cards/{number}",
  summary: "Change a card",
  description: "Changes a card by its number. Only the tests serve it.",
  params: CardNumber,
  body: TestCardChange,
  output: TestCard,
  permission: "test:write",
  tool: "Changes a card by its number. Only the tests serve it.",
  writes: true,
});

/** A write that deletes a card by its number, only for the tests. */
export const testDeleteCard = defineOperation({
  ...SHARED,
  id: "testDeleteCard",
  method: "delete",
  path: "/v1/test-cards/{number}",
  summary: "Delete a card",
  description: "Deletes a card by its number. Only the tests serve it.",
  params: CardNumber,
  output: NoBody,
  status: 204,
  permission: "test:write",
  tool: "Deletes a card by its number. Only the tests serve it.",
  writes: true,
});

/** The VAT codes that a card may have. */
const KNOWN_CODES: readonly string[] = ["R1", "MP1"];

/** The number whose refusal lacks its fact, as a fault of the server would. */
export const FACTLESS_NUMBER = 1313;

/** The cards that the test-only operations made, in the app's memory, how many vouchers use each, and the inputs the operations got, in order. */
export interface CardStore {
  readonly cards: Map<number, Card>;
  readonly vouchers: Map<number, number>;
  readonly inputs: unknown[];
}

export function cardStore(): CardStore {
  return { cards: new Map(), vouchers: new Map(), inputs: [] };
}

const DETAIL = message("problem.invalid-request");

/** The refusal of a VAT code that is not on the list, with the request's own value as its fact. */
function unknownCode(vatCode: string | null | undefined): Answer<never> | undefined {
  return vatCode === undefined || vatCode === null || KNOWN_CODES.includes(vatCode) ? undefined : refused({ code: "test-vat-code-unknown", detail: DETAIL, pointer: "/vatCode", data: { vatCode } });
}

/** The refusal of a card that vouchers use, with its number and their count as its facts. */
function withVouchers(code: string, number: number, store: CardStore): Answer<never> | undefined {
  const count = store.vouchers.get(number);
  return count === undefined ? undefined : refused({ code, detail: DETAIL, data: { accounts: [{ number, count }] } });
}

const NOT_FOUND = refused({ code: "test-card-not-found", detail: DETAIL, pointer: "/number" });

/** The handlers of the test-only operations over cards, which keep the cards in `store`. */
export function cardHandlers(store: CardStore): Handler[] {
  const create = handleData(testCreateCard, (_call, { body }): Promise<Answer<Card>> => {
    store.inputs.push(body);
    if (body.number === FACTLESS_NUMBER) {
      return Promise.resolve(refused({ code: "test-card-exists", detail: DETAIL, pointer: "/number" }));
    }
    if (store.cards.has(body.number)) {
      return Promise.resolve(refused({ code: "test-card-exists", detail: DETAIL, pointer: "/number", data: { number: body.number } }));
    }
    const refusal = unknownCode(body.vatCode);
    if (refusal !== undefined) {
      return Promise.resolve(refusal);
    }
    const card: Card = { number: body.number, name: body.name, active: body.active ?? true, vatCode: body.vatCode ?? null, rule: body.rule ?? "allowed", size: body.size ?? null };
    store.cards.set(card.number, card);
    return Promise.resolve(ok(card));
  });
  const change = handleData(testChangeCard, (_call, { params, body }): Promise<Answer<Card>> => {
    store.inputs.push(body);
    const card = store.cards.get(Number(params.number));
    if (card === undefined) {
      return Promise.resolve(NOT_FOUND);
    }
    const refusal = unknownCode(body.vatCode) ?? (body.active === false ? withVouchers("test-card-used", card.number, store) : undefined);
    if (refusal !== undefined) {
      return Promise.resolve(refusal);
    }
    const changed: Card = {
      number: card.number,
      name: body.name ?? card.name,
      active: body.active ?? card.active,
      vatCode: body.vatCode === undefined ? card.vatCode : body.vatCode,
      rule: body.rule ?? card.rule,
      size: body.size === undefined ? card.size : body.size,
    };
    store.cards.set(card.number, changed);
    return Promise.resolve(ok(changed));
  });
  const remove = handleData(testDeleteCard, (_call, { params }): Promise<Answer<Record<string, never>>> => {
    const number = Number(params.number);
    if (!store.cards.has(number)) {
      return Promise.resolve(NOT_FOUND);
    }
    const refusal = withVouchers("test-card-booked", number, store);
    if (refusal !== undefined) {
      return Promise.resolve(refusal);
    }
    store.cards.delete(number);
    return Promise.resolve(ok({}));
  });
  return [create, change, remove];
}

/** The rows of the cards' refusals, with the codes and the texts of issue #294's table. */
export const CARD_ROWS = {
  notFound: { code: 2000423, status: 404, shape: "upper", message: "Kan inte hitta kontot." },
  numberRange: { code: 2001880, status: 400, shape: "lower", message: "Kontonumret måste vara ett heltal från 0001-9999." },
  exists: { code: 2001266, status: 400, shape: "lower", message: "Konto {number} existerar redan." },
  unknownCode: { code: 2001043, status: 400, shape: "lower", message: 'Vald momskod "{value}" existerar inte.' },
  used: {
    code: 2001568,
    status: 400,
    shape: "lower",
    message: {
      one: "Konto {number} är kopplat till {count} verifikation och kan inte inaktiveras.",
      other: "Konto {number} är kopplat till {count} verifikationer och kan inte inaktiveras.",
    },
  },
  booked: {
    code: 2001251,
    status: 400,
    shape: "lower",
    message: {
      one: "Konto {number} är kopplat till {count} verifikation och kan inte raderas.",
      other: "Konto {number} är kopplat till {count} verifikationer och kan inte raderas.",
    },
  },
} as const satisfies Readonly<Record<string, CodedEntry>>;

/** The answers of the cards' refusals: the request's own value, and the one card of a list. */
const CARD_REFUSALS: NonNullable<CompatibleRoute["refusals"]> = {
  "test-card-not-found": CARD_ROWS.notFound,
  "test-card-exists": { entry: CARD_ROWS.exists, values: { number: ["number"] } },
  "test-vat-code-unknown": { entry: CARD_ROWS.unknownCode, values: { value: ["vatCode"] } },
  "test-card-used": { entry: CARD_ROWS.used, values: { number: ["accounts", 0, "number"], count: ["accounts", 0, "count"] } },
  "test-card-booked": { entry: CARD_ROWS.booked, values: { number: ["accounts", 0, "number"], count: ["accounts", 0, "count"] } },
};

/**
 * The answers of the fields that the cards' operations refuse. A name has
 * four: one that is missing, one too long, one that is no line, and any
 * other. A VAT code that is no text, such as the number 25, has none in the
 * issue: it is not on the list either, so it gets the answer of a code that
 * is not there. That row names its value {value}, the only name besides
 * {field} that a field's problem fills.
 */
const CARD_FIELD_PROBLEMS: NonNullable<CompatibleRoute["fieldProblems"]> = {
  "/name": {
    field: "Name",
    entry: CATALOGUE.badCharacters,
    texts: { missing: CATALOGUE.missingField, "too-long-characters": CATALOGUE.valueTooLong, "control-character": CATALOGUE.riskyCharacters },
  },
  "/number": { field: "Number", entry: CARD_ROWS.numberRange, texts: { missing: CATALOGUE.missingField } },
  "/size": { field: "Size", entry: CATALOGUE.missingField },
  "/vatCode": { field: "VATCode", entry: CARD_ROWS.unknownCode },
};

/** The fields of a card's body, in the order of its read answer. Balance and Lots take the neutral values that a read gives. */
const CARD_BODY: BodyRules["fields"] = {
  "@url": { readOnly: true },
  Active: { kind: "boolean" },
  Balance: { readOnly: true, neutral: ["zero"] },
  Name: { kind: "text" },
  Number: { kind: "integer" },
  Rule: { kind: "one-of", values: ["ALLOWED", "MANDATORY", "NOTALLOWED"] },
  Size: { kind: "integer", blankClears: true },
  VATCode: { kind: "text", blankClears: true },
  Year: { readOnly: true },
  Lots: { readOnly: true, neutral: ["empty-list", "null"] },
};

/** The same on a change, where the card's number is the key that the path holds. */
const CARD_CHANGE: BodyRules["fields"] = { ...CARD_BODY, Number: { kind: "integer", key: "number" } };

/** The operation's name of each writable field. */
const CARD_KEYS: Readonly<Record<string, string>> = { Active: "active", Name: "name", Number: "number", Rule: "rule", Size: "size", VATCode: "vatCode" };

/** The established word of each rule, and the operation's. */
const RULES: Readonly<Record<Card["rule"], string>> = { allowed: "ALLOWED", mandatory: "MANDATORY", "not-allowed": "NOTALLOWED" };

/** A field's value as the operation takes it: a whole number as a JSON number, and a rule by the operation's word. */
function cardValue(field: string, value: FieldValue): unknown {
  switch (value.kind) {
    case "clear":
      return null;
    case "integer":
      return Number(value.value);
    case "value":
      return field === "Rule" ? Object.entries(RULES).find(([, word]) => word === value.value)?.[0] : value.value;
    case "boolean":
    case "number":
      return value.value;
  }
}

/** The operation's input from a card's body: a cleared field is null, and one left out is absent. */
function cardInput(body: BodyValues | undefined): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [field, value] of body ?? []) {
    input[String(CARD_KEYS[field])] = cardValue(field, value);
  }
  return input;
}

/** A card in the established shape. A size that the same change cleared is null, and 0 on a card with none (issue #294, The answers 5). */
function cardAnswer(card: Card, origin: string, clearedSize = false): unknown {
  return {
    TestCard: {
      "@url": `${origin}/3/testcards/${String(card.number)}`,
      Active: card.active,
      Balance: 0,
      Name: card.name,
      Number: card.number,
      Rule: RULES[card.rule],
      Size: clearedSize ? null : (card.size ?? 0),
      VATCode: card.vatCode,
      Year: 1,
      Lots: [],
    },
  };
}

/** POST /3/testcards: makes a card from its body. */
export const TEST_CREATE_CARD_ROUTE: CompatibleRoute = compatibleRoute({
  method: "POST",
  path: "/3/testcards",
  operation: testCreateCard,
  query: { names: [], others: "refuse" },
  body: { wrapper: "TestCard", fields: CARD_BODY, mode: "create" },
  refusals: CARD_REFUSALS,
  fieldProblems: CARD_FIELD_PROBLEMS,
  input: ({ body }) => ({ query: {}, body: cardInput(body) }),
  output: (card, { origin }) => cardAnswer(card, origin),
});

/** PUT /3/testcards/{number}: changes a card by its body. */
export const TEST_CHANGE_CARD_ROUTE: CompatibleRoute = compatibleRoute({
  method: "PUT",
  path: "/3/testcards/{number}",
  operation: testChangeCard,
  unknownId: CARD_ROWS.notFound,
  idLength: { most: 4, longer: CATALOGUE.numberLength },
  query: { names: [], others: "refuse" },
  body: { wrapper: "TestCard", fields: CARD_CHANGE, mode: "change" },
  refusals: CARD_REFUSALS,
  fieldProblems: CARD_FIELD_PROBLEMS,
  input: ({ ids, body }) => ({ params: { number: String(ids["number"]) }, query: {}, body: cardInput(body) }),
  output: (card, { origin, cleared }) => cardAnswer(card, origin, cleared.has("Size")),
});

/** DELETE /3/testcards/{number}: deletes a card, and answers with no body. */
export const TEST_DELETE_CARD_ROUTE: CompatibleRoute = compatibleRoute({
  method: "DELETE",
  path: "/3/testcards/{number}",
  operation: testDeleteCard,
  unknownId: CARD_ROWS.notFound,
  idLength: { most: 4, longer: CATALOGUE.numberLength },
  query: { names: [], others: "refuse" },
  refusals: CARD_REFUSALS,
  input: ({ ids }) => ({ params: { number: String(ids["number"]) }, query: {}, body: undefined }),
  output: () => NO_BODY,
});

/** The test-only operations over cards. */
export const CARD_OPERATIONS: readonly Operation[] = [testCreateCard, testChangeCard, testDeleteCard];

/** The test-only routes over cards. */
export const CARD_ROUTES: readonly CompatibleRoute[] = [TEST_CREATE_CARD_ROUTE, TEST_CHANGE_CARD_ROUTE, TEST_DELETE_CARD_ROUTE];
