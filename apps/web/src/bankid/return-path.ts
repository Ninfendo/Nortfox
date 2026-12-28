// SPDX-License-Identifier: AGPL-3.0-only

// The path that the BankID app comes back to once an order for this device is
// done (issue #153, section 2, items 3 and 4): the path and the query of the
// tab that starts the order, so that the app most likely returns to that tab.
//
// The server refuses some of them, and would again at each "Försök igen": a
// return URL over BankID's 512 characters, and a path that a URL cannot hold
// as it stands, such as one with a backslash. The page then gives none, and
// the server takes the page's plain path: /login for a sign-in, and /me for a
// verification. The two rules are the contract's (BANKID_START_FIELDS of
// packages/contract), which the web app may not import, so they stand here
// again.

import { parseUrl } from "../url.ts";

/** The most characters that BankID takes in a return URL. */
const RETURN_URL_MAX = 512;

/** How many characters the server puts after the path: #nonce=, and a nonce, which is nfn_ and 43 more. */
const NONCE_FRAGMENT_LENGTH = "#nonce=nfn_".length + 43;

/** A path that the server takes: one slash first and no second right after it, and no backslash, fragment, control character or half of a character. */
const TAKEN = /^\/(?!\/)[^\\#\p{Cc}\p{Cs}]*$/u;

/** The return path of an order that the page at `path`, its path with its query, starts: none when the server would refuse it. */
export function returnPathOf(path: string): string | undefined {
  const url = TAKEN.test(path) ? parseUrl(path, location.origin) : null;
  return url !== null && url.href.length + NONCE_FRAGMENT_LENGTH <= RETURN_URL_MAX ? path : undefined;
}
