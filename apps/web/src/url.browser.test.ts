// SPDX-License-Identifier: AGPL-3.0-only

// The browser's URL parser for every browser that the build's target takes:
// parseUrl reads an address as URL.parse does, also in a browser with no
// URL.parse (test/older-browser.ts).

import { describe, expect, it, onTestFinished } from "vitest";
import { lacking } from "../test/older-browser.ts";
import { parseUrl } from "./url.ts";

/** Addresses with the base to read each against, if any: whole ones, paths, odd ones and no address at all. */
const ADDRESSES: readonly (readonly [string, string?])[] = [
  ["https://example.org/a?b=1#c"],
  ["http://127.0.0.1:8123/callback"],
  ["http://[::1]:9/x"],
  ["javascript:alert(1)"],
  ["data:text/html,x"],
  ["/companies?q=1", "https://nortfox.example"],
  ["/a/../v1/me", "https://nortfox.example"],
  ["/\t/example.org/x", "https://nortfox.example"],
  ["\\\\example.org\\x", "https://nortfox.example"],
  ["v1/me", "https://nortfox.example/a/page"],
  ["/v1/me"],
  ["not an address"],
  [""],
  ["http://"],
  ["https://exa mple.org/"],
  ["/x", "not a base"],
];

/** What URL.parse reads, as text, or null. */
const read = (url: URL | null) => url?.href ?? null;

describe("parseUrl", () => {
  it("reads each address as URL.parse does, and gives null where URL.parse does", () => {
    for (const [text, base] of ADDRESSES) {
      expect(read(parseUrl(text, base)), JSON.stringify([text, base])).toBe(read(URL.parse(text, base)));
    }
    expect(parseUrl("not an address")).toBeNull();
    expect(parseUrl("/x", "not a base")).toBeNull();
  });

  it("reads each the same in a browser with no URL.parse, as Chrome and Firefox before 126 and Safari before 18", () => {
    const parsed = ADDRESSES.map(([text, base]) => read(URL.parse(text, base)));
    onTestFinished(lacking(URL, "parse"));
    expect(ADDRESSES.map(([text, base]) => read(parseUrl(text, base)))).toEqual(parsed);
  });
});
