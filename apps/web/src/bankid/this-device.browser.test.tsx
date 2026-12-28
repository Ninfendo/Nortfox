// SPDX-License-Identifier: AGPL-3.0-only

// The login page's BankID view with the app on this device (issue #153,
// section 9; docs/design/screens/login.md, section 4): which way comes first
// on a phone, a tablet and a computer, the link that opens the app and its
// form on each, what opens the app and that nothing else does, the switch
// between the two ways, BankID's texts for this device, and where the focus
// goes. The order itself, with its calls and their times, is
// use-order.browser.test.tsx's, and the link alone app-link.browser.test.tsx's.
// The server and its tokens are made up (test/bankid.ts), the test holds the
// clock, and nothing opens the app: the test reads the address that would
// have opened it (test/bankid-app.ts).

import type { BankIdLoginStatus } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { bankidSv, withBankIdTexts } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { holdPress, takeOpened } from "../../test/bankid-app.ts";
import { bankId, loginClient, openBankId, pressCancel, pressRetry, secondClickPassed } from "../../test/bankid-view.ts";
import { autoStartToken, bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { onAPhone, runOn } from "../../test/device.ts";
import { SESSION, SIGNED_OUT, deferred, refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderApp } from "../../test/render-app.tsx";
import { SKELETON_AFTER_MS } from "../app/loading.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** The addresses that open the app for the order `number`, on a phone or a tablet and on a computer. */
const phoneAddress = (number: number) => `https://app.bankid.com/?autostarttoken=${autoStartToken(number)}`;
const computerAddress = (number: number) => `bankid:///?autostarttoken=${autoStartToken(number)}`;

const STARTED = "start this-device returnPath=/login";

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(START);
  server = bankIdServer();
  takeOpened();
  // The answers of these tests come soon after the press. That the browser itself says so is app-link.browser.test.tsx's.
  holdPress(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** Every collect from now on says `answer`. */
const says = (answer: Partial<BankIdLoginStatus>) => {
  server.collect = (pending) => Promise.resolve({ ...pending, ...answer });
};

/** Presses a button of the view, once the page takes the click. */
async function press(button: typeof bankId.useThisDevice) {
  await secondClickPassed();
  await button().click();
  await settle();
}

/** The view on a computer, whose person has switched to this device: its order is the server's second. */
async function switchedOnAComputer() {
  runOn("windows");
  const app = await openBankId(server);
  await press(bankId.useThisDevice);
  await secondClickPassed();
  return app;
}

const phone = () => document.querySelector("main svg.lucide-smartphone");

describe("the way that comes first", () => {
  it.each([
    ["an iPhone", "iPhone", 5],
    ["an Android phone", "android", 5],
    ["an iPad that gives a Mac's user agent", "mac", 5],
  ] as const)("is this device on %s", async (_what, device, touches) => {
    runOn(device, touches);
    await openBankId(server);
    expect(server.newCalls()).toEqual([STARTED]);
    await expect.element(bankId.app()).toHaveAttribute("href", phoneAddress(1));
    expect(bankId.code().elements()).toEqual([]);
  });

  it.each([
    ["a Windows computer", "windows", 0],
    ["a computer whose screen takes fingers", "windows", 10],
    ["a Mac", "mac", 0],
  ] as const)("is the QR code on %s, which opens no app", async (_what, device, touches) => {
    runOn(device, touches);
    await openBankId(server);
    expect(server.newCalls()).toEqual(["start other-device"]);
    await expect.element(bankId.code()).toBeVisible();
    expect(takeOpened()).toEqual([]);
  });
});

describe("an order for another device", () => {
  it.each(["windows", "iPhone"] as const)("never puts a link to the app on the page, and opens none, also when a server sends it the app's token (%s)", async (device) => {
    runOn(device, device === "iPhone" ? 5 : 0);
    server.start = (order) => Promise.resolve({ ...order, autoStartToken: autoStartToken(9) });
    const links: string[] = [];
    const observer = new MutationObserver(() => {
      links.push(...[...document.querySelectorAll("a")].map(({ href }) => href).filter((href) => href.includes("autostarttoken")));
    });
    await openBankId(server);
    if (device === "iPhone") {
      await press(bankId.useOtherDevice);
    }
    takeOpened();
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    await clock.pass(2 * SECOND);
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    await pressRetry();
    says({});
    await clock.pass(SECOND);
    await expect.element(bankId.code()).toBeVisible();
    observer.disconnect();
    expect(links).toEqual([]);
    expect(document.documentElement.innerHTML).not.toContain("autostarttoken");
    expect(takeOpened()).toEqual([]);
  });
});

describe("the view for this device", () => {
  it("shows a phone, BankID's text, the link and the switch, in that order over Avbryt, with the focus on the heading", async () => {
    onAPhone();
    await openBankId(server);
    await expect.element(bankId.heading()).toHaveFocus();
    expect(bankId.status().textContent).toBe("Försöker starta BankID-appen.");
    const parts = [phone(), bankId.status(), bankId.app().element(), bankId.useOtherDevice().element(), bankId.cancel().element()];
    for (const [at, part] of parts.entries()) {
      const next = parts[at + 1];
      if (next !== undefined) {
        expect((part?.compareDocumentPosition(next as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING, String(at)).toBeTruthy();
      }
    }
    expect(phone()?.getAttribute("aria-hidden")).toBe("true");
    await expect.element(bankId.app()).toHaveAccessibleName("Starta BankID-appen");
    await expect.element(bankId.useOtherDevice()).toHaveAccessibleName("Använd BankID på en annan enhet");
    expect(bankId.time()).toBeUndefined();
    expect(document.querySelector("main [aria-busy=true], main [data-slot=loading]")).toBeNull();
    // It has no time of its own: BankID's ends the order.
    says({});
    await clock.skip(6 * MINUTE);
    await expect.element(bankId.app()).toBeVisible();
    expect(bankId.spoken().textContent).toBe("");
  });

  it("shows a skeleton until the start has answered, and neither the link nor the switch", async () => {
    onAPhone();
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    await openBankId(server);
    await expect.poll(() => document.querySelector("main [aria-busy=true] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    expect(phone()).toBeNull();
    expect(bankId.status().textContent).toBe("");
    expect(bankId.app().elements()).toEqual([]);
    expect(bankId.useOtherDevice().elements()).toEqual([]);
    expect(takeOpened()).toEqual([]);
    started.resolve(undefined);
    await expect.element(bankId.app()).toBeVisible();
    expect(document.querySelector("main [data-slot=loading]")).toBeNull();
    expect(takeOpened()).toEqual([phoneAddress(1)]);
  });

  it("tells BankID of the install's origin alone on a phone, and of nothing on a computer", async () => {
    onAPhone();
    const { shown } = await openBankId(server);
    await expect.element(bankId.app()).toHaveAttribute("referrerpolicy", "origin");
    await shown.unmount();
    vi.restoreAllMocks();
    clock = holdOrderClock(START);
    server = bankIdServer();
    await switchedOnAComputer();
    await expect.element(bankId.app()).toHaveAttribute("href", computerAddress(2));
    await expect.element(bankId.app()).not.toHaveAttribute("referrerpolicy");
  });

  it.each([
    ["/login", STARTED],
    ["/login?error=sign-in-failed", "start this-device returnPath=/login?error=sign-in-failed"],
  ])("asks BankID's app to come back to the tab's own address, %s", async (path, start) => {
    onAPhone();
    await openBankId(server, { path });
    expect(server.newCalls()).toEqual([start]);
  });

  it.each([
    ["a phone", "bankid-view.rfa15b"],
    ["a computer", "bankid-view.rfa15a"],
  ] as const)("has BankID's texts for %s", async (device, looks) => {
    if (device === "a phone") {
      onAPhone();
      await openBankId(server);
    } else {
      await switchedOnAComputer();
    }
    for (const [hintCode, key] of [
      ["outstandingTransaction", "bankid-view.rfa13"],
      ["noClient", "bankid-view.rfa1"],
      ["started", looks],
      ["userSign", "bankid-view.rfa9"],
      ["processing", "bankid-view.rfa21"],
    ] as const) {
      says({ hintCode });
      await clock.pass(SECOND);
      expect(bankId.status().textContent, hintCode).toBe(bankidSv[key]);
      await expect.element(bankId.app()).toBeVisible();
    }
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    expect(bankId.alert().element().textContent).toBe(t("bankid-view.rfa17a"));
  });
});

describe("the BankID app", () => {
  it("opens at the press on Logga in med BankID on a phone, and not before, as the page loads", async () => {
    onAPhone();
    await renderApp(loginClient(server), "/login");
    await expect.element(bankId.opens()).toBeVisible();
    await settle();
    expect(server.newCalls()).toEqual([]);
    expect(takeOpened()).toEqual([]);
    await bankId.opens().click();
    // The start answers at once, so within the half second in which the page takes no click of the person's.
    await expect.poll(() => takeOpened()).toEqual([phoneAddress(1)]);
  });

  it("opens at the press on Öppna BankID på den här enheten on a computer", async () => {
    runOn("windows");
    await openBankId(server);
    await press(bankId.useThisDevice);
    expect(takeOpened()).toEqual([computerAddress(2)]);
  });

  it("opens at the press on Försök igen, for the new order", async () => {
    onAPhone();
    await openBankId(server);
    says({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    takeOpened();
    says({});
    await pressRetry();
    await expect.poll(() => takeOpened()).toEqual([phoneAddress(2)]);
    await expect.element(bankId.app()).toHaveAttribute("href", phoneAddress(2));
  });

  it("does not open once the person has pressed Avbryt, also when the start answers after it", async () => {
    onAPhone();
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    await openBankId(server);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    started.resolve(undefined);
    await settle();
    expect(server.newCalls()).toEqual([STARTED, "cancel 1"]);
    expect(takeOpened()).toEqual([]);
  });

  it("opens again at the press on the link, which starts nothing", async () => {
    onAPhone();
    await openBankId(server);
    takeOpened();
    server.newCalls();
    await bankId.app().click();
    expect(takeOpened()).toEqual([phoneAddress(1)]);
    expect(server.newCalls()).toEqual([]);
    await expect.element(bankId.app()).toBeVisible();
  });

  it("opens at nothing else: not as the order goes on, as the browser comes back online, or as the order ends", async () => {
    onAPhone();
    await openBankId(server);
    expect(takeOpened()).toEqual([phoneAddress(1)]);
    for (const hintCode of ["noClient", "started", "userSign", "processing"]) {
      says({ hintCode });
      await clock.pass(3 * SECOND);
    }
    goOffline();
    await clock.pass(SECOND);
    goOnline();
    await settle();
    server.collect = () => Promise.reject(refusal(500, "internal-error", "Made-up detail."));
    await clock.pass(2 * SECOND);
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(5 * SECOND);
    await expect.element(bankId.retry()).toBeVisible();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(takeOpened()).toEqual([]);
  });

  it.each([
    ["the server was busy", () => Promise.reject(refusal(503, "server-busy", "Made-up detail of server-busy.", {}, 2))],
    ["there were too many calls", () => Promise.reject(refusal(429, "too-many-requests", "Made-up detail of too-many-requests.", {}, 2))],
  ])("opens as the answer comes when the start had to wait since %s, while the browser holds the press still", async (_why, refused) => {
    onAPhone();
    server.start = refused;
    await openBankId(server);
    expect(takeOpened()).toEqual([]);
    expect(bankId.app().elements()).toEqual([]);
    server.start = (order) => Promise.resolve(order);
    await clock.pass(2 * SECOND);
    expect(takeOpened()).toEqual([phoneAddress(2)]);
    await expect.element(bankId.app()).toBeVisible();
  });

  it.each([
    ["a phone", onAPhone, undefined, phoneAddress],
    [
      "a computer",
      () => {
        runOn("windows");
      },
      bankId.useThisDevice,
      computerAddress,
    ],
  ] as const)("does not open by itself when the start takes so long that the browser has forgotten the press: the page and the order stay, and a press on the link opens it (%s)", async (_what, on, button, address) => {
    on();
    const started = deferred<undefined>();
    server.start = (order) => (order.kind === "this-device" ? started.promise.then(() => order) : Promise.resolve(order));
    const app = await openBankId(server);
    if (button !== undefined) {
      await press(button);
    }
    const number = button === undefined ? 1 : 2;
    holdPress(false);
    started.resolve(undefined);
    await expect.element(bankId.app()).toHaveAttribute("href", address(number));
    expect(takeOpened()).toEqual([]);
    server.newCalls();
    await clock.pass(3 * SECOND);
    expect(server.newCalls()).toEqual(Array.from({ length: 3 }, () => `collect ${String(number)}`));
    await expect.element(bankId.useOtherDevice()).toBeVisible();
    await expect.element(bankId.cancel()).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(takeOpened()).toEqual([]);
    await secondClickPassed();
    await bankId.app().click();
    expect(takeOpened()).toEqual([address(number)]);
  });

  it.each([
    ["BankID was down for maintenance", () => Promise.reject(refusal(503, "bankid-unavailable", "Made-up detail of bankid-unavailable.", {}, 5)), 5],
    ["the server was busy", () => Promise.reject(refusal(503, "server-busy", "Made-up detail of server-busy.", {}, 20)), 20],
    ["there were too many calls", () => Promise.reject(refusal(429, "too-many-requests", "Made-up detail of too-many-requests.", {}, 20)), 20],
  ])("does not open by itself on a phone when the start had to wait since %s, for longer than the browser holds the press; a press on the link opens it", async (_why, refused, seconds) => {
    onAPhone();
    server.start = refused;
    await openBankId(server);
    server.start = (order) => Promise.resolve(order);
    holdPress(false);
    await clock.pass(seconds * SECOND);
    await expect.element(bankId.app()).toHaveAttribute("href", phoneAddress(2));
    expect(takeOpened()).toEqual([]);
    await bankId.app().click();
    expect(takeOpened()).toEqual([phoneAddress(2)]);
  });

  it("does not open by itself on a phone that comes back online minutes after the press; a press on the link opens it", async () => {
    onAPhone();
    server.start = () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    };
    await openBankId(server);
    server.start = (order) => Promise.resolve(order);
    holdPress(false);
    await clock.pass(3 * MINUTE);
    goOnline();
    await expect.element(bankId.app()).toHaveAttribute("href", phoneAddress(2));
    expect(takeOpened()).toEqual([]);
    await bankId.app().click();
    expect(takeOpened()).toEqual([phoneAddress(2)]);
  });

  it("opens as the answer comes when the browser went offline as the start left, and came back while it held the press still", async () => {
    onAPhone();
    server.start = () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(new TypeError("Failed to fetch"));
    };
    await openBankId(server);
    expect(takeOpened()).toEqual([]);
    server.start = (order) => Promise.resolve(order);
    await clock.pass(SECOND);
    goOnline();
    await settle();
    expect(takeOpened()).toEqual([phoneAddress(2)]);
  });
});

describe("the switch between the devices", () => {
  it("cancels the order and starts one for this device, with the focus on the heading and nothing left of the QR code", async () => {
    runOn("windows");
    await openBankId(server);
    await clock.pass(SECOND);
    await expect.element(bankId.useThisDevice()).toHaveAccessibleName("Öppna BankID på den här enheten");
    server.newCalls();
    await press(bankId.useThisDevice);
    expect(server.newCalls()).toEqual(["cancel 1", STARTED]);
    await expect.element(bankId.heading()).toHaveFocus();
    await expect.element(bankId.app()).toBeVisible();
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.time()).toBeUndefined();
    expect(bankId.useThisDevice().elements()).toEqual([]);
  });

  it("cancels the order and starts one for another device, with the focus on the heading and nothing left of the app", async () => {
    onAPhone();
    await openBankId(server);
    await clock.pass(SECOND);
    server.newCalls();
    takeOpened();
    await press(bankId.useOtherDevice);
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
    await expect.element(bankId.heading()).toHaveFocus();
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.time()).toBe("5:00");
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa1"));
    expect(bankId.app().elements()).toEqual([]);
    expect(phone()).toBeNull();
    expect(bankId.useOtherDevice().elements()).toEqual([]);
    expect(takeOpened()).toEqual([]);
  });

  it("works with Enter and with Space, as often as the person wants", async () => {
    runOn("windows");
    await openBankId(server);
    server.newCalls();
    for (const [button, key, calls] of [
      [bankId.useThisDevice, "{Enter}", ["cancel 1", STARTED]],
      [bankId.useOtherDevice, " ", ["cancel 2", "start other-device"]],
      [bankId.useThisDevice, " ", ["cancel 3", STARTED]],
    ] as const) {
      (button().element() as HTMLElement).focus();
      await secondClickPassed();
      await userEvent.keyboard(key);
      await settle();
      expect(server.newCalls()).toEqual(calls);
    }
    expect(takeOpened()).toEqual([computerAddress(2), computerAddress(4)]);
  });

  it("shows a skeleton while the other order starts, and nothing of the old one", async () => {
    runOn("windows");
    const started = deferred<undefined>();
    server.start = (order) => (order.kind === "this-device" ? started.promise.then(() => order) : Promise.resolve(order));
    await openBankId(server);
    await press(bankId.useThisDevice);
    await expect.poll(() => document.querySelector("main [aria-busy=true] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    expect(bankId.status().textContent).toBe("");
    expect(page.getByRole("button").elements().map(({ textContent }) => textContent)).toEqual([t("outside.cancel")]);
    started.resolve(undefined);
    await expect.element(bankId.app()).toHaveAttribute("href", computerAddress(2));
    expect(takeOpened()).toEqual([computerAddress(2)]);
  });

  it("waits for the new order that Förläng tiden still starts, and cancels that one too", async () => {
    runOn("windows");
    await openBankId(server);
    await clock.skip(275 * SECOND);
    server.newCalls();
    const started = deferred<undefined>();
    server.start = (order) => (order.kind === "other-device" ? started.promise.then(() => order) : Promise.resolve(order));
    await press(bankId.extend);
    await press(bankId.useThisDevice);
    // One start of the page's runs at a time, so that each has the login cookie.
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
    expect(takeOpened()).toEqual([]);
    started.resolve(undefined);
    await settle();
    // In either order: a start cancels the browser's order at the server too, and a cancel names its own.
    expect(server.newCalls().sort()).toEqual(["cancel 2", STARTED]);
    await expect.element(bankId.app()).toHaveAttribute("href", computerAddress(3));
    expect(takeOpened()).toEqual([computerAddress(3)]);
  });

  it("goes when the code is scanned, and at the password step", async () => {
    runOn("windows");
    await openBankId(server);
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    expect(bankId.useThisDevice().elements()).toEqual([]);
    says({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toBeVisible();
    expect(bankId.useThisDevice().elements()).toEqual([]);
  });

  it("goes when the order has ended, where Försök igen and Avbryt stand alone", async () => {
    onAPhone();
    await openBankId(server);
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    await expect.element(bankId.retry()).toBeVisible();
    expect(page.getByRole("button").elements().map(({ textContent }) => textContent)).toEqual([t("outside.retry"), t("outside.cancel")]);
    expect(document.querySelector("main a")).toBeNull();
  });

  it("waits for the connection while the browser is offline, and says so; the link to the app needs none", async () => {
    onAPhone();
    await openBankId(server);
    server.newCalls();
    goOffline();
    await expect.element(bankId.useOtherDevice()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.useOtherDevice()).toHaveAccessibleDescription("Kräver anslutning");
    await secondClickPassed();
    await bankId.useOtherDevice().click({ force: true });
    await settle();
    expect(server.newCalls()).toEqual([]);
    await expect.element(bankId.app()).toBeVisible();
    goOnline();
    await expect.element(bankId.useOtherDevice()).not.toHaveAttribute("aria-disabled");
  });
});

describe("the signature on this device", () => {
  it("changes the text alone: the focus stays, and so do the link and the switch, since the person may have closed the app", async () => {
    onAPhone();
    await openBankId(server);
    (bankId.app().element() as HTMLElement).focus();
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa9"));
    await expect.element(bankId.app()).toHaveFocus();
    await expect.element(bankId.useOtherDevice()).toBeVisible();
  });

  it("that is complete gives the link and the switch way, with the focus on the text, until the page has the session", async () => {
    onAPhone();
    const read = deferred<undefined>();
    let signedIn = false;
    const app = await openBankId(server, { methods: { getSession: () => (signedIn ? read.promise.then(() => SESSION) : Promise.reject(SIGNED_OUT())) } });
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    (bankId.app().element() as HTMLElement).focus();
    server.collect = () => {
      signedIn = true;
      return Promise.resolve({ status: "complete" });
    };
    await clock.pass(SECOND);
    expect(document.activeElement).toBe(bankId.status());
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa9"));
    expect(phone()?.closest("[aria-busy=true]")).not.toBeNull();
    expect(bankId.app().elements()).toEqual([]);
    expect(bankId.useOtherDevice().elements()).toEqual([]);
    read.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(takeOpened()).toEqual([phoneAddress(1)]);
  });

  it("of a person's first sign-in with BankID goes on to the password step", async () => {
    onAPhone();
    await openBankId(server);
    says({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toHaveFocus();
    expect(bankId.app().elements()).toEqual([]);
    expect(bankId.useOtherDevice().elements()).toEqual([]);
  });
});

describe("an app that this device does not have", () => {
  it("has BankID's text, with the focus on it, and nothing starts until the person presses Försök igen, whose order is for this device too", async () => {
    onAPhone();
    await openBankId(server);
    takeOpened();
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.");
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(takeOpened()).toEqual([]);
    says({});
    await pressRetry();
    await expect.element(bankId.app()).toBeVisible();
    expect(server.newCalls()).toEqual([STARTED]);
    await expect.element(bankId.heading()).toHaveFocus();
  });
});
