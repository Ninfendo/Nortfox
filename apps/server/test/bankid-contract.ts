// SPDX-License-Identifier: AGPL-3.0-only

// The contract of the BankID provider interface (issue, the plan's first
// done-when line; plan F12 and 2.6), as one suite that runs against each
// provider: the fake of the tests, and the relying party provider against
// the stand-in. A test drives each in its own way, through `drive`: it
// completes, fails, hints and errs an order as the fake or the stand-in
// does. The cases: a start gives the four tokens; a pending collect gives
// its hint code; a failed collect gives its hint code; a complete collect
// gives the personnummer as YYYYMMDD-NNNN and the device's address; a cancel
// ends a pending order; and an error becomes a BankIdProviderError through
// guardedBankId with BankID's code and status, and nothing of its details;
// and, since part 3a of slice 2f, a further collect of an order already
// answered failed or complete gives invalidParameters 400, as BankID's does.
// Every value is made up, and the personnummer is one of the fixture guard's
// list.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BankIdProviderError, guardedBankId, type BankIdProvider, type BankIdStart } from "../src/modules/auth/bankid/provider.ts";

/** How a test moves an order of the provider under test, as BankID would. */
export interface ProviderDriver {
  /** The person with `personalIdentityNumber` signs the order on a device that BankID saw at `deviceIpAddress`. */
  complete(orderRef: string, personalIdentityNumber: string, deviceIpAddress: string): void;
  /** The order fails with `hintCode`. */
  fail(orderRef: string, hintCode: string): void;
  /** A pending order answers with `hintCode`. */
  hint(orderRef: string, hintCode: string): void;
  /** The provider's next call fails as BankID's error `code` with `status`, whose details hold `details`. */
  errNext(code: string, status: number, details: string): void;
}

/** A provider under the contract, its driver, and what ends it. */
export interface ContractSubject {
  readonly provider: BankIdProvider;
  readonly drive: ProviderDriver;
  readonly close?: () => Promise<void>;
}

/** The personnummer of the contract: one of the fixture guard's list. */
const NUMBER = "20000101-2384";

/** A start of an order for another device, from a documentation address. */
const START: BankIdStart = { endUserIp: "192.0.2.20", kind: "other-device" };

/** Runs the contract against the provider that `make` gives. */
export function providerContract(name: string, make: () => Promise<ContractSubject>): void {
  describe(`the BankID provider contract: ${name}`, { timeout: 60_000 }, () => {
    let subject: ContractSubject;

    beforeAll(async () => {
      subject = await make();
    }, 60_000);

    afterAll(async () => {
      await subject.close?.();
    });

    it("a start gives the four tokens", async () => {
      const started = await subject.provider.start(START);
      expect(Object.keys(started).sort()).toEqual(["autoStartToken", "orderRef", "qrStartSecret", "qrStartToken"]);
      for (const token of Object.values(started)) {
        expect(token).toMatch(/^[\x21-\x7e]{16,255}$/);
      }
      expect(new Set(Object.values(started)).size).toBe(4);
      // A second start gives a new order.
      expect((await subject.provider.start(START)).orderRef).not.toBe(started.orderRef);
    });

    it("a pending collect gives its hint code", async () => {
      const { orderRef } = await subject.provider.start(START);
      expect(await subject.provider.collect(orderRef)).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
      subject.drive.hint(orderRef, "userSign");
      expect(await subject.provider.collect(orderRef)).toEqual({ status: "pending", hintCode: "userSign" });
    });

    it("a failed collect gives its hint code", async () => {
      const { orderRef } = await subject.provider.start(START);
      subject.drive.fail(orderRef, "expiredTransaction");
      expect(await subject.provider.collect(orderRef)).toEqual({ status: "failed", hintCode: "expiredTransaction" });
    });

    it("a complete collect gives the personnummer as YYYYMMDD-NNNN and the device's address", async () => {
      const { orderRef } = await subject.provider.start({ ...START, personalIdentityNumber: NUMBER });
      subject.drive.complete(orderRef, NUMBER, "203.0.113.44");
      expect(await subject.provider.collect(orderRef)).toEqual({ status: "complete", personalIdentityNumber: NUMBER, deviceIpAddress: "203.0.113.44" });
      const other = await subject.provider.start(START);
      subject.drive.complete(other.orderRef, NUMBER, "2001:db8:0:7::44");
      expect(await subject.provider.collect(other.orderRef)).toEqual({ status: "complete", personalIdentityNumber: NUMBER, deviceIpAddress: "2001:db8:0:7::44" });
    });

    it("a cancel ends a pending order", async () => {
      const { orderRef } = await subject.provider.start(START);
      await expect(subject.provider.cancel(orderRef)).resolves.toBeUndefined();
      expect(await subject.provider.collect(orderRef)).toEqual({ status: "failed", hintCode: "userCancel" });
    });

    it("an error becomes a BankIdProviderError through guardedBankId with BankID's code and status, and nothing of details", async () => {
      const guarded = guardedBankId(subject.provider);
      const details = `Made up: ${NUMBER}, ${NUMBER.replace("-", "")} and nf-contract-secret`;
      subject.drive.errNext("requestTimeout", 408, details);
      const atStart: unknown = await guarded.start(START).catch((caught: unknown) => caught);
      const { orderRef } = await subject.provider.start(START);
      subject.drive.errNext("invalidParameters", 400, details);
      const atCollect: unknown = await guarded.collect(orderRef).catch((caught: unknown) => caught);
      subject.drive.errNext("internalError", 500, details);
      const atCancel: unknown = await guarded.cancel(orderRef).catch((caught: unknown) => caught);
      expect(atStart).toBeInstanceOf(BankIdProviderError);
      expect(atStart).toMatchObject({ call: "start", source: "bankid", kind: "requestTimeout", status: 408 });
      expect(atCollect).toMatchObject({ call: "collect", source: "bankid", kind: "invalidParameters", status: 400 });
      expect(atCancel).toMatchObject({ call: "cancel", source: "bankid", kind: "internalError", status: 500 });
      for (const error of [atStart, atCollect, atCancel] as Error[]) {
        const seen = `${error.message} ${JSON.stringify(error)} ${String(error.stack)} ${String(error.cause)}`;
        expect(seen).not.toContain("nf-contract-secret");
        expect(seen).not.toContain(NUMBER);
        expect(seen).not.toContain(NUMBER.replace("-", ""));
      }
    });

    // BankID's Collect page: a failed order's orderRef must not be collected again; its Errors page: an order cannot be collected twice.
    it("a further collect of an order already answered failed or complete gives invalidParameters 400", async () => {
      const guarded = guardedBankId(subject.provider);
      const failed = await subject.provider.start(START);
      subject.drive.fail(failed.orderRef, "userCancel");
      expect(await subject.provider.collect(failed.orderRef)).toEqual({ status: "failed", hintCode: "userCancel" });
      const complete = await subject.provider.start({ ...START, personalIdentityNumber: NUMBER });
      subject.drive.complete(complete.orderRef, NUMBER, "203.0.113.46");
      expect(await subject.provider.collect(complete.orderRef)).toEqual({ status: "complete", personalIdentityNumber: NUMBER, deviceIpAddress: "203.0.113.46" });
      for (const orderRef of [failed.orderRef, complete.orderRef]) {
        for (let again = 0; again < 2; again += 1) {
          expect(await guarded.collect(orderRef).catch((caught: unknown) => caught)).toMatchObject({ call: "collect", source: "bankid", kind: "invalidParameters", status: 400 });
        }
      }
      // A pending order is collected as often as it is asked.
      const pending = await subject.provider.start(START);
      for (let again = 0; again < 3; again += 1) {
        expect(await subject.provider.collect(pending.orderRef)).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
      }
    });
  });
}
