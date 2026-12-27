// SPDX-License-Identifier: AGPL-3.0-only

// How long the QR code of the login page's BankID view shows, and what the
// person does about it (docs/design/screens/login.md, section 4; issue #153,
// section 9, W4): 5 minutes, "Förläng tiden" from 30 seconds left, as often
// as the person wants, and the time-out with "Försök igen" and "Avbryt". The
// test holds the clock (test/order-clock.ts).

import type { BankIdLoginStatus } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { bankId, openBankId, pressCancel, pressRetry, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { orderWait } from "./use-order.ts";

const { t } = withBankIdTexts(translator("sv", sv));

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;

let clock: HeldClock;
let server: BankIdServer;
/** When the code that shows was given, in seconds after the test's start. */
let given: number;

beforeEach(() => {
  clock = holdOrderClock(START);
  server = bankIdServer();
  given = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** Moves the clock on until the code has `seconds` left, and lets the page and its last collect settle. */
async function untilLeft(seconds: number): Promise<void> {
  clock.to(START + (given + 300 - seconds) * SECOND);
  await settle();
}

describe("the display time", () => {
  it("is 5 minutes, and the time-out comes when it is over, not a second before", async () => {
    await openBankId(server);
    expect(bankId.time()).toBe("5:00");
    await untilLeft(1);
    expect(bankId.time()).toBe("0:01");
    expect(bankId.alert().elements()).toEqual([]);
    await untilLeft(0);
    await expect.element(page.getByText("Tiden för QR-koden har gått ut.")).toBeVisible();
    expect(bankId.code().elements()).toEqual([]);
  });
});

describe("Förläng tiden", () => {
  it("shows when 30 seconds are left, next after the QR code, and moves no focus", async () => {
    await openBankId(server);
    (bankId.code().element() as HTMLElement).focus();
    await untilLeft(31);
    expect(bankId.extend().elements()).toEqual([]);
    await untilLeft(30);
    await expect.element(bankId.extend()).toBeVisible();
    await expect.element(bankId.code()).toHaveFocus();
  });

  it("gives 5 minutes again with a new order, cancels the old one, and puts the focus on the QR code, ten times in a row", async () => {
    await openBankId(server);
    const button = bankId.code().element();
    let taken = Promise.resolve();
    for (let time = 1; time <= 10; time += 1) {
      // Each time a little later, down to the last second.
      const left = 31 - 3 * time;
      await untilLeft(left);
      expect(bankId.time()).toBe(`0:${String(left).padStart(2, "0")}`);
      server.newCalls();
      await taken;
      await bankId.extend().click();
      taken = secondClickPassed();
      await settle();
      given += 300 - left;
      expect(bankId.time(), `time ${String(time)}`).toBe("5:00");
      expect(server.newCalls()).toEqual([`cancel ${String(time)}`, "start other-device"]);
      expect(bankId.extend().elements()).toEqual([]);
      expect(bankId.code().element()).toBe(button);
      expect(document.activeElement).toBe(button);
      expect(bankId.spoken().textContent).toBe("5 minuter kvar.");
      expect(bankId.alert().elements()).toEqual([]);
    }
    expect(server.calls.filter((call) => call.startsWith("start"))).toHaveLength(11);
  });

  it("needs a connection while the browser is offline, and the time goes on", async () => {
    await openBankId(server);
    await untilLeft(30);
    goOffline();
    await settle();
    await expect.element(bankId.extend()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.extend()).toHaveAccessibleDescription(t("outside.needs-connection"));
    // The button's own click does nothing then: the pointer would wait for one that can be pressed.
    server.newCalls();
    (bankId.extend().element() as HTMLElement).click();
    await untilLeft(29);
    expect(bankId.time()).toBe("0:29");
    expect(server.newCalls()).toEqual([]);
    goOnline();
    await expect.element(bankId.extend()).not.toHaveAttribute("aria-disabled");
  });
});

describe("the time-out", () => {
  it("shows its text, which takes the focus, Försök igen as the view's primary, and Avbryt; it stays, with the focus, while the last collects go, and then the page asks no more", async () => {
    await openBankId(server);
    await untilLeft(30);
    (bankId.extend().element() as HTMLElement).focus();
    await untilLeft(0);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Tiden för QR-koden har gått ut.");
    expect(bankId.alert().element().getAttribute("data-look")).toBe("warning");
    await expect.element(bankId.retry()).toBeVisible();
    expect(bankId.retry().element().classList.contains("cn-button-variant-default")).toBe(true);
    expect(bankId.retry().element().compareDocumentPosition(bankId.cancel().element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bankId.cancel().element().classList.contains("cn-button-variant-default")).toBe(false);
    expect(bankId.status().textContent).toBe("");
    expect(bankId.spoken().textContent).toBe("");
    server.newCalls();
    const alert = bankId.alert().element();
    (bankId.retry().element() as HTMLElement).focus();
    // Three more, one of which would tell of a scan in the last seconds.
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "collect 1", "collect 1"]);
    expect(bankId.alert().element()).toBe(alert);
    expect(alert.textContent).toBe("Tiden för QR-koden har gått ut.");
    await expect.element(bankId.retry()).toHaveFocus();
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });

  it("shows its text alone, which takes the focus, when the computer slept past the order's end at the server too, and the page asks before it has looked at the time", async () => {
    await openBankId(server);
    const said: (string | null)[] = [];
    const seen = new MutationObserver(() => {
      const text = document.querySelector("main [role=alert]")?.textContent ?? null;
      if (text !== null && text !== said.at(-1)) {
        said.push(text);
      }
    });
    seen.observe(document.body, { childList: true, subtree: true, characterData: true });
    onTestFinished(() => {
      seen.disconnect();
    });
    // Collects that take 400 ms: the third is due 300 ms after the sleep, the next second starts 200 ms later, and the answer comes after that.
    const after = (answer: () => Promise<BankIdLoginStatus>) =>
      new Promise<void>((resolve) => {
        orderWait.start(resolve, 400);
      }).then(answer);
    server.collect = (pending) => after(() => Promise.resolve(pending));
    await clock.pass(3_500);
    server.collect = () => after(() => Promise.reject(refusal(422, "sign-in-failed", "Made-up detail of sign-in-failed.")));
    clock.sleepTo(START + 15 * 60 * SECOND);
    await clock.pass(5 * SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(said).toEqual(["Tiden för QR-koden har gått ut."]);
  });

  it("gives way to the phone and BankID's text, with the focus on it, when the code was scanned in its last second", async () => {
    await openBankId(server);
    await untilLeft(1);
    await clock.pass(SECOND - 1);
    // The person scans now, and the server asks BankID again a second after the time has run out.
    server.collect = (pending) => Promise.resolve(Date.now() < START + 301 * SECOND ? pending : { ...pending, hintCode: "userSign" });
    await clock.pass(1);
    await expect.element(bankId.alert()).toHaveFocus();
    await clock.pass(SECOND);
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa9"));
    expect(document.activeElement).toBe(bankId.status());
    expect(bankId.alert().elements()).toEqual([]);
    expect(bankId.retry().elements()).toEqual([]);
    expect(document.querySelector("main svg.lucide-smartphone")).not.toBeNull();
    server.newCalls();
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "collect 1"]);
  });

  it("starts a new order for another device with 5 minutes at Försök igen, which keeps the message until the order answers; then the heading has the focus", async () => {
    await openBankId(server);
    await untilLeft(0);
    server.newCalls();
    let answer = () => undefined as unknown;
    server.start = (order) =>
      new Promise((resolve) => {
        answer = () => {
          resolve(order);
        };
      });
    await pressRetry();
    await settle();
    expect(server.newCalls()).toEqual(["start other-device"]);
    await expect.element(bankId.retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(bankId.retry()).toHaveFocus();
    await expect.element(page.getByText(t("bankid-view.time-out"))).toBeVisible();
    answer();
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.time()).toBe("5:00");
    expect(bankId.alert().elements()).toEqual([]);
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa1"));
    await expect.element(bankId.heading()).toHaveFocus();
  });

  it("cancels the order at Avbryt, and gives the login page back", async () => {
    await openBankId(server);
    await untilLeft(0);
    server.newCalls();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });
});

describe("an order that BankID ends since nobody has scanned its code", () => {
  it("gives way to a new one while there is time left, with nothing shown and nothing said", async () => {
    await openBankId(server);
    server.collect = (pending, number) => Promise.resolve(number === 1 && server.collects(1) === 30 ? { status: "failed", hintCode: "startFailed" } : pending);
    (bankId.code().element() as HTMLElement).focus();
    await clock.pass(29 * SECOND);
    server.newCalls();
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "start other-device", "collect 2"]);
    expect(bankId.time()).toBe("4:29");
    expect(bankId.alert().elements()).toEqual([]);
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa1"));
    await expect.element(bankId.code()).toHaveFocus();
  });
});
