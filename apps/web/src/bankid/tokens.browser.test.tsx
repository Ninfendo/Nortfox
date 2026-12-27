// SPDX-License-Identifier: AGPL-3.0-only

// What the login page's BankID view does with an order's id and its QR codes
// (issue #153, section 9; docs/design/screens/login.md, section 1): they
// stay in the page's memory. The whole page runs here, in the browser's own
// history (test/render-app.tsx), from the press on "Logga in med BankID"
// over the scan to a person's first password: so this hears of a token that
// any part of the page puts in a storage, the history state, the address,
// a cookie, the window's name, the data cache or the console. The hook's own
// test is in use-order.browser.test.tsx.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bankId, openBankId } from "../../test/bankid-view.ts";
import { bankIdServer, orderId, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { seeCaches } from "../../test/cached.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { expectNowhere, textOf } from "../../test/nowhere.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderAppInHistory } from "../../test/render-app.tsx";

const SECOND = 1_000;

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the order's id and its QR codes", () => {
  it("are in no storage, history state, address, cookie, window's name, data cache or console, from the first code to the password step", async () => {
    const caches = seeCaches();
    const consoles = (["debug", "info", "log", "warn", "error"] as const).map((method) => vi.spyOn(console, method));
    const addresses = (["pushState", "replaceState"] as const).map((method) => vi.spyOn(history, method));
    const tokens = [orderId(1), qrCode(1, 0), qrCode(1, 1), qrCode(1, 2), qrCode(1, 3)];
    const expectKept = async (when: string) => {
      const told = await textOf([location.href, document.cookie, window.name, consoles.map(({ mock }) => mock.calls), addresses.map(({ mock }) => mock.calls)]);
      for (const token of tokens) {
        await expectNowhere(token);
        await caches.expectNotCached(token);
        expect(told.includes(token), `${token}, ${when}`).toBe(false);
      }
    };
    await openBankId(server, { render: renderAppInHistory });
    await clock.pass(2 * SECOND);
    await expect.element(bankId.code()).toBeVisible();
    await expectKept("while the code shows");
    server.collect = (pending) => Promise.resolve({ ...pending, hintCode: "userSign" });
    await clock.pass(SECOND);
    await expect.element(bankId.status()).toHaveFocus();
    expect(server.collects(1)).toBe(3);
    await expectKept("after the scan");
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toHaveFocus();
    await expectKept("at the password step");
    expect(location.pathname).toBe("/login");
  });
});
