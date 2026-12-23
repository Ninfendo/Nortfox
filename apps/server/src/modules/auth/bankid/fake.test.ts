// SPDX-License-Identifier: AGPL-3.0-only

// The fake BankID provider of the tests (apps/server/test/bankid.ts; plan
// F9): it records what each start asked, the kind and the return URL among
// it, completes an order with a device address, and finds an order by its
// order reference, through the qrStartToken in a start's qrData, through
// the start's autoStartToken, or as the last start. The fake lives in
// apps/server/test, which no Vitest project runs, so its test sits here.
// Every value is made up.

import { describe, expect, it } from "vitest";
import { FAKE_DEVICE_ADDRESS, FakeBankId } from "../../../../test/bankid.ts";
import { RelyingPartyError, qrData } from "./provider.ts";

describe("the fake BankID provider", () => {
  it("records the kind and the return URL, and completes with a device address", async () => {
    const fake = new FakeBankId();
    const start = { endUserIp: "203.0.113.7", kind: "this-device", returnUrl: "https://nortfox.example/login#nonce=nfn_made-up" } as const;
    const started = await fake.start(start);
    expect(fake.starts).toEqual([start]);
    expect(fake.orderOf(started.orderRef).start).toEqual(start);
    fake.complete(started.orderRef, "19900101-2385");
    expect(await fake.collect(started.orderRef)).toEqual({ status: "complete", personalIdentityNumber: "19900101-2385", deviceIpAddress: FAKE_DEVICE_ADDRESS });
    // A test may give the address that BankID saw.
    const other = await fake.start({ endUserIp: "192.0.2.30", kind: "other-device" });
    fake.complete(other.orderRef, "19900101-2385", "2001:db8::9");
    expect(await fake.collect(other.orderRef)).toEqual({ status: "complete", personalIdentityNumber: "19900101-2385", deviceIpAddress: "2001:db8::9" });
    expect(fake.starts.map((each) => each.kind)).toEqual(["this-device", "other-device"]);
  });

  it("finds an order by its orderRef, through the qrStartToken in qrData or as the last start", async () => {
    const fake = new FakeBankId();
    const first = await fake.start({ endUserIp: "192.0.2.31", kind: "other-device" });
    const second = await fake.start({ endUserIp: "192.0.2.32", kind: "other-device" });
    expect(fake.orderOf(first.orderRef).started).toEqual(first);
    // A start's answer: the qrStartToken in its qrData, at any second.
    expect(fake.orderOf({ qrData: qrData(first.qrStartToken, first.qrStartSecret, 7) }).started).toEqual(first);
    // An answer with no qrData: its autoStartToken.
    expect(fake.orderOf({ autoStartToken: second.autoStartToken }).started).toEqual(second);
    // The qrData decides when an answer has both.
    expect(fake.orderOf({ qrData: qrData(first.qrStartToken, first.qrStartSecret, 0), autoStartToken: second.autoStartToken }).started).toEqual(first);
    // No order named: the last start.
    expect(fake.orderOf().started).toEqual(second);
    fake.hint(undefined, "userSign");
    expect(await fake.collect(second.orderRef)).toEqual({ status: "pending", hintCode: "userSign" });
    fake.fail({ qrData: qrData(first.qrStartToken, first.qrStartSecret, 1) }, "expiredTransaction");
    expect(await fake.collect(first.orderRef)).toEqual({ status: "failed", hintCode: "expiredTransaction" });
    // An order it never gave is no order.
    expect(() => fake.orderOf("no-such-order")).toThrow(/no order/);
    expect(() => fake.orderOf({ qrData: "bankid.no-such-token.0.abc" })).toThrow(/no order/);
    expect(() => fake.orderOf({ autoStartToken: "no-such-token" })).toThrow(/no order/);
    expect(() => fake.orderOf({})).toThrow(/no order/);
    expect(() => new FakeBankId().orderOf()).toThrow(/no order/);
    await expect(fake.collect("no-such-order")).rejects.toThrow(/no order/);
  });

  it("fails its next call as a test says: a thrown error, or BankID's error code and status", async () => {
    const fake = new FakeBankId();
    fake.errNext("alreadyInProgress", 400);
    await expect(fake.start({ endUserIp: "192.0.2.33", kind: "other-device" })).rejects.toEqual(new RelyingPartyError("alreadyInProgress", 400));
    const { orderRef } = await fake.start({ endUserIp: "192.0.2.33", kind: "other-device" });
    fake.failNext(new TypeError("made up"));
    await expect(fake.collect(orderRef)).rejects.toThrow(TypeError);
    // Each fails one call only.
    expect(await fake.collect(orderRef)).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
    await fake.cancel(orderRef);
    expect(fake.orderOf(orderRef)).toMatchObject({ cancelled: true, state: { status: "failed", hintCode: "userCancel" } });
    expect(fake.collects).toBe(1);
  });

  it("answers no further collect of an order that it answered failed or complete, as BankID does: invalidParameters 400, counted as a collect", async () => {
    const fake = new FakeBankId();
    const failed = await fake.start({ endUserIp: "192.0.2.34", kind: "other-device" });
    fake.fail(failed.orderRef, "startFailed");
    const complete = await fake.start({ endUserIp: "192.0.2.35", kind: "other-device" });
    fake.complete(complete.orderRef, "19900101-2385");
    expect(await fake.collect(failed.orderRef)).toEqual({ status: "failed", hintCode: "startFailed" });
    expect(await fake.collect(complete.orderRef)).toMatchObject({ status: "complete" });
    for (const orderRef of [failed.orderRef, complete.orderRef]) {
      await expect(fake.collect(orderRef)).rejects.toEqual(new RelyingPartyError("invalidParameters", 400));
    }
    expect(fake.collects).toBe(4);
    // An order that the test moves on after its end is answered no more either.
    fake.complete(failed.orderRef, "19900101-2385");
    await expect(fake.collect(failed.orderRef)).rejects.toEqual(new RelyingPartyError("invalidParameters", 400));
    // A pending order is answered at every collect, and a failure that the test sets later at the next one.
    const pending = await fake.start({ endUserIp: "192.0.2.36", kind: "other-device" });
    expect(await fake.collect(pending.orderRef)).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
    expect(await fake.collect(pending.orderRef)).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
    fake.fail(pending.orderRef, "expiredTransaction");
    expect(await fake.collect(pending.orderRef)).toEqual({ status: "failed", hintCode: "expiredTransaction" });
  });
});
