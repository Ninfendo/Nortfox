// SPDX-License-Identifier: AGPL-3.0-only

// What the BankID sign-in and the BankID verification share (plan 2.16;
// slice 2f, plan 2.11, 2.12 and F16 to F21): how long an order works, the
// refusal of an install with no provider, the order's QR start secret, and
// for an order for this device its nonce, its return URL and its start
// address. access.bankid_orders keeps the QR start secret and the start
// address only sealed, under the install key, for their order alone, and the
// nonce only as its hash. The browser gets NortFox's own order id (nfb_) and
// the order's kind, and by the kind either the QR data of the moment or the
// auto-start token, never the secret: each collect of an order for another
// device computes fresh QR data from the secret, the qrStartToken and the
// seconds since the provider answered the start. The nonce goes to BankID
// only inside the return URL, which the BankID app opens when the person is
// done, and comes back in a collect's body. A collect asks the provider at
// most once every two seconds per order (access.claim_bankid_collect; plan
// F23): one that may not ask answers pending with the hint code that the
// order kept, BankID's last, and the QR data of its own second. A claim holds
// the order for its whole ask and the write of its answer: its lease ends at
// the claim's time plus a second, the provider's time-out and ten seconds for
// the write, the ask starts within that second or not at all, and the note of
// a pending answer sets the last ask back to the answer's time (0020). A
// write that waits longer lets a second collect take the lease over, and its
// claim tells so (0022): then BankID's invalidParameters fails nothing, and
// the first collect's write still ends the order (bankid/errors.ts). A hint
// code that the order cannot keep, of another form or a pending order's code
// for a failed one, is left out of the answer too, and reported (issue
// section 6).

import { BANKID_RETURN_URL_MAX, HINT_CODE_FORM, fieldIssue, type BankIdKind, type BankIdOrder, type FieldIssue } from "@nortfox/contract";
import type { Later, RuleRefusal } from "../../../api/operation.ts";
import { reportLater, type AskClaim } from "./errors.ts";
import type { InstallKey } from "../../../auth/install-key.ts";
import { open, seal } from "../../../auth/secret-box.ts";
import { newToken, tokenHash } from "../../../auth/tokens.ts";
import { checkDeviceAddress, normalisedAddress } from "./address.ts";
import { qrData, type BankIdStarted } from "./provider.ts";
import { REQUEST_TIMEOUT_MS } from "./relying-party.ts";
import { message } from "@nortfox/i18n";

/** An order works this long from the provider's answer to its start: as long as the login cookie (auth/cookies.ts). The provider ends a pending order sooner by itself. */
export const BANKID_ORDER_MS = 10 * 60 * 1000;

/** The refusal of every BankID operation on an install with no BankID provider. */
export const BANKID_NOT_CONFIGURED: RuleRefusal = {
  code: "bankid-not-configured",
  detail: message("problem.bankid-not-configured"),
};

/**
 * The address that a start sends BankID as endUserIp: the person's own, as
 * the request gives it (api/rate-limit.ts, clientAddress). A request with
 * none, which a server on Node never gives, is the server's fault: a throw
 * before the provider, so 500 and a report. A socket's link-local IPv6
 * address can carry its zone, %eth0, which names the server's own interface
 * and is no part of the person's address: BankID gets the address without
 * it, as the order seals it.
 */
export function startAddress(ipAddress: string | undefined): string {
  if (ipAddress === undefined) {
    throw new Error("A BankID order starts only with the address of the person's request, and this request has none.");
  }
  return ipAddress.replace(/%.*$/s, "");
}

/** The row an order's QR start secret is sealed for: the provider's order reference. */
export function qrContext(orderRef: string): string[] {
  return ["bankid-qr", orderRef];
}

/** The row that the start address of an order for this device is sealed for, under the purpose provider-secret v1: the provider's order reference. */
export function startAddressContext(orderRef: string): string[] {
  return ["bankid-start-address", orderRef];
}

/** The QR start secret of an order, sealed under the install key for that order alone. */
export function sealQrSecret(installKey: InstallKey, started: BankIdStarted): Buffer {
  return seal(installKey, "provider-secret v1", Buffer.from(started.qrStartSecret, "utf8"), qrContext(started.orderRef));
}

/** An order as access.bankid_login_order and access.bankid_verification_order give what its QR code needs. */
export interface QrSource {
  readonly order_ref: string;
  readonly qr_start_token: string;
  readonly qr_start_secret: Buffer;
  readonly started_at: Date;
}

/**
 * The QR data of an order at `at`. A secret that does not open with the
 * install key is the server's fault, not the person's: the error names the
 * key ids, never the secret, and the answer is 500.
 */
export function freshQrData(installKey: InstallKey, order: QrSource, at: Date): string {
  const secret = open(installKey, "provider-secret v1", order.qr_start_secret, qrContext(order.order_ref));
  if (secret === undefined) {
    throw new Error(
      `A BankID order's QR start secret does not open with the install secret of key id ${String(installKey.keyId)}. Its sealed form names key id ${String(order.qr_start_secret[1])}.`,
    );
  }
  return qrData(order.qr_start_token, secret.toString("utf8"), (at.getTime() - order.started_at.getTime()) / 1000);
}

/**
 * How long after its claim's time a collect may still start its ask of the
 * provider: a second. The claim's write can wait for a connection of the
 * database's pool, and a collect whose claim waited longer asks nothing, so
 * the ask's time-out always ends in time to leave the answer's write its
 * share of the lease.
 */
export const BANKID_ASK_START_MS = 1000;

/**
 * How long a claim's lease holds the order after the provider's time-out, for
 * NortFox's own write of the answer: as long as the time-out itself. A
 * complete or a failed answer has no note: its write moves the order out of
 * pending, and BankID answers such an order once. So a second collect does not
 * ask while that write waits for the database this long. A write that waits
 * longer, as behind another transaction's lock, lets one ask, and BankID
 * answers it invalidParameters: its claim took the lease over, so the order
 * does not fail (collectErrorAnswerOf, errors.ts).
 */
export const BANKID_ANSWER_WRITE_MS = 10_000;

/**
 * How long a collect's claim holds the order while it asks the provider and
 * writes the answer: the second its ask may wait to start, the provider's own
 * time-out (relying-party.ts), and the answer's write, so no second collect
 * asks before the lease ends. The note of a pending answer sets the last ask
 * back to the answer's time, and the write of any other answer moves the
 * order out of pending. So a lease lasts to its end only when neither comes
 * within it: after a crash, or when the write waits longer. The next claim
 * then takes it over (0022).
 */
export const BANKID_ASK_LEASE_MS = BANKID_ASK_START_MS + REQUEST_TIMEOUT_MS + BANKID_ANSWER_WRITE_MS;

/** A collect's claimed ask of the provider: what its claim gave, and the end of its lease. */
export interface Ask {
  readonly claim: AskClaim;
  readonly lease: Date;
}

/** The end of the lease of a claim at `at`. */
export function leaseEnd(at: Date): Date {
  return new Date(at.getTime() + BANKID_ASK_LEASE_MS);
}

/** Whether the ask of a claim at `claimed` may start at `now`: within BANKID_ASK_START_MS of the claim, so its time-out ends BANKID_ANSWER_WRITE_MS before the lease. */
export function askStartsInTime(claimed: Date, now: Date): boolean {
  return now.getTime() - claimed.getTime() <= BANKID_ASK_START_MS;
}

/**
 * BankID's pending codes, which no failed order keeps (0019's
 * bankid_orders_failed_code lists them with their source): those of BankID's
 * Collect page and of the status table of issue #153's section 9.
 */
const PENDING_CODES: ReadonlySet<string> = new Set([
  "outstandingTransaction",
  "noClient",
  "started",
  "userSign",
  "processing",
  "userMrtd",
  "userFace",
  "userStepUp",
  "userCallConfirm",
]);

/** What the server reports of a hint code that it leaves out: never the code. */
const ODD_HINT_CODE = "BankID gave a hint code that NortFox does not keep: of another form than letters, 1 to 64, or a pending order's code for a failed order. The answer leaves it out.";

/**
 * BankID's hint code of a pending or a failed answer as the order keeps it,
 * and as the answer gives it: letters, 1 to 64, as the contract's hintCode
 * and the table's bankid_orders_hint_code_form hold it; and for a failed
 * order none of BankID's pending codes, as bankid_orders_failed_code holds
 * it. Any other code is left out, and reported once after the answer,
 * without the code.
 */
export function keptHintCode(hintCode: string, status: "pending" | "failed", later: Later): string | null {
  if (HINT_CODE_FORM.test(hintCode) && !(status === "failed" && PENDING_CODES.has(hintCode))) {
    return hintCode;
  }
  reportLater(later, new Error(ODD_HINT_CODE));
  return null;
}

/** What a pending answer of a collect gives, of a sign-in and a verification alike. */
export interface PendingAnswer {
  readonly status: "pending";
  readonly hintCode?: string;
  readonly qrData?: string;
}

/**
 * A collect's answer of a pending order: the hint code, BankID's of this
 * ask or the one the order kept, when there is one; and for an order for
 * another device the QR data of `at`, its own second.
 */
export function pendingAnswer(installKey: InstallKey, order: QrSource & { readonly kind: BankIdKind }, hintCode: string | null, at: Date): PendingAnswer {
  return {
    status: "pending",
    ...(hintCode === null ? {} : { hintCode }),
    ...(order.kind === "other-device" ? { qrData: freshQrData(installKey, order, at) } : {}),
  };
}

/**
 * The answer of a start, by the order's kind: NortFox's order id and the
 * kind, and the QR data at the start for an order for another device, or the
 * auto-start token for one for this device. So no answer of an order for
 * another device holds the auto-start token, and no app link for it can be
 * passed on.
 */
export function orderAnswer(orderId: string, kind: BankIdKind, started: BankIdStarted): BankIdOrder {
  return kind === "other-device"
    ? { orderId, kind, qrData: qrData(started.qrStartToken, started.qrStartSecret, 0) }
    : { orderId, kind, autoStartToken: started.autoStartToken };
}

/**
 * The return URL of an order for this device, which the BankID app opens
 * when the person is done: the install's origin, the path, and the nonce in
 * the fragment. The path is the one the start gave, read as a URL reads it,
 * so a character that a URL writes encoded goes so, and it stays a path of
 * the install's origin. A URL over BankID's 512 characters gives the field
 * problem at /returnPath, and nothing is started.
 */
export function returnUrlOf(publicOrigin: string, returnPath: string, nonce: string): { readonly returnUrl: string } | { readonly problems: FieldIssue[] } {
  const returnUrl = `${new URL(returnPath, publicOrigin).href}#nonce=${nonce}`;
  return returnUrl.length > BANKID_RETURN_URL_MAX
    ? { problems: [fieldIssue("return-url-too-long", "/returnPath", { maximum: BANKID_RETURN_URL_MAX })] }
    : { returnUrl };
}

/** Whether `nonce`, which a collect brought, is the order's: an order for another device has none, so every nonce is wrong for it. */
export function nonceMatches(nonceHash: Buffer | null, nonce: string): boolean {
  return nonceHash?.equals(tokenHash(nonce)) ?? false;
}

/** The start address of an order for this device, in the form the device address check reads (address.ts), sealed under the install key for that order alone. */
export function sealStartAddress(installKey: InstallKey, orderRef: string, startAddress: string): Buffer {
  return seal(installKey, "provider-secret v1", Buffer.from(normalisedAddress(startAddress), "utf8"), startAddressContext(orderRef));
}

/** The start address of an order for this device, opened in memory for the device address check. One that does not open is the server's fault, as a QR start secret's is. */
export function openStartAddress(installKey: InstallKey, orderRef: string, sealed: Buffer): string {
  const address = open(installKey, "provider-secret v1", sealed, startAddressContext(orderRef));
  if (address === undefined) {
    throw new Error(
      `A BankID order's start address does not open with the install secret of key id ${String(installKey.keyId)}. Its sealed form names key id ${String(sealed[1])}.`,
    );
  }
  return address.toString("utf8");
}

/** The return path of an order for this device when its start gives none: the login page for a sign-in, the person's own page for a verification. */
export const DEFAULT_RETURN_PATHS = { login: "/login", verification: "/me" } as const;

/** What the start of an order for this device adds: the nonce, which only the return URL carries to BankID, and the return URL. */
export interface ThisDeviceStart {
  readonly nonce: string;
  readonly returnUrl: string;
}

/**
 * A new nonce and the return URL of an order for this device, from the
 * start's return path: undefined for an order for another device, or the
 * field problem of a return URL over BankID's 512 characters.
 */
export function thisDeviceStart(
  publicOrigin: string,
  kind: BankIdKind,
  returnPath: string,
): ThisDeviceStart | { readonly problems: FieldIssue[] } | undefined {
  if (kind !== "this-device") {
    return undefined;
  }
  const nonce = newToken("bankidNonce");
  const url = returnUrlOf(publicOrigin, returnPath, nonce);
  return "problems" in url ? url : { nonce, returnUrl: url.returnUrl };
}

/** What a report says of a device address check that was skipped: its reason, and never an address. */
export function addressCheckSkipped(reason: "private" | "family"): string {
  return `A BankID order for this device skipped its device address check: ${reason}.`;
}

/**
 * An order as the device address check reads it: its kind, its reference,
 * and its sealed start address, which an order for this device always has
 * and one for another device never (the table's bankid_orders_this_device_form).
 */
export type AddressSource =
  | { readonly kind: "other-device"; readonly order_ref: string; readonly start_address: null }
  | { readonly kind: "this-device"; readonly order_ref: string; readonly start_address: Buffer };

/**
 * Whether the device that signed an order may complete it (address.ts): an
 * order for another device always; one for this device unless BankID saw
 * the device at another address than its public start address of the same
 * family. The start address is opened in memory, and BankID's address is
 * compared once and kept nowhere. A skipped check is reported after the
 * answer, with its reason and no address.
 */
export function devicePasses(installKey: InstallKey, order: AddressSource, deviceIpAddress: string, later: Later): boolean {
  if (order.kind === "other-device") {
    return true;
  }
  const check = checkDeviceAddress(openStartAddress(installKey, order.order_ref, order.start_address), deviceIpAddress);
  if (check.outcome === "skip") {
    later(() => Promise.reject(new Error(addressCheckSkipped(check.reason))));
  }
  return check.outcome !== "differ";
}
