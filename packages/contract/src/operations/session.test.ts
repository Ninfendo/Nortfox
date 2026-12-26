// SPDX-License-Identifier: AGPL-3.0-only

// The session gives the idle time in force for it (slice 2d, U1): the web
// app counts from its own calls when the session ends for inactivity, and
// warns the person before. It is one of the five values of "Utloggning
// efter inaktivitet", as Membership.idleTimeout is, and every session has
// one, also in no company. So both operations that answer the session give
// it, and an answer without it is no session.

import { describe, expect, it } from "vitest";
import { outputSchema } from "../operation.ts";
import { IDLE_TIMEOUTS } from "./companies.ts";
import { Session, getSession, selectCompany } from "./session.ts";

const USER = { id: "018f3f5e-7a10-7c3e-8b1a-2f6d4c9e0a11", name: "Alva Berg", email: "alva.berg@example.com", number: 1, language: "sv" };

describe("Session.idleTimeout", () => {
  it.each(IDLE_TIMEOUTS)("takes %i minutes", (idleTimeout) => {
    expect(Session.parse({ user: USER, method: "password-email", idleTimeout })).toEqual({ user: USER, method: "password-email", idleTimeout });
  });

  it.each([0, 14, 45, 121, 481, 15.5, "15", null])("refuses %j, which is none of the five", (idleTimeout) => {
    const parsed = Session.safeParse({ user: USER, method: "password-email", idleTimeout });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["idleTimeout"]]);
  });

  it("is required, in a company and in none", () => {
    const parsed = Session.safeParse({ user: USER, method: "password-email" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["idleTimeout"]]);
  });

  it("is in the answers of getSession and selectCompany, which are the session", () => {
    expect(outputSchema(getSession)).toBe(Session);
    expect(outputSchema(selectCompany)).toBe(Session);
  });
});
