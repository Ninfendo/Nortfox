// SPDX-License-Identifier: AGPL-3.0-only

// The suite's own pace for the requests that run before sign-in (slice 2d,
// part 6). The server lets an address make 20 of them at once, and one more
// each second, and answers the next one 429 (choice 23): the sign-in's
// steps, an invitation's read and its acceptance, the reset, the recovery,
// and every OAuth endpoint and metadata document of an MCP client's login.
// All specs of a run share one address, and the specs of the consent page,
// the invitation pages and the reset pages make so many that a fast machine
// would empty the bucket. So their helpers, and the specs themselves before
// a click or an address that makes such a request, call roomFor first: it
// counts the requests in a bucket of its own, which refills as the server's
// does, and waits while that bucket is too low. Its bucket is smaller than
// the server's, so room is left for the sign-ins of the specs that count
// none (people.ts's signIn). The server's limit stays as it is.

/** How many of these requests the counting specs may make at once: the server's 20, less the ones that other specs may just have made. */
export const AT_ONCE = 12;

/** How many more they may make each second, as at the server. */
const PER_SECOND = 1;

let bucket = { requests: AT_ONCE, at: Date.now() };
let total = 0;

/** How many requests have been counted, for the test of the helpers (pace.test.ts). */
export const counted = (): number => total;

/** What the bucket holds now. */
const held = (): number => Math.min(AT_ONCE, bucket.requests + (Math.max(0, Date.now() - bucket.at) / 1000) * PER_SECOND);

/** Waits until the server has room for `count` requests that run before sign-in, and counts them: call it before they are made. */
export async function roomFor(count: number): Promise<void> {
  if (count > AT_ONCE) {
    throw new Error(`The suite makes at most ${String(AT_ONCE)} of the limited requests at once, and ${String(count)} were asked for: ask for them in parts.`);
  }
  while (held() < count) {
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(((count - held()) / PER_SECOND) * 1000)));
  }
  bucket = { requests: held() - count, at: Date.now() };
  total += count;
}
