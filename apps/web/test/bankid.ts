// SPDX-License-Identifier: AGPL-3.0-only

// The server's half of a BankID sign-in, made up: the tests of the login
// page's BankID view give its four operations to the made-up client
// (fake-client.ts). By itself each start gives a new order and each collect
// says that it waits, with another QR code when the order is for another
// device. A test replaces an answer, and reads the calls that the page made,
// in order, each with the number of its order and what it sent beside: the
// ids, the codes and the tokens are made up, and nothing here is BankID's own.

import type { BankIdLoginStatus, BankIdOrder, Operations } from "@nortfox/client";

/** The id of the server's order `number`: 1 for the first that it started. */
export const orderId = (number: number): string => `nfb_made-up-order-${String(number)}`;

/** The data of the order's QR code after `collects` collects: another each time. */
export const qrCode = (number: number, collects: number): string => `bankid.made-up-code-of-order-${String(number)}.${String(collects)}.made-up`;

/** What starts the BankID app on this device for the order `number`: only an order for this device has it. */
export const autoStartToken = (number: number): string => `made-up-auto-start-token-of-order-${String(number)}`;

/** The nonce in the return URL of the order `number`, in the server's form: only an order for this device has one. */
export const nonceOfOrder = (number: number): string => `nfn_${`MadeUpNonceOfOrder-${String(number)}_`.padEnd(43, "0")}`;

export interface BankIdServer {
  /** The four operations, for the test's client. */
  readonly operations: Pick<Operations, "startBankIdLogin" | "collectBankIdLogin" | "cancelBankIdLogin" | "confirmBankIdLogin">;
  /** Each call, such as "start other-device", "start this-device returnPath=/login", "collect 1", "cancel 1" and "confirm 1 with the password". */
  readonly calls: string[];
  /** The calls since the last time that they were asked for. */
  readonly newCalls: () => string[];
  /** How many collects each order had, by its number. */
  readonly collects: (number: number) => number;
  /** Answers a start, with the order that a start gives by itself. */
  start: (order: BankIdOrder) => Promise<BankIdOrder>;
  /** Answers a collect of the order `number`, with the answer that a collect gives by itself. */
  collect: (pending: BankIdLoginStatus, number: number) => Promise<BankIdLoginStatus>;
  /** Answers a cancel. */
  cancel: () => Promise<void>;
  /** Answers the first login's password step. */
  confirm: (password: string) => Promise<void>;
}

/** A made-up server whose orders wait for the person's app. */
export function bankIdServer(): BankIdServer {
  const calls: string[] = [];
  const collected = new Map<string, number>();
  // The orders for another device, which alone have a QR code.
  const withCode = new Set<string>();
  let started = 0;
  let read = 0;
  const numberOf = (id: string) => Number(id.slice(orderId(0).length - 1));
  /** What a call sent beside the kind or the id, each field with its value. */
  const besides = (rest: object) => Object.entries(rest).map(([name, value]) => `${name}=${String(value)}`);
  const server: BankIdServer = {
    calls,
    newCalls: () => {
      const since = calls.slice(read);
      read = calls.length;
      return since;
    },
    collects: (number) => collected.get(orderId(number)) ?? 0,
    start: (order) => Promise.resolve(order),
    collect: (pending) => Promise.resolve(pending),
    cancel: () => Promise.resolve(),
    confirm: () => Promise.resolve(),
    operations: {
      startBankIdLogin: ({ kind, ...rest }) => {
        started += 1;
        const id = orderId(started);
        calls.push(["start", kind, ...besides(rest)].join(" "));
        if (kind === "this-device") {
          return server.start({ orderId: id, kind, autoStartToken: autoStartToken(started) });
        }
        withCode.add(id);
        return server.start({ orderId: id, kind, qrData: qrCode(started, 0) });
      },
      collectBankIdLogin: ({ orderId: id, ...rest }) => {
        const number = numberOf(id);
        const count = (collected.get(id) ?? 0) + 1;
        collected.set(id, count);
        calls.push(["collect", String(number), ...besides(rest)].join(" "));
        return server.collect({ status: "pending", hintCode: "outstandingTransaction", ...(withCode.has(id) ? { qrData: qrCode(number, count) } : {}) }, number);
      },
      cancelBankIdLogin: ({ orderId: id }) => {
        calls.push(`cancel ${String(numberOf(id))}`);
        return server.cancel();
      },
      confirmBankIdLogin: ({ orderId: id, password }) => {
        calls.push(`confirm ${String(numberOf(id))} with ${password}`);
        return server.confirm(password);
      },
    },
  };
  return server;
}
