// SPDX-License-Identifier: AGPL-3.0-only

// The scan of the QR code on the login page's BankID view (issue #153,
// section 9, W8; docs/design/screens/login.md, section 4): the help to scan
// it, and what the scan takes away, also from the code in full screen, with
// the focus on BankID's text whatever had it before. What the view shows
// after a scan that came with no full screen is qr-way.browser.test.tsx's
// too. The server is made up (test/bankid.ts), and the test holds the clock.

import type { BankIdLoginStatus } from "@nortfox/client";
import { bankidSv } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { bankId, openBankId, openFullScreen, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { onAPhone } from "../../test/device.ts";
import { SIGNED_OUT, deferred } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { goOffline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { holdKey } from "../../test/still-press.ts";

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const HELP = "Öppna BankID-appen på telefonen och välj att skanna QR-koden. Håll telefonen på en armlängds avstånd från koden.";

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

/** Every collect from now on says `answer`. */
const says = (answer: Partial<BankIdLoginStatus>) => {
  server.collect = (pending) => Promise.resolve({ ...pending, ...answer });
};

/** Moves the clock on to where the code has 29 seconds left, so "Förläng tiden" shows. */
async function inTheLastSeconds(): Promise<void> {
  clock.to(START + 271 * SECOND);
  await settle();
  await expect.element(bankId.extend()).toBeVisible();
}

describe("the scan", () => {
  it.each([
    ["the code", bankId.fullCode],
    ["Förläng tiden", bankId.fullExtend],
    ["Stäng", bankId.close],
  ])("closes the code in full screen, and the phone and BankID's text take its place, with the focus on the text, from %s", async (_what, focused) => {
    await openBankId(server);
    await inTheLastSeconds();
    await openFullScreen();
    (focused().element() as HTMLElement).focus();
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    expect(bankId.fullScreen().elements()).toEqual([]);
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.extend().elements()).toEqual([]);
    expect(bankId.time()).toBeUndefined();
    expect(document.querySelector("main svg.lucide-smartphone")).not.toBeNull();
    expect(bankId.status().textContent).toBe("Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.");
    expect(document.activeElement).toBe(bankId.status());
    await expect.element(bankId.cancel()).toBeVisible();
    // The time has stopped: nothing runs out, and the code does not come back.
    await clock.pass(MINUTE);
    expect(bankId.alert().elements()).toEqual([]);
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.fullScreen().elements()).toEqual([]);
    expect(document.activeElement).toBe(bankId.status());
  });

  it.each([
    ["complete", bankId.status],
    ["password-step", () => bankId.password().element()],
  ] as const)("that the page hears of only as the server says %s closes it too, with the focus on what follows", async (status, follows) => {
    let signedIn = false;
    await openBankId(server, { methods: { getSession: () => (signedIn ? new Promise<never>(() => undefined) : Promise.reject(SIGNED_OUT())) } });
    await openFullScreen();
    server.collect = () => {
      signedIn = true;
      return Promise.resolve({ status });
    };
    await clock.pass(SECOND);
    expect(bankId.fullScreen().elements()).toEqual([]);
    await expect.poll(() => document.activeElement).toBe(follows());
  });

  it("takes the help away with the code, and the focus from it", async () => {
    await openBankId(server);
    await bankId.scanHelp().click();
    await expect.element(bankId.scanHelpText()).toBeVisible();
    (bankId.scanHelp().element() as HTMLElement).focus();
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    expect(bankId.scanHelp().elements()).toEqual([]);
    expect(bankId.scanHelpText().elements()).toEqual([]);
    expect(document.activeElement).toBe(bankId.status());
  });
});

describe("Hjälp att skanna QR-koden", () => {
  it("opens a short help under it, and closes it again, by a click, by Enter and by Space, with the focus where it is", async () => {
    await openBankId(server);
    const button = bankId.scanHelp().element();
    await expect.element(bankId.scanHelp()).toHaveAccessibleName("Hjälp att skanna QR-koden");
    for (const key of [undefined, "{Enter}", " "] as const) {
      expect(button.getAttribute("aria-expanded"), String(key)).toBe("false");
      expect(button.hasAttribute("aria-controls")).toBe(false);
      expect(bankId.scanHelpText().elements()).toEqual([]);
      const press = async () => {
        await secondClickPassed();
        if (key === undefined) {
          await bankId.scanHelp().click();
        } else {
          (button as HTMLElement).focus();
          await userEvent.keyboard(key);
        }
        await settle();
      };
      await press();
      const help = bankId.scanHelpText().element();
      expect(help.textContent).toBe(HELP);
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(button.getAttribute("aria-controls")).toBe(help.id);
      expect(help.getBoundingClientRect().top).toBeGreaterThanOrEqual(button.getBoundingClientRect().bottom);
      expect(help.getBoundingClientRect().bottom).toBeLessThanOrEqual(bankId.useThisDevice().element().getBoundingClientRect().top);
      expect(document.activeElement).toBe(button);
      await press();
      expect(document.activeElement).toBe(button);
    }
    // It asks the server for nothing, and the order goes on.
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("stands between BankID's text and the switch, and stays open while the code and the time change", async () => {
    await openBankId(server);
    const parts = [bankId.code().element(), bankId.status(), bankId.scanHelp().element(), bankId.useThisDevice().element(), bankId.cancel().element()];
    for (const [at, part] of parts.slice(1).entries()) {
      expect(part.getBoundingClientRect().top, String(at)).toBeGreaterThanOrEqual(parts[at]?.getBoundingClientRect().bottom ?? Number.NaN);
    }
    await bankId.scanHelp().click();
    await inTheLastSeconds();
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    says({});
    await clock.pass(2 * SECOND);
    await expect.element(bankId.scanHelpText()).toBeVisible();
  });

  it("shows with the QR code alone: not before the first one, not for this device, and not once the order has ended", async () => {
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    const { shown } = await openBankId(server);
    expect(bankId.scanHelp().elements()).toEqual([]);
    started.resolve(undefined);
    await expect.element(bankId.scanHelp()).toBeVisible();
    says({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    await expect.element(bankId.retry()).toBeVisible();
    expect(bankId.scanHelp().elements()).toEqual([]);
    await shown.unmount();
    server = bankIdServer();
    onAPhone();
    await openBankId(server);
    await expect.element(bankId.app()).toBeVisible();
    expect(bankId.scanHelp().elements()).toEqual([]);
    await bankId.useOtherDevice().click();
    await expect.element(bankId.scanHelp()).toBeVisible();
  });

  it("needs no connection", async () => {
    await openBankId(server);
    goOffline();
    await expect.element(bankId.useThisDevice()).toHaveAttribute("aria-disabled", "true");
    await bankId.scanHelp().click();
    await expect.element(bankId.scanHelpText()).toBeVisible();
  });

  it("opens once while Enter is held down on it", async () => {
    await openBankId(server);
    (bankId.scanHelp().element() as HTMLElement).focus();
    await holdKey("Enter", "down");
    for (let time = 0; time < 4; time += 1) {
      await holdKey("Enter", "repeat");
    }
    await holdKey("Enter", "up");
    await settle();
    await expect.element(bankId.scanHelpText()).toBeVisible();
  });

  it("says its steps in the catalogue's words", () => {
    expect(bankidSv["bankid-view.scan-help-text"]).toBe(HELP);
  });
});
