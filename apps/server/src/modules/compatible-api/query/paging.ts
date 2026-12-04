// SPDX-License-Identifier: AGPL-3.0-only

// Paging a compatible list (issue #14, Paging; plan 2.6, D52).
//
// The values: limit, page and offset are integers, -?[0-9]+, else 2002585
// with the value as sent. Each is read as a bigint and bounded at once: past
// PostgreSQL's bigint, either way, it gets 2001357. Within that bound, limit
// takes 1 to 500, and any other value gives 100, as /v1's limit does
// (packages/contract's paging); a page below 1 is page 1; a negative offset
// counts as 0.
//
// The page: the runner reads a list by an offset, which only the compatible
// surface gives (api/operation.ts). A page skips (page - 1) × limit rows,
// computed as a bigint, and page wins over offset; offset alone keeps the
// current page at 1. The answer's MetaInformation holds the list's total,
// its pages and the current page. An empty list gives 0, 0 and 1, and so does
// an offset at or past the end, as seen. A page past the last, also one whose
// rows to skip pass PostgreSQL's bigint and so never reach it, gets the
// route's variant: page 1 again, read anew, or 2001889 with the page.

import { LIMIT } from "@nortfox/contract";
import type { Outcome } from "../../../api/operation.ts";
import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";

/** PostgreSQL's bigint. */
export const BIGINT_MIN = -(2n ** 63n);
export const BIGINT_MAX = 2n ** 63n - 1n;

const INTEGER = /^-?[0-9]+$/;

/** The sign and the leading zeros of an integer's text. */
const SIGN_AND_ZEROS = /^-?0*/;

/** The most digits that a bigint's value has: 9223372036854775807 has 19. */
const BIGINT_DIGITS = 19;

/** An integer of the query, within PostgreSQL's bigint. Its digits are counted before it is read, so a long run of them costs one pass. */
export function readInteger(value: string): Step<bigint> {
  if (!INTEGER.test(value)) {
    return fails(CATALOGUE.notAnInteger, { value });
  }
  if (value.replace(SIGN_AND_ZEROS, "").length > BIGINT_DIGITS) {
    return fails(CATALOGUE.tooLarge);
  }
  const read = BigInt(value);
  return read < BIGINT_MIN || read > BIGINT_MAX ? fails(CATALOGUE.tooLarge) : passes(read);
}

/** limit: 1 to 500, and 100 for any other integer. */
export function readLimit(value: string): Step<number> {
  const read = readInteger(value);
  if (!read.ok) {
    return read;
  }
  return passes(read.value >= LIMIT.minimum && read.value <= LIMIT.maximum ? Number(read.value) : LIMIT.default);
}

/** page: counted from 1, and a page below 1 is page 1. */
export function readPage(value: string): Step<bigint> {
  const read = readInteger(value);
  return read.ok && read.value < 1n ? passes(1n) : read;
}

/** offset: the rows to skip, and a negative one counts as 0. */
export function readOffset(value: string): Step<bigint> {
  const read = readInteger(value);
  return read.ok && read.value < 0n ? passes(0n) : read;
}

/** A list's MetaInformation, in its keys' order: how many items the list holds, its pages, and the page of the answer. */
export interface MetaInformation {
  readonly "@TotalResources": number;
  readonly "@TotalPages": number;
  readonly "@CurrentPage": number;
}

/** What a list does with a page past the last: answer page 1 again, or refuse it with 2001889. */
export type PagingVariant = "first-page" | "refuse";

/** What a list's page gives the route's answer: the runner's outcome, and its MetaInformation when it holds a page. */
export interface ListedPage {
  readonly outcome: Outcome;
  readonly meta: MetaInformation | undefined;
}

/** The values of the query that page a list. */
export interface PageAsked {
  readonly limit: number;
  readonly page: bigint | undefined;
  readonly offset: bigint;
}

/** The total of a list's output, which the runner checked against the operation's schema. */
function totalOf(outcome: Outcome & { readonly ok: true }): number {
  return (outcome.output as { readonly total: number }).total;
}

/** The MetaInformation of a page of `total` rows, `limit` to a page. */
function metaOf(total: number, limit: number, current: number): MetaInformation {
  return { "@TotalResources": total, "@TotalPages": Math.ceil(total / limit), "@CurrentPage": current };
}

/** An empty list, and an offset at or past the end. */
const NOTHING: MetaInformation = { "@TotalResources": 0, "@TotalPages": 0, "@CurrentPage": 1 };

/**
 * Runs a list's page by the query's values: `run` reads the list from an
 * offset. A refusal of the runner passes on with no MetaInformation, and a
 * page past the last on a list that refuses it is 2001889.
 */
export async function runPage(asked: PageAsked, variant: PagingVariant, run: (offset: bigint) => Promise<Outcome>): Promise<Step<ListedPage>> {
  const { limit, page } = asked;
  if (page === undefined) {
    const outcome = await run(asked.offset);
    if (!outcome.ok) {
      return passes({ outcome, meta: undefined });
    }
    const total = totalOf(outcome);
    return passes({ outcome, meta: asked.offset >= BigInt(total) ? NOTHING : metaOf(total, limit, 1) });
  }
  const pastLast = async (): Promise<Step<ListedPage>> => {
    if (variant === "refuse") {
      return fails(CATALOGUE.pageNotFound, { page: page.toString() });
    }
    const first = await run(0n);
    return passes({ outcome: first, meta: first.ok ? metaOf(totalOf(first), limit, 1) : undefined });
  };
  const skip = (page - 1n) * BigInt(limit);
  if (skip > BIGINT_MAX) {
    return pastLast();
  }
  const outcome = await run(skip);
  if (!outcome.ok) {
    return passes({ outcome, meta: undefined });
  }
  const meta = metaOf(totalOf(outcome), limit, Number(page));
  return page > 1n && page > BigInt(meta["@TotalPages"]) ? pastLast() : passes({ outcome, meta });
}
