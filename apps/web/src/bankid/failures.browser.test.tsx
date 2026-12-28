// SPDX-License-Identifier: AGPL-3.0-only

// NortFox's own failures in the middle of a BankID order, as the login page's
// view shows them (docs/design/screens/login.md, section 4; issue #153,
// section 9, W2). A 500 and no answer keep the last QR code while the page
// asks again, for 30 seconds in a row, and then the server-failed look comes.
// Offline, the page's bar shows and the asking waits. A 429 and a busy
// server show the warning look over the code, with no focus moved to it: the
// first in the view's own words, since the server's name a header that no
// person sees, and the second in the server's. When the page asks what, is
// use-order.browser.test.tsx's.

import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { bankId, openBankId, pressRetry } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { CallFailed } from "../api/call.ts";

const { t } = withBankIdTexts(translator("sv", sv));

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";

const SERVER_FAILED = () => refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: ERROR_ID });

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(START);
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** Every collect from now on fails with `error`. */
const fails = (error: () => Error) => {
  server.collect = () => Promise.reject(error());
};
/** Every collect from now on answers as by itself. */
const answers = () => {
  server.collect = (pending) => Promise.resolve(pending);
};

/** Opens the view with the focus on its code, and lets its first two collects answer. */
async function openWithCode(): Promise<void> {
  await openBankId(server);
  await clock.pass(2 * SECOND);
  (bankId.code().element() as HTMLElement).focus();
  server.newCalls();
}

describe("a 500 or no answer in the middle of an order", () => {
  it.each([
    ["a 500", SERVER_FAILED],
    ["no answer", dropped],
  ])("%s keeps the last QR code, its time and its text, shows nothing of itself, and the page asks again the next second", async (_what, error) => {
    await openWithCode();
    const drawn = bankId.drawn();
    fails(error);
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(Array.from({ length: 5 }, () => "collect 1"));
    expect(bankId.drawn()).toBe(drawn);
    expect(bankId.time()).toBe("4:53");
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa1"));
    expect(bankId.alert().elements()).toEqual([]);
    await expect.element(bankId.code()).toHaveFocus();
    answers();
    await clock.pass(SECOND);
    expect(bankId.drawn()).not.toBe(drawn);
  });

  it("30 seconds of these give the server-failed look, with the focus on it, Försök igen, Kopiera fel-ID and Avbryt", async () => {
    await openWithCode();
    fails(SERVER_FAILED);
    await clock.pass(30 * SECOND);
    expect(bankId.alert().elements()).toEqual([]);
    await clock.pass(SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    await expect.element(page.getByText("Servern svarade inte som väntat. Du är inte inloggad.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.cancel().elements()).toHaveLength(1);
    // The look has the one Försök igen of the view, and it is its primary.
    expect(bankId.retry().elements()).toHaveLength(1);
    expect(bankId.retry().element().classList.contains("cn-button-variant-default")).toBe(true);
    server.newCalls();
    answers();
    await pressRetry();
    await expect.element(bankId.code()).toBeVisible();
    await expect.element(bankId.heading()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
  });

  it("a collect that got no answer in its 30 seconds gives the look that says so, with no error id", async () => {
    await openWithCode();
    fails(() => new CallFailed({ kind: "timeout" }));
    await clock.pass(SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    await expect.element(page.getByText("Servern svarade inte inom 30 sekunder. Du är inte inloggad.")).toBeVisible();
    expect(page.getByRole("button", { name: t("outside.copy-error-id") }).elements()).toEqual([]);
  });

  it("a collect that is tried again and finds that the person cancelled in the app shows RFA6", async () => {
    await openWithCode();
    fails(SERVER_FAILED);
    await clock.pass(3 * SECOND);
    server.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Åtgärden avbröts.");
  });

  it("a 500 at the first start gives the server-failed look at once, since there is no code to keep", async () => {
    server.start = () => Promise.reject(SERVER_FAILED());
    await openBankId(server);
    await expect.element(bankId.alert()).toHaveFocus();
    await expect.element(page.getByText(t("outside.server-failed"))).toBeVisible();
    await expect.element(bankId.cancel()).toBeVisible();
  });
});

describe("offline", () => {
  it("shows the page's offline bar over the view, keeps the code, and asks on once the browser is online again", async () => {
    await openWithCode();
    const drawn = bankId.drawn();
    goOffline();
    const bar = page.getByText(t("outside.offline"));
    await expect.element(bar).toBeVisible();
    expect(bar.element().compareDocumentPosition(bankId.heading().element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual([]);
    expect(bankId.drawn()).toBe(drawn);
    expect(bankId.time()).toBe("4:48");
    expect(bankId.alert().elements()).toEqual([]);
    goOnline();
    await settle();
    expect(bar.elements()).toEqual([]);
    expect(server.newCalls()).toEqual(["collect 1"]);
    expect(bankId.drawn()).not.toBe(drawn);
  });

  it("shows the bar when a call fails before the browser's own event has come", async () => {
    await openWithCode();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fails(dropped);
    await clock.pass(SECOND);
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    expect(bankId.alert().elements()).toEqual([]);
  });

  it("Försök igen after a failure needs a connection, and Avbryt does not", async () => {
    server.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await openBankId(server);
    await clock.pass(SECOND);
    goOffline();
    await expect.element(bankId.retry()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.retry()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(bankId.cancel()).not.toHaveAttribute("aria-disabled");
  });
});

describe("a refusal that asks to wait", () => {
  it.each([
    [429, "too-many-requests", "the view's own text", "För många försök just nu. Sidan försöker igen av sig själv."],
    [503, "server-busy", "the server's text", "Made-up detail of server-busy."],
  ])("%i %s shows %s in the warning look over the code, moves no focus, and asks again after Retry-After, when the look goes", async (status, code, _whose, text) => {
    await openWithCode();
    const drawn = bankId.drawn();
    fails(() => refusal(status, code, `Made-up detail of ${code}.`, {}, 7));
    await clock.pass(SECOND);
    const look = bankId.alert();
    await expect.element(look).toBeVisible();
    expect(look.element().textContent).toBe(text);
    expect(look.element().getAttribute("data-look")).toBe("warning");
    expect(look.element().compareDocumentPosition(bankId.code().element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await expect.element(bankId.code()).toHaveFocus();
    expect(bankId.drawn()).toBe(drawn);
    expect(bankId.retry().elements()).toEqual([]);
    answers();
    server.newCalls();
    await clock.pass(6 * SECOND);
    expect(server.newCalls()).toEqual([]);
    expect(look.elements()).toHaveLength(1);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
    expect(look.elements()).toEqual([]);
    await expect.element(bankId.code()).toHaveFocus();
  });

  it("429 at the first start shows the same look, with the focus on the heading, and the code comes after Retry-After", async () => {
    server.start = () => Promise.reject(refusal(429, "too-many-requests", "Made-up detail of too-many-requests.", {}, 3));
    await openBankId(server);
    await expect.element(bankId.alert()).toBeVisible();
    expect(bankId.alert().element().textContent).toBe("För många försök just nu. Sidan försöker igen av sig själv.");
    expect(bankId.alert().element().getAttribute("data-look")).toBe("warning");
    await expect.element(bankId.heading()).toHaveFocus();
    server.start = (order) => Promise.resolve(order);
    await clock.pass(3 * SECOND);
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.drawn()).toBeDefined();
    expect(bankId.alert().elements()).toEqual([]);
    expect(server.newCalls()).toEqual(["start other-device", "start other-device"]);
  });
});
