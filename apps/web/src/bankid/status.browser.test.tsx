// SPDX-License-Identifier: AGPL-3.0-only

// What the BankID view says of an order (docs/design/screens/login.md,
// section 4; issue #153, section 9, W1): for each hint code and each error
// its message, in Swedish and in English, word for word as the catalogues
// hold BankID's texts, and those that packages/i18n's bankid.test.ts holds
// to BankID's own. Each row shows through the part that shows it: the status
// line while the order waits, and the message once it has ended. The login
// page has the QR way alone, so the rows of an order for this device show
// through the parts, as slice 2f's parts 6 and 7 will use them. Then the view
// itself: what a failure takes with it, and what follows it.

import type { BankIdLoginStatus } from "@nortfox/client";
import type { BankIdTextKey, Language } from "@nortfox/i18n";
import { sv, translator } from "@nortfox/i18n";
import { bankidEn, bankidSv, withBankIdTexts } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { bankId, openBankId, pressCancel } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { refusal } from "../../test/fake-client.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderInLanguage } from "../../test/texts.tsx";
import { call, failureOf, type Failure } from "../api/call.ts";
import { OrderEnded } from "./order-ended.tsx";
import { StatusLine } from "./status-line.tsx";
import type { Way } from "./status-texts.ts";

const { t } = withBankIdTexts(translator("sv", sv));
const WORDS: Readonly<Record<Language, Readonly<Record<BankIdTextKey, unknown>>>> = { sv: bankidSv, en: bankidEn };

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(START);
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const QR: Way = "other-device";
const COMPUTER: Way = "this-computer";
const PHONE: Way = "this-phone";

/** A pending order's hint code, or none, by the way: its message. */
const PENDING: readonly (readonly [string | undefined, Way, BankIdTextKey])[] = [
  [undefined, QR, "bankid-view.rfa1"],
  [undefined, COMPUTER, "bankid-view.rfa13"],
  [undefined, PHONE, "bankid-view.rfa13"],
  ["outstandingTransaction", QR, "bankid-view.rfa1"],
  ["outstandingTransaction", COMPUTER, "bankid-view.rfa13"],
  ["outstandingTransaction", PHONE, "bankid-view.rfa13"],
  ["noClient", QR, "bankid-view.rfa1"],
  ["noClient", COMPUTER, "bankid-view.rfa1"],
  ["noClient", PHONE, "bankid-view.rfa1"],
  ["started", COMPUTER, "bankid-view.rfa15a"],
  ["started", PHONE, "bankid-view.rfa15b"],
  // The table lists it for this device alone, so in the QR way it is a code not listed.
  ["started", QR, "bankid-view.rfa21"],
  ["userSign", QR, "bankid-view.rfa9"],
  ["userSign", COMPUTER, "bankid-view.rfa9"],
  ["userSign", PHONE, "bankid-view.rfa9"],
  ["processing", QR, "bankid-view.rfa21"],
  ["processing", COMPUTER, "bankid-view.rfa21"],
  ["userCallConfirm", QR, "bankid-view.rfa21"],
  ["madeUpCode", PHONE, "bankid-view.rfa21"],
  // A name that every object has is a code not listed too.
  ["constructor", QR, "bankid-view.rfa21"],
];

/** A failed order's hint code, by the way: its message. */
const FAILED: readonly (readonly [string, Way, BankIdTextKey])[] = [
  ["expiredTransaction", QR, "bankid-view.rfa8"],
  ["expiredTransaction", PHONE, "bankid-view.rfa8"],
  ["certificateErr", QR, "bankid-view.rfa16"],
  ["certificateErr", COMPUTER, "bankid-view.rfa16"],
  ["userCancel", QR, "bankid-view.rfa6"],
  ["userCancel", COMPUTER, "bankid-view.rfa6"],
  ["cancelled", QR, "bankid-view.rfa3"],
  ["cancelled", PHONE, "bankid-view.rfa3"],
  ["startFailed", COMPUTER, "bankid-view.rfa17a"],
  ["startFailed", PHONE, "bankid-view.rfa17a"],
  ["startFailed", QR, "bankid-view.rfa17b"],
  ["notSupportedByUserApp", QR, "bankid-view.update-app"],
  ["notSupportedByUserApp", PHONE, "bankid-view.update-app"],
  ["userDeclinedCall", QR, "bankid-view.rfa22"],
  ["madeUpCode", COMPUTER, "bankid-view.rfa22"],
  ["toString", QR, "bankid-view.rfa22"],
];

/** A refusal's status and code: its message. */
const ERRORS: readonly (readonly [number, string, BankIdTextKey])[] = [
  [422, "bankid-already-in-progress", "bankid-view.rfa4"],
  [502, "bankid-failed", "bankid-view.rfa5"],
  [503, "bankid-unavailable", "bankid-view.rfa5"],
];

describe.each(["sv", "en"] as const)("the messages, in the language %s", (language) => {
  it.each(PENDING)("tell of an order that waits with the hint code %s, on the way %s, with %s", async (hintCode, way, key) => {
    await renderInLanguage(language, <StatusLine way={way} waits hintCode={hintCode} />);
    await expect.poll(() => bankId.status().textContent).toBe(WORDS[language][key]);
  });

  it.each(FAILED)("tell of an order that failed with the hint code %s, on the way %s, with %s", async (hintCode, way, key) => {
    await renderInLanguage(language, <OrderEnded end={{ why: "failed", hintCode }} way={way} retrying={false} online onRetry={() => undefined} />);
    await expect.element(bankId.alert()).toBeVisible();
    expect(bankId.alert().element().textContent).toBe(WORDS[language][key]);
  });

  it.each(ERRORS)("tell of the answer %i %s with %s, and never with the server's own text", async (status, code, key) => {
    const failure = await call(() => Promise.reject<Failure>(refusal(status, code, `Made-up detail of ${code}.`))).catch(failureOf);
    await renderInLanguage(language, <OrderEnded end={{ why: "call", failure }} way={QR} retrying={false} online onRetry={() => undefined} />);
    await expect.element(bankId.alert()).toBeVisible();
    expect(bankId.alert().element().textContent).toBe(WORDS[language][key]);
  });
});

describe("the status line", () => {
  it("is a status that a screen reader hears politely, and says nothing while no order waits", async () => {
    const shown = await renderInLanguage("sv", <StatusLine way={QR} waits={false} hintCode="userSign" />);
    await expect.poll(() => shown.container.querySelector("[role=status]")).not.toBeNull();
    expect(bankId.status().textContent).toBe("");
    // Empty, it takes no place, and stays in the page, so the next text is a change of it.
    expect(getComputedStyle(bankId.status()).position).toBe("absolute");
  });
});

/** Every collect from now on says `answer`. */
const says = (answer: BankIdLoginStatus) => {
  server.collect = () => Promise.resolve(answer);
};

/** Opens the view, and lets its first collect answer. */
async function openAndCollect(): Promise<void> {
  await openBankId(server);
  await clock.pass(SECOND);
}

describe("a failed order", () => {
  it.each([
    ["expiredTransaction", "bankid-view.rfa8"],
    ["certificateErr", "bankid-view.rfa16"],
    ["userCancel", "bankid-view.rfa6"],
    ["cancelled", "bankid-view.rfa3"],
    ["notSupportedByUserApp", "bankid-view.update-app"],
    ["madeUpCode", "bankid-view.rfa22"],
  ] as const)("with %s shows its message in place of the code, with the focus on it, Försök igen and Avbryt, and asks no more", async (hintCode, key) => {
    says({ status: "failed", hintCode });
    await openAndCollect();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe(WORDS.sv[key]);
    expect(bankId.alert().element().getAttribute("data-look")).toBe("refusal");
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.time()).toBeUndefined();
    expect(bankId.status().textContent).toBe("");
    await expect.element(bankId.retry()).toBeVisible();
    await expect.element(bankId.cancel()).toBeVisible();
    server.newCalls();
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });

  it("starts a new order for another device at Försök igen", async () => {
    says({ status: "failed", hintCode: "userCancel" });
    await openAndCollect();
    server.collect = (pending) => Promise.resolve(pending);
    server.newCalls();
    await bankId.retry().click();
    await expect.element(bankId.code()).toBeVisible();
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(bankId.time()).toBe("5:00");
    await expect.element(bankId.heading()).toHaveFocus();
  });

  it("gives the login page back at Avbryt, with no cancel, since the order works no more", async () => {
    says({ status: "failed", hintCode: "userCancel" });
    await openAndCollect();
    server.newCalls();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(server.newCalls()).toEqual([]);
  });

  it("moves the focus to the new failure when Försök igen fails too, also with the same words", async () => {
    says({ status: "failed", hintCode: "userCancel" });
    await openAndCollect();
    await expect.element(bankId.alert()).toHaveFocus();
    server.start = () => Promise.reject(refusal(502, "bankid-failed", "Made-up detail of bankid-failed."));
    await bankId.retry().click();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe(t("bankid-view.rfa5"));
    await bankId.retry().click();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe(t("bankid-view.rfa5"));
    expect(server.calls.filter((call) => call.startsWith("start"))).toHaveLength(3);
  });

  it("with startFailed after a scan shows RFA17B, and starts nothing by itself", async () => {
    await openBankId(server);
    says({ status: "pending", hintCode: "userSign" });
    await clock.pass(SECOND);
    says({ status: "failed", hintCode: "startFailed" });
    server.newCalls();
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe(t("bankid-view.rfa17b"));
  });

  it("with startFailed in an answer that comes once the display time is over shows RFA17B", async () => {
    await openBankId(server);
    let answer = () => undefined as unknown;
    server.collect = () =>
      new Promise((resolve) => {
        answer = () => {
          resolve({ status: "failed", hintCode: "startFailed" });
        };
      });
    await clock.pass(SECOND);
    clock.to(START + 300 * SECOND);
    await expect.element(page.getByText(t("bankid-view.time-out"))).toBeVisible();
    answer();
    await expect.element(page.getByText(t("bankid-view.rfa17b"))).toBeVisible();
    expect(server.calls.filter((call) => call.startsWith("start"))).toHaveLength(1);
  });

  it("with no hint code, one that NortFox failed, as at a start in another tab, shows the login's failure text and never RFA22, with Försök igen and Avbryt", async () => {
    says({ status: "failed" });
    await openAndCollect();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Inloggningen misslyckades. Försök igen eller logga in på annat sätt.");
    await expect.element(bankId.retry()).toBeVisible();
    await expect.element(bankId.cancel()).toBeVisible();
    // It starts nothing by itself, or two tabs would cancel each other without end.
    server.newCalls();
    await clock.pass(60 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });
});

describe("BankID's errors", () => {
  it.each(["a start", "a collect"])("502 bankid-failed at %s shows its text with Försök igen and Avbryt, and no further call goes", async (at) => {
    const fails = () => Promise.reject(refusal(502, "bankid-failed", "Made-up detail of bankid-failed."));
    if (at === "a start") {
      server.start = fails;
    } else {
      server.collect = fails;
    }
    await openAndCollect();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Något gick fel. Försök igen.");
    await expect.element(bankId.retry()).toBeVisible();
    await expect.element(bankId.cancel()).toBeVisible();
    server.newCalls();
    await clock.pass(30 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });

  it("503 bankid-unavailable at a start shows nothing twice in a row, while the page tries again, and RFA5 at the third", async () => {
    server.start = () => Promise.reject(refusal(503, "bankid-unavailable", "Made-up detail of bankid-unavailable.", {}, 5));
    await openBankId(server);
    const silent = () => {
      expect(bankId.alert().elements()).toEqual([]);
      expect(bankId.status().textContent).toBe("");
    };
    silent();
    await clock.pass(5 * SECOND);
    silent();
    expect(server.newCalls()).toEqual(["start other-device", "start other-device"]);
    await clock.pass(5 * SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Något gick fel. Försök igen.");
    expect(server.newCalls()).toEqual(["start other-device"]);
    await clock.pass(30 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });
});
