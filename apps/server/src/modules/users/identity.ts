// SPDX-License-Identifier: AGPL-3.0-only

// The signed-in person's own identity (access.identities), read in the
// person's transaction: the person policy shows the app that one row. The
// resolver gives a principal only for an active identity, so a person
// without their row is a fault of the server.

import type { Profile, User } from "@nortfox/contract";
import type { Queryable } from "../../db/database.ts";

interface IdentityRow {
  readonly id: string;
  readonly number: number;
  readonly name: string;
  /** With last_name, or both null: a name from before the two has no parts. */
  readonly first_name: string | null;
  readonly last_name: string | null;
  readonly email: string;
  readonly language: User["language"];
  readonly personal_identity_number: string | null;
  readonly mobile: string | null;
  readonly two_step: Profile["twoStep"];
}

/** The person's own part of getMe: the identity, all of it that the person may read. */
export type MyIdentity = Pick<Profile, "user" | "personalIdentityNumber" | "mobile" | "twoStep">;

/** A person's whole name, which NortFox makes of the two: the first name, a space and the last name, as the database holds it equal to (identities_name_of_both). */
export function wholeName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`;
}

/** The two names as an answer gives them beside the whole name: both, or neither when NortFox knows only the whole name. */
export function bothNames(firstName: string | null, lastName: string | null): { readonly firstName?: string; readonly lastName?: string } {
  return firstName === null || lastName === null ? {} : { firstName, lastName };
}

/** The signed-in person's identity, all of it that the person may read. */
export async function readMe(tx: Queryable, personId: string): Promise<MyIdentity> {
  const found = await tx.query<IdentityRow>(
    "SELECT id, number, name, first_name, last_name, email, language, personal_identity_number, mobile, two_step FROM access.identities WHERE id = $1",
    [personId],
  );
  const [row] = found.rows;
  if (row === undefined) {
    throw new Error("The signed-in person's identity is not in access.identities.");
  }
  return {
    user: { id: row.id, name: row.name, ...bothNames(row.first_name, row.last_name), email: row.email, number: row.number, language: row.language },
    ...(row.personal_identity_number === null ? {} : { personalIdentityNumber: row.personal_identity_number }),
    ...(row.mobile === null ? {} : { mobile: row.mobile }),
    twoStep: row.two_step,
  };
}
