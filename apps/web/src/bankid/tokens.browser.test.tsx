// SPDX-License-Identifier: AGPL-3.0-only

// What the login page's BankID view does with an order's id, its QR codes and
// the token that opens the BankID app on this device (issue #153, section 9;
// docs/design/screens/login.md, section 1): they stay in the page's memory. The whole page runs here, in the browser's own
// history (test/render-app.tsx), from the press on "Logga in med BankID"
// over the scan to a person's first password: so this hears of a token that
// any part of the page puts in a storage, the history state, the address,
// a cookie, the window's name, the data cache or the console. The hook's own
// test is in use-order.browser.test.tsx.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bankId, openBankId } from "../../test/bankid-view.ts";
import { autoStartToken, bankIdServer, orderId, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { seeCaches } from "../../test/cached.ts";
import { onAPhone } from "../../test/device.ts";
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

/** Fails when the page has put one of the tokens in one of these places since this was called. */
function watch(tokens: readonly string[]): (when: string) => Promise<void> {
  const caches = seeCaches();
  const consoles = (["debug", "info", "log", "warn", "error"] as const).map((method) => vi.spyOn(console, method));
  const addresses = (["pushState", "replaceState"] as const).map((method) => vi.spyOn(history, method));
  return async (when) => {
    const told = await textOf([location.href, document.cookie, window.name, consoles.map(({ mock }) => mock.calls), addresses.map(({ mock }) => mock.calls)]);
    for (const token of tokens) {
      await expectNowhere(token);
      await caches.expectNotCached(token);
      expect(told.includes(token), `${token}, ${when}`).toBe(false);
    }
  };
}

describe("the order's id and its QR codes", () => {
  it("are in no storage, history state, address, cookie, window's name, data cache or console, from the first code to the password step", async () => {
    const expectKept = watch([orderId(1), qrCode(1, 0), qrCode(1, 1), qrCode(1, 2), qrCode(1, 3)]);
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

describe("the token that opens the BankID app on this device", () => {
  it("is in none of these places either, and in the page in its link's address alone, from the press on", async () => {
    onAPhone();
    const token = autoStartToken(1);
    const expectKept = watch([orderId(1), token]);
    /** Every value of the page's elements, and its text, that holds the token. */
    const holding = () => [...document.querySelectorAll("*")].flatMap((element) => [...element.attributes].filter(({ value }) => value.includes(token)).map(({ name }) => `${element.tagName} ${name}`));
    await openBankId(server, { render: renderAppInHistory });
    await clock.pass(2 * SECOND);
    await expect.element(bankId.app()).toBeVisible();
    expect(holding()).toEqual(["A href"]);
    expect(document.body.textContent).not.toContain(token);
    await expectKept("while the link shows");
    // The person presses the link, and the page would have gone to the app.
    await bankId.app().click();
    await expectKept("after the press on the link");
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toHaveFocus();
    expect(holding()).toEqual([]);
    await expectKept("at the password step");
    expect(location.pathname).toBe("/login");
  });
});
