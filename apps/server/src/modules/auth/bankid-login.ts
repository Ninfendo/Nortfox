// SPDX-License-Identifier: AGPL-3.0-only

// The BankID sign-in (issue 12, The login identity 2 and 5; plan 2.16 and
// 2.20; slice 2f, issue sections 2 and 3), through the install's BankID
// provider. With no provider set up, each of the four operations refuses
// with 422 bankid-not-configured, and writes nothing.
//
// - startBankIdLogin asks the provider to start an order of the kind that the
//   body names, with the address of the person's request (a request with
//   none is refused before the provider, with 500 and a report) and the
//   login's text for the BankID app, in Swedish (bankid/texts.ts), and keeps
//   it in access.bankid_orders for 10 minutes, bound to the browser's login
//   cookie: the one the browser holds, or a new one, which the answer sets
//   for 10 minutes either way. The order keeps the authorization request
//   whose id, nfq_ or nfw_, the sign-in passed, while that request lives
//   and is bound to the same cookie (the owner's choice B of 2026-12-01). An
//   order for another device answers NortFox's own order id, nfb_, and the QR
//   data at the start, and never the auto-start token. An order for this device
//   answers the order id and the auto-start token; it gets a new nonce
//   (nfn_), which goes to BankID only inside the return URL, the install's
//   origin, the body's return path or /login, and #nonce=, and which the
//   order keeps only as its hash; and it keeps the start address, sealed. A
//   return URL over BankID's 512 characters gets 400 at /returnPath, and
//   nothing is started. A start in a browser that holds a login cookie first
//   cancels that browser's own pending and held orders, at NortFox and then
//   at BankID (bankid-cancel.ts). The provider's error answers by the table
//   of bankid/errors.ts (answeringStart): 422 bankid-already-in-progress,
//   502 bankid-failed, 503 bankid-unavailable with Retry-After, or 500.
// - collectBankIdLogin reads the order by its id and the login cookie: one
//   that is unknown, used, past its end or another browser's gets 422
//   sign-in-failed, and fails nothing. A nonce in the body that is not the
//   order's, any nonce for an order for another device among them, fails the
//   order, with the same 422, by the sign-in's cancel, the one way out of the
//   password step (the owner's question 8, default B): under the order's lock,
//   whatever its status is by then, pending, held or at the step, and with no
//   call to BankID. A pending order asks the provider, with no
//   transaction open, once the pace lets it: two seconds after the order last
//   asked, which the start counts as, a collect claims the right to ask in a
//   transaction of its own (access.claim_bankid_collect), so of two at once
//   one asks. The claim holds the order for its whole ask and the write of
//   its answer, until a second, the provider's time-out and ten seconds for
//   the write have passed, and the note of a pending answer sets the last ask
//   back to the answer's time (the lease, 0020). The ask starts within that
//   second of the claim's time, or not at all, so its time-out ends ten
//   seconds before the lease. When the write of a complete or a failed answer
//   waits past the lease, a second collect's claim takes the order over, and
//   the claim tells so (0022). A collect that does not ask answers pending,
//   with the hint code that the order kept, and for
//   another device the QR data of its own second. Pending gives BankID's hint
//   code, which the order keeps, and for another device fresh QR data; failed
//   fails the order, which keeps BankID's failed code for every later
//   collect. An order that NortFox failed keeps none, and a code that the
//   order cannot keep is left out of the answer and reported
//   (bankid/orders.ts). When the order moved while this collect asked, such
//   as when NortFox failed it on a wrong nonce, the collect answers the order
//   as it is for BankID's pending, failed and maintenance answers. On the
//   pending and maintenance answers, a held order goes on with the nonce that
//   this collect brought. BankID's failed answer fails a held order as it
//   fails a pending one.
//   The provider's error answers by the table of bankid/errors.ts: BankID's
//   failure fails the order, asks BankID's cancel and gets 502
//   bankid-failed; BankID's maintenance answers pending with the kept code,
//   and the third in a row fails the order as BankID's failure does; an error
//   of NortFox's own fails the order with the own-error mark and answers 500,
//   reported once, and each later collect of it answers 500 again. On an
//   order that NortFox failed meanwhile, BankID's failure still answers 502,
//   and asks no cancel, and an error of NortFox's own 500, with no mark. But
//   BankID's invalidParameters at a collect that took the order over fails
//   nothing, since BankID may have given the order's end to the earlier
//   collect: it is reported, and the collect answers the order as it is now,
//   pending with the kept hint code and fresh QR data while nothing has moved
//   it, and as any later collect does once the earlier collect's write has:
//   an order that it held goes on with the nonce of this one. While nothing
//   has moved it, that write then ends the order, or its 10 minutes do.
//   Complete: an order for this device first checks the device's address
//   (bankid/address.ts): BankID saw it at another address than the order's
//   public start address of the same family, and the order fails, with 422
//   sign-in-failed; a private start address, or one of the other family, is
//   not compared, and the skip is reported without the addresses. Then, in
//   one transaction, the order names the active identity that holds the
//   personnummer that signed (access.complete_bankid_login). An order for
//   another device whose number no active identity holds fails, keeping the
//   number nowhere, and gets 422 bankid-unknown-person. An order for this
//   device is held, signed, with the identity and the number, or with the
//   unknown mark and neither, until its nonce comes: a collect without it
//   answers pending, with no hint code and nothing about the person, and
//   asks the provider nothing more, since BankID answers a completed order
//   once. With its nonce, in the same collect or a later one, the order goes
//   on (access.use_signed_bankid_login), once: one with the unknown mark
//   fails, with 422 bankid-unknown-person. Going on, when the identity's
//   BankID is on, the order is used, and the session opens with the method
//   bankid and no second step, on the browser's device (below), with its
//   cookie and a sign-in in Kontoaktivitet. Otherwise the order waits at the
//   password step, unused, and the answer says so; a collect of it again says
//   so again, and asks the provider nothing. Of two collects at once of a pending order, only the
//   one that asks gets the session or the password step, and the other
//   answers pending from the order as it is (the pace, above); a later
//   collect finds the order used, or at the step. Of two collects at once
//   that bring the nonce of a held order, one gets the session, and the
//   other finds the order used; or, at the first login, both answer the
//   password step.
// - cancelBankIdLogin is the person's Avbryt (bankid-cancel.ts): in the
//   browser that started the order, a pending order fails here and then at
//   BankID, and a held one, or one at the password step, here alone, keeping
//   no personnummer and no identity; a failed one stays as it is. Each answers
//   204, and an order that does not work here 422 sign-in-failed.
// - confirmBankIdLogin is the first BankID login's password step (the
//   owner's choice C): for an order that waits at it, in the browser that
//   started it, before its end. The password counts as a password by the
//   personnummer at loginWithPassword (login.ts): in that form's counter,
//   with its delays and 429, and in the identity's silent cap. A wrong one,
//   or any order that waits for no password, gets 422 sign-in-failed; a
//   wrong one is a failed sign-in with the method bankid, written after the
//   answer, as open point 17 says. A right password holds the login it was
//   checked against: one transaction as the person takes the identity FOR NO
//   KEY UPDATE, reads that it is active with the password hash the check
//   read, uses the order, turns BankID on (access.confirm_bankid_login), and
//   only then gives the counts back and opens the session. A change of the
//   password or a reset that came while the password was checked, a
//   deletion, and a second step of the same order make it 422
//   sign-in-failed, with nothing set or opened. Of these, only a step whose
//   order another step used first, or that ended, while the login held
//   (no-step), gives its counts back after, in a transaction of its own, as
//   a right password does: its password was the identity's, so it was no
//   wrong one. A step whose login changed keeps its count, as
//   loginWithPassword's does.
//
// The device of a BankID sign-in, at the collect and at the password step
// (issue 247, points 3 to 5): the one whose token the browser's device
// cookie holds, whoever it was given to, in a row of the person's own, or a
// new one when the browser holds none. A BankID sign-in never replaces or
// renews the cookie. It sets one only when the browser holds none, and never
// moves the time of the last code: so a password on the device asks for a
// code as it would have done without BankID. The cookie keeps nobody signed
// in: it only tells the person's devices apart.
//
// A sign-in at a client's authorization step names the client as its
// application, in Kontoaktivitet and in a failed sign-in's entries, while
// the request that the order keeps lives and the login cookie is bound to it
// (signInApplication, account-events.ts).

import { cancelBankIdLogin, collectBankIdLogin, confirmBankIdLogin, startBankIdLogin, type BankIdLoginStatus, type BankIdOrder } from "@nortfox/contract";
import { bankIdFailed, handleNone, invalidInput, ok, refused, tooManyAttempts, type Answer, type InputOf, type NoneCall, type RequestFacts, type RuleRefusal } from "../../api/operation.ts";
import { newToken, tokenHash, tokenKind } from "../../auth/tokens.ts";
import { commit, rollBack, type Ending, type LookupQueryable, type Queryable } from "../../db/database.ts";
import type { SignInApplication } from "../audit/entries.ts";
import { addAccountEvent, asPerson, servedRequest, signInApplication, signInDetails, type ServedRow } from "./account-events.ts";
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
} from "./bankid/orders.ts";
import { cancelEachAtBankId, cancelOrder, cancelOwnOrders } from "./bankid-cancel.ts";
import { MAINTENANCE_LIMIT, answeringStart, cancelAtBankId, collectErrorAnswerOf, ownErrorAgain, reportLater, type AskClaim } from "./bankid/errors.ts";
import type { BankIdCollected, BankIdProvider } from "./bankid/provider.ts";
import { loginText } from "./bankid/texts.ts";
import { checkAttempt, countPasswordAttempt, failedAttempt, rightAttempt, type Login, type PasswordAttempt } from "./login.ts";
import { deviceHashOf, openSession, signedInCookies, type OpenedSession, type PassedSignIn } from "./sign-in.ts";
import { message } from "@nortfox/i18n";

/** The one answer of a collect of an order that does not work here: unknown, used, past its end, or another browser's; and of a wrong nonce and another device address, which fail it. */
const ORDER_FAILED: RuleRefusal = {
  code: "sign-in-failed",
  detail: message("problem.sign-in-failed.bankid-order"),
};

/** The one answer of every failed password step of a first BankID login. */
const STEP_FAILED: RuleRefusal = {
  code: "sign-in-failed",
  detail: message("problem.sign-in-failed.bankid-password"),
};

/** A personnummer that signed and that no active identity holds. */
const UNKNOWN_PERSON: RuleRefusal = {
  code: "bankid-unknown-person",
  detail: message("problem.bankid-unknown-person"),
};

/**
 * A live login order, as access.bankid_login_order gives it. A complete
 * login order is used as its session opens, so a live one is pending,
 * signed, failed, or waiting at the password step.
 */
type LoginOrder = QrSource &
  AddressSource &
  ServedRow & {
    readonly order_id: string;
    readonly status: "pending" | "signed" | "failed" | "password-step";
    readonly identity_id: string | null;
    readonly personal_identity_number: string | null;
    readonly nonce_hash: Buffer | null;
    /** BankID's last pending hint code, or its failed one; none for an order that NortFox failed. */
    readonly hint_code: string | null;
    /** Whether NortFox failed the order on an error of its own: each later collect answers 500 again. */
    readonly failed_on_own_error: boolean;
  };

/** The live login order `orderId` that the login cookie `login` binds, or undefined. */
async function loginOrder(tx: Queryable, orderId: string, login: string, at: Date): Promise<LoginOrder | undefined> {
  const found = await tx.query<LoginOrder>(
    `SELECT order_id, status, order_ref, qr_start_token, qr_start_secret, started_at, identity_id, personal_identity_number, oauth_request_id, compatible_request_id,
       kind, nonce_hash, start_address, hint_code, failed_on_own_error
     FROM access.bankid_login_order($1, $2, $3)`,
    [tokenHash(orderId), tokenHash(login), at],
  );
  return found.rows[0];
}

/** The install's provider, or the refusal of an install with none. */
function providerOf(call: NoneCall): BankIdProvider | Answer<never> {
  return call.services.bankId ?? refused(BANKID_NOT_CONFIGURED);
}

/** Whether a value is the refusal that providerOf gives. */
function isRefusal(value: BankIdProvider | Answer<never>): value is Answer<never> {
  return "ok" in value;
}

export const startBankIdLoginHandler = handleNone(startBankIdLogin, (call, input) => answeringStart(call.later, () => startLogin(call, input)));

/** A login order's start, whose provider's error answeringStart answers (bankid/errors.ts). */
async function startLogin(call: NoneCall, { body }: InputOf<typeof startBankIdLogin>): Promise<Answer<BankIdOrder>> {
  const provider = providerOf(call);
  if (isRefusal(provider)) {
    return provider;
  }
  const { database, channel, request, services } = call;
  // The browser's login cookie binds the order, or a new one when it holds none.
  const binding = request.login !== undefined && tokenKind(request.login) === "login" ? request.login : newToken("login");
  const endUserIp = startAddress(request.ipAddress);
  const thisDevice = thisDeviceStart(services.publicOrigin, body.kind, body.returnPath ?? DEFAULT_RETURN_PATHS.login);
  if (thisDevice !== undefined && "problems" in thisDevice) {
    return invalidInput(thisDevice.problems);
  }
  // A new start first cancels the browser's own pending and held orders, here and then at BankID (plan 2.11, step 5).
  if (binding === request.login) {
    const own = await database.write({ channel }, async (tx) => commit(await cancelOwnOrders(tx, "login", tokenHash(binding), call.now())));
    await cancelEachAtBankId(provider, own, call.later);
  }
  const started = await provider.start({ endUserIp, kind: body.kind, ...(thisDevice === undefined ? {} : { returnUrl: thisDevice.returnUrl }), userVisibleData: loginText() });
  const at = call.now();
  const orderId = newToken("bankidOrder");
  await database.write({ channel }, async (tx) => {
    const served = await servedRequest(tx, { ...request, login: binding }, body.authorizationRequestId, at);
    // An order for this device keeps its nonce's hash and its start address, sealed; one for another device neither.
    await tx.query("SELECT access.open_bankid_login($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)", [
      tokenHash(orderId),
      tokenHash(binding),
      served.oauth_request_id,
      body.kind,
      thisDevice === undefined ? null : tokenHash(thisDevice.nonce),
      thisDevice === undefined ? null : sealStartAddress(services.installKey, started.orderRef, endUserIp),
      started.orderRef,
      started.qrStartToken,
      sealQrSecret(services.installKey, started),
      at,
      new Date(at.getTime() + BANKID_ORDER_MS),
      served.compatible_request_id,
    ]);
    return commit(undefined);
  });
  return ok(orderAnswer(orderId, body.kind, started), [{ kind: "set-login", token: binding }]);
}

/** What a login order's move gave: the session, the password step, held until its nonce, a personnummer that no active identity holds, or nothing, since a call at the same time moved it first. */
type Completed = OpenedSession | "password-step" | "held" | "unknown" | "used";

/** A row of access.complete_bankid_login or access.use_signed_bankid_login: the identity, whether its BankID is on, and the order's new status. */
interface Moved {
  readonly identity_id: string | null;
  readonly bankid_enabled: boolean;
  readonly status: "complete" | "password-step" | "signed" | "failed";
}

/** Uses a signed login order with its login cookie and its nonce, in `tx`: the order's new status, or undefined for an order that is signed no more. */
async function useSigned(tx: Queryable, order: LoginOrder, login: string, nonce: string, at: Date): Promise<Moved | undefined> {
  const used = await tx.query<Moved>("SELECT identity_id, bankid_enabled, status FROM access.use_signed_bankid_login($1, $2, $3, $4)", [
    order.order_id,
    tokenHash(login),
    tokenHash(nonce),
    at,
  ]);
  return used.rows[0];
}

/** A BankID sign-in of `identityId` whose checks have passed: with no second step, and on the device whose token the browser holds, whoever has it. */
function passedBankId(identityId: string, request: RequestFacts): PassedSignIn {
  return { identityId, method: "bankid", secondStep: null, keptDevice: deviceHashOf(request.device), request };
}

/**
 * The end of a login order's move, in its transaction: a failed order, which
 * names no one, keeps it so; the password step commits; a complete order
 * opens its identity's session, as that person.
 */
async function finish(call: NoneCall, tx: LookupQueryable, order: LoginOrder, moved: Moved, at: Date): Promise<Ending<Completed>> {
  if (moved.identity_id === null) {
    // The order failed, keeping no number and no identity: no active identity holds its personnummer.
    return commit("unknown");
  }
  if (moved.status === "password-step") {
    return commit("password-step");
  }
  // The identity is held, active, since the order named it.
  await tx.actAs(moved.identity_id, "user");
  const session = await openSession(tx, passedBankId(moved.identity_id, call.request), at);
  if (session === undefined) {
    return rollBack("used");
  }
  const application = await signInApplication(tx, call.request, order, at);
  await addAccountEvent(tx, moved.identity_id, { kind: "sign-in", details: signInDetails("bankid", undefined, call.request, "succeeded", application) });
  return commit(session);
}

/**
 * A complete order of the provider's, for `personalIdentityNumber`, in one
 * transaction: the order names the active identity that holds the number,
 * and opens its session, waits at the password step, or fails; or, for this
 * device, is held until its nonce, which goes on at once when this collect
 * brings it. When a collect at the same time moved the order first, a nonce
 * still uses it once it is held.
 */
function completeLogin(call: NoneCall, order: LoginOrder, personalIdentityNumber: string, login: string, nonce: string | undefined, at: Date): Promise<Completed> {
  return call.database.lookup(call.channel, async (tx): Promise<Ending<Completed>> => {
    const done = await tx.query<Moved>("SELECT identity_id, bankid_enabled, status FROM access.complete_bankid_login($1, $2, $3)", [order.order_id, personalIdentityNumber, at]);
    const completed = done.rows[0];
    if (completed !== undefined && (completed.status !== "signed" || nonce === undefined)) {
      return completed.status === "signed" ? commit("held") : finish(call, tx, order, completed, at);
    }
    const used = nonce === undefined ? undefined : await useSigned(tx, order, login, nonce, at);
    return used === undefined ? rollBack("used") : finish(call, tx, order, used, at);
  });
}

/** A held login order with its nonce, in one transaction. */
function useSignedLogin(call: NoneCall, order: LoginOrder, login: string, nonce: string, at: Date): Promise<Completed> {
  return call.database.lookup(call.channel, async (tx): Promise<Ending<Completed>> => {
    const used = await useSigned(tx, order, login, nonce, at);
    return used === undefined ? rollBack("used") : finish(call, tx, order, used, at);
  });
}

/**
 * Fails a pending or signed login order, in a transaction of its own, and
 * gives whether it failed it: it keeps no number and no identity after. With
 * BankID's failed code it keeps that code; with none it is a fail of
 * NortFox's own, and keeps none; with `ownError` it is marked as failed on
 * an error of NortFox's own, and keeps none.
 */
async function failOrder(call: NoneCall, order: LoginOrder, at: Date, hintCode: string | null = null, ownError = false): Promise<boolean> {
  return call.database.write({ channel: call.channel }, async (tx) => {
    const failed = await tx.query<{ failed: boolean }>("SELECT access.fail_bankid_order($1, $2, $3, $4) AS failed", [order.order_id, hintCode, ownError, at]);
    // A SELECT of one function call gives one row.
    return commit((failed.rows as [{ readonly failed: boolean }])[0].failed);
  });
}

/**
 * Claims the right to ask the provider about a pending order, in a
 * transaction of its own: two seconds after the order last asked (plan F23),
 * for a lease that holds it until `lease` (0020). Null for no claim; a claim
 * tells whether it took over a lease that no note ended (0022).
 */
async function claimAsk(call: NoneCall, order: LoginOrder, at: Date, lease: Date): Promise<AskClaim | null> {
  return call.database.write({ channel: call.channel }, async (tx) => {
    const claimed = await tx.query<{ claim: AskClaim | null }>("SELECT access.claim_bankid_collect($1, $2, $3) AS claim", [order.order_id, at, lease]);
    // A SELECT of one function call gives one row.
    return commit((claimed.rows as [{ readonly claim: AskClaim | null }])[0].claim);
  });
}

/**
 * Notes the provider's pending answer, or with `maintenance` its answer that
 * BankID is down, in a transaction of its own, for the collects that may not
 * ask: the count of maintenance answers in a row after, or null for an order
 * that is pending no more. The last ask is the answer's time, `answered`,
 * while the order holds this ask's lease.
 */
async function notePending(call: NoneCall, order: LoginOrder, hintCode: string | null, maintenance: boolean, lease: Date, answered: Date): Promise<number | null> {
  return call.database.write({ channel: call.channel }, async (tx) => {
    const noted = await tx.query<{ count: number | null }>("SELECT access.note_bankid_pending($1, $2, $3, $4, $5) AS count", [
      order.order_id,
      hintCode,
      maintenance,
      lease,
      answered,
    ]);
    // A SELECT of one function call gives one row.
    return commit((noted.rows as [{ readonly count: number | null }])[0].count);
  });
}

/**
 * The answer of an order that asks the provider nothing: none, or a pending
 * one, works no more here; a held one answers pending, with nothing about the
 * person; a failed one with the hint code it kept, BankID's failed code, or
 * none when NortFox failed it; and one that NortFox failed on its own error
 * with 500 again (ownErrorAgain).
 */
function settledAnswer(order: LoginOrder | undefined): Answer<BankIdLoginStatus> {
  switch (order?.status) {
    case undefined:
    case "pending":
      return refused(ORDER_FAILED);
    case "signed":
      return ok({ status: "pending" });
    case "failed":
      if (order.failed_on_own_error) {
        throw ownErrorAgain();
      }
      return ok({ status: "failed", ...(order.hint_code === null ? {} : { hintCode: order.hint_code }) });
    case "password-step":
      return ok({ status: "password-step" });
  }
}

export const collectBankIdLoginHandler = handleNone(collectBankIdLogin, async (call, { params, body }): Promise<Answer<BankIdLoginStatus>> => {
  const provider = providerOf(call);
  if (isRefusal(provider)) {
    return provider;
  }
  const { database, channel, request, services } = call;
  const at = call.now();
  const login = request.login;
  if (login === undefined) {
    return refused(ORDER_FAILED);
  }
  const current = (asOf: Date): Promise<LoginOrder | undefined> => database.read({ channel }, async (tx) => commit(await loginOrder(tx, params.orderId, login, asOf)));
  const order = await current(at);
  if (order === undefined) {
    return refused(ORDER_FAILED);
  }
  const { nonce } = body;
  if (nonce !== undefined && !nonceMatches(order.nonce_hash, nonce)) {
    // The sign-in's cancel (0019), the one way out of the password step, fails the order under its lock, whatever its status is by now:
    // pending, held, or at the password step, where a collect at the same time may have taken it since it was read. It keeps no number
    // and no identity, and BankID's cancel is asked for none of them.
    await database.write({ channel }, async (tx) => commit(await cancelOrder(tx, "login", tokenHash(params.orderId), tokenHash(login), at)));
    return refused(ORDER_FAILED);
  }
  const answerOf = async (completed: Completed): Promise<Answer<BankIdLoginStatus>> => {
    switch (completed) {
      case "used":
        // A collect at the same time moved the order on first: as it is now, or none.
        return settledAnswer(await current(at));
      case "unknown":
        return refused(UNKNOWN_PERSON);
      case "held":
        return ok({ status: "pending" });
      case "password-step":
        return ok({ status: "password-step" });
      default:
        return ok({ status: "complete" }, signedInCookies(completed));
    }
  };
  // An order as it is, which asks the provider nothing: a held one goes on with the nonce that this collect brought, and any other settles.
  const asItIs = async (found: LoginOrder | undefined, asOf: Date): Promise<Answer<BankIdLoginStatus>> =>
    found?.status === "signed" && nonce !== undefined ? answerOf(await useSignedLogin(call, found, login, nonce, asOf)) : settledAnswer(found);
  if (order.status !== "pending") {
    // A held order, a failed one, and one at the password step ask the provider nothing more.
    return asItIs(order, at);
  }
  // The pace: a collect asks the provider two seconds after the order last asked, and one that may not answers from the order as it is.
  // The claim holds the order until its ask's answer is written, or the provider's time-out and the write's ten seconds have passed (the
  // lease). The ask starts within a second of the claim's time, or not at all, so its time-out ends ten seconds before the lease, however
  // long the claim waited for the database.
  const claimed = call.now();
  const lease = leaseEnd(claimed);
  const claim = await claimAsk(call, order, claimed, lease);
  if (claim === null || !askStartsInTime(claimed, call.now())) {
    return ok(pendingAnswer(services.installKey, order, order.hint_code, at));
  }
  let collected: BankIdCollected;
  try {
    collected = await provider.collect(order.order_ref);
  } catch (error) {
    return collectFailed(call, provider, order, error, { claim, lease }, { current, asItIs });
  }
  const answered = call.now();
  switch (collected.status) {
    case "pending": {
      const hintCode = keptHintCode(collected.hintCode, "pending", call.later);
      // An order that moved meanwhile, such as one that NortFox failed on a wrong nonce or a cancel, answers as it is.
      if ((await notePending(call, order, hintCode, false, lease, answered)) === null) {
        return asItIs(await current(answered), answered);
      }
      return ok(pendingAnswer(services.installKey, order, hintCode, answered));
    }
    case "failed": {
      const hintCode = keptHintCode(collected.hintCode, "failed", call.later);
      if (!(await failOrder(call, order, at, hintCode))) {
        // A held order fails too, so this one has failed already, or waits at the password step, or works no more.
        return settledAnswer(await current(at));
      }
      return ok({ status: "failed", ...(hintCode === null ? {} : { hintCode }) });
    }
    case "complete":
      if (!devicePasses(services.installKey, order, collected.deviceIpAddress, call.later)) {
        await failOrder(call, order, at);
        return refused(ORDER_FAILED);
      }
      return answerOf(await completeLogin(call, order, collected.personalIdentityNumber, login, nonce, at));
  }
});

/** How a collect reads its order again, and answers it as it is then. */
interface OrderNow {
  readonly current: (asOf: Date) => Promise<LoginOrder | undefined>;
  readonly asItIs: (found: LoginOrder | undefined, asOf: Date) => Promise<Answer<BankIdLoginStatus>>;
}

/** Fails the order on BankID's failure, asks BankID's cancel when this collect failed it, and answers 502 bankid-failed. */
async function failedAtBankId(call: NoneCall, provider: BankIdProvider, order: LoginOrder, at: Date): Promise<Answer<never>> {
  if (await failOrder(call, order, at)) {
    await cancelAtBankId(provider, order.order_ref, call.later);
  }
  return bankIdFailed();
}

/**
 * The answer of a collect whose ask of the provider failed with `error`, by
 * the table of bankid/errors.ts. BankID's maintenance is counted: under the
 * limit the collect answers pending with the kept hint code, and the third in
 * a row fails the order as BankID's failure does, with BankID's cancel and
 * 502. An error of NortFox's own fails the order with the own-error mark, and
 * is thrown on, so the surface answers 500 and reports it once. An order that
 * moved meanwhile, such as one that NortFox failed, answers as it is
 * (`orderNow`) on BankID's maintenance; BankID's failure still answers 502,
 * with no cancel, and an error of NortFox's own 500, with no mark. When BankID
 * may have given the order's end to the collect whose lease this one took
 * over, the error is reported and changes nothing: the order answers as it is
 * now, pending until that collect's write or the order's end, and as any
 * later collect once that write has come.
 */
async function collectFailed(
  call: NoneCall,
  provider: BankIdProvider,
  order: LoginOrder,
  error: unknown,
  ask: Ask,
  { current, asItIs }: OrderNow,
): Promise<Answer<BankIdLoginStatus>> {
  const at = call.now();
  switch (collectErrorAnswerOf(error, ask.claim)) {
    case "answered-before": {
      reportLater(call.later, error);
      const now = await current(at);
      // Pending still: the collect whose lease this one took over has not written BankID's answer yet.
      return now?.status === "pending" ? ok(pendingAnswer(call.services.installKey, now, now.hint_code, at)) : asItIs(now, at);
    }
    case "maintenance": {
      const counted = await notePending(call, order, null, true, ask.lease, at);
      if (counted === null) {
        return asItIs(await current(at), at);
      }
      if (counted < MAINTENANCE_LIMIT) {
        return ok(pendingAnswer(call.services.installKey, order, order.hint_code, at));
      }
      return failedAtBankId(call, provider, order, at);
    }
    case "bankid-failed":
      reportLater(call.later, error);
      return failedAtBankId(call, provider, order, at);
    case "already-in-progress":
    case "own-error":
      await failOrder(call, order, at, null, true);
      throw error;
  }
}

export const cancelBankIdLoginHandler = handleNone(cancelBankIdLogin, async (call, { params }): Promise<Answer<Record<string, never>>> => {
  const provider = providerOf(call);
  if (isRefusal(provider)) {
    return provider;
  }
  const { database, channel, request } = call;
  const login = request.login;
  if (login === undefined) {
    return refused(ORDER_FAILED);
  }
  const cancelled = await database.write({ channel }, async (tx) => commit(await cancelOrder(tx, "login", tokenHash(params.orderId), tokenHash(login), call.now())));
  if (cancelled.outcome === "unknown") {
    return refused(ORDER_FAILED);
  }
  if (cancelled.outcome === "cancel-at-bankid") {
    await cancelAtBankId(provider, cancelled.order_ref, call.later);
  }
  return ok({});
});

/** What access.confirm_bankid_login gives: the step confirmed, the login the password was checked against changed, or the order at the step no more. */
type Confirmed = "confirmed" | "login-changed" | "no-step";

/** The password step's attempt, counted, with the order it is for and the application the sign-in names. */
type StepClaim = PasswordAttempt & { readonly order: LoginOrder; readonly application: SignInApplication };

export const confirmBankIdLoginHandler = handleNone(confirmBankIdLogin, async (call, { params, body }): Promise<Answer<Record<string, never>>> => {
  const provider = providerOf(call);
  if (isRefusal(provider)) {
    return provider;
  }
  const { database, channel, request, services } = call;
  const login = request.login;
  if (login === undefined) {
    return refused(STEP_FAILED);
  }
  const at = call.now();
  const claim = await database.write({ channel }, async (tx): Promise<Ending<StepClaim | { readonly wait: number } | "no-step">> => {
    const order = await loginOrder(tx, params.orderId, login, at);
    // An order at the step has completed with its identity's personnummer.
    if (order?.status !== "password-step" || order.personal_identity_number === null) {
      return rollBack("no-step");
    }
    // The password counts as one by the personnummer at loginWithPassword: in that form's counter, and in the identity's cap.
    const attempt = await countPasswordAttempt(tx, services.installKey, order.personal_identity_number, at);
    if ("wait" in attempt) {
      return rollBack(attempt);
    }
    return commit({ ...attempt, order, application: await signInApplication(tx, request, order, at) });
  });
  if (claim === "no-step") {
    return refused(STEP_FAILED);
  }
  if ("wait" in claim) {
    return tooManyAttempts(claim.wait);
  }
  const { order, application } = claim;
  // The personnummer's identity is the order's, unless a deletion came between: then none.
  const person: Login | undefined = claim.login?.identityId === order.identity_id ? claim.login : undefined;
  const right = await checkAttempt(call, claim, body.password, person?.passwordHash);
  if (!right || person?.passwordHash === undefined) {
    await failedAttempt(call, claim, signInDetails("bankid", undefined, request, "failed", application), at);
    return refused(STEP_FAILED);
  }
  const { passwordHash } = person;
  const opened = await database.write(asPerson(person.identityId, channel), async (tx): Promise<Ending<OpenedSession | Exclude<Confirmed, "confirmed">>> => {
    // The identity first, FOR NO KEY UPDATE, and then, in a statement of its own, the login the password was checked against.
    const confirmed = await tx.query<{ confirmed: Confirmed }>("SELECT access.confirm_bankid_login($1, $2, $3, $4) AS confirmed", [
      order.order_id,
      tokenHash(login),
      passwordHash,
      at,
    ]);
    // A SELECT of one function call gives one row.
    const outcome = (confirmed.rows as [{ readonly confirmed: Confirmed }])[0].confirmed;
    if (outcome !== "confirmed") {
      return rollBack(outcome);
    }
    await rightAttempt(tx, { ...claim, login: person });
    const session = await openSession(tx, passedBankId(person.identityId, request), at);
    if (session === undefined) {
      return rollBack("login-changed");
    }
    await addAccountEvent(tx, person.identityId, { kind: "sign-in", details: signInDetails("bankid", undefined, request, "succeeded", application) });
    return commit(session);
  });
  if (opened === "no-step") {
    // The login held, so the password was the identity's: a step at the same time used the order first. It was no wrong password, so it gives its counts back.
    await database.write({ channel }, async (tx) => {
      await rightAttempt(tx, { ...claim, login: person });
      return commit(undefined);
    });
  }
  if (typeof opened === "string") {
    return refused(STEP_FAILED);
  }
  return ok({}, signedInCookies(opened));
});
