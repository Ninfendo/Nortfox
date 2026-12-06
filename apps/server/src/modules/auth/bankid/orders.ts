// SPDX-License-Identifier: AGPL-3.0-only

// What the BankID sign-in and the BankID verification share (plan 2.16):
// how long an order works, the refusal of an install with no provider, and
// the order's QR start secret, which access.bankid_orders keeps only sealed,
// under the install key, for its order alone. The browser gets NortFox's own
// order id (nfb_), the auto-start token and the QR data of the moment, never
// the secret: each collect computes fresh QR data from the secret, the
// qrStartToken and the seconds since the provider answered the start.

import type { BankIdOrder } from "@nortfox/contract";
import type { RuleRefusal } from "../../../api/operation.ts";
import type { InstallKey } from "../../../auth/install-key.ts";
import { open, seal } from "../../../auth/secret-box.ts";
import { qrData, type BankIdStarted } from "./provider.ts";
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
 * before the provider, so 500 and a report.
 */
export function startAddress(ipAddress: string | undefined): string {
  if (ipAddress === undefined) {
    throw new Error("A BankID order starts only with the address of the person's request, and this request has none.");
  }
  return ipAddress;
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

/** The answer of a start: NortFox's order id, the auto-start token, and the QR data at the start. */
export function orderAnswer(orderId: string, started: BankIdStarted): BankIdOrder {
  return { orderId, autoStartToken: started.autoStartToken, qrData: qrData(started.qrStartToken, started.qrStartSecret, 0) };
}
