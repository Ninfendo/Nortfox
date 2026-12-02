// SPDX-License-Identifier: AGPL-3.0-only

// updateMyMembership: Användaruppgifter, the person's own work e-mail
// address and phone number in a company, and "Utloggning efter
// inaktivitet" (issue 12, "Users in a company" 8 and 9). The runner has
// asked the one membership function for the company that the path names,
// and entered it: a company where the person is no active member is refused
// before this runs. A membership that stops being active while the call
// waits for its row gets the same refusal, and so does one that another
// person holds by then, after a disconnect. The contract takes only the five
// idle times of the established screen, and the database holds the same.
// The answer holds the work contacts, which are personal data, so its
// idempotency key is kept outside every company table.
//
// A lower idle time holds at once for each session that works with the
// membership: the database lowers their idle times in the same transaction,
// so a session that went past it does not come back when the idle time is
// raised later. A higher one holds for a session once it is seen under it.
// The request's own session is seen again under the new idle time, when it
// still works with this membership at the write: the database checks that,
// so a session that chose another company meanwhile keeps that company's
// idle time. Its last sight moves to the later of this request's time and
// the one another request of the session noted meanwhile, so that note does
// not keep the old idle time (seeOwnSession).

import { updateMyMembership } from "@nortfox/contract";
import { companyNotAvailable, handlePerson, inputMembership, ok } from "../../api/operation.ts";
import { seeOwnSession } from "../../auth/resolver.ts";
import { changeOwnMembership } from "./membership.ts";

export const updateMyMembershipHandler = handlePerson(updateMyMembership, async ({ context, tx, company, now }, { body }) => {
  const membership = inputMembership(company);
  const at = now();
  const changed = await changeOwnMembership(tx, membership.membershipId, membership.personId, body, at);
  if (changed === undefined) {
    return companyNotAvailable(updateMyMembership);
  }
  // A token has no session to note: only a browser session keeps an idle time.
  if (body.idleTimeout !== undefined && context.credential.kind === "session") {
    await seeOwnSession(tx, context.credential, at, changed.idleTimeout, membership.membershipId);
  }
  return ok(changed);
});
