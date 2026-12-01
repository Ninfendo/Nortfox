// SPDX-License-Identifier: AGPL-3.0-only

// changePassword's own check of the new password. The body's schema refuses
// a new password that breaks the rule, so the API never brings one to the
// check. The check still checks the rule first: a new password that came
// past the schema is refused as the same field problem, before anything is
// counted, verified or hashed, and nothing touches the database.

import { describe, expect, it } from "vitest";
import { TEST_NOW, personOf, testServices, untouchedDatabase } from "../../../test/api.ts";
import type { CheckCall } from "../../api/operation.ts";
import { CompanyTurns } from "../../api/turns.ts";
import { changePasswordHandler } from "./change-password.ts";

describe("changePassword's check", () => {
  it("refuses a new password that breaks the rule, also when the schema did not, and touches nothing", async () => {
    const database = untouchedDatabase();
    const call: CheckCall = { context: { ...personOf(), channel: "rest" }, database, services: testServices(), request: {}, now: () => TEST_NOW, later: () => undefined, turns: new CompanyTurns() };
    const input: Parameters<NonNullable<typeof changePasswordHandler.check>>[1] = {
      params: {},
      query: {},
      body: { oldPassword: "mitt-gamla-lösenord", newPassword: "elva-tecken" },
    };
    expect(await changePasswordHandler.check?.(call, input)).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [{ code: "too-short", detail: "The field /newPassword must be at least 12 characters long.", pointer: "/newPassword", data: { minimum: 12 } }],
      },
    });
    expect(database.asked).toEqual([]);
  });
});
