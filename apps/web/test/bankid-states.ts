// SPDX-License-Identifier: AGPL-3.0-only

// Each state of the login page's BankID view, by the QR code, also in full
// screen, and with the app on this device, and the login page of a new tab
// that the app comes back to, as a test brings the page there
// (docs/design/screens/login.md, section 4), for the tests that look at every
// one: that it fits (bankid/layout.browser.test.tsx), what axe finds
// (bankid/axe.browser.test.tsx) and that it loads nothing from another site
// (bankid/requests.browser.test.tsx). The test holds the clock
// (order-clock.ts). Each state shows the longest text that it can have.

import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { expect, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { SKELETON_AFTER_MS } from "../src/app/loading.tsx";
import { bankIdFile } from "../src/bankid/bankid-login.tsx";
import { anotherBankIdTab, holdAnswerWait } from "./bankid-tabs.ts";
import { bankId, loginClient, openBankId, openFullScreen, secondClickPassed } from "./bankid-view.ts";
import { autoStartToken, nonceOfOrder, type BankIdServer } from "./bankid.ts";
import { onAPhone, runOn } from "./device.ts";
import { BOTH_LINKS, deferred, refusal } from "./fake-client.ts";
import type { HeldClock } from "./held-clock.ts";
import { goOffline } from "./online.ts";
import { renderApp } from "./render-app.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

const SECOND = 1_000;
const ERROR_ID = "5e8d2c4b-1a7f-4b3c-9d6e-0f2a4c6e8b1d";

/** The operator's links too, so that the page has its last line. */
const METHODS = { getOperatorLinks: () => Promise.resolve(BOTH_LINKS) };

export interface ViewState {
  readonly name: string;
  /** Whether the QR code shows in it, in the card. */
  readonly code: boolean;
  /** Whether the QR code shows in full screen, over the card. */
  readonly fullScreen?: boolean;
  /** The address of the link to the BankID app, in the states of this device that show it. */
  readonly appLink?: string;
  /** Opens the login page and brings the view to the state. */
  readonly show: (server: BankIdServer, clock: HeldClock) => Promise<void>;
}

/** The view, whose code a person scans, and then signs for the first time. */
async function atPassword(server: BankIdServer, clock: HeldClock): Promise<void> {
  await openBankId(server, { methods: METHODS });
  server.collect = () => Promise.resolve({ status: "password-step" });
  await clock.pass(SECOND);
  await expect.element(bankId.password()).toBeVisible();
}

/** The view on a phone, whose first order is for this device, once BankID's app says `hintCode`. */
async function onThisPhone(server: BankIdServer, clock: HeldClock, hintCode: string): Promise<void> {
  onAPhone();
  await openBankId(server, { methods: METHODS });
  server.collect = (pending) => Promise.resolve({ ...pending, hintCode });
  await clock.pass(SECOND);
  await expect.element(bankId.app()).toBeVisible();
}

const ON_A_PHONE = `https://app.bankid.com/?autostarttoken=${autoStartToken(1)}`;

/** The view, once a collect has failed with `error`. */
async function afterCollect(server: BankIdServer, clock: HeldClock, error: Error): Promise<void> {
  await openBankId(server, { methods: METHODS });
  server.collect = () => Promise.reject(error);
  await clock.pass(SECOND);
  await expect.element(bankId.alert()).toBeVisible();
}

const SERVER_FAILED = () => refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: ERROR_ID });

export const VIEW_STATES: readonly ViewState[] = [
  {
    name: "the wait for the view's file",
    code: false,
    show: async (server) => {
      const came = deferred<undefined>();
      const { load } = bankIdFile;
      vi.spyOn(bankIdFile, "load").mockImplementation(() => came.promise.then(load));
      // A file that never comes would have the page wait for it in the tests after this one too (app/chunk-reload.tsx).
      onTestFinished(() => {
        came.resolve(undefined);
      });
      await renderApp(loginClient(server, METHODS), "/login");
      await bankId.opens().click();
      await expect.element(bankId.cancel()).toBeVisible();
      await expect.poll(() => document.querySelector("main [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 5_000 }).not.toBeNull();
      expect(server.calls).toEqual([]);
    },
  },
  {
    name: "the wait for the first code",
    code: false,
    show: async (server) => {
      server.start = () => new Promise(() => undefined);
      await openBankId(server, { methods: METHODS });
      await expect.poll(() => document.querySelector("main [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 5_000 }).not.toBeNull();
    },
  },
  {
    name: "the view's file that does not load",
    code: false,
    show: async (server) => {
      vi.spyOn(bankIdFile, "load").mockImplementation(() => {
        window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
        return Promise.resolve(undefined as never);
      });
      await renderApp(loginClient(server, METHODS), "/login");
      await bankId.opens().click();
      await expect.element(bankId.alert()).toBeVisible();
    },
  },
  {
    name: "the QR code",
    code: true,
    show: async (server) => {
      await openBankId(server, { methods: METHODS });
      await expect.element(bankId.code()).toBeVisible();
    },
  },
  {
    name: "the QR code's last 30 seconds, with Förläng tiden",
    code: true,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      await clock.skip(271 * SECOND);
      await expect.element(bankId.extend()).toBeVisible();
    },
  },
  {
    name: "the QR code under a refusal that asks to wait",
    code: true,
    show: async (server, clock) => {
      await afterCollect(server, clock, refusal(503, "server-busy", t("problem.server-busy"), {}, 60));
    },
  },
  {
    name: "the QR code while the browser is offline",
    code: true,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      await clock.skip(271 * SECOND);
      goOffline();
      await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
      await expect.element(bankId.extend()).toHaveAttribute("aria-disabled", "true");
    },
  },
  {
    name: "the help to scan the QR code",
    code: true,
    show: async (server) => {
      await openBankId(server, { methods: METHODS });
      await bankId.scanHelp().click();
      await expect.element(bankId.scanHelpText()).toBeVisible();
    },
  },
  {
    name: "the QR code in full screen",
    code: false,
    fullScreen: true,
    show: async (server) => {
      await openBankId(server, { methods: METHODS });
      await openFullScreen();
    },
  },
  {
    name: "the QR code in full screen in its last 30 seconds, with Förläng tiden",
    code: false,
    fullScreen: true,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      await clock.skip(271 * SECOND);
      await openFullScreen();
      await expect.element(bankId.fullExtend()).toHaveFocus();
    },
  },
  {
    name: "the QR code in full screen while the browser is offline",
    code: false,
    fullScreen: true,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      await clock.skip(271 * SECOND);
      await openFullScreen();
      goOffline();
      await expect.element(bankId.fullExtend()).toHaveAttribute("aria-disabled", "true");
      await expect.poll(() => document.querySelector("[data-slot=reason-tip]")).not.toBeNull();
    },
  },
  {
    name: "the scan",
    code: false,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      server.collect = (pending) => Promise.resolve({ ...pending, hintCode: "userSign" });
      await clock.pass(SECOND);
      expect(bankId.status().textContent).toBe(t("bankid-view.rfa9"));
    },
  },
  {
    name: "an order that failed",
    code: false,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      server.collect = () => Promise.resolve({ status: "failed", hintCode: "expiredTransaction" });
      await clock.pass(SECOND);
      await expect.element(page.getByText(t("bankid-view.rfa8"))).toBeVisible();
    },
  },
  {
    name: "a refusal",
    code: false,
    show: async (server, clock) => {
      await afterCollect(server, clock, refusal(422, "bankid-unknown-person", "Made-up detail of bankid-unknown-person."));
    },
  },
  {
    name: "the time-out",
    code: false,
    show: async (server, clock) => {
      await openBankId(server, { methods: METHODS });
      await clock.skip(300 * SECOND);
      await expect.element(page.getByText(t("bankid-view.time-out"))).toBeVisible();
    },
  },
  {
    name: "the server-failed look",
    code: false,
    show: async (server) => {
      server.start = () => Promise.reject(SERVER_FAILED());
      await openBankId(server, { methods: METHODS });
      await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    },
  },
  {
    name: "the app on this phone",
    code: false,
    appLink: ON_A_PHONE,
    show: async (server, clock) => {
      await onThisPhone(server, clock, "started");
      expect(bankId.status().textContent).toBe(t("bankid-view.rfa15b"));
    },
  },
  {
    name: "the program on this computer, after the switch from the QR code",
    code: false,
    appLink: `bankid:///?autostarttoken=${autoStartToken(2)}`,
    show: async (server, clock) => {
      runOn("windows");
      await openBankId(server, { methods: METHODS });
      await bankId.useThisDevice().click();
      await secondClickPassed();
      server.collect = (pending) => Promise.resolve({ ...pending, hintCode: "started" });
      await clock.pass(SECOND);
      expect(bankId.status().textContent).toBe(t("bankid-view.rfa15a"));
    },
  },
  {
    name: "the app on this phone while the browser is offline",
    code: false,
    appLink: ON_A_PHONE,
    show: async (server, clock) => {
      await onThisPhone(server, clock, "userSign");
      goOffline();
      await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
      await expect.element(bankId.useOtherDevice()).toHaveAttribute("aria-disabled", "true");
    },
  },
  {
    name: "a phone without the app",
    code: false,
    show: async (server, clock) => {
      await onThisPhone(server, clock, "outstandingTransaction");
      server.collect = () => Promise.resolve({ status: "failed", hintCode: "startFailed" });
      await clock.pass(SECOND);
      await expect.element(page.getByText(t("bankid-view.rfa17a"))).toBeVisible();
    },
  },
  {
    name: "a new tab, while the sign-in goes on in the first one",
    code: false,
    show: async (server) => {
      holdAnswerWait();
      const first = anotherBankIdTab();
      await renderApp(loginClient(server, METHODS), `/login#nonce=${nonceOfOrder(1)}`);
      await expect.poll(() => first.heard).toHaveLength(1);
      first.say({ taken: nonceOfOrder(1) });
      await expect.element(page.getByText(t("login.in-other-tab"))).toBeVisible();
    },
  },
  { name: "the password step", code: false, show: atPassword },
  {
    name: "the password step without a password",
    code: false,
    show: async (server, clock) => {
      await atPassword(server, clock);
      await bankId.verify().click();
      await expect.element(page.getByText(t("login.password-missing"))).toBeVisible();
    },
  },
  {
    name: "the password step with a wrong password",
    code: false,
    show: async (server, clock) => {
      await atPassword(server, clock);
      server.confirm = () => Promise.reject(refusal(422, "sign-in-failed", t("problem.sign-in-failed.bankid-password")));
      await bankId.password().fill("fel lösenord i testet");
      await bankId.verify().click();
      await expect.element(bankId.alert()).toBeVisible();
    },
  },
  {
    name: "the password step that the server gave no answer to",
    code: false,
    show: async (server, clock) => {
      await atPassword(server, clock);
      server.confirm = () => Promise.reject(SERVER_FAILED());
      await bankId.password().fill("elins lösenord i testet");
      await bankId.verify().click();
      await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    },
  },
];

/** The states that show the QR code in the card, and those that show it in full screen. */
export const CODE_STATES = VIEW_STATES.filter(({ code }) => code);
export const FULL_SCREEN_STATES = VIEW_STATES.filter(({ fullScreen = false }) => fullScreen);
