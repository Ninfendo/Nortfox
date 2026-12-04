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
// - The list of a company's accounts reads a real database, by the offset
//   of its page, on two routes: one answers a page past the last with page
//   1 again, the other refuses it.

import { Money, defineListOperation, defineOperation, moneyToOre, type Operation } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { z } from "zod";
import { handleData, handleList, ok, refused, type Handler } from "../src/api/operation.ts";
import type { AppOptions, ServerApp } from "../src/app.ts";
import type { CodedEntry } from "../src/modules/compatible-api/errors/catalogue.ts";
import { compatibleRoute, type CompatibleRoute } from "../src/modules/compatible-api/route.ts";
import { COMPATIBLE_ROUTES } from "../src/modules/compatible-api/routes.ts";
import { itemUrl } from "../src/modules/compatible-api/query/year.ts";
import { ExactDecimal } from "../src/modules/compatible-api/wire/decimal.ts";
import { TEST_REGISTRY, buildTestApp, testBookVoucher, testHandlers } from "./api.ts";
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

/**
 * A list of the company's accounts, only for the tests: by the year's number
 * and the account's, or by the field that sortBy names, the other way for
 * descending; only active or inactive ones by filter; only those changed at
 * or after modifiedSince, to the whole second; only those of one year.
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
      AND ($3::uuid IS NULL OR a.fiscal_year_id = $3::uuid)`;
    const values = [query.filter ?? null, query.modifiedSince ?? null, query.yearId ?? null];
    const found = await tx.query<{ number: number; description: string; active: boolean; yearNumber: number }>(
      `SELECT a.number, a.description, a.active, y.year_number AS "yearNumber"
       FROM ledger.accounts AS a JOIN ledger.fiscal_years AS y ON y.id = a.fiscal_year_id
       WHERE ${where} ORDER BY ${order} OFFSET $4::bigint LIMIT $5`,
      [...values, page.offset ?? 0n, page.limit],
    );
    const counted = await tx.query<{ total: string }>(`SELECT count(*)::text AS total FROM ledger.accounts AS a WHERE ${where}`, values);
    return ok({ items: found.rows, total: Number(counted.rows[0]?.total ?? "0") });
  },
  { offset: true },
);

/** The test-only list's route: GET /3/testaccounts, a page past the last giving page 1 again. */
export const TEST_LIST_ROUTE: CompatibleRoute = compatibleRoute({
  method: "GET",
  path: "/3/testaccounts",
  operation: testListYearAccounts,
  paging: "first-page",
  query: {
    names: ["limit", "page", "offset", "filter", "sortby", "sortorder", "lastmodified", "financialyeardate", "financialyear"],
    others: "refuse",
    filters: ["active", "inactive"],
    sortFields: ["number", "description"],
  },
  input: ({ query, year }) => ({
    query: {
      limit: query.limit,
      ...(year === undefined ? {} : { yearId: year.id }),
      ...(query.filter === undefined ? {} : { filter: query.filter }),
      ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
      ...(query.sortOrder === undefined ? {} : { sortOrder: query.sortOrder }),
      ...(query.modifiedSince === undefined ? {} : { modifiedSince: query.modifiedSince.toISOString() }),
    },
    body: undefined,
  }),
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

/** The registry of the compatible tests' app: the test registry and the test-only operations. */
export const COMPATIBLE_TEST_REGISTRY: readonly Operation[] = [...TEST_REGISTRY, testReadNumbered, testListYearAccounts];

/** The handlers of the compatible tests' app: the test handlers and the test-only ones. */
export function compatibleTestHandlers(log: NumberedLog = { asked: [] }): Handler[] {
  return [...testHandlers(), testReadNumberedHandler(log), testListYearAccountsHandler];
}

/** The routes of the compatible tests' app: the shipped ones and the test-only ones. */
export const COMPATIBLE_TEST_ROUTES: readonly CompatibleRoute[] = [...COMPATIBLE_ROUTES, TEST_NUMBERED_ROUTE, TEST_LIST_ROUTE, TEST_LIST_REFUSING_ROUTE];

/**
 * The test app with the shipped routes and the test-only one, on the fake
 * database unless the options give another. `log` records what the
 * test-only read was asked.
 */
export function compatibleTestApp(options: Pick<AppOptions, "resolve"> & Partial<AppOptions>, log: NumberedLog = { asked: [] }): ServerApp {
  return buildTestApp({
    database: fakeDatabase(),
    registry: COMPATIBLE_TEST_REGISTRY,
    handlers: compatibleTestHandlers(log),
    compatibleRoutes: COMPATIBLE_TEST_ROUTES,
    ...options,
  });
}
