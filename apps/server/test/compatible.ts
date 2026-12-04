// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of the compatible API share (plan D44): a test-only
// operation with an integer path id, its handler, its compatible route, the
// row of the not-found refusal that it answers with, and an app that serves
// them beside the shipped table. They live here, outside src, so no build
// holds them, openapi.json never shows them, and the shipped table never
// holds them.
//
// The handler reads no table, so the app runs it on the fake database of
// shapes.ts: thing 1 is Kontorsmaterial at 125.00, thing 666 makes the
// handler throw, and any other number names nothing.

import { Money, defineOperation, moneyToOre, type Operation } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { z } from "zod";
import { handleData, ok, refused, type Handler } from "../src/api/operation.ts";
import type { AppOptions, ServerApp } from "../src/app.ts";
import type { CodedEntry } from "../src/modules/compatible-api/errors/catalogue.ts";
import { compatibleRoute, type CompatibleRoute } from "../src/modules/compatible-api/route.ts";
import { COMPATIBLE_ROUTES } from "../src/modules/compatible-api/routes.ts";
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

/** The registry of the compatible tests' app: the test registry and the test-only read. */
export const COMPATIBLE_TEST_REGISTRY: readonly Operation[] = [...TEST_REGISTRY, testReadNumbered];

/**
 * The test app with the shipped routes and the test-only one, on the fake
 * database unless the options give another. `log` records what the
 * test-only read was asked.
 */
export function compatibleTestApp(options: Pick<AppOptions, "resolve"> & Partial<AppOptions>, log: NumberedLog = { asked: [] }): ServerApp {
  return buildTestApp({
    database: fakeDatabase(),
    registry: COMPATIBLE_TEST_REGISTRY,
    handlers: [...testHandlers(), testReadNumberedHandler(log)],
    compatibleRoutes: [...COMPATIBLE_ROUTES, TEST_NUMBERED_ROUTE],
    ...options,
  });
}
