// SPDX-License-Identifier: AGPL-3.0-only

// The steps of the test against BankID's test environment
// (test/bankid-live-steps.ts), against the stand-in of BankID's relying
// party API, in every run: apps/server/live/bankid.live.test.ts runs the same
// steps against BankID's test environment, in its own workflow alone. The
// relying party provider, guarded as the live test guards it, starts an
// order for another device from the documentation address with the login's
// text, collects it as pending with a pending hint code after BankID's two
// seconds, and cancels it; the stand-in sees exactly those three requests.
// A provider that answers otherwise fails the steps. The file under test
// lives in apps/server/test, which no Vitest project runs, so its test sits
// here.

import { describe, expect, it } from "vitest";
import { LIVE_START_ADDRESS, LIVE_WAIT_MS, PENDING_HINT_CODES, startCollectCancel } from "../../../../test/bankid-live-steps.ts";
import { standIn } from "../../../../test/bankid-stand-in.ts";
import { guardedBankId, type BankIdProvider } from "./provider.ts";
import { relyingParty } from "./relying-party.ts";

// openssl makes the stand-in's certificates on the first use, some 16 runs.
const MAKING = { timeout: 60_000 };

describe("the steps of the test against BankID's test environment", MAKING, () => {
  it("pass against the stand-in: one start for another device, a pending collect after two seconds, and a cancel", async () => {
    const stand = await standIn();
    try {
      const waited: number[] = [];
      const code = await startCollectCancel(guardedBankId(relyingParty(stand.endpoint, stand.credentials)), (ms) => {
        waited.push(ms);
        return Promise.resolve();
      });
      expect(code).toBe("outstandingTransaction");
      expect(waited).toEqual([LIVE_WAIT_MS]);
      expect(LIVE_WAIT_MS).toBe(2_000);
      const [start, collect, cancel, ...more] = stand.requests;
      expect(more).toEqual([]);
      expect(start?.path).toBe("/rp/v6.0/auth");
      expect(start?.body).toEqual({ endUserIp: LIVE_START_ADDRESS, userVisibleData: "Logga in på NortFox", userVisibleDataFormat: "plaintext" });
      const orderRef = [...stand.orders.keys()][0];
      expect(collect).toMatchObject({ path: "/rp/v6.0/collect", body: { orderRef } });
      expect(cancel).toMatchObject({ path: "/rp/v6.0/cancel", body: { orderRef } });
      expect(stand.orders.get(String(orderRef))?.state).toEqual({ status: "failed", hintCode: "userCancel" });
    } finally {
      await stand.close();
    }
  });

  it("fail when BankID answers the collect otherwise: an order that failed, or a hint code outside the pending set", async () => {
    const stand = await standIn();
    try {
      const provider = guardedBankId(relyingParty(stand.endpoint, stand.credentials));
      const failing: BankIdProvider = {
        ...provider,
        start: async (order) => {
          const started = await provider.start(order);
          stand.fail(started.orderRef, "userCancel");
          return started;
        },
      };
      await expect(startCollectCancel(failing, () => Promise.resolve())).rejects.toThrow(/expected 'failed' to be 'pending'/);
      const odd: BankIdProvider = {
        ...provider,
        start: async (order) => {
          const started = await provider.start(order);
          stand.hint(started.orderRef, "notAPendingCode");
          return started;
        },
      };
      await expect(startCollectCancel(odd, () => Promise.resolve())).rejects.toThrow(/notAPendingCode/);
      expect(PENDING_HINT_CODES).toContain("outstandingTransaction");
    } finally {
      await stand.close();
    }
  });
});
