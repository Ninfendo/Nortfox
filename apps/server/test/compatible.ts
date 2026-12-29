// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of the compatible API share (plan D44): test-only
// operations, their handlers and their compatible routes, the row of the
// not-found refusal that they answer with, and an app that serves them
// beside the shipped table. They live here, outside src, so no build holds
// them, openapi.json never shows them, and the shipped table never holds
// them.
//
// - The read of a thing by its number reads no table, so the app runs it on
//   the fake database of shapes.ts: thing 1 is Kontorsmaterial at 125.00,
//   thing 666 makes the handler throw, and any other number names nothing.
// - The write books a voucher of 125.00 on a real database.
// - The write and the change of a thing keep the things in the app's
//   memory, so the app runs them on the fake database, and record the
//   input they got: the body's amounts, rates, texts and dates as the
//   compatible reader read them.
// - The list of a company's accounts reads a real database, by the offset
//   of its page, on three routes: one answers a page past the last with
//   page 1 again, one refuses it, and one filters by a name of its own.
// - The operations over cards, for the rules that the accounts' endpoints
//   need, are in compatible-cards.ts.

import { Money, defineListOperation, defineOperation, moneyToOre, type Operation } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { z } from "zod";
import { handleData, handleList, ok, refused, type Handler } from "../src/api/operation.ts";
import type { AppOptions, ServerApp } from "../src/app.ts";
import type { BodyRules, BodyValues } from "../src/modules/compatible-api/body/fields.ts";
import { CATALOGUE, type CodedEntry } from "../src/modules/compatible-api/errors/catalogue.ts";
import type { QueryRules } from "../src/modules/compatible-api/query/names.ts";
import { itemUrl } from "../src/modules/compatible-api/query/year.ts";
import { compatibleRoute, type CompatibleRoute, type RouteRequest } from "../src/modules/compatible-api/route.ts";
import { COMPATIBLE_ROUTES } from "../src/modules/compatible-api/routes.ts";
import { ExactDecimal } from "../src/modules/compatible-api/wire/decimal.ts";
import { TEST_REGISTRY, buildTestApp, testBookVoucher, testHandlers } from "./api.ts";
import { CARD_OPERATIONS, CARD_ROUTES, cardHandlers, cardStore, type CardStore } from "./compatible-cards.ts";
import { fakeDatabase } from "./shapes.ts";

/** A numbered thing as the test-only read gives it. */
export const TestNumbered = z.strictObject({
  number: z.int().meta({ description: "The thing's number." }),
  name: z.string().meta({ description: "The thing's name." }),
  amount: Money,
});

/** A read of a thing by its number, only for the tests. */
export const testReadNumbered = defineOperation({
  id: "testReadNumbered",
  method: "get",
  path: "/v1/test-numbered/{number}",
  tags: ["test"],
  summary: "Read a numbered thing",
  description: "Reads a thing by its number. Only the tests serve it.",
  params: z.strictObject({ number: z.string().regex(/^-?[0-9]+$/).meta({ description: "The thing's number." }) }),
  output: TestNumbered,
  permission: "test:read",
  scope: "bookkeeping",
  tool: "Reads a thing by its number. Only the tests serve it.",
  writes: false,
});

/** The number of the one thing that exists. */
export const KNOWN_NUMBER = 1;

/** The number that makes the handler throw. */
export const FAILING_NUMBER = 666;

/** What the test-only read's handler was asked, number by number. */
export interface NumberedLog {
  readonly asked: string[];
}

/** The handler of the test-only read: thing 1, a throw for 666, and test-numbered-not-found for any other. */
export function testReadNumberedHandler(log: NumberedLog = { asked: [] }): Handler {
  return handleData(testReadNumbered, (_call, { params }) => {
    log.asked.push(params.number);
    if (params.number === String(FAILING_NUMBER)) {
      return Promise.reject(new Error("The test made the read fail."));
    }
    if (params.number !== String(KNOWN_NUMBER)) {
      return Promise.resolve(refused({ code: "test-numbered-not-found", detail: message("problem.invalid-request") }));
    }
    return Promise.resolve(ok({ number: KNOWN_NUMBER, name: "Kontorsmaterial", amount: { amount: "125.00", currency: "SEK" } }));
  });
}

/** The not-found row that the test-only route answers with, with a code seen live (plan D44). */
export const NOT_FOUND_ROW: CodedEntry = { code: 2000424, status: 404, shape: "upper", message: "Kan inte hitta bokföringsåret." };

/** The test-only route: GET /3/testthings/{number}, with an integer path id. */
export const TEST_NUMBERED_ROUTE: CompatibleRoute = compatibleRoute({
  method: "GET",
  path: "/3/testthings/{number}",
  operation: testReadNumbered,
  unknownId: NOT_FOUND_ROW,
  refusals: { "test-numbered-not-found": NOT_FOUND_ROW },
  query: { names: ["limit", "lastmodified"], others: "refuse" },
  input: ({ ids }) => ({ params: { number: String(ids["number"]) }, query: {}, body: undefined }),
  output: (thing) => ({ TestThing: { Number: thing.number, Name: thing.name, Amount: ExactDecimal.of(moneyToOre(thing.amount), 2) } }),
});

/**
 * A test-only route that writes: POST /3/testvouchers books one voucher of
 * 125.00 through the test-only write of test/api.ts, on a real database.
 * It reads no body.
 */
export const TEST_BOOK_ROUTE: CompatibleRoute = compatibleRoute({
  method: "POST",
  path: "/3/testvouchers",
  operation: testBookVoucher,
  query: { names: [], others: "refuse" },
  input: () => ({ query: {}, body: { description: "Kontorsmaterial", amount: { amount: "125.00", currency: "SEK" } } }),
  output: (voucher) => ({ TestVoucher: { Number: voucher.number, Amount: ExactDecimal.of(moneyToOre(voucher.amount), 2) } }),
});

/** An account as the test-only list of the compatible tests gives it. */
export const TestYearAccount = z.strictObject({
  number: z.int().meta({ description: "The account's number." }),
  description: z.string().meta({ description: "The account's name." }),
  active: z.boolean().meta({ description: "Whether the account is active." }),
  yearNumber: z.int().meta({ description: "The number of the account's fiscal year in its company." }),
});

/** PostgreSQL's integer. */
const INTEGER_MAX = 2 ** 31 - 1;

/**
 * A list of the company's accounts, only for the tests: by the year's number
 * and the account's, or by the field that sortBy names, the other way for
 * descending; only active or inactive ones by filter; only those changed at
 * or after modifiedSince, to the whole second; only those of one year; only
 * those with one number, from 0 to PostgreSQL's integer.
 */
export const testListYearAccounts = defineListOperation({
  id: "testListYearAccounts",
  method: "get",
  path: "/v1/test-year-accounts",
  tags: ["test"],
  summary: "List the accounts of the years",
  description: "Lists the company's accounts, by year and number. Only the tests serve it.",
  query: z.strictObject({
    filter: z.enum(["active", "inactive"]).optional().meta({ description: "Only active or inactive accounts." }),
    sortBy: z.enum(["number", "description"]).optional().meta({ description: "The field the list is sorted by." }),
    sortOrder: z.enum(["ascending", "descending"]).optional().meta({ description: "The order." }),
    modifiedSince: z.iso.datetime().optional().meta({ description: "Only accounts changed at or after this instant, to the whole second." }),
    yearId: z.uuid().optional().meta({ description: "Only the accounts of this fiscal year." }),
    accountNumber: z.int().min(0).max(INTEGER_MAX).optional().meta({ description: "Only the accounts with this number." }),
  }),
  item: TestYearAccount,
  permission: "test:read",
  scope: "bookkeeping",
  tool: "Lists the accounts of the company you work in. Only the tests serve it.",
});

/** The ORDER BY of each sort field, ascending. */
const ACCOUNT_ORDER = { number: "y.year_number, a.number", description: "a.description, y.year_number, a.number" } as const;

/**
 * Reads a page of accounts, by its offset, or the first page for a cursor's
 * call, with no company condition of its own: row level security keeps it
 * to the transaction's company (decision 9).
 */
export const testListYearAccountsHandler = handleList(
  testListYearAccounts,
  async ({ tx, page }, { query }) => {
    const direction = query.sortOrder === "descending" ? "DESC" : "ASC";
    const order = ACCOUNT_ORDER[query.sortBy ?? "number"]
      .split(", ")
      .map((column) => `${column} ${direction}`)
      .join(", ");
    const where = `($1::text IS NULL OR a.active = ($1::text = 'active'))
      AND ($2::timestamptz IS NULL OR pg_catalog.date_trunc('second', a.modified_at) >= $2::timestamptz)
      AND ($3::uuid IS NULL OR a.fiscal_year_id = $3::uuid)
      AND ($4::integer IS NULL OR a.number = $4::integer)`;
    const values = [query.filter ?? null, query.modifiedSince ?? null, query.yearId ?? null, query.accountNumber ?? null];
    const found = await tx.query<{ number: number; description: string; active: boolean; yearNumber: number }>(
      `SELECT a.number, a.description, a.active, y.year_number AS "yearNumber"
       FROM ledger.accounts AS a JOIN ledger.fiscal_years AS y ON y.id = a.fiscal_year_id
       WHERE ${where} ORDER BY ${order} OFFSET $5::bigint LIMIT $6`,
      [...values, page.offset ?? 0n, page.limit],
    );
    const counted = await tx.query<{ total: string }>(`SELECT count(*)::text AS total FROM ledger.accounts AS a WHERE ${where}`, values);
    return ok({ items: found.rows, total: Number(counted.rows[0]?.total ?? "0") });
  },
  { offset: true },
);

/** The rules of the test-only list's query: every shared name. */
const LIST_QUERY: QueryRules = {
  names: ["limit", "page", "offset", "filter", "sortby", "sortorder", "lastmodified", "financialyeardate", "financialyear"],
  others: "refuse",
  filters: ["active", "inactive"],
  sortFields: ["number", "description"],
};

/** The test-only list's query, from a request's. */
function listQuery({ query, year }: RouteRequest): Record<string, unknown> {
  return {
    limit: query.limit,
    ...(year === undefined ? {} : { yearId: year.id }),
    ...(query.filter === undefined ? {} : { filter: query.filter }),
    ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
    ...(query.sortOrder === undefined ? {} : { sortOrder: query.sortOrder }),
    ...(query.modifiedSince === undefined ? {} : { modifiedSince: query.modifiedSince.toISOString() }),
  };
}

/** The test-only list's route: GET /3/testaccounts, a page past the last giving page 1 again. */
export const TEST_LIST_ROUTE: CompatibleRoute = compatibleRoute({
  method: "GET",
  path: "/3/testaccounts",
  operation: testListYearAccounts,
  paging: "first-page",
  query: LIST_QUERY,
  input: (request) => ({ query: listQuery(request), body: undefined }),
  output: (page, { meta, origin }) => ({
    MetaInformation: meta,
    TestAccounts: page.items.map((account) => ({
      "@url": itemUrl(origin, `/3/testaccounts/${String(account.number)}`, account.yearNumber),
      Number: account.number,
      Description: account.description,
      Active: account.active,
      Year: account.yearNumber,
    })),
  }),
});

/** The same list on a route that refuses a page past the last with 2001889. */
export const TEST_LIST_REFUSING_ROUTE: CompatibleRoute = { ...TEST_LIST_ROUTE, path: "/3/testpagedaccounts", paging: "refuse" };

/** The same list on a route that filters it by a name of its own. The operation does not take a number past its bounds, which no account has, so the route asks for 0 then, which none has either. */
export const TEST_LIST_NUMBERED_ROUTE: CompatibleRoute = {
  ...TEST_LIST_ROUTE,
  path: "/3/testnumberedaccounts",
  query: { ...LIST_QUERY, integers: ["accountnumber"] },
  input: (request) => {
    const number = request.query.integers?.get("accountnumber");
    const asked = number === undefined ? {} : { accountNumber: number < 0n || number > BigInt(INTEGER_MAX) ? 0 : Number(number) };
    return { query: { ...listQuery(request), ...asked }, body: undefined };
  },
};

/** An exact decimal as the test-only things' operations take and give it: the JSON number grammar with no exponent. */
const Decimal = z.string().regex(/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/);

/** An amount of a test-only thing: at most four places after the point. */
const Amount = z.string().regex(/^-?(0|[1-9][0-9]*)(\.[0-9]{1,4})?$/);

/** What the test-only write and change of a thing take: each field optional; null clears it. */
export const TestThingFields = z.strictObject({
  name: z.string().min(1).max(100).nullable().optional().meta({ description: "The thing's name." }),
  amount: Amount.nullable().optional().meta({ description: "The thing's amount, with at most four places." }),
  rate: Decimal.nullable().optional().meta({ description: "The thing's rate, with any places." }),
  date: z.iso.date().nullable().optional().meta({ description: "The thing's date." }),
});

/** A thing as the test-only write and change give it. */
export const TestThing = z.strictObject({
  number: z.int().meta({ description: "The thing's number." }),
  name: z.string().nullable().meta({ description: "The thing's name." }),
  amount: Amount.nullable().meta({ description: "The thing's amount." }),
  rate: Decimal.nullable().meta({ description: "The thing's rate." }),
  date: z.iso.date().nullable().meta({ description: "The thing's date." }),
});

type Thing = z.infer<typeof TestThing>;

/** A write that makes a thing, only for the tests. */
export const testCreateThing = defineOperation({
  id: "testCreateThing",
  method: "post",
  path: "/v1/test-things",
  tags: ["test"],
  summary: "Make a thing",
  description: "Makes a thing. Only the tests serve it.",
  body: TestThingFields,
  output: TestThing,
  status: 201,
  permission: "test:write",
  scope: "bookkeeping",
  tool: "Makes a thing. Only the tests serve it.",
  writes: true,
});

/** A write that changes a thing by its number, only for the tests: a field left out stays, and null clears it. */
export const testChangeThing = defineOperation({
  id: "testChangeThing",
  method: "put",
  path: "/v1/test-things/{number}",
  tags: ["test"],
  summary: "Change a thing",
  description: "Changes a thing by its number. Only the tests serve it.",
  params: z.strictObject({ number: z.string().regex(/^-?[0-9]+$/).meta({ description: "The thing's number." }) }),
  body: TestThingFields,
  output: TestThing,
  permission: "test:write",
  scope: "bookkeeping",
  tool: "Changes a thing by its number. Only the tests serve it.",
  writes: true,
});

/** The things that the test-only writes made, in the app's memory, and the inputs they got, in order. */
export interface ThingStore {
  readonly things: Map<number, Thing>;
  readonly inputs: z.infer<typeof TestThingFields>[];
}

export function thingStore(): ThingStore {
  return { things: new Map(), inputs: [] };
}

/** The handlers of the test-only write and change, which keep the things in `store`, on the fake database. */
export function thingHandlers(store: ThingStore): Handler[] {
  const create = handleData(testCreateThing, (_call, { body }) => {
    store.inputs.push(body);
    const thing: Thing = { number: store.things.size + 1, name: body.name ?? null, amount: body.amount ?? null, rate: body.rate ?? null, date: body.date ?? null };
    store.things.set(thing.number, thing);
    return Promise.resolve(ok(thing));
  });
  const change = handleData(testChangeThing, (_call, { params, body }) => {
    store.inputs.push(body);
    const thing = store.things.get(Number(params.number));
    if (thing === undefined) {
      return Promise.resolve(refused({ code: "test-thing-not-found", detail: message("problem.invalid-request") }));
    }
    const changed: Thing = {
      ...thing,
      ...(body.name === undefined ? {} : { name: body.name }),
      ...(body.amount === undefined ? {} : { amount: body.amount }),
      ...(body.rate === undefined ? {} : { rate: body.rate }),
      ...(body.date === undefined ? {} : { date: body.date }),
    };
    store.things.set(thing.number, changed);
    return Promise.resolve(ok(changed));
  });
  return [create, change];
}

/** The fields of a thing's body, in the order of its read answer: two read-only, a text, two numbers that take strings too, and a date. */
const THING_FIELDS: BodyRules["fields"] = {
  "@url": { kind: "text", readOnly: true },
  Number: { kind: "number", readOnly: true },
  Name: { kind: "text" },
  Amount: { kind: "number", string: true },
  AmountText: { kind: "text", readOnly: true },
  Rate: { kind: "number", string: true },
  Date: { kind: "date" },
};

/** The operation's input from a thing's body: a cleared field is null, and one left out is absent. */
function thingInput(body: BodyValues | undefined): z.infer<typeof TestThingFields> {
  const input: Record<string, unknown> = {};
  for (const [field, key] of [
    ["Name", "name"],
    ["Amount", "amount"],
    ["Rate", "rate"],
    ["Date", "date"],
  ] as const) {
    const value = body?.get(field);
    if (value !== undefined) {
      input[key] = value.kind === "clear" ? null : value.kind === "number" ? value.value.toJSONText() : value.value;
    }
  }
  return input;
}

/** A thing in the established shape: its amount as a number and as a string. */
function thingAnswer(thing: Thing, origin: string): unknown {
  const amount = thing.amount === null ? undefined : ExactDecimal.parse(thing.amount);
  const rate = thing.rate === null ? undefined : ExactDecimal.parse(thing.rate);
  return {
    TestThing: {
      "@url": `${origin}/3/testthings/${String(thing.number)}`,
      Number: thing.number,
      Name: thing.name ?? "",
      Amount: amount ?? null,
      AmountText: thing.amount ?? "",
      Rate: rate ?? null,
      Date: thing.date,
    },
  };
}

/** A field problem of the things' operations: an amount with more places than they keep. */
const THING_FIELD_PROBLEMS = { "/amount": { entry: CATALOGUE.notAFloat, field: "Amount" } };

/** POST /3/testthings: makes a thing from its body. */
export const TEST_CREATE_ROUTE: CompatibleRoute = compatibleRoute({
  method: "POST",
  path: "/3/testthings",
  operation: testCreateThing,
  query: { names: [], others: "refuse" },
  body: { wrapper: "TestThing", fields: THING_FIELDS, mode: "create" },
  fieldProblems: THING_FIELD_PROBLEMS,
  input: ({ body }) => ({ query: {}, body: thingInput(body) }),
  output: (thing, { origin }) => thingAnswer(thing, origin),
});

/** PUT /3/testthings/{number}: changes a thing by its body. */
export const TEST_CHANGE_ROUTE: CompatibleRoute = compatibleRoute({
  method: "PUT",
  path: "/3/testthings/{number}",
  operation: testChangeThing,
  unknownId: NOT_FOUND_ROW,
  refusals: { "test-thing-not-found": NOT_FOUND_ROW },
  query: { names: [], others: "refuse" },
  body: { wrapper: "TestThing", fields: THING_FIELDS, mode: "change" },
  fieldProblems: THING_FIELD_PROBLEMS,
  input: ({ ids, body }) => ({ params: { number: String(ids["number"]) }, query: {}, body: thingInput(body) }),
  output: (thing, { origin }) => thingAnswer(thing, origin),
});

/** POST /3/testyearthings: makes a thing, and checks the fiscal year that the query names first, on a real database. */
export const TEST_YEAR_CREATE_ROUTE: CompatibleRoute = {
  ...TEST_CREATE_ROUTE,
  path: "/3/testyearthings",
  query: { names: ["financialyeardate", "financialyear"], others: "refuse" },
};

/** The registry of the compatible tests' app: the test registry and the test-only operations. */
export const COMPATIBLE_TEST_REGISTRY: readonly Operation[] = [...TEST_REGISTRY, testReadNumbered, testListYearAccounts, testCreateThing, testChangeThing, ...CARD_OPERATIONS];

/** The handlers of the compatible tests' app: the test handlers and the test-only ones, with the things in `store` and the cards in `cards`. */
export function compatibleTestHandlers(log: NumberedLog = { asked: [] }, store: ThingStore = thingStore(), cards: CardStore = cardStore()): Handler[] {
  return [...testHandlers(), testReadNumberedHandler(log), testListYearAccountsHandler, ...thingHandlers(store), ...cardHandlers(cards)];
}

/** The routes of the compatible tests' app: the shipped ones and the test-only ones. */
export const COMPATIBLE_TEST_ROUTES: readonly CompatibleRoute[] = [
  ...COMPATIBLE_ROUTES,
  TEST_NUMBERED_ROUTE,
  TEST_LIST_ROUTE,
  TEST_LIST_REFUSING_ROUTE,
  TEST_LIST_NUMBERED_ROUTE,
  TEST_CREATE_ROUTE,
  TEST_CHANGE_ROUTE,
  TEST_YEAR_CREATE_ROUTE,
  ...CARD_ROUTES,
];

/**
 * The test app with the shipped routes and the test-only ones, on the fake
 * database unless the options give another. `log` records what the
 * test-only read was asked, and `store` and `cards` keep the test-only
 * things and cards.
 */
export function compatibleTestApp(
  options: Pick<AppOptions, "resolve"> & Partial<AppOptions>,
  log: NumberedLog = { asked: [] },
  store: ThingStore = thingStore(),
  cards: CardStore = cardStore(),
): ServerApp {
  return buildTestApp({
    database: fakeDatabase(),
    registry: COMPATIBLE_TEST_REGISTRY,
    handlers: compatibleTestHandlers(log, store, cards),
    compatibleRoutes: COMPATIBLE_TEST_ROUTES,
    ...options,
  });
}
