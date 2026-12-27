// SPDX-License-Identifier: AGPL-3.0-only

// Which programs the actor reaches in the user administration (issue 12,
// "Roles, admin levels, programs and permissions" 2 and 3): a system
// administrator every program; a program administrator only the programs
// they administer, which they alone see and grant. The request holds both
// as its credential took them: a session when it chose the company, so a
// change reaches the session when it chooses the company again (R11).
// users:admin is the permission that only a system administrator holds.
// A service account administers no program and reaches none of these
// operations: no scope of a compatible client is for them.

import type { CompanyAccess, ServiceAccess } from "../../api/context.ts";
import type { Reach } from "../memberships/members.ts";

/** The programs that the person of `access` reaches. A service account here is a fault of the server. */
export function reachOf(access: CompanyAccess | ServiceAccess): Reach {
  if ("serviceAccountId" in access) {
    throw new Error("A service account is nobody's person, and this needs a person.");
  }
  if (access.permissions.includes("users:admin")) {
    return { all: true };
  }
  return { all: false, programs: access.programsAdministered };
}
