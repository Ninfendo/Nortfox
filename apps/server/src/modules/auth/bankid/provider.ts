// SPDX-License-Identifier: AGPL-3.0-only

// The BankID provider (plan 2.16; slice 2f, plan F8 and F9): the one door
// from NortFox to a BankID service. It follows the BankID relying party API's
// auth, collect and cancel. The real provider is relying-party.ts, over
// mutual TLS. An install has one only when its settings set it up; until
// then the BankID operations refuse with 422 bankid-not-configured (Services
// in api/operation.ts). The fake of the tests (in apps/server/test) is test
// support only and never ships in the image: a shipped fake would let anyone
// sign in as anyone.
//
// A personnummer goes in and out in NortFox's own form, twelve digits with a
// hyphen; a provider writes it as its service takes it. The server keeps the
// provider's order reference, the qrStartToken, the time of the start and the
// QR start secret, sealed, in access.bankid_orders, and computes fresh QR
// data from them at each collect, as BankID's animated QR code asks
// (qrData). The browser gets NortFox's own order id (nfb_) instead of the
// order reference. Of a complete order the provider gives only the
// personnummer and the address that BankID saw on the device: never a name.
//
// A provider's error can carry what must never reach a log, such as a
// personnummer in its message. So guardedBankId catches every error at the
// interface and throws a plain one instead, which names only the call, the
// error's source, its kind and its status, with no message and no cause of
// the provider's. The source says whose the kind is. bankid: BankID's own
// errorCode, or the code its HTTP status stands for (a RelyingPartyError).
// transport: one of four fixed kinds, a failed connection, a time-out, a TLS
// failure or an unreadable answer. other: any other error, whose kind is its
// class name, which is never read as BankID's code. A start and a collect
// answer it by the table of bankid/errors.ts: BankID's own errors with 422,
// 502 or 503 at a start, and at a collect with 502, or pending while BankID
// is down for maintenance; an error of NortFox's own is thrown on, so the
// runner answers 500 and reports it once (api/report.ts). An error of a
// cancel is reported, and never answered.

import { createHmac } from "node:crypto";

/** How the person uses BankID: the app on another device, by the QR code, or the app on this device, by a link. */
export type BankIdKind = "other-device" | "this-device";

/** What a BankID order starts with: the address of the person's request, the kind, and for a verification the personnummer and the text the BankID app shows. */
export interface BankIdStart {
  /** The address the person's request came from, which BankID asks for. A start with none is refused before the provider. */
  readonly endUserIp: string;
  /** The kind of order. BankID's API has no field for it: the fake records it. */
  readonly kind: BankIdKind;
  /** For an order on this device: the address that the BankID app opens when the person is done, built by the server. */
  readonly returnUrl?: string;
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

/** The provider's answer to a collect: still pending, failed, or complete with the personnummer that signed and the address BankID saw on the device. The hint code says why. */
export type BankIdCollected =
  | { readonly status: "pending"; readonly hintCode: string }
  | { readonly status: "failed"; readonly hintCode: string }
  | { readonly status: "complete"; readonly personalIdentityNumber: string; readonly deviceIpAddress: string };

/** A BankID service, as NortFox calls it. */
export interface BankIdProvider {
  start(order: BankIdStart): Promise<BankIdStarted>;
  collect(orderRef: string): Promise<BankIdCollected>;
  cancel(orderRef: string): Promise<void>;
}

/** The calls of a provider. */
type ProviderCall = keyof BankIdProvider;

/** Whose a provider error's kind is: BankID's code, a failure on the way to BankID, or any other error. */
export type BankIdErrorSource = "bankid" | "transport" | "other";

/**
 * The relying party's error (plan F8): BankID's code and the HTTP status, or
 * a fixed kind of the transport. Its message is made of those alone, never
 * of BankID's details.
 */
export class RelyingPartyError extends Error {
  readonly source: "bankid" | "transport";
  readonly code: string;
  readonly status: number | undefined;

  constructor(code: string, status: number | undefined, source: "bankid" | "transport" = "bankid") {
    super(source === "bankid" ? `BankID answered ${code}, status ${String(status)}.` : `The call to BankID failed: ${code}.`);
    this.name = "RelyingPartyError";
    this.source = source;
    this.code = code;
    this.status = status;
  }
}

/** A provider's error as the server throws it on: the call, the error's source, kind and status, and nothing of its message. */
export class BankIdProviderError extends Error {
  readonly call: ProviderCall;
  readonly source: BankIdErrorSource;
  readonly kind: string;
  readonly status: number | undefined;

  constructor(call: ProviderCall, source: BankIdErrorSource, kind: string, status: number | undefined) {
    super(`The BankID provider's ${call} failed: ${kind} (${source})${status === undefined ? "" : `, status ${String(status)}`}.`);
    this.name = "BankIdProviderError";
    this.call = call;
    this.source = source;
    this.kind = kind;
    this.status = status;
  }
}

/** The kind of a thrown value that is no error of BankID's: an Error's class name, in letters and digits only, or the value's type. */
function otherKindOf(error: unknown): string {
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

/**
 * The source, kind and status of a thrown value. A provider error that is
 * guarded already keeps its own, so a provider guarded twice keeps BankID's
 * code; a RelyingPartyError gives its source and code; any other value has
 * the source other.
 */
function kindOf(error: unknown): { readonly source: BankIdErrorSource; readonly kind: string; readonly status: number | undefined } {
  if (error instanceof BankIdProviderError) {
    return { source: error.source, kind: error.kind, status: error.status };
  }
  if (error instanceof RelyingPartyError) {
    return { source: error.source, kind: error.code, status: error.status };
  }
  return { source: "other", kind: otherKindOf(error), status: statusOf(error) };
}

/** Runs one call of the provider, and throws any of its errors on as a BankIdProviderError. */
async function guarded<T>(call: ProviderCall, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const { source, kind, status } = kindOf(error);
    throw new BankIdProviderError(call, source, kind, status);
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
