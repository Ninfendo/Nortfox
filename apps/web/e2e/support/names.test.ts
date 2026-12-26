// SPDX-License-Identifier: AGPL-3.0-only

// The helper that gives a made-up person of the browser suite their first
// and their last name (issue #243): a whole name of exactly two words gives
// the two, and any other is refused, so no spec sends a guess of where a
// last name starts.

import { describe, expect, it } from "vitest";
import { namesOf } from "./names.ts";

describe("the names of a made-up person of the suite", () => {
  it("are the two words of the whole name", () => {
    expect(namesOf("Siv Holm")).toEqual({ firstName: "Siv", lastName: "Holm" });
  });

  it.each(["Siv", "Siv Anna Holm", "Siv  Holm", " Siv Holm", "Siv ", ""])("are refused for %j, which is not exactly two words", (name) => {
    expect(() => namesOf(name)).toThrow("a first and a last name of one word each");
  });
});
