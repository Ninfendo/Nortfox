// SPDX-License-Identifier: AGPL-3.0-only

// listMyActivity, Kontoaktivitet (issue 12, The login identity 11): the
// signed-in person's own events across companies, the 100 latest, the
// newest first (modules/auth/account-events.ts names each kind). It reads in
// the person's transaction in no company, where the person policy of
// access.account_events shows the app only the person's own rows. It tells
// of the person's other companies, so it needs a browser session, as its
// session-only mark says: a token is refused it before it runs.

import { ACCOUNT_ACTIVITY_LENGTH, listMyActivity, type AccountEventDetails, type AccountEventKind } from "@nortfox/contract";
import { handlePerson, ok } from "../../api/operation.ts";

/** An event as the app reads it. The runner checks its details against the operation's schema. */
interface EventRow {
  readonly kind: AccountEventKind;
  readonly at: Date;
  readonly details: AccountEventDetails;
}

export const listMyActivityHandler = handlePerson(listMyActivity, async ({ context, tx }) => {
  const found = await tx.query<EventRow>("SELECT kind, at, details FROM access.account_events WHERE identity_id = $1 ORDER BY at DESC, id DESC LIMIT $2", [
    context.personId,
    ACCOUNT_ACTIVITY_LENGTH,
  ]);
  return ok({ events: found.rows.map((row) => ({ kind: row.kind, at: row.at.toISOString(), details: row.details })) });
});
