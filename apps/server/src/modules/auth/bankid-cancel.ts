// SPDX-License-Identifier: AGPL-3.0-only

// What the BankID sign-in's and the BankID verification's cancels share
// (slice 2f, issue section 5; the owner's answer 2; plan F26, 2.11 step 5 and
// 2.13): the table's two ways to cancel, and BankID's cancel after them. The
// operations are cancelBankIdLogin (auth/bankid-login.ts) and
// cancelBankIdVerification (users/bankid-verification.ts).
//
// - A cancel of one order (access.cancel_bankid_login or
//   access.cancel_bankid_verification) fails a pending order at NortFox first,
//   so a collect at the same time finds it failed, and then asks BankID's
//   cancel with the order reference that the table gave; it fails a held
//   order, and a sign-in at the first login's password step, at NortFox
//   alone, keeping no personnummer and, for a sign-in, no identity. A failed
//   order, and a verification's complete one, stay as they are. Each answers
//   204; an order that is unknown, used, past its end, or another browser's
//   or session's, 422.
// - A new start first cancels the same browser's or session's own pending
//   and held orders (access.cancel_own_bankid_orders), and asks BankID's
//   cancel for each pending one, before it asks BankID to start the new one.
//   So a verification never meets BankID's alreadyInProgress for its own
//   earlier order.
//
// An error of BankID's cancel is reported after the answer, and changes
// nothing (bankid/errors.ts).

import type { Later } from "../../api/operation.ts";
import type { Queryable } from "../../db/database.ts";
import { cancelAtBankId } from "./bankid/errors.ts";
import type { BankIdProvider } from "./bankid/provider.ts";

/** What a cancel of one order gave: ask BankID's cancel with the reference, failed at NortFox alone, unchanged, or no order that works here. */
export type Cancelled =
  | { readonly outcome: "cancel-at-bankid"; readonly order_ref: string }
  | { readonly outcome: "failed-here" | "unchanged" | "unknown"; readonly order_ref: null };

/** The purposes of an order, each with the table's function that cancels one of it. */
const CANCEL_FUNCTIONS = { login: "access.cancel_bankid_login", verification: "access.cancel_bankid_verification" } as const;

/**
 * Cancels the live order whose id hashes to `tokenHash`, bound to the login
 * cookie or the session whose hash is `bindingHash`, in `tx`: a
 * verification's only as its person, which the transaction names.
 */
export async function cancelOrder(tx: Queryable, purpose: keyof typeof CANCEL_FUNCTIONS, tokenHash: Buffer, bindingHash: Buffer, at: Date): Promise<Cancelled> {
  const cancelled = await tx.query<Cancelled>(`SELECT outcome, order_ref FROM ${CANCEL_FUNCTIONS[purpose]}($1, $2, $3)`, [tokenHash, bindingHash, at]);
  // The function gives one row, always.
  return (cancelled.rows as [Cancelled])[0];
}

/** Fails the browser's or the session's own pending and held orders of `purpose` at a new start, in `tx`, and gives the pending ones' references, for BankID's cancel. */
export async function cancelOwnOrders(tx: Queryable, purpose: keyof typeof CANCEL_FUNCTIONS, bindingHash: Buffer, at: Date): Promise<string[]> {
  const own = await tx.query<{ order_ref: string }>("SELECT order_ref FROM access.cancel_own_bankid_orders($1, $2, $3)", [purpose, bindingHash, at]);
  return own.rows.map((row) => row.order_ref);
}

/** Asks BankID's cancel for each order reference, one after another; each error is reported after the answer. */
export async function cancelEachAtBankId(provider: BankIdProvider, orderRefs: readonly string[], later: Later): Promise<void> {
  for (const orderRef of orderRefs) {
    await cancelAtBankId(provider, orderRef, later);
  }
}
