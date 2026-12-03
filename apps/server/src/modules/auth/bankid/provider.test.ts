// SPDX-License-Identifier: AGPL-3.0-only

// The door to a BankID provider (plan 2.16 and 2.21): every call of the
// provider goes through guardedBankId, which throws a provider's error on as
// a plain one that names only the call, the error's kind and its status, so
// a personnummer or a token in the provider's message never reaches the
// report. And the data of BankID's animated QR code: bankid, the
// qrStartToken, the whole seconds since the start, and the HMAC-SHA256 of
// those seconds under the QR start secret. The values are made up.

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BankIdProviderError, guardedBankId, qrData, type BankIdProvider } from "./provider.ts";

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
    await expect(guarded.start({ endUserIp: "192.0.2.1", personalIdentityNumber: "19900101-2385", userVisibleData: "Godkänn" })).resolves.toEqual(STARTED);
    await expect(guarded.collect("order-1")).resolves.toEqual(STARTED);
    await expect(guarded.cancel("order-1")).resolves.toEqual(STARTED);
    expect(calls).toEqual(['start {"endUserIp":"192.0.2.1","personalIdentityNumber":"19900101-2385","userVisibleData":"Godkänn"}', "collect order-1", "cancel order-1"]);
  });

  it.each<[string, unknown, string]>([
    ["an Error", new TypeError("fetch failed for 19900101-2385"), "The BankID provider's collect failed: TypeError."],
    ["an Error with an HTTP status", Object.assign(new Error("400 for 199001012385"), { status: 400 }), "The BankID provider's collect failed: Error, status 400."],
    ["an Error with a status that is no HTTP status", Object.assign(new Error("19900101-2385"), { status: 42 }), "The BankID provider's collect failed: Error."],
    ["an Error whose class has an odd name", new Odd("nfb_secret"), "The BankID provider's collect failed: Error."],
    ["a text", "19900101-2385", "The BankID provider's collect failed: string."],
    ["an object", { status: 503, personalNumber: "199001012385" }, "The BankID provider's collect failed: object, status 503."],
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
    await expect(guarded.start({ endUserIp: undefined })).rejects.toMatchObject({ call: "start", kind: "Error", status: undefined });
    await expect(guarded.cancel("order-1")).rejects.toMatchObject({ call: "cancel", kind: "Error" });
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
});
