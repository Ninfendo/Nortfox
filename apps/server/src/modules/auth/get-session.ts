// SPDX-License-Identifier: AGPL-3.0-only

import { getSession } from "@nortfox/contract";
import { sessionOf } from "../../api/context.ts";
import { handlePerson, ok } from "../../api/operation.ts";
import { readCompany } from "../companies/get-company.ts";
import { readMe } from "../users/identity.ts";

/**
 * Serves getSession: the person the browser's session signed in, how it
 * signed in, as access.sessions keeps it, and the company it works in once one
 * is chosen. The screens offer a BankID verification only to a session whose
 * method is bankid.
 */
export const getSessionHandler = handlePerson(getSession, async ({ context, tx, company }) => {
  const { user } = await readMe(tx, context.personId);
  const { method } = sessionOf(getSession.operationId, context.credential);
  return ok(company.kind === "current" ? { user, company: await readCompany(tx), method } : { user, method });
});
