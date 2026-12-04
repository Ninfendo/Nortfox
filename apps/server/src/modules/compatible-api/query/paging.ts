// SPDX-License-Identifier: AGPL-3.0-only

// The paging values of a compatible request's query (issue #14, Paging;
// plan 2.6, D52). limit, page and offset are integers, -?[0-9]+, else
// 2002585 with the value as sent. Each is read as a bigint and bounded at
// once: past PostgreSQL's bigint, either way, it gets 2001357. Within that
// bound, limit takes 1 to 500, and any other value gives 100, as /v1's
// limit does (packages/contract's paging); a page below 1 is page 1; a
// negative offset counts as 0.

import { LIMIT } from "@nortfox/contract";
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
