// SPDX-License-Identifier: AGPL-3.0-only

// The maps of Kontoaktivitet's words, from a value to its text (plan G14).
// The type check holds each to the client's type, but for the second step
// of a sign-in, whose values the contract gives as text: the catalogue's
// keys hold that one, and the server's own test holds the catalogue to the
// server's values (apps/server/src/modules/users/account-event-words.test.ts).

import { meSv } from "@nortfox/i18n/me";
import { describe, expect, it } from "vitest";
import { SECOND_STEP_WORDS } from "./event-words.ts";

describe("the words of Kontoaktivitet's events", () => {
  it("each second step that the catalogue has words for is in the page's map, so none shows as its raw value (K4)", () => {
    const start = "me.activity.second-step.";
    const values = Object.keys(meSv).filter((key) => key.startsWith(start)).map((key) => key.slice(start.length));
    // "Inget" is for an event with no second step, and no value of one.
    expect(Object.keys(SECOND_STEP_WORDS).toSorted()).toEqual(values.filter((value) => value !== "none").toSorted());
    for (const [value, { key }] of Object.entries(SECOND_STEP_WORDS)) {
      expect(key).toBe(`${start}${value}`);
    }
  });
});
