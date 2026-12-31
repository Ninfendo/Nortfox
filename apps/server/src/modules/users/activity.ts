// SPDX-License-Identifier: AGPL-3.0-only

// listMyActivity, Kontoaktivitet (issue 12, The login identity 11): the
// signed-in person's own events across companies, the newest first
// (modules/auth/account-events.ts names each kind). It has two lists (issue
// 247, points 24 to 27): the full one gives the 100 latest of every kind,
// and the short one the 100 latest of those that the page lists. The
// database's access.is_listed_event says which those are, for the purge too,
// so an event that the page lists is never deleted before 100 later ones.
// It reads in the person's transaction in no company, where the person
// policy of access.account_events shows the app only the person's own rows.
// It tells of the person's other companies, so it needs a browser session, as
// its session-only mark says: a token is refused it before it runs.

import { ACCOUNT_ACTIVITY_LENGTH, listMyActivity, type AccountEventDetails, type AccountEventKind, type ActivityList } from "@nortfox/contract";
import { handlePerson, ok } from "../../api/operation.ts";

/** Each list's events of one person, the newest first. */
const EVENTS: Readonly<Record<ActivityList, string>> = {
  full: "SELECT kind, at, details FROM access.account_events WHERE identity_id = $1 ORDER BY at DESC, id DESC LIMIT $2",
  short: "SELECT kind, at, details FROM access.account_events WHERE identity_id = $1 AND access.is_listed_event(kind, details) ORDER BY at DESC, id DESC LIMIT $2",
};

/** An event as the app reads it. The runner checks its details against the operation's schema. */
interface EventRow {
  readonly kind: AccountEventKind;
  readonly at: Date;
  readonly details: AccountEventDetails;
}

export const listMyActivityHandler = handlePerson(listMyActivity, async ({ context, tx }, { query }) => {
  const found = await tx.query<EventRow>(EVENTS[query.list ?? "full"], [context.personId, ACCOUNT_ACTIVITY_LENGTH]);
  return ok({ events: found.rows.map((row) => ({ kind: row.kind, at: row.at.toISOString(), details: row.details })) });
});
