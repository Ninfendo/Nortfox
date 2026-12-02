// SPDX-License-Identifier: AGPL-3.0-only

// The BankID provider (plan 2.16): the one door from NortFox to a BankID
// service. It follows the BankID relying party API's auth, collect and
// cancel, so a real provider plugs in later (slice 2f). No provider ships
// before 2f: an install has none, and the five BankID operations refuse with
// 422 bankid-not-configured (Services in api/operation.ts). The fake of the
// tests (apps/server/test/bankid.ts) is test support only and never ships in
// the image: a shipped fake would let anyone sign in as anyone.
//
// A personnummer goes in and out in NortFox's own form, twelve digits with a
// hyphen; a provider writes it as its service takes it. The server keeps the
// provider's order reference, the qrStartToken, the time of the start and the
// QR start secret, sealed, in access.bankid_orders, and computes fresh QR
// data from them at each collect, as BankID's animated QR code asks
// (qrData). The browser gets NortFox's own order id (nfb_) instead of the
// order reference.
//
// A provider's error can carry what must never reach a log, such as a
// personnummer in its message. So guardedBankId catches every error at the
// interface and throws a plain one instead, which names only the call, the
// error's kind and its status, with no message and no cause of the
// provider's. The runner answers it with 500 and reports it (api/report.ts).

import { createHmac } from "node:crypto";

/** What a BankID order starts with: the address of the person's request, and for a verification the personnummer and the text the BankID app shows. */
export interface BankIdStart {
  /** The address the person's request came from, which BankID asks for. The server always knows it behind a socket. */
  readonly endUserIp: string | undefined;
  /** For a verification: the personnummer that must sign, in twelve digits with a hyphen. */
  readonly personalIdentityNumber?: string;
  /** The text the BankID app shows the person, as plain text, such as what a verification approves. */
  readonly userVisibleData?: string;
}

/** The provider's answer to a start: its order reference, the token that starts the BankID app on the same device, and what the QR code is made from. */
export interface BankIdStarted {
  readonly orderRef: string;
  readonly autoStartToken: string;
  readonly qrStartToken: string;
  readonly qrStartSecret: string;
}

/** The provider's answer to a collect: still pending, failed, or complete with the personnummer that signed. The hint code says why. */
export type BankIdCollected =
  | { readonly status: "pending"; readonly hintCode: string }
  | { readonly status: "failed"; readonly hintCode: string }
  | { readonly status: "complete"; readonly personalIdentityNumber: string; readonly name: string };

/** A BankID service, as NortFox calls it. */
export interface BankIdProvider {
  start(order: BankIdStart): Promise<BankIdStarted>;
  collect(orderRef: string): Promise<BankIdCollected>;
  cancel(orderRef: string): Promise<void>;
}

/** The calls of a provider. */
type ProviderCall = keyof BankIdProvider;

/** A provider's error as the server throws it on: the call, the error's kind and its status, and nothing of its message. */
export class BankIdProviderError extends Error {
  readonly call: ProviderCall;
  readonly kind: string;
  readonly status: number | undefined;

  constructor(call: ProviderCall, kind: string, status: number | undefined) {
    super(`The BankID provider's ${call} failed: ${kind}${status === undefined ? "" : `, status ${String(status)}`}.`);
    this.name = "BankIdProviderError";
    this.call = call;
    this.kind = kind;
    this.status = status;
  }
}

/** The kind of a thrown value: an Error's class name, in letters and digits only, or the value's type. */
function kindOf(error: unknown): string {
  if (error instanceof Error) {
    const name = error.constructor.name;
    return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : "Error";
  }
  return typeof error;
}

/** The HTTP status that a provider's error names, when it is a whole number from 100 to 599. */
function statusOf(error: unknown): number | undefined {
  const status = typeof error === "object" && error !== null ? (error as { readonly status?: unknown }).status : undefined;
  return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
}

/** Runs one call of the provider, and throws any of its errors on as a BankIdProviderError. */
async function guarded<T>(call: ProviderCall, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new BankIdProviderError(call, kindOf(error), statusOf(error));
  }
}

/** The provider with every error caught at the interface and thrown on with no message of its own (BankIdProviderError). */
export function guardedBankId(provider: BankIdProvider): BankIdProvider {
  return {
    start: (order) => guarded("start", () => provider.start(order)),
    collect: (orderRef) => guarded("collect", () => provider.collect(orderRef)),
    cancel: (orderRef) => guarded("cancel", () => provider.cancel(orderRef)),
  };
}

/**
 * The data of the animated QR code at `seconds` whole seconds after the
 * order's start, as BankID defines it: bankid, the qrStartToken, the
 * seconds, and the HMAC-SHA256 of the seconds under the QR start secret, in
 * hexadecimal. It holds no secret: only a code of one second.
 */
export function qrData(qrStartToken: string, qrStartSecret: string, seconds: number): string {
  const time = String(Math.max(0, Math.floor(seconds)));
  const code = createHmac("sha256", Buffer.from(qrStartSecret, "utf8")).update(time, "utf8").digest("hex");
  return `bankid.${qrStartToken}.${time}.${code}`;
}
