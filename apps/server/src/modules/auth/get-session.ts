// SPDX-License-Identifier: AGPL-3.0-only

import { getSession } from "@nortfox/contract";
import { sessionOf } from "../../api/context.ts";
import { handlePerson, ok } from "../../api/operation.ts";
import { readCompany } from "../companies/get-company.ts";
import { readMe } from "../users/identity.ts";

/**
 * Serves getSession: the person the browser's session signed in, how it
 * signed in, as access.sessions keeps it, the company it works in once one
 * is chosen, and the idle time that the server counts for it. The screens
 * offer a BankID verification only to a session whose method is bankid, and
 * warn the person before the idle time ends the session.
 */
export const getSessionHandler = handlePerson(getSession, async ({ context, tx, company }) => {
  const { user } = await readMe(tx, context.personId);
  const { method, idleTimeout } = sessionOf(getSession.operationId, context.credential);
  return ok(company.kind === "current" ? { user, company: await readCompany(tx), method, idleTimeout } : { user, method, idleTimeout });
});
