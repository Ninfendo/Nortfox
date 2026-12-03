// SPDX-License-Identifier: AGPL-3.0-only

// deleteMe, under Data och integritet (issue 12, The login identity 13;
// plan 2.22): the person deletes their NortFox ID, in a browser session,
// with the confirmation, which the body's schema requires as true, and a
// verification: the person's password, or, in a session from a BankID
// login, a BankID order started for the deletion, whose text in the BankID
// app says so. Its check (api/operation.ts, PersonOptions) does the work in
// the companies first, each in transactions of its own, before the call's
// transaction:
//
// 1. The verification, counted as every verification is (verification.ts):
//    the password, or the order, which must be the person's, complete for
//    the deletion, unused and live. Then one write as the person holds the
//    identity, and reads that the call's session lives and, for a password,
//    that the password is the person's still (holdVerified): a deletion whose
//    session the person's own changePassword or resetPassword ended while the
//    verification was checked gets 401, and changes nothing.
// 2. Every company first, before any change: a read as the person lists
//    their live memberships, active and inactive, from the one membership
//    function (liveForDeletion, modules/memberships/resolve.ts). For each
//    where the person is an active system administrator, a read in that
//    company, entered from the membership, looks for another one. The last
//    one gets 422 last-system-administrator, and nothing changes.
// 3. Each company in turn, by its name: the company's turn of its
//    administrators in this process (api/turns.ts), and then one write as
//    the person in that company, entered from the live membership that the
//    function gives in it, which holds the identity and leaves the company
//    only while the password is still the person's (holdPassword), or the
//    order still counts for the deletion (orderStillCounts; a leave ends the
//    sessions that chose its company, the call's own among them, so it reads
//    no session), and then leaves it (leaveForDeletion,
//    modules/memberships/members.ts): the membership is left, its sessions
//    end, its work contacts are erased, and the person's API tokens and
//    consents there are revoked, which the database writes in that company's
//    behandlingshistorik. A company where the person is a member no more,
//    such as after a removal that committed since the list, is passed by. A
//    race that got past step 2, such as the other system administrator
//    leaving at the same time, is refused there with the same code: by the
//    server's check after the company's turn, or by the database at the
//    commit. The person has then left the companies before it, and the
//    identity stays, so a retry finishes once the company has another system
//    administrator.
//
// Then the call's transaction holds the identity's row, FOR UPDATE, as the
// deletion's update does, goes on only while the password is still the
// person's, or uses the order once, which a call at the same time may have
// used, and deletes the identity, with one update of the person's own
// row: the status deleted, and no e-mail, personnummer or
// mobile number. The database refuses it with identity-has-memberships when
// a membership came since step 3, such as an invitation that the person
// accepted at the same time. Its trigger erases the rest of the login and
// profile data, the work contacts of every membership of the identity, and,
// at the commit, what the transaction wrote after the update: the call's own
// idempotency key (db/README.md, Deleting an identity). Every credential of
// the identity is refused from then on. A deletion that finds the identity
// deleted already, by a call at the same time, gets 401 as a call whose
// session has ended.

import { deleteMe } from "@nortfox/contract";
import { actorOf, type RequestContext } from "../../api/context.ts";
import { credentialEnded, handlePerson, ok, type Answer, type CheckCall, type InputOf } from "../../api/operation.ts";
import { commit, rollBack, type Ending, type PersonQueryable, type PersonSettings } from "../../db/database.ts";
import { ADMINISTRATORS_TURN, lastAdministrator, leaveForDeletion, otherAdministratorNow } from "../memberships/members.ts";
import { liveForDeletion, type LiveMembership } from "../memberships/resolve.ts";
import { checkVerification, holdIdentity, holdPassword, holdVerified, orderStillCounts, passwordOf, passwordUnchanged, useVerification, type Verified } from "./verification.ts";

/** The deletion's transactions: the person as the actor, in no company at first. */
function personOf(context: RequestContext): PersonSettings {
  return { ...actorOf(context), channel: context.channel };
}

/**
 * Runs `work` in a transaction of the person's that entered the company
 * `companyId` with the person's live membership there, which the one
 * membership function gives in it; or gives `none` when the person is a
 * live member there no more.
 */
function inLiveMembership<T>(
  call: CheckCall,
  mode: "read" | "write",
  companyId: string,
  none: T,
  work: (tx: PersonQueryable, live: LiveMembership) => Promise<Ending<T>>,
): Promise<T> {
  return call.database.person(mode, personOf(call.context), async (tx) => {
    const [live] = await liveForDeletion(tx, companyId);
    if (live === undefined) {
      return commit(none);
    }
    await tx.enter(live);
    return work(tx, live);
  });
}

/** The refusal of the deletion when the person is the last active system administrator of one of `companies`, before any change. */
async function lastAdministratorOfAny(call: CheckCall, companies: readonly LiveMembership[]): Promise<Answer<never> | undefined> {
  for (const company of companies.filter((live) => live.status === "active" && live.adminLevel !== null)) {
    const alone = await inLiveMembership(call, "read", company.companyId, false, async (tx, live) => commit(!(await otherAdministratorNow(tx, live.membershipId))));
    if (alone) {
      return lastAdministrator(company);
    }
  }
  return undefined;
}

/**
 * Whether a leave may go on, read once its transaction holds the person's
 * identity: the password the check verified is still the person's
 * (holdPassword), or the BankID order still counts for the deletion
 * (orderStillCounts). It gives the refusal, or undefined.
 */
function stillVerifiedFor(call: CheckCall, verified: Verified): (tx: PersonQueryable) => Promise<Answer<never> | undefined> {
  if (verified.kind === "password") {
    return (tx) => holdPassword(tx, call.context, verified.password);
  }
  return async (tx) => (await holdIdentity(tx, call.context)) ?? orderStillCounts(tx, verified.order, call.now());
}

/**
 * Leaves each of `companies`, one write in each, in the company's turn: the
 * refusal of the first leave that is refused. Each write holds the person's
 * identity first, and leaves only while the verification still holds
 * (stillVerifiedFor).
 */
async function leaveEach(call: CheckCall, companies: readonly LiveMembership[], verified: Verified): Promise<Answer<never> | undefined> {
  const stillVerified = stillVerifiedFor(call, verified);
  for (const company of companies) {
    const release = await call.turns.take(company.companyId, ADMINISTRATORS_TURN.shared);
    try {
      const refusal = await inLiveMembership<Answer<never> | undefined>(call, "write", company.companyId, undefined, async (tx, live) => {
        const refused = (await stillVerified(tx)) ?? (await leaveForDeletion(tx, live));
        return refused === undefined ? commit(undefined) : rollBack(refused);
      });
      if (refusal !== undefined) {
        return refusal;
      }
    } finally {
      release();
    }
  }
  return undefined;
}

/** The session and a password, read while a transaction of the person's holds the identity (holdVerified): the refusal, or undefined. */
function stillVerifiedNow(call: CheckCall, verified: Verified): Promise<Answer<never> | undefined> {
  return call.database.person("write", personOf(call.context), async (tx) => {
    const refusal = await holdVerified(tx, call.context, passwordOf(verified));
    return refusal === undefined ? commit(undefined) : rollBack(refusal);
  });
}

/** The check of a deletion: the verification, then every company, then the leaves. It gives the verification it checked. */
async function checked(call: CheckCall, body: InputOf<typeof deleteMe>["body"]): Promise<Answer<Verified>> {
  const verified = await checkVerification(call, "deleteMe", body, body.verification);
  if (!verified.ok) {
    return verified;
  }
  const ended = await stillVerifiedNow(call, verified.output);
  if (ended !== undefined) {
    return ended;
  }
  const companies = await call.database.person("read", personOf(call.context), async (tx) => commit(await liveForDeletion(tx)));
  return (await lastAdministratorOfAny(call, companies)) ?? (await leaveEach(call, companies, verified.output)) ?? verified;
}

export const deleteMeHandler = handlePerson<typeof deleteMe, Verified>(
  deleteMe,
  async ({ context, tx, now, checked: verified }) => {
    // The deletion's own lock on the row first, then the password read after it, or the order used. The leaves may have ended the call's session.
    const held = await tx.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active' FOR UPDATE", [context.personId]);
    if (held.rows.length === 0) {
      return credentialEnded();
    }
    const refusal = verified.kind === "password" ? await passwordUnchanged(tx, verified.password) : await useVerification(tx, verified, now());
    if (refusal !== undefined) {
      return refusal;
    }
    await tx.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE id = $1", [context.personId]);
    return ok({});
  },
  { check: (call, { body }) => checked(call, body) },
);
