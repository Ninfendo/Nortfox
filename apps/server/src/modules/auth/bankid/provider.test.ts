// SPDX-License-Identifier: AGPL-3.0-only

// The door to a BankID provider (plan 2.16 and 2.21): every call of the
// provider goes through guardedBankId, which throws a provider's error on as
// a plain one that names only the call, the error's source, its kind and its
// status, so a personnummer or a token in the provider's message never
// reaches the report. And the data of BankID's animated QR code: bankid, the
// qrStartToken, the whole seconds since the start, and the HMAC-SHA256 of
// those seconds under the QR start secret. The values are made up.

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BankIdProviderError, RelyingPartyError, guardedBankId, qrData, type BankIdProvider } from "./provider.ts";

const STARTED = { orderRef: "order-1", autoStartToken: "start-1", qrStartToken: "token-1", qrStartSecret: "secret-1" };

/** A provider whose every call gives what `answer` gives, and notes the call. */
function stub(answer: () => Promise<unknown>, calls: string[] = []): BankIdProvider {
  return {
    start: (order) => {
      calls.push(`start ${JSON.stringify(order)}`);
      return answer() as ReturnType<BankIdProvider["start"]>;
    },
    collect: (orderRef) => {
      calls.push(`collect ${orderRef}`);
      return answer() as ReturnType<BankIdProvider["collect"]>;
    },
    cancel: (orderRef) => {
      calls.push(`cancel ${orderRef}`);
      return answer() as ReturnType<BankIdProvider["cancel"]>;
    },
  };
}

/** A class of error whose name is no plain word. */
const Odd = { "a provider's error": class extends Error {} }["a provider's error"];

describe("guardedBankId", () => {
  it("passes each call and its answer through", async () => {
    const calls: string[] = [];
    const guarded = guardedBankId(stub(() => Promise.resolve(STARTED), calls));
    await expect(guarded.start({ endUserIp: "192.0.2.1", kind: "other-device", personalIdentityNumber: "19900101-2385", userVisibleData: "Godkänn" })).resolves.toEqual(STARTED);
    await expect(guarded.collect("order-1")).resolves.toEqual(STARTED);
    await expect(guarded.cancel("order-1")).resolves.toEqual(STARTED);
    expect(calls).toEqual(['start {"endUserIp":"192.0.2.1","kind":"other-device","personalIdentityNumber":"19900101-2385","userVisibleData":"Godkänn"}', "collect order-1", "cancel order-1"]);
  });

  it.each<[string, unknown, string]>([
    ["an Error", new TypeError("fetch failed for 19900101-2385"), "The BankID provider's collect failed: TypeError (other)."],
    ["an Error with an HTTP status", Object.assign(new Error("400 for 199001012385"), { status: 400 }), "The BankID provider's collect failed: Error (other), status 400."],
    ["an Error with a status that is no HTTP status", Object.assign(new Error("19900101-2385"), { status: 42 }), "The BankID provider's collect failed: Error (other)."],
    ["an Error whose class has an odd name", new Odd("nfb_secret"), "The BankID provider's collect failed: Error (other)."],
    ["a text", "19900101-2385", "The BankID provider's collect failed: string (other)."],
    ["an object", { status: 503, personalNumber: "199001012385" }, "The BankID provider's collect failed: object (other), status 503."],
  ])("on %s from the provider, throws an error with no message, cause or field of the provider's", async (_what, thrown, message) => {
    const guarded = guardedBankId(
      stub(async () => {
        await Promise.resolve();
        throw thrown;
      }),
    );
    const error: unknown = await guarded.collect("order-1").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BankIdProviderError);
    expect((error as Error).message).toBe(message);
    expect((error as Error).cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toMatch(/19900101|nfb_/);
  });

  it("names the call that failed: start, collect or cancel", async () => {
    const guarded = guardedBankId(stub(() => Promise.reject(new Error("refused"))));
    await expect(guarded.start({ endUserIp: "192.0.2.1", kind: "other-device" })).rejects.toMatchObject({ call: "start", source: "other", kind: "Error", status: undefined });
    await expect(guarded.cancel("order-1")).rejects.toMatchObject({ call: "cancel", source: "other", kind: "Error" });
  });
});

describe("the source of a provider's error", () => {
  /** What guardedBankId throws when the provider throws `thrown`. */
  async function guardedError(thrown: unknown): Promise<BankIdProviderError> {
    const error: unknown = await guardedBankId(stub(() => Promise.reject(thrown as Error)))
      .collect("order-1")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BankIdProviderError);
    return error as BankIdProviderError;
  }

  it("guardedBankId takes a RelyingPartyError's code as its kind, with the source bankid, or transport for a fixed kind", async () => {
    expect(await guardedError(new RelyingPartyError("invalidParameters", 400))).toMatchObject({ source: "bankid", kind: "invalidParameters", status: 400 });
    expect((await guardedError(new RelyingPartyError("maintenance", 503))).message).toBe("The BankID provider's collect failed: maintenance (bankid), status 503.");
    expect(await guardedError(new RelyingPartyError("unknown-code", 502))).toMatchObject({ source: "bankid", kind: "unknown-code", status: 502 });
    for (const kind of ["connection", "timeout", "tls"] as const) {
      expect(await guardedError(new RelyingPartyError(kind, undefined, "transport"))).toMatchObject({ source: "transport", kind, status: undefined });
    }
    const unreadable = await guardedError(new RelyingPartyError("unreadable-answer", 200, "transport"));
    expect(unreadable).toMatchObject({ source: "transport", kind: "unreadable-answer", status: 200 });
    expect(unreadable.message).toBe("The BankID provider's collect failed: unreadable-answer (transport), status 200.");
  });

  it("any other error gets the source other, so a class name is never read as BankID's code", async () => {
    // A class that happens to bear one of BankID's codes as its name.
    const maintenance = { maintenance: class extends Error {} }.maintenance;
    expect(await guardedError(new maintenance("made up"))).toMatchObject({ source: "other", kind: "maintenance", status: undefined });
    expect(await guardedError(Object.assign(new Error("made up"), { code: "invalidParameters", status: 400 }))).toMatchObject({ source: "other", kind: "Error", status: 400 });
    expect(await guardedError({ errorCode: "alreadyInProgress", status: 400 })).toMatchObject({ source: "other", kind: "object", status: 400 });
  });

  it("guardedBankId(guardedBankId(p)) keeps BankID's code as its kind, its source and its status", async () => {
    const twice = (thrown: Error): BankIdProvider => guardedBankId(guardedBankId(stub(() => Promise.reject(thrown))));
    await expect(twice(new RelyingPartyError("alreadyInProgress", 400)).start({ endUserIp: "192.0.2.1", kind: "other-device" })).rejects.toMatchObject({
      call: "start",
      source: "bankid",
      kind: "alreadyInProgress",
      status: 400,
    });
    await expect(twice(new RelyingPartyError("timeout", undefined, "transport")).collect("order-1")).rejects.toMatchObject({ source: "transport", kind: "timeout", status: undefined });
    await expect(twice(new TypeError("made up")).cancel("order-1")).rejects.toMatchObject({ call: "cancel", source: "other", kind: "TypeError" });
    const error: unknown = await twice(new RelyingPartyError("maintenance", 503))
      .collect("order-1")
      .catch((caught: unknown) => caught);
    expect((error as Error).message).toBe("The BankID provider's collect failed: maintenance (bankid), status 503.");
  });

  it("a RelyingPartyError's message holds its code and status alone", () => {
    expect(new RelyingPartyError("invalidParameters", 400).message).toBe("BankID answered invalidParameters, status 400.");
    expect(new RelyingPartyError("timeout", undefined, "transport").message).toBe("The call to BankID failed: timeout.");
    expect(new RelyingPartyError("timeout", undefined, "transport").name).toBe("RelyingPartyError");
  });
});

describe("qrData", () => {
  it("is bankid, the qrStartToken, the whole seconds, and the HMAC-SHA256 of the seconds under the QR start secret", () => {
    const code = (seconds: string): string => createHmac("sha256", "secret-1").update(seconds).digest("hex");
    expect(qrData("token-1", "secret-1", 0)).toBe(`bankid.token-1.0.${code("0")}`);
    expect(qrData("token-1", "secret-1", 3.9)).toBe(`bankid.token-1.3.${code("3")}`);
    // A clock that went back gives the first second's data.
    expect(qrData("token-1", "secret-1", -2)).toBe(`bankid.token-1.0.${code("0")}`);
    expect(qrData("token-1", "secret-1", 3)).not.toContain("secret-1");
  });

  // BankID's example of the QR code's data, its three lines word for word, from BankID's page on the QR code for
  // relying parties (https://developers.bankid.com/how-to-guides/qr-code), read on 2026-12-04: a made-up token and
  // secret of BankID's own, and the data at 0, 1 and 2 seconds.
  it("gives BankID's example, its three lines word for word (PL4)", () => {
    const qrStartToken = "67df3917-fa0d-44e5-b327-edcc928297f8";
    const qrStartSecret = "d28db9a7-4cde-429e-a983-359be676944c";
    expect([0, 1, 2].map((seconds) => qrData(qrStartToken, qrStartSecret, seconds))).toEqual([
      "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.0.dc69358e712458a66a7525beef148ae8526b1c71610eff2c16cdffb4cdac9bf8",
      "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.1.949d559bf23403952a94d103e67743126381eda00f0b3cbddbf7c96b1adcbce2",
      "bankid.67df3917-fa0d-44e5-b327-edcc928297f8.2.a9e5ec59cb4eee4ef4117150abc58fad7a85439a6a96ccbecc3668b41795b3f3",
    ]);
  });
});
