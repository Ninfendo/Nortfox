// SPDX-License-Identifier: AGPL-3.0-only

// The BankID verification of a change of login data (issue 12, The login
// identity 9; plan 2.16 and 2.18; the owner's choices D, F and Q of
// 2026-12-01): startBankIdVerification and collectBankIdVerification. Each
// needs a browser session, as every operation of the person's login data
// does, and refuses with 422 bankid-not-configured on an install with no
// BankID provider, before anything is written. The provider is asked in the
// check, before the call's transaction, so no connection waits for it.
//
// - startBankIdVerification takes the change's operation and the body the
//   change will send, without its verification. Only a session from a BankID
//   login starts one: any other gets 422 bankid-login-required. The change
//   must fit its operation's body (400 at /change otherwise), and be one that
//   BankID may approve (BANKID_VERIFIABLE): another gets 422
//   password-verification-required. The order is started for the identity's
//   personnummer, from the address of the person's request (a request with
//   none is refused before the provider, with 500 and a report), with the
//   change's text for the BankID app when it has one, such as the deletion's.
//   An identity without a personnummer gets bankid-login-required too, and
//   no provider is asked. The call's transaction keeps the order with the
//   operation and the SHA-256 of the change's canonical JSON (changeHashOf),
//   so it approves exactly that change, bound to the session that started it
//   by the hash of the session's token, so no other session finds, collects
//   or uses it; a deletion of the identity at the same time gets 401. The
//   answer gives the order's id once: the write's key keeps the answer
//   without it, and a repeat gets 409 answer-shown-once.
// - collectBankIdVerification reads the person's live order: one that is
//   unknown, used, past its 10 minutes, another person's or another
//   session's gets 422 verification-failed at /orderId. A pending order
//   asks the provider: pending gives fresh QR data and the hint code;
//   failed fails the order, and gives the hint code in this answer alone,
//   since BankID gives it once and the order keeps none; complete completes
//   it only when the personnummer that signed is the person's own, and
//   fails it otherwise, with no hint code. A failed or complete order asks
//   the provider nothing more, and a collect of a failed one answers failed
//   alone. Of two collects at once, both answer what the order became.

import {
  VERIFIED_CHANGE_BODIES,
  collectBankIdVerification,
  fieldIssues,
  startBankIdVerification,
  type BankIdOrder,
  type BankIdVerificationStatus,
  type FieldIssue,
  type VerifiedChange,
} from "@nortfox/contract";
import type { BankIdStarted, BankIdCollected } from "../auth/bankid/provider.ts";
import { sessionOf, type Credential } from "../../api/context.ts";
import { credentialEnded, handlePerson, invalidInput, ok, refused, type Answer, type RuleRefusal } from "../../api/operation.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { commit, type Queryable } from "../../db/database.ts";
import { asPerson } from "../auth/account-events.ts";
import { BANKID_NOT_CONFIGURED, BANKID_ORDER_MS, freshQrData, orderAnswer, sealQrSecret, startAddress, type QrSource } from "../auth/bankid/orders.ts";
import { fromBankIdLogin } from "../auth/sign-in.ts";
import { readMe } from "./identity.ts";
import { BANKID_LOGIN_REQUIRED, BANKID_VERIFIABLE, bankIdRefused, changeHashOf, passwordVerificationRequired } from "./verification.ts";
import { message } from "@nortfox/i18n";

/** The binding of a verification order: the hash of the token of the session that starts it, which alone finds, collects and uses it. */
function sessionBinding(operationId: string, credential: Credential): Buffer {
  return sessionOf(operationId, credential).tokenHash;
}

/** What the start's check gave: the provider's order, and the change's hash. */
interface Started {
  readonly started: BankIdStarted;
  readonly changeHash: Buffer;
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
  async ({ tx, now, services, checked, context }, { body }) => {
    const at = now();
    const orderId = newToken("bankidOrder");
    const { started, changeHash } = checked;
    // An order for another device, as every order is until part 2b of slice 2f: no nonce and no start address.
    const made = await tx.query<{ id: string | null }>("SELECT access.open_bankid_verification($1, $2, 'other-device', NULL, NULL, $3, $4, $5, $6, $7, $8, $9) AS id", [
      tokenHash(orderId),
      sessionBinding(startBankIdVerification.operationId, context.credential),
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
    return ok<BankIdOrder>(orderAnswer(orderId, started));
  },
  {
    check: async (call, { body }): Promise<Answer<Started>> => {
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
      const { personalIdentityNumber } = await call.database.person("read", asPerson(call.context.personId, call.context.channel), async (tx) =>
        commit(await readMe(tx, call.context.personId)),
      );
      if (personalIdentityNumber === undefined) {
        return refused(BANKID_LOGIN_REQUIRED);
      }
      const endUserIp = startAddress(call.request.ipAddress);
      const text = BANKID_VERIFIABLE[body.operation]?.userVisibleData;
      const started = await provider.start({
        endUserIp,
        kind: "other-device",
        personalIdentityNumber,
        ...(text === undefined ? {} : { userVisibleData: text }),
      });
      return ok({ started, changeHash: changeHashOf(parsed.change) });
    },
  },
);

/** The one answer of a collect of an order that is not the person's live one. */
const ORDER_UNKNOWN: RuleRefusal = {
  code: "verification-failed",
  detail: message("problem.verification-failed.bankid-order"),
  pointer: "/orderId",
};

/** A live verification order of the person's, as access.bankid_verification_order gives it. */
interface VerificationOrder extends QrSource {
  readonly order_id: string;
  readonly status: "pending" | "failed" | "complete";
}

/** The person's live verification order by its id, bound to the session whose token's hash is `binding`, or undefined. */
async function verificationOrder(tx: Queryable, orderId: string, binding: Buffer, at: Date): Promise<VerificationOrder | undefined> {
  const found = await tx.query<VerificationOrder>(
    "SELECT order_id, status, order_ref, qr_start_token, qr_start_secret, started_at FROM access.bankid_verification_order($1, $2, $3)",
    [tokenHash(orderId), binding, at],
  );
  return found.rows[0];
}

/** What the collect's check gave: the status of an order that is failed or complete, or a pending order and the provider's answer. */
type Collected = { readonly settled: "failed" | "complete" } | { readonly order: VerificationOrder; readonly collected: BankIdCollected };

export const collectBankIdVerificationHandler = handlePerson<typeof collectBankIdVerification, Collected>(
  collectBankIdVerification,
  async ({ tx, now, services, checked, context }, { params }): Promise<Answer<BankIdVerificationStatus>> => {
    if ("settled" in checked) {
      return ok({ status: checked.settled });
    }
    const { order, collected } = checked;
    const at = now();
    switch (collected.status) {
      case "pending":
        return ok({ status: "pending", hintCode: collected.hintCode, qrData: freshQrData(services.installKey, order, at) });
      case "failed":
        await tx.query("SELECT access.fail_bankid_order($1, $2)", [order.order_id, at]);
        return ok({ status: "failed", hintCode: collected.hintCode });
      case "complete": {
        const done = await tx.query<{ status: "complete" | "failed" | null }>("SELECT access.complete_bankid_verification($1, $2, $3) AS status", [
          order.order_id,
          collected.personalIdentityNumber,
          at,
        ]);
        // A SELECT of one function call gives one row: the order's new status, or NULL when a collect at the same time completed it first.
        const status = (done.rows as [{ readonly status: "complete" | "failed" | null }])[0].status;
        if (status !== null) {
          return ok({ status });
        }
        // A collect at the same time completed or failed it, or the identity is active no more: the order as it is now, or none.
        const current = await verificationOrder(tx, params.orderId, sessionBinding(collectBankIdVerification.operationId, context.credential), at);
        return current === undefined ? refused(ORDER_UNKNOWN) : ok({ status: current.status });
      }
    }
  },
  {
    check: async (call, { params }): Promise<Answer<Collected>> => {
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
      // A failed or complete order asks the provider nothing more.
      if (order.status !== "pending") {
        return ok({ settled: order.status });
      }
      return ok({ order, collected: await provider.collect(order.order_ref) });
    },
  },
);
