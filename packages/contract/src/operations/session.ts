// SPDX-License-Identifier: AGPL-3.0-only

import { z } from "zod";
import { defineOperation } from "../operation.ts";
import { Company, IdleTimeout } from "./companies.ts";
import { User } from "./me.ts";

/**
 * How a browser's session signed in: with the password and the e-mail
 * address or the personnummer, with BankID, or with an OIDC provider's
 * account. A recovery code gives no session, so no method names it.
 */
export const SIGN_IN_METHODS = ["password-email", "password-personnummer", "bankid", "oidc"] as const;

export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

export const Session = z
  .strictObject({
    user: User,
    // The company the session works in: absent until one is chosen.
    company: Company.optional(),
    method: z.enum(SIGN_IN_METHODS).meta({
      description:
        "How the session signed in: password-email or password-personnummer, with the password and its second step; bankid, with BankID; or oidc, with an OIDC provider's account. " +
        "Only a session whose method is bankid may give a BankID verification.",
    }),
    // As the server counts it, so a client can warn the person before the session ends (slice 2d, U1).
    idleTimeout: IdleTimeout.meta({
      description:
        "The idle time in force for the session, in whole minutes: the session ends after so long without a request. " +
        "It is the membership's Utloggning efter inaktivitet while the session works in a company, and 120 while it works in none; a session from a BankID login has at most 120.",
    }),
  })
  .meta({ id: "Session", description: "The browser's session: the person it signed in, how, the company it works in once one is chosen, and its idle time." });

export type Session = z.infer<typeof Session>;

/** The browser's session: who it signed in, and its company. It serves the browser, so its MCP tool refuses every call. */
export const getSession = defineOperation({
  id: "getSession",
  method: "get",
  path: "/v1/session",
  tags: ["session"],
  summary: "Read the session",
  description: "Gives the browser's session: the person it signed in, its sign-in method, the company it works in once one is chosen, and the idle time in force for it.",
  output: Session,
  permission: "signed-in",
  session: "flow",
  company: "current",
  tool: "Reads the browser's session. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: false,
});

/** Byt företag: the session works in another company, without a new sign-in. */
export const selectCompany = defineOperation({
  id: "selectCompany",
  method: "post",
  path: "/v1/session/company",
  tags: ["session"],
  summary: "Choose the company",
  description:
    "Makes the browser's session work in the company that companyId names, where the person must be an active member, without a new sign-in. " +
    "Any other company, also one that does not exist, gets the same refusal. The session takes the person's permissions there as they are now, " +
    "and the company's behandlingshistorik gets the sign-in.",
  body: z.strictObject({ companyId: z.uuid().meta({ description: "The id of the company to work in." }) }),
  output: Session,
  permission: "signed-in",
  session: "flow",
  company: { input: "companyId" },
  tool: "Chooses the browser session's company. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});
