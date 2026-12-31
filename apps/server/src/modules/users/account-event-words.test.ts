// SPDX-License-Identifier: AGPL-3.0-only

// The words of Kontoaktivitet (issue #148, K4): each kind of event that the
// contract names and the page lists (issue #247), and each value that an
// event's line shows, has its text in Swedish and in English
// (packages/i18n, @nortfox/i18n/me). It stands with the server's module
// that gives the events, since the web app may not import the contract: a
// slice that adds a kind or a value fails here until the words are there.
// The web app's own maps from a value to its text fail the type check for
// the same reason (apps/web/src/me/activity/event-words.ts). The other
// values of an event's details show nowhere.

import { ACCOUNT_EVENT_KINDS, AccountEventDetails } from "@nortfox/contract";
import { meEn, meSv } from "@nortfox/i18n/me";
import { describe, expect, it } from "vitest";

const { application, language, outcome, twoStep } = AccountEventDetails.shape;

/** Each set of values that has words, by the start of their keys. */
const VALUES: readonly (readonly [string, readonly string[]])[] = [
  // A sign-in says how it went, so its words are its outcomes'. The page lists no logout (issue #247), so one has no words.
  ["me.activity.kind.", ACCOUNT_EVENT_KINDS.filter((kind) => kind !== "sign-in" && kind !== "logout")],
  ["me.activity.sign-in.", outcome.unwrap().options],
  // A change of Språk names the new value in its words. Its kind's own words are those of an event that names none.
  ["me.activity.language.", language.unwrap().options],
  // A sign-in on the web says nothing of where it was made.
  ["me.activity.application.", application.unwrap().options.filter((value) => value !== "web")],
  ["me.security.two-step.", twoStep.unwrap().options],
];

describe("the words of Kontoaktivitet", () => {
  it.each(VALUES)("each event kind, both outcomes of a sign-in, each language, each two-step choice and each application but web has its words in Swedish and English: %s (K4)", (start, values) => {
    expect(values.length).toBeGreaterThan(0);
    for (const catalogue of [meSv, meEn]) {
      const keys = Object.keys(catalogue).filter((key) => key.startsWith(start));
      expect(keys.toSorted()).toEqual(values.map((value) => `${start}${value}`).toSorted());
      for (const key of keys) {
        expect(catalogue[key as keyof typeof catalogue].trim(), key).not.toBe("");
      }
    }
  });

  it("leaves out sign-in, logout and web by their own names, which the contract still has (K4)", () => {
    expect(ACCOUNT_EVENT_KINDS).toContain("sign-in");
    expect(ACCOUNT_EVENT_KINDS).toContain("logout");
    expect(application.unwrap().options).toContain("web");
  });
});
