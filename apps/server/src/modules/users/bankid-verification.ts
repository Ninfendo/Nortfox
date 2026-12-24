// SPDX-License-Identifier: AGPL-3.0-only

// The BankID verification of a change of login data (issue 12, The login
// identity 9; plan 2.16 and 2.18; the owner's choices D, F and Q of
// 2026-12-01): startBankIdVerification, collectBankIdVerification and, from
// slice 2f, cancelBankIdVerification. Each needs a browser session, as every
// operation of the person's login data does, and refuses with 422
// bankid-not-configured on an install with no BankID provider, before
// anything is written. The provider is asked in the check, before the call's
// transaction, so no connection waits for it.
//
// - startBankIdVerification takes the change's operation and the body the
//   change will send, without its verification, and the kind of the order.
//   Only a session from a BankID login starts one: any other gets 422
//   bankid-login-required. The change must fit its operation's body (400 at
//   /change otherwise), and be one that BankID may approve
//   (BANKID_VERIFIABLE): another gets 422 password-verification-required.
//   The order is started for the identity's personnummer, from the address
//   of the person's request (a request with none is refused before the
//   provider, with 500 and a report), with the change's text for the BankID
//   app in the person's language (auth/bankid/texts.ts). An order for this device
//   gets a new nonce and the return URL, the install's origin, the body's
//   return path or /me, and #nonce=, as a sign-in's does (bankid/orders.ts):
//   a return URL over BankID's 512 characters gets 400 at /returnPath, and
//   no provider is asked. An identity without a personnummer gets
//   bankid-login-required too, and no provider is asked. The check takes the
//   time right after the provider answered, from which the QR data's seconds
//   count, and which counts as the order's first ask. The call's
//   transaction keeps the order with its kind, the operation and the SHA-256
//   of the change's canonical JSON (changeHashOf), so it approves exactly
//   that change, bound to the session that started it by the hash of the
//   session's token, so no other session finds, collects or uses it; for
//   this device with its nonce's hash and its start address, sealed. A
//   deletion of the identity at the same time gets 401. The answer gives the
//   order's id once, and by its kind the QR data or the auto-start token: the
//   write's key keeps the answer without them, and a repeat gets 409
//   answer-shown-once.
// - A start first cancels the session's own pending and held orders, at
//   NortFox and then at BankID, in its check (auth/bankid-cancel.ts).
// - collectBankIdVerification reads the person's live order, in the session
//   that started it: one that is unknown, used, past its 10 minutes, another
//   person's or another session's gets 422 verification-failed at /orderId.
//   A nonce in the body that is not the order's fails the order, with the
//   same 422. A pending order asks the provider once the pace lets it: two
//   seconds after the order last asked, the check claims the right to ask in
//   a transaction of its own (access.claim_bankid_collect), so of two at
//   once one asks; the claim holds the order for its whole ask and the write
//   of its answer, and the ask starts within a second of the claim's time or
//   not at all, as a sign-in's does (the lease, 0020). A claim that takes
//   over a lease whose write still waits tells so (0022). A collect that does
//   not ask answers pending, with the hint code that the order kept, and for
//   another device the QR data of its own second. Pending gives BankID's hint
//   code, which the order keeps, and for another device fresh QR data; failed
//   fails the order, which keeps BankID's failed code for every later collect. A code that the
//   order cannot keep is left out and reported, and when NortFox failed the
//   order while this collect asked, the collect answers the order as it is
//   for BankID's pending, failed and maintenance answers.
//   The provider's error answers by the table of auth/bankid/errors.ts, as a
//   sign-in's does: 502 bankid-failed after BankID's cancel, pending while
//   BankID is down for maintenance and 502 at the third time in a row, and
//   500 for an error of NortFox's own, which marks the order, so each later
//   collect answers 500 again. On an order that NortFox failed meanwhile,
//   BankID's failure still answers 502, with no cancel, and an error of
//   NortFox's own 500, with no mark. But BankID's invalidParameters at a
//   collect that took the order over fails nothing, as at a sign-in: it is
//   reported, and the collect answers the order as it is now, pending until
//   the earlier collect's write or the order's end. Complete: an order for
//   this device first checks the device's address, as a sign-in's does, and
//   fails with the same 422 when
//   BankID saw the device at another address than its public start address
//   of the same family. Then the order completes only when the personnummer
//   that signed is the person's own, and fails otherwise, with no hint code;
//   one for this device is held, signed, until its nonce comes, and answers
//   pending with no hint code until then, asking the provider nothing more.
//   With its nonce, in the same collect or a later one, it completes, once
//   (access.use_signed_bankid_verification). A failed or complete order asks
//   the provider nothing more, and a collect of a failed one answers failed
//   with the code it kept: BankID's failed code, or none when NortFox failed
//   the order. Of two collects at once of a pending order, only the one that
//   asks answers what the order became, and the other answers pending from
//   the order as it is (the pace, above). Of two collects at once that bring
//   the nonce of a held order, one completes it, and both answer complete.
//
// - cancelBankIdVerification is the person's Avbryt: in the session that
//   started the order, a pending order fails here and then at BankID, and a
//   held one here alone, keeping no personnummer; a failed or complete one
//   stays as it is. It answers 204, and an order that is not the person's
//   live one in this session 422 verification-failed at /orderId. The
//   collect and the cancel take no idempotency key (the keyless mark).
//
// The runner rolls the call's transaction back on every refusal and every
// throw (api/operation.ts), so each write before a refusal or a 500 of the
// collect runs in the check's own transaction, and commits: the claim of the
// right to ask, beside the provider's call; the failure of an order on a
// wrong nonce or another device address; the count of BankID's maintenance
// answers; the failure and BankID's cancel before a 502; and the own-error
// mark before a 500. The start's provider error is answered in its check
// (startAnswers), where the provider is asked.

import {
  VERIFIED_CHANGE_BODIES,
  cancelBankIdVerification,
  collectBankIdVerification,
  fieldIssues,
  startBankIdVerification,
  type BankIdOrder,
  type BankIdVerificationStatus,
  type FieldIssue,
  type VerifiedChange,
} from "@nortfox/contract";
import type { BankIdCollected, BankIdProvider, BankIdStarted } from "../auth/bankid/provider.ts";
import { sessionOf, type Credential } from "../../api/context.ts";
import { bankIdFailed, credentialEnded, handlePerson, invalidInput, ok, refused, type Answer, type CheckCall, type InputOf, type RuleRefusal } from "../../api/operation.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { commit, type Queryable } from "../../db/database.ts";
import { asPerson } from "../auth/account-events.ts";
import {
  BANKID_NOT_CONFIGURED,
  BANKID_ORDER_MS,
  DEFAULT_RETURN_PATHS,
  askStartsInTime,
  devicePasses,
  keptHintCode,
  leaseEnd,
  nonceMatches,
  orderAnswer,
  pendingAnswer,
  sealQrSecret,
  sealStartAddress,
  startAddress,
  thisDeviceStart,
  type AddressSource,
  type Ask,
  type QrSource,
} from "../auth/bankid/orders.ts";
import { MAINTENANCE_LIMIT, cancelAtBankId, collectErrorAnswerOf, ownErrorAgain, reportLater, startAnswers, type AskClaim } from "../auth/bankid/errors.ts";
import { verificationText } from "../auth/bankid/texts.ts";
import { cancelEachAtBankId, cancelOrder, cancelOwnOrders } from "../auth/bankid-cancel.ts";
import { fromBankIdLogin } from "../auth/sign-in.ts";
import { readMe } from "./identity.ts";
import { BANKID_LOGIN_REQUIRED, bankIdRefused, changeHashOf, passwordVerificationRequired } from "./verification.ts";
import { message } from "@nortfox/i18n";

/** The binding of a verification order: the hash of the token of the session that starts it, which alone finds, collects and uses it. */
function sessionBinding(operationId: string, credential: Credential): Buffer {
  return sessionOf(operationId, credential).tokenHash;
}

/** Fails the session's own pending and held verification orders, in the check's own transaction, and asks BankID's cancel for each pending one. */
async function cancelOwnInCheck(call: CheckCall, provider: BankIdProvider): Promise<void> {
  const binding = sessionBinding(startBankIdVerification.operationId, call.context.credential);
  const own = await call.database.person("write", asPerson(call.context.personId, call.context.channel), async (tx) =>
    commit(await cancelOwnOrders(tx, "verification", binding, call.now())),
  );
  await cancelEachAtBankId(provider, own, call.later);
}

/** What the start's check gave: the provider's order and the time right after it answered, the change's hash, and for an order for this device the nonce's hash and the start address. */
interface Started {
  readonly started: BankIdStarted;
  /** When the provider answered the start: the QR data's seconds count from it, and it is the order's first ask. */
  readonly at: Date;
  readonly changeHash: Buffer;
  readonly thisDevice: { readonly nonceHash: Buffer; readonly startAddress: string } | undefined;
}

/**
 * The change as the body of its operation parses it, without its
 * verification, or the problems of each field, under /change. A field that
 * the operation does not take is one.
 */
function parsedChange(operation: VerifiedChange, change: unknown): { readonly ok: true; readonly change: object } | { readonly ok: false; readonly problems: FieldIssue[] } {
  const parsed = VERIFIED_CHANGE_BODIES[operation].safeParse(change, { reportInput: true });
  if (parsed.success) {
    return { ok: true, change: parsed.data };
  }
  return { ok: false, problems: fieldIssues(parsed.error.issues).map((issue) => ({ ...issue, pointer: `/change${issue.pointer}` })) };
}

export const startBankIdVerificationHandler = handlePerson<typeof startBankIdVerification, Started>(
  startBankIdVerification,
  async ({ tx, services, checked, context }, { body }) => {
    const orderId = newToken("bankidOrder");
    const { started, at, changeHash, thisDevice } = checked;
    // An order for this device keeps its nonce's hash and its start address, sealed; one for another device neither.
    const made = await tx.query<{ id: string | null }>("SELECT access.open_bankid_verification($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) AS id", [
      tokenHash(orderId),
      sessionBinding(startBankIdVerification.operationId, context.credential),
      body.kind,
      thisDevice?.nonceHash ?? null,
      thisDevice === undefined ? null : sealStartAddress(services.installKey, started.orderRef, thisDevice.startAddress),
      body.operation,
      changeHash,
      started.orderRef,
      started.qrStartToken,
      sealQrSecret(services.installKey, started),
      at,
      new Date(at.getTime() + BANKID_ORDER_MS),
    ]);
    // A SELECT of one function call gives one row: the order's id, or NULL for an identity that is active no more.
    if ((made.rows as [{ readonly id: string | null }])[0].id === null) {
      return credentialEnded();
    }
    return ok<BankIdOrder>(orderAnswer(orderId, body.kind, started));
  },
  {
    check: startAnswers(async (call: CheckCall, { body }: InputOf<typeof startBankIdVerification>): Promise<Answer<Started>> => {
      const provider = call.services.bankId;
      if (provider === undefined) {
        return refused(BANKID_NOT_CONFIGURED);
      }
      if (!fromBankIdLogin(call.context.credential)) {
        return refused(BANKID_LOGIN_REQUIRED);
      }
      const parsed = parsedChange(body.operation, body.change);
      if (!parsed.ok) {
        return invalidInput(parsed.problems);
      }
      const refusedAt = bankIdRefused(body.operation, parsed.change);
      if (refusedAt !== undefined) {
        return refused(passwordVerificationRequired(refusedAt));
      }
      const { personalIdentityNumber, user } = await call.database.person("read", asPerson(call.context.personId, call.context.channel), async (tx) =>
        commit(await readMe(tx, call.context.personId)),
      );
      if (personalIdentityNumber === undefined) {
        return refused(BANKID_LOGIN_REQUIRED);
      }
      const endUserIp = startAddress(call.request.ipAddress);
      const thisDevice = thisDeviceStart(call.services.publicOrigin, body.kind, body.returnPath ?? DEFAULT_RETURN_PATHS.verification);
      if (thisDevice !== undefined && "problems" in thisDevice) {
        return invalidInput(thisDevice.problems);
      }
      // A new start first cancels the session's own pending and held orders, here and then at BankID (plan 2.11, step 5).
      await cancelOwnInCheck(call, provider);
      const started = await provider.start({
        endUserIp,
        kind: body.kind,
        ...(thisDevice === undefined ? {} : { returnUrl: thisDevice.returnUrl }),
        personalIdentityNumber,
        userVisibleData: verificationText(body.operation, parsed.change, user.language),
      });
      // The QR data's seconds count from right after the provider's answer (issue section 4).
      const at = call.now();
      return ok({
        started,
        at,
        changeHash: changeHashOf(parsed.change),
        thisDevice: thisDevice === undefined ? undefined : { nonceHash: tokenHash(thisDevice.nonce), startAddress: endUserIp },
      });
    }),
  },
);

/** The one answer of a collect of an order that is not the person's live one, and of a wrong nonce and another device address, which fail it. */
const ORDER_UNKNOWN: RuleRefusal = {
  code: "verification-failed",
  detail: message("problem.verification-failed.bankid-order"),
  pointer: "/orderId",
};

/** A live verification order of the person's, as access.bankid_verification_order gives it. */
type VerificationOrder = QrSource &
  AddressSource & {
    readonly order_id: string;
    readonly status: "pending" | "signed" | "failed" | "complete";
    readonly nonce_hash: Buffer | null;
    /** BankID's last pending hint code, or its failed one; none for an order that NortFox failed. */
    readonly hint_code: string | null;
    /** Whether NortFox failed the order on an error of its own: each later collect answers 500 again. */
    readonly failed_on_own_error: boolean;
  };

/** The person's live verification order by its id, bound to the session whose token's hash is `binding`, or undefined. */
async function verificationOrder(tx: Queryable, orderId: string, binding: Buffer, at: Date): Promise<VerificationOrder | undefined> {
  const found = await tx.query<VerificationOrder>(
    `SELECT order_id, status, order_ref, qr_start_token, qr_start_secret, started_at, kind, nonce_hash, start_address, hint_code, failed_on_own_error
     FROM access.bankid_verification_order($1, $2, $3)`,
    [tokenHash(orderId), binding, at],
  );
  return found.rows[0];
}

/**
 * Fails the person's pending or signed order in the check's own transaction,
 * which commits before the refusal or the throw that follows, and gives
 * whether it failed it: a fail of NortFox's own, with no hint code, and with
 * `ownError` marked as failed on an error of NortFox's own.
 */
async function failInCheck(call: CheckCall, order: VerificationOrder, at: Date, ownError = false): Promise<boolean> {
  return call.database.person("write", asPerson(call.context.personId, call.context.channel), async (tx) => {
    const failed = await tx.query<{ failed: boolean }>("SELECT access.fail_bankid_order($1, NULL, $2, $3) AS failed", [order.order_id, ownError, at]);
    // A SELECT of one function call gives one row.
    return commit((failed.rows as [{ readonly failed: boolean }])[0].failed);
  });
}

/**
 * Claims the right to ask the provider about the person's pending order, in
 * the check's own transaction: two seconds after the order last asked (plan
 * F23), for a lease that holds it until `lease` (0020). Null for no claim; a
 * claim tells whether it took over a lease that no note ended (0022).
 */
async function claimInCheck(call: CheckCall, order: VerificationOrder, at: Date, lease: Date): Promise<AskClaim | null> {
  return call.database.person("write", asPerson(call.context.personId, call.context.channel), async (tx) => {
    const claimed = await tx.query<{ claim: AskClaim | null }>("SELECT access.claim_bankid_collect($1, $2, $3) AS claim", [order.order_id, at, lease]);
    // A SELECT of one function call gives one row.
    return commit((claimed.rows as [{ readonly claim: AskClaim | null }])[0].claim);
  });
}

/** Notes BankID's maintenance answer on the person's order in the check's own transaction, which commits: the count in a row after, or null for an order that is pending no more. */
async function maintenanceInCheck(call: CheckCall, order: VerificationOrder, lease: Date, at: Date): Promise<number | null> {
  return call.database.person("write", asPerson(call.context.personId, call.context.channel), async (tx) => {
    const noted = await tx.query<{ count: number | null }>("SELECT access.note_bankid_pending($1, NULL, true, $2, $3) AS count", [order.order_id, lease, at]);
    // A SELECT of one function call gives one row.
    return commit((noted.rows as [{ readonly count: number | null }])[0].count);
  });
}

/**
 * What the collect's check gave: an order that asks the provider nothing
 * more; a pending order that may not ask yet; an order that the run reads
 * again; or a pending order and the provider's answer.
 */
type Collected =
  | { readonly settled: VerificationOrder }
  | { readonly waiting: VerificationOrder }
  /**
   * The run reads the order as it is now: NortFox failed it while the check
   * asked the provider, or BankID may have given its end to the collect whose
   * lease this one took over, and that collect's write may have come since.
   */
  | { readonly asNow: true }
  | { readonly order: VerificationOrder; readonly collected: BankIdCollected; readonly lease: Date };

/** What a collect's run reads an order by: its id, the session's binding, the nonce that the body brought, and the time. */
interface CollectOf {
  readonly orderId: string;
  readonly binding: Buffer;
  readonly nonce: string | undefined;
  readonly at: Date;
}

/**
 * The answer of an order as it is, which asks the provider nothing: a failed
 * one with the code it kept, BankID's failed code or none; a complete one; a
 * held one pending until its nonce, and with it complete, once; none, or a
 * pending one, which a collect at the same time left so, gets 422.
 */
async function asItIs(tx: Queryable, order: VerificationOrder | undefined, collect: CollectOf): Promise<Answer<BankIdVerificationStatus>> {
  switch (order?.status) {
    case undefined:
    case "pending":
      return refused(ORDER_UNKNOWN);
    case "failed":
      if (order.failed_on_own_error) {
        throw ownErrorAgain();
      }
      return ok({ status: "failed", ...(order.hint_code === null ? {} : { hintCode: order.hint_code }) });
    case "complete":
      return ok({ status: "complete" });
    case "signed":
      return collect.nonce === undefined ? ok({ status: "pending" }) : useHeld(tx, order, collect.nonce, collect);
  }
}

/** A held order with its nonce: complete, once; when a collect at the same time used it first, as that one left it, or 422 for none. */
async function useHeld(tx: Queryable, order: VerificationOrder, nonce: string, collect: CollectOf): Promise<Answer<BankIdVerificationStatus>> {
  const used = await tx.query<{ used: boolean }>("SELECT access.use_signed_bankid_verification($1, $2, $3, $4) AS used", [
    order.order_id,
    collect.binding,
    tokenHash(nonce),
    collect.at,
  ]);
  // A SELECT of one function call gives one row.
  if ((used.rows as [{ readonly used: boolean }])[0].used) {
    return ok({ status: "complete" });
  }
  // As the order is now, with no nonce, so a held order is not used again here.
  return asItIs(tx, await verificationOrder(tx, collect.orderId, collect.binding, collect.at), { ...collect, nonce: undefined });
}

/** Fails the person's order on BankID's failure in the check's own transaction, asks BankID's cancel when this collect failed it, and answers 502 bankid-failed. */
async function failedAtBankId(call: CheckCall, provider: BankIdProvider, order: VerificationOrder, at: Date): Promise<Answer<never>> {
  if (await failInCheck(call, order, at)) {
    await cancelAtBankId(provider, order.order_ref, call.later);
  }
  return bankIdFailed();
}

/**
 * The check's answer of a collect whose ask of the provider failed with
 * `error`, by the table of auth/bankid/errors.ts. Every write before a
 * non-200 answer runs here, in the check's own transactions, which commit
 * before the answer, since the runner rolls back the call's transaction on
 * every refusal and throw. BankID's maintenance is counted: under the limit
 * the collect answers pending with the kept hint code, and the third in a
 * row fails the order as BankID's failure does, with BankID's cancel and 502.
 * An error of NortFox's own fails the order with the own-error mark, and is
 * thrown on, so the surface answers 500 and reports it once. An order that
 * NortFox failed meanwhile answers as it is on BankID's maintenance; BankID's
 * failure still answers 502, with no cancel, and an error of NortFox's own
 * 500, with no mark. When BankID may have given the order's end to the collect
 * whose lease this one took over, the error is reported and changes nothing,
 * and the run answers the order as it is now.
 */
async function collectFailed(
  call: CheckCall,
  provider: BankIdProvider,
  order: VerificationOrder,
  error: unknown,
  ask: Ask,
): Promise<Answer<Collected>> {
  const at = call.now();
  switch (collectErrorAnswerOf(error, ask.claim)) {
    case "answered-before":
      reportLater(call.later, error);
      return ok({ asNow: true });
    case "maintenance": {
      const counted = await maintenanceInCheck(call, order, ask.lease, at);
      if (counted === null) {
        return ok({ asNow: true });
      }
      if (counted < MAINTENANCE_LIMIT) {
        return ok({ waiting: order });
      }
      return failedAtBankId(call, provider, order, at);
    }
    case "bankid-failed":
      reportLater(call.later, error);
      return failedAtBankId(call, provider, order, at);
    case "already-in-progress":
    case "own-error":
      await failInCheck(call, order, at, true);
      throw error;
  }
}

export const collectBankIdVerificationHandler = handlePerson<typeof collectBankIdVerification, Collected>(
  collectBankIdVerification,
  async ({ tx, now, services, checked, context, later }, { params, body }): Promise<Answer<BankIdVerificationStatus>> => {
    const at = now();
    const binding = sessionBinding(collectBankIdVerification.operationId, context.credential);
    const collect: CollectOf = { orderId: params.orderId, binding, nonce: body.nonce, at };
    if ("settled" in checked) {
      return asItIs(tx, checked.settled, collect);
    }
    if ("asNow" in checked) {
      const order = await verificationOrder(tx, params.orderId, binding, at);
      // Pending still: the collect whose lease this one took over has not written BankID's answer yet.
      return order?.status === "pending" ? ok(pendingAnswer(services.installKey, order, order.hint_code, at)) : asItIs(tx, order, collect);
    }
    if ("waiting" in checked) {
      // The pace let this collect not ask: the order as it is, with the hint code it kept.
      return ok(pendingAnswer(services.installKey, checked.waiting, checked.waiting.hint_code, at));
    }
    const { order, collected, lease } = checked;
    // An order that NortFox failed meanwhile, such as on a wrong nonce or a cancel, answers as it is.
    const fromTable = async (): Promise<Answer<BankIdVerificationStatus>> => asItIs(tx, await verificationOrder(tx, params.orderId, binding, at), collect);
    switch (collected.status) {
      case "pending": {
        const hintCode = keptHintCode(collected.hintCode, "pending", later);
        const noted = await tx.query<{ count: number | null }>("SELECT access.note_bankid_pending($1, $2, false, $3, $4) AS count", [order.order_id, hintCode, lease, at]);
        // A SELECT of one function call gives one row.
        if ((noted.rows as [{ readonly count: number | null }])[0].count === null) {
          return fromTable();
        }
        return ok(pendingAnswer(services.installKey, order, hintCode, at));
      }
      case "failed": {
        const hintCode = keptHintCode(collected.hintCode, "failed", later);
        const failed = await tx.query<{ failed: boolean }>("SELECT access.fail_bankid_order($1, $2, false, $3) AS failed", [order.order_id, hintCode, at]);
        // A SELECT of one function call gives one row.
        if (!(failed.rows as [{ readonly failed: boolean }])[0].failed) {
          return fromTable();
        }
        return ok({ status: "failed", ...(hintCode === null ? {} : { hintCode }) });
      }
      case "complete": {
        const done = await tx.query<{ status: "complete" | "signed" | "failed" | null }>("SELECT access.complete_bankid_verification($1, $2, $3) AS status", [
          order.order_id,
          collected.personalIdentityNumber,
          at,
        ]);
        // A SELECT of one function call gives one row: the order's new status, or NULL when a collect at the same time moved it first.
        const status = (done.rows as [{ readonly status: "complete" | "signed" | "failed" | null }])[0].status;
        // A collect at the same time completed, held or failed it, or the identity is active no more: the order as it is now, or none.
        // A move out of pending keeps no hint code.
        return asItIs(tx, status === null ? await verificationOrder(tx, params.orderId, binding, at) : { ...order, status, hint_code: null }, collect);
      }
    }
  },
  {
    check: async (call, { params, body }): Promise<Answer<Collected>> => {
      const provider = call.services.bankId;
      if (provider === undefined) {
        return refused(BANKID_NOT_CONFIGURED);
      }
      const at = call.now();
      const binding = sessionBinding(collectBankIdVerification.operationId, call.context.credential);
      const order = await call.database.person("read", asPerson(call.context.personId, call.context.channel), async (tx) =>
        commit(await verificationOrder(tx, params.orderId, binding, at)),
      );
      if (order === undefined) {
        return refused(ORDER_UNKNOWN);
      }
      if (body.nonce !== undefined && !nonceMatches(order.nonce_hash, body.nonce)) {
        await failInCheck(call, order, at);
        return refused(ORDER_UNKNOWN);
      }
      // A held, failed or complete order asks the provider nothing more.
      if (order.status !== "pending") {
        return ok({ settled: order });
      }
      // The pace: a collect asks the provider two seconds after the order last asked, and one that may not answers from the order as it is.
      // The claim holds the order until its ask's answer is written, or the provider's time-out and the write's ten seconds have passed
      // (the lease): the run writes a complete answer. The ask starts within a second of the claim's time, or not at all, so its time-out
      // ends ten seconds before the lease, however long the claim waited for the database.
      const claimed = call.now();
      const lease = leaseEnd(claimed);
      const claim = await claimInCheck(call, order, claimed, lease);
      if (claim === null || !askStartsInTime(claimed, call.now())) {
        return ok({ waiting: order });
      }
      let collected: BankIdCollected;
      try {
        collected = await provider.collect(order.order_ref);
      } catch (error) {
        return collectFailed(call, provider, order, error, { claim, lease });
      }
      if (collected.status === "complete" && !devicePasses(call.services.installKey, order, collected.deviceIpAddress, call.later)) {
        await failInCheck(call, order, at);
        return refused(ORDER_UNKNOWN);
      }
      return ok({ order, collected, lease });
    },
  },
);

/**
 * cancelBankIdVerification: the person's Avbryt (slice 2f, issue section 5).
 * The cancel and BankID's cancel run in the check, the cancel in a
 * transaction of its own that commits first, so no connection waits on
 * BankID and no refusal rolls the cancel back (auth/bankid-cancel.ts). The
 * run answers 204. It takes no idempotency key (the keyless mark).
 */
export const cancelBankIdVerificationHandler = handlePerson<typeof cancelBankIdVerification>(
  cancelBankIdVerification,
  () => Promise.resolve(ok({})),
  {
    check: async (call, { params }): Promise<Answer<undefined>> => {
      const provider = call.services.bankId;
      if (provider === undefined) {
        return refused(BANKID_NOT_CONFIGURED);
      }
      const binding = sessionBinding(cancelBankIdVerification.operationId, call.context.credential);
      const cancelled = await call.database.person("write", asPerson(call.context.personId, call.context.channel), async (tx) =>
        commit(await cancelOrder(tx, "verification", tokenHash(params.orderId), binding, call.now())),
      );
      if (cancelled.outcome === "unknown") {
        return refused(ORDER_UNKNOWN);
      }
      if (cancelled.outcome === "cancel-at-bankid") {
        await cancelAtBankId(provider, cancelled.order_ref, call.later);
      }
      return ok(undefined);
    },
  },
);
