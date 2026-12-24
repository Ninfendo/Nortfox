// SPDX-License-Identifier: AGPL-3.0-only

// How a BankID start and a BankID collect answer the provider's error (slice
// 2f, issue section 6; plan F27 and 2.14). The provider's error comes as a
// BankIdProviderError (provider.ts): its source and its kind say whose it is.
// The table below gives each its answer:
//
// - BankID's alreadyInProgress, an order for the personnummer that is in
//   progress already: at a start 422 bankid-already-in-progress, with no
//   report. BankID's API does not give it at a collect; there it is an error
//   of NortFox's own, below.
// - BankID's failure: requestTimeout, internalError, a code that the table
//   does not know, and the transport's connection, timeout and
//   unreadable-answer: 502 bankid-failed, which is final. At a collect the
//   order fails, and BankID's cancel is asked. It is reported, by its kind
//   and status alone.
// - BankID's maintenance: at a start 503 bankid-unavailable, with
//   Retry-After; at a collect pending with the kept hint code, and the third
//   in a row fails the order with 502. It is not reported.
// - An error of NortFox's own: BankID's invalidParameters, unauthorized,
//   notFound, methodNotAllowed and unsupportedMediaType, the transport's tls,
//   and any error of the source other: 500 internal-error, reported once. At a
//   collect the order fails with the own-error mark, so each later collect
//   answers 500 again, with a new error id and a notice of its own.
// - One answer of BankID's is no error of NortFox's own at a collect whose
//   claim took over a lease that no note ended (0022): invalidParameters.
//   BankID answers a completed or a failed order once, and refuses every
//   further collect of it with that code, so the earlier collect may have got
//   the order's end, and its write may still wait for the database. So the
//   order does not fail: the collect answers from the order as it is, the
//   earlier collect's write still completes or fails it, and an order that
//   nothing writes ends at its end. It is reported, by its kind and status
//   alone. No other answer of BankID's says that about an order, so every
//   other error of such a collect answers as above.
//
// An error of BankID's cancel is reported, after the answer, and never
// answered.

import { bankIdFailed, bankIdUnavailable, refused, type Answer, type Later, type RuleRefusal } from "../../../api/operation.ts";
import { BankIdProviderError, type BankIdProvider } from "./provider.ts";
import { message } from "@nortfox/i18n";

/** The seconds that a start waits while BankID is down for maintenance (provisional: BankID gives none; the comment of issue #153, item 4). */
export const BANKID_RETRY_AFTER_SECONDS = 5;

/** How many of BankID's maintenance answers in a row a collect takes: the last of them fails the order (the issue's reading of BankID's "repeatedly"). */
export const MAINTENANCE_LIMIT = 3;

/** How a provider's error answers: by the table of the issue's section 6. */
export type ErrorAnswer = "already-in-progress" | "bankid-failed" | "maintenance" | "own-error";

/** BankID's codes, by how each answers. A code that is not here is one BankID may add later: its failure. */
const BY_BANKID_CODE: ReadonlyMap<string, ErrorAnswer> = new Map([
  ["alreadyInProgress", "already-in-progress"],
  ["requestTimeout", "bankid-failed"],
  ["internalError", "bankid-failed"],
  ["maintenance", "maintenance"],
  ["invalidParameters", "own-error"],
  ["unauthorized", "own-error"],
  ["notFound", "own-error"],
  ["methodNotAllowed", "own-error"],
  ["unsupportedMediaType", "own-error"],
]);

/** The transport's fixed kinds, by how each answers. A refused certificate comes as tls, and is NortFox's own. */
const BY_TRANSPORT_KIND: ReadonlyMap<string, ErrorAnswer> = new Map([
  ["connection", "bankid-failed"],
  ["timeout", "bankid-failed"],
  ["unreadable-answer", "bankid-failed"],
  ["tls", "own-error"],
]);

/** How the provider's error `error` answers. Any error that is no BankIdProviderError is NortFox's own. */
export function errorAnswerOf(error: unknown): ErrorAnswer {
  if (!(error instanceof BankIdProviderError)) {
    return "own-error";
  }
  switch (error.source) {
    case "bankid":
      return BY_BANKID_CODE.get(error.kind) ?? "bankid-failed";
    case "transport":
      return BY_TRANSPORT_KIND.get(error.kind) ?? "own-error";
    case "other":
      return "own-error";
  }
}

/**
 * What a collect's claim of the right to ask gave (access.claim_bankid_collect,
 * 0022): the claim, or a claim that took over an earlier collect's lease, which
 * ended with no note, and BankID has not answered pending since.
 */
export type AskClaim = "claimed" | "taken-over";

/**
 * How the provider's error `error` answers at a collect whose claim gave
 * `claim`: by the table, but for BankID's invalidParameters after a takeover,
 * which says that BankID may have given the order's end to the earlier collect.
 */
export function collectErrorAnswerOf(error: unknown, claim: AskClaim): ErrorAnswer | "answered-before" {
  const refusedAgain = error instanceof BankIdProviderError && error.source === "bankid" && error.kind === "invalidParameters";
  return claim === "taken-over" && refusedAgain ? "answered-before" : errorAnswerOf(error);
}

/** The refusal of a start while BankID has an order for the personnummer in progress already. */
const ALREADY_IN_PROGRESS: RuleRefusal = {
  code: "bankid-already-in-progress",
  detail: message("problem.bankid-already-in-progress"),
};

/** Reports `error` after the answer, as the server reports an error that it answers with no 500. */
export function reportLater(later: Later, error: unknown): void {
  later(() => Promise.reject(error instanceof Error ? error : new Error(String(error))));
}

/**
 * A BankID start, `run`, with its provider's error answered by the table:
 * 422, 502 with a report, 503 with Retry-After, or the error thrown on, which
 * the surface answers with 500 and reports. Only the provider's start gives
 * such an error; every other error is thrown on as it is.
 */
export async function answeringStart<T>(later: Later, run: () => Promise<Answer<T>>): Promise<Answer<T>> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof BankIdProviderError) || error.call !== "start") {
      throw error;
    }
    switch (errorAnswerOf(error)) {
      case "already-in-progress":
        return refused(ALREADY_IN_PROGRESS);
      case "bankid-failed":
        reportLater(later, error);
        return bankIdFailed();
      case "maintenance":
        return bankIdUnavailable(BANKID_RETRY_AFTER_SECONDS);
      case "own-error":
        throw error;
    }
  }
}

/** A BankID start's handler or check, `start`, with its provider's error answered by the table (answeringStart). */
export function startAnswers<Call extends { readonly later: Later }, In, T>(start: (call: Call, input: In) => Promise<Answer<T>>): (call: Call, input: In) => Promise<Answer<T>> {
  return (call, input) => answeringStart(call.later, () => start(call, input));
}

/** Asks BankID's cancel for an order that NortFox has failed: an error of it is reported after the answer, and never answered. */
export async function cancelAtBankId(provider: BankIdProvider, orderRef: string, later: Later): Promise<void> {
  try {
    await provider.cancel(orderRef);
  } catch (error) {
    reportLater(later, error);
  }
}

/**
 * The error that a later collect of an order that NortFox failed on its own
 * error throws, so it answers 500 with a new error id: a notice of its own,
 * which names no error of the provider's, since that was reported once.
 */
export function ownErrorAgain(): Error {
  return new Error("A BankID order that failed on an error of NortFox's own at an earlier collect was collected again.");
}
