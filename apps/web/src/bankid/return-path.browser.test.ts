// SPDX-License-Identifier: AGPL-3.0-only

// The path that the BankID app comes back to once the person is done (issue
// #153, section 2, items 3 and 4): the tab's own path and query, so that the
// app most likely returns to that tab. The server refuses a return URL over
// BankID's 512 characters and a path with a backslash, for good, so a tab at
// such an address gives no path, and the server takes the page's plain one.

import { describe, expect, it } from "vitest";
import { returnPathOf } from "./return-path.ts";

/** What the server puts after the path: #nonce= and a nonce, nfn_ with 43 characters. */
const AFTER = `#nonce=nfn_${"a".repeat(43)}`;

/** The whole return URL of a path on this page's origin, as the server builds it. */
const urlOf = (path: string) => `${new URL(path, location.origin).href}${AFTER}`;

describe("the return path", () => {
  it.each(["/login", "/login?error=sign-in-failed", "/login?error=oidc-account-not-linked&x=%C3%A5"])("is the tab's own path and query: %s", (path) => {
    expect(returnPathOf(path)).toBe(path);
  });

  it("is none when the whole return URL would be over 512 characters, and the tab's own up to that", () => {
    const longest = `/login?x=${"y".repeat(512 - urlOf("/login?x=").length)}`;
    expect(urlOf(longest)).toHaveLength(512);
    expect(returnPathOf(longest)).toBe(longest);
    expect(returnPathOf(`${longest}y`)).toBeUndefined();
  });

  it("counts a character that a URL writes encoded as the server does", () => {
    const long = `/login?x=${"å".repeat(100)}`;
    expect(long.length + location.origin.length + AFTER.length).toBeLessThan(512);
    expect(urlOf(long).length).toBeGreaterThan(512);
    expect(returnPathOf(long)).toBeUndefined();
  });

  it.each([
    ["a backslash", "/login?x=\\y"],
    ["two slashes at its start, which name another host", "//example.org/login"],
    ["a control character", "/login?x=\u0007"],
    ["a fragment", "/login#content"],
    ["half of a character", "/login?x=\ud83d"],
    ["no slash at its start", "login"],
  ])("is none when the tab's own has %s, which the server refuses", (_what, path) => {
    expect(returnPathOf(path)).toBeUndefined();
  });
});
