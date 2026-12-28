// SPDX-License-Identifier: AGPL-3.0-only

// What the login page's BankID view does with an order's id, its QR codes and
// the token that opens the BankID app on this device, and with the nonce that
// the app comes back with (issue #153, section 9;
// docs/design/screens/login.md, section 1): they stay in the page's memory.
// The whole page runs here, in the browser's own history
// (test/render-app.tsx), from the press on "Logga in med BankID" over the
// scan, or the return from the app, to a person's first password: so this
// hears of a token that any part of the page puts in a storage, the history
// state, the address, a cookie, the window's name, the data cache or the
// console. The nonce comes in the address, and is out of it before the page
// shows anything. The hook's own test is in use-order.browser.test.tsx.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { allHeard, anotherBankIdTab, holdAnswerWait } from "../../test/bankid-tabs.ts";
import { bankId, loginClient, openBankId } from "../../test/bankid-view.ts";
import { autoStartToken, bankIdServer, nonceOfOrder, orderId, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { seeCaches } from "../../test/cached.ts";
import { onAPhone } from "../../test/device.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { expectNowhere, textOf } from "../../test/nowhere.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderAppInHistory } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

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

/** Fails when the page has put one of the tokens in one of these places since this was called. The test itself puts `opensAt` in the address, to open the page there. */
function watch(tokens: readonly string[], opensAt?: string): (when: string) => Promise<void> {
  const caches = seeCaches();
  const consoles = (["debug", "info", "log", "warn", "error"] as const).map((method) => vi.spyOn(console, method));
  const addresses = (["pushState", "replaceState"] as const).map((method) => vi.spyOn(history, method));
  return async (when) => {
    const told = await textOf([location.href, document.cookie, window.name, consoles.map(({ mock }) => mock.calls), addresses.map(({ mock }) => mock.calls.filter(([, , url]) => url !== opensAt))]);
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

describe("the nonce that the BankID app comes back with", () => {
  const nonce = nonceOfOrder(1);

  /** Fails when the page shows the nonce or holds it in an attribute, or when the browser's history has another entry than before. */
  const expectUnseen = (entries: number) => {
    expect(document.documentElement.outerHTML).not.toContain(nonce);
    expect(history.length).toBe(entries);
  };

  it("is in none of these places in the tab that started the order, from the return to the password step", async () => {
    onAPhone();
    const expectKept = watch([orderId(1), nonce]);
    await openBankId(server, { render: renderAppInHistory });
    location.hash = `#nonce=${nonce}`;
    const entries = history.length;
    await expect.poll(() => location.hash).toBe("");
    await expectKept("as the page has read it");
    await allHeard();
    await clock.pass(2 * SECOND);
    expect(server.calls.at(-1)).toBe(`collect 1 nonce=${nonce}`);
    await expectKept("while the page sends it");
    expectUnseen(entries);
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toHaveFocus();
    await expectKept("at the password step");
    expectUnseen(entries);
  });

  it.each(["when another tab takes it", "when none does"])("is in none of these places in a new tab, %s", async (which) => {
    const wait = holdAnswerWait();
    const other = anotherBankIdTab();
    const address = `/login?error=sign-in-failed#nonce=${nonce}`;
    const entries = history.length;
    const expectKept = watch([nonce], address);
    await renderAppInHistory(loginClient(server), address);
    await expect.poll(() => other.heard).toEqual([{ purpose: "login", nonce }]);
    await expectKept("while the page waits for the answer");
    expectUnseen(entries);
    if (which === "when none does") {
      wait.pass();
    } else {
      other.say({ taken: nonce });
      await expect.element(page.getByText(t("login.in-other-tab"))).toHaveFocus();
      await expectKept("while the sign-in goes on in the other tab");
      expectUnseen(entries);
      await page.getByRole("button", { name: t("login.here-instead") }).click();
    }
    await expect.poll(() => document.querySelector("form")).not.toBeNull();
    await expectKept("once the login page shows");
    expectUnseen(entries);
  });
});
