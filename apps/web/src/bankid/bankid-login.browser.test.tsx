// SPDX-License-Identifier: AGPL-3.0-only

// The file of the BankID view on the login page, which loads when the person
// chooses BankID, and on a phone or a tablet already when the page knows that
// the install has BankID (issue #153; app/chunk-reload.tsx): a browser opens
// the BankID app only soon after the press. While it loads the card shows
// the view's heading, a skeleton and "Avbryt". The wait for the file and for
// the first QR code is one wait. When the file does not load, the card says
// so with "Försök igen" and "Avbryt", and the page is not taken away:
// the person can go back to the password. "Försök igen" loads the file once
// more. When that fails too, as after an upgrade whose old file is gone, the
// page reloads once, and else the message stays. Vite's event tells of a
// file that failed (bankIdFile stands for the file here).

import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { WITH_BANKID, bankId, loginClient, pressCancel, pressRetry, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { deferred } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { onAPhone } from "../../test/device.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderApp } from "../../test/render-app.tsx";
import { CALL_TIMEOUT_MS } from "../api/call.ts";
import { CHUNK_FLAG, forgetReload, pageLoad, reloading } from "../app/chunk-reload.tsx";
import { SKELETON_AFTER_MS } from "../app/loading.tsx";
import { bankIdFile } from "./bankid-login.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

/** The file itself, which a test's own answer of `load` may still give. */
const { load } = bankIdFile;

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.now());
  server = bankIdServer();
  sessionStorage.clear();
  pageLoad.failed = false;
  pageLoad.startedAt = Date.now();
});

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  forgetReload();
  window.dispatchEvent(new Event("online"));
});

/** The file does not load, as Vite tells it: its event, and then nothing. */
function doesNotLoad(): Promise<never> {
  window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  return Promise.resolve(undefined as never);
}

/** Opens the login page and presses BankID's button. */
async function press() {
  const app = await renderApp(loginClient(server), "/login");
  await bankId.opens().click();
  await settle();
  return app;
}

const failed = () => page.getByRole("alert").getByText("Sidan kunde inte laddas.");

describe("the view's file on a phone or a tablet", () => {
  it("loads once the page knows that the install has BankID, and starts nothing", async () => {
    onAPhone();
    const methods = deferred<undefined>();
    const asked = vi.spyOn(bankIdFile, "load");
    await renderApp(loginClient(server, { getLoginMethods: () => methods.promise.then(() => WITH_BANKID) }), "/login");
    await settle();
    expect(asked).not.toHaveBeenCalled();
    methods.resolve(undefined);
    await expect.element(bankId.opens()).toBeVisible();
    await expect.poll(() => asked.mock.calls.length).toBe(1);
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(server.newCalls()).toEqual([]);
  });

  it("does not load on an install without BankID", async () => {
    onAPhone();
    const asked = vi.spyOn(bankIdFile, "load");
    await renderApp(loginClient(server, { getLoginMethods: () => Promise.resolve({ ...WITH_BANKID, bankId: false, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }] }) }), "/login");
    await expect.element(page.getByRole("button", { name: /Login Example/u })).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
  });

  it("that does not load ahead says nothing and reloads nothing, and the press loads it again", async () => {
    onAPhone();
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await renderApp(loginClient(server), "/login");
    await expect.element(bankId.opens()).toBeVisible();
    await expect.poll(() => asked.mock.calls.length).toBe(1);
    await settle();
    expect(bankId.alert().elements()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    asked.mockImplementation(load);
    await bankId.opens().click();
    await expect.element(bankId.app()).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

describe("the view's file", () => {
  it("does not load with the page on a computer, only when the person chooses BankID", async () => {
    const asked = vi.spyOn(bankIdFile, "load");
    await renderApp(loginClient(server), "/login");
    await expect.element(bankId.opens()).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
    await bankId.opens().click();
    await expect.element(bankId.code()).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("shows the view's heading with the focus, and a skeleton after 300 ms, until it has come; the heading then stays as it is", async () => {
    const came = deferred<undefined>();
    vi.spyOn(bankIdFile, "load").mockImplementation(() => came.promise.then(() => load()));
    await press();
    await expect.element(bankId.heading()).toHaveFocus();
    const heading = bankId.heading().element();
    await expect.poll(() => document.querySelector("main [aria-busy=true] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    expect(server.newCalls()).toEqual([]);
    came.resolve(undefined);
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.heading().element()).toBe(heading);
    await expect.element(bankId.heading()).toHaveFocus();
  });

  it("leaves the way back while it has not come: Avbryt is there from the press on, and gives the login page with the focus on Logga in med BankID; the file changes nothing when it comes then", async () => {
    const came = deferred<undefined>();
    vi.spyOn(bankIdFile, "load").mockImplementation(() => came.promise.then(() => load()));
    await press();
    await expect.element(bankId.cancel()).toBeVisible();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    came.resolve(undefined);
    await load();
    await settle();
    expect(bankId.heading().elements()).toEqual([]);
    expect(server.newCalls()).toEqual([]);
  });

  it("keeps the focus on Avbryt when it comes, since the button stays, and so it does when the file comes at Försök igen", async () => {
    const came = deferred<undefined>();
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(() => came.promise.then(() => load()));
    const { shown } = await press();
    const button = bankId.cancel().element() as HTMLElement;
    button.focus();
    came.resolve(undefined);
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.cancel().element()).toBe(button);
    await expect.element(bankId.cancel()).toHaveFocus();
    await shown.unmount();
    asked.mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    const own = bankId.cancel().element();
    asked.mockImplementation(load);
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    await secondClickPassed();
    const since = performance.now();
    await bankId.retry().click();
    // The wait is a new one, so its skeleton comes 300 ms after this press.
    await expect.poll(() => document.querySelector("main [data-slot=loading]"), { interval: 20, timeout: SKELETON_AFTER_MS + 5_000 }).not.toBeNull();
    expect(performance.now() - since).toBeGreaterThanOrEqual(SKELETON_AFTER_MS);
    started.resolve(undefined);
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.cancel().element()).toBe(own);
  });

  it("and the first QR code are one wait: the skeleton shows 300 ms after the press, and stays, as high as it was, until the code comes", async () => {
    const came = deferred<undefined>();
    const started = deferred<undefined>();
    vi.spyOn(bankIdFile, "load").mockImplementation(() => came.promise.then(() => load()));
    server.start = (order) => started.promise.then(() => order);
    await press();
    const skeleton = () => document.querySelector("main [aria-busy=true] [data-slot=loading]");
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    const place = () => [skeleton()?.getBoundingClientRect().top, bankId.cancel().element().getBoundingClientRect().top];
    const before = place();
    // Each frame that the browser paints from the file's coming on: what it shows of the skeleton.
    const frames: unknown[] = [];
    let watching = true;
    const watch = () => {
      if (watching) {
        frames.push(place());
        requestAnimationFrame(watch);
      }
    };
    requestAnimationFrame(watch);
    came.resolve(undefined);
    await expect.poll(() => server.newCalls()).toEqual(["start other-device"]);
    // Longer than a wait of its own would show nothing for.
    await new Promise((resolve) => setTimeout(resolve, 2 * SKELETON_AFTER_MS));
    watching = false;
    expect(frames.length).toBeGreaterThan(5);
    expect(new Set(frames.map((frame) => JSON.stringify(frame)))).toEqual(new Set([JSON.stringify(before)]));
    started.resolve(undefined);
    await expect.element(bankId.code()).toBeVisible();
    expect(skeleton()).toBeNull();
  });

  it("that does not load shows the page's own failure look in the card, with the focus on it, and the page is not reloaded", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    await expect.element(bankId.alert()).toHaveFocus();
    await expect.element(bankId.heading()).toBeVisible();
    await expect.element(bankId.retry()).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(server.newCalls()).toEqual([]);
  });

  it("that does not load leaves the way back: Avbryt gives the login page, with the focus on Logga in med BankID", async () => {
    vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    expect(server.newCalls()).toEqual([]);
  });

  it("loads again at Försök igen, which is busy meanwhile, and then the view shows, with the focus on its heading", async () => {
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    const came = deferred<undefined>();
    asked.mockImplementation(() => came.promise.then(() => load()));
    await pressRetry();
    await expect.element(bankId.retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(failed()).toBeVisible();
    await expect.element(bankId.retry()).toHaveFocus();
    came.resolve(undefined);
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.alert().elements()).toEqual([]);
    await expect.element(bankId.heading()).toHaveFocus();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("that fails again at Försök igen reloads the page once, since after an upgrade only that brings the file, and the message stays busy until then", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    await pressRetry();
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    expect(failed().elements()).toHaveLength(1);
    expect(document.querySelector("[role=alert] [aria-busy=true]")).not.toBeNull();
  });

  it("that fails again right after such a reload leaves the message in the card, with the focus on it and both buttons, and reloads no more", async () => {
    sessionStorage.setItem(CHUNK_FLAG, String(Date.now()));
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    await pressRetry();
    await expect.poll(() => asked.mock.calls.length).toBe(2);
    await expect.element(bankId.alert()).toHaveFocus();
    await expect.element(bankId.retry()).not.toHaveAttribute("aria-busy");
    expect(reload).not.toHaveBeenCalled();
    await expect.element(failed()).toBeVisible();
    // The page's own guard has not taken the page.
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
  });

  it("is asked for again when the reload does not come, as when the person stops it", async () => {
    vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    await secondClickPassed();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await bankId.retry().click();
    await expect.poll(() => document.body.inert).toBe(true);
    asked.mockImplementation(load);
    // The page takes input again, and asks again, after the time that a call may take.
    vi.advanceTimersByTime(CALL_TIMEOUT_MS);
    vi.useRealTimers();
    await expect.element(bankId.code()).toBeVisible();
    await expect.element(bankId.heading()).toHaveFocus();
  });

  it("that fails while the browser is offline reloads nothing, also at the second time, and Försök igen waits for the connection", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    const gave = deferred<undefined>();
    asked.mockImplementation(() => gave.promise.then(() => doesNotLoad()));
    await pressRetry();
    goOffline();
    gave.resolve(undefined);
    await expect.element(bankId.retry()).not.toHaveAttribute("aria-busy");
    await expect.element(bankId.retry()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.retry()).toHaveAccessibleDescription(t("outside.needs-connection"));
    expect(reload).not.toHaveBeenCalled();
    asked.mockImplementation(load);
    goOnline();
    await pressRetry();
    await expect.element(bankId.code()).toBeVisible();
  });

  it("that comes or fails after Avbryt changes nothing on the login page, and reloads nothing", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const asked = vi.spyOn(bankIdFile, "load").mockImplementation(doesNotLoad);
    await press();
    await expect.element(failed()).toBeVisible();
    const gave = deferred<undefined>();
    asked.mockImplementation(() => gave.promise.then(() => doesNotLoad()));
    await pressRetry();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    gave.resolve(undefined);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(failed().elements()).toEqual([]);
    await clock.pass(1_000);
    expect(server.newCalls()).toEqual([]);
  });
});
