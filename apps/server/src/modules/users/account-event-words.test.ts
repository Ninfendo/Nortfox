// SPDX-License-Identifier: AGPL-3.0-only

// The words of Kontoaktivitet (issue #148, K4): each kind of event that the
// contract names, and each value that an event's details may hold, has its
// text in Swedish and in English (packages/i18n, @nortfox/i18n/me). It
// stands with the server's module that gives the events, since the contract
// names the kinds and most values, and the server's own type the two values
// of the second step: a slice that adds one fails here until the words are
// there. The web app's own maps from a value to its text fail the type check
// for the same reason (apps/web/src/me/activity/event-words.ts), but for the
// second step's, which the client gives as text: the web app's own test
// holds that map to these catalogues (event-words.browser.test.ts there).

import { ACCOUNT_EVENT_KINDS, AccountEventDetails, SIGN_IN_METHODS } from "@nortfox/contract";
import { meEn, meSv } from "@nortfox/i18n/me";
import { describe, expect, it } from "vitest";
import type { SecondStep } from "../../api/context.ts";

/** The values of the second step, which the contract gives as text: a value that the type gains fails the type check. */
const SECOND_STEPS = { totp: true, "known-device": true } as const satisfies Record<SecondStep, true>;

const { application, outcome, step, token, twoStep } = AccountEventDetails.shape;

/** Each set of values, by the start of their keys, and the values. */
const VALUES: readonly (readonly [string, readonly string[]])[] = [
  ["me.activity.kind.", ACCOUNT_EVENT_KINDS],
  ["me.activity.application.", application.unwrap().options],
  ["me.activity.outcome.", outcome.unwrap().options],
  ["me.activity.method.", SIGN_IN_METHODS],
  // An event with no second step says so.
  ["me.activity.second-step.", [...Object.keys(SECOND_STEPS), "none"]],
  ["me.activity.step.", step.unwrap().options],
  ["me.activity.token.", token.unwrap().options],
  ["me.security.two-step.", twoStep.unwrap().options],
];

describe("the words of Kontoaktivitet", () => {
  it.each(VALUES)("each event kind, application and detail value has its words in Swedish and English: %s (K4)", (start, values) => {
    expect(values.length).toBeGreaterThan(1);
    for (const catalogue of [meSv, meEn]) {
      const keys = Object.keys(catalogue).filter((key) => key.startsWith(start));
      expect(keys.toSorted()).toEqual(values.map((value) => `${start}${value}`).toSorted());
      for (const key of keys) {
        expect(catalogue[key as keyof typeof catalogue].trim(), key).not.toBe("");
      }
    }
  });
});
