// SPDX-License-Identifier: AGPL-3.0-only

// The login page in the moment after a press has opened BankID's view, or
// "Avbryt" has closed it (docs/design/screens/login.md, section 4; issue
// #153, section 9). Other controls come under the pointer and the focus that
// were on the button, so the rest of the same press must not act on them: the
// second half of a double-click, and Enter held down. The tests press with
// Playwright's pointer and with the browser's own keys (test/still-press.ts).
// The server and the providers are made up.

import type { LoginMethods } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { message } from "@nortfox/i18n";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { WITH_BANKID, bankId, loginClient, openBankId, pressCancel, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { drawn } from "../../test/privacy-notice.ts";
import { holdKey } from "../../test/still-press.ts";
import { ClientContext } from "../api/client.ts";
import { leaving } from "../api/navigate.ts";
import { showAppearance } from "../app/look.ts";
import { SessionProvider } from "../app/session.tsx";
import { bankIdFile } from "../bankid/bankid-login.tsx";
import { LoginPage } from "./login-page.tsx";

const SECOND = 1_000;

/** The providers of an install beside BankID, the first few of which each test takes. */
const PROVIDERS: LoginMethods["oidcProviders"] = [
  { id: "google", name: "Google", kind: "google" },
  { id: "microsoft", name: "Microsoft", kind: "microsoft" },
  { id: "apple", name: "Apple", kind: "apple" },
  { id: "login-example", name: "Login Example", kind: "oidc" },
];

/** What shows as the person presses "Avbryt", and so how far down it stands. */
const STATES: readonly (readonly [string, (() => void) | undefined])[] = [
  ["the QR code", undefined],
  ["the scan", () => (server.collect = (pending) => Promise.resolve({ ...pending, hintCode: "userSign" }))],
  ["a failed order", () => (server.collect = () => Promise.resolve({ status: "failed", hintCode: "expiredTransaction" }))],
];

let clock: HeldClock;
let server: BankIdServer;

beforeEach(async () => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
});

describe("a double-click on Avbryt", () => {
  it.each(STATES)("presses nothing on the login page, whatever stands where Avbryt stood under %s", async (_state, then) => {
    const left = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    for (const count of [0, 1, 2, 3, 4]) {
      const loginWithPassword = vi.fn(() => new Promise<never>(() => undefined));
      const methods: LoginMethods = { ...WITH_BANKID, oidcProviders: PROVIDERS.slice(0, count) };
      const { shown } = await openBankId(server, { methods: { getLoginMethods: () => Promise.resolve(methods), loginWithPassword } });
      await drawn();
      then?.();
      await clock.pass(SECOND);
      await secondClickPassed();
      await bankId.cancel().dblClick();
      const providers = `with ${String(count)} providers`;
      await expect.element(bankId.opens()).toHaveFocus();
      await settle();
      expect(left.mock.calls, providers).toEqual([]);
      expect(document.querySelectorAll("[aria-invalid=true]"), providers).toHaveLength(0);
      expect(bankId.opens().elements(), providers).toHaveLength(1);
      await shown.unmount();
      server = bankIdServer();
    }
  });

  it("is over after half a second: until then the page takes no click, and then each does what it says", async () => {
    await openBankId(server);
    await pressCancel();
    const button = bankId.opens().element() as HTMLElement;
    button.click();
    await settle();
    expect(bankId.opens().element()).toBe(button);
    server.newCalls();
    await secondClickPassed();
    await bankId.opens().click();
    await expect.element(bankId.code()).toBeVisible();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("is no rule of the page before the view has closed: a click right after the page has loaded opens the view", async () => {
    await openBankId(server);
    await expect.element(bankId.code()).toBeVisible();
  });
});

describe("a double-click on Logga in med BankID", () => {
  it("opens the view, and does not close it again", async () => {
    await openBankId(server, { press: "dblClick" });
    await expect.element(bankId.code()).toBeVisible();
    await settle();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("leaves the view open while its file still loads, with the focus on the heading, also where Avbryt comes under the pointer", async () => {
    const load = vi.spyOn(bankIdFile, "load").mockImplementation(() => new Promise(() => undefined));
    await render(
      <MemoryRouter initialEntries={["/login"]}>
        <ClientContext value={loginClient(server)}>
          <SessionProvider>
            <LoginPage notice={message("reset.done")} />
          </SessionProvider>
        </ClientContext>
      </MemoryRouter>,
    );
    showAppearance(DEFAULT_APPEARANCE);
    await drawn();
    // Under the page's notice the top of the button is where "Avbryt" comes.
    const { left, top } = bankId.opens().element().getBoundingClientRect();
    await bankId.opens().dblClick({ position: { x: 20, y: 5 } });
    await settle();
    expect(document.elementFromPoint(left + 20, top + 5)).toBe(bankId.cancel().element());
    await expect.element(bankId.heading()).toHaveFocus();
    expect(load).toHaveBeenCalledTimes(1);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
  });
});

describe("Enter held down on Avbryt", () => {
  it("closes the view once, and does not open it again on the button that has the focus then, however long it is held", async () => {
    await openBankId(server);
    await secondClickPassed();
    server.newCalls();
    (bankId.cancel().element() as HTMLElement).focus();
    await holdKey("Enter", "down");
    await expect.element(bankId.opens()).toHaveFocus();
    await holdKey("Enter", "repeat");
    await secondClickPassed();
    await holdKey("Enter", "repeat");
    await holdKey("Enter", "repeat");
    await holdKey("Enter", "up");
    await settle();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1"]);
    // Another key that repeats does what it does, such as Tab, which goes on to the next control.
    await holdKey("Tab", "repeat");
    await expect.element(bankId.opens()).not.toHaveFocus();
    (bankId.opens().element() as HTMLElement).focus();
    // A press of its own opens it.
    await holdKey("Enter", "down");
    await holdKey("Enter", "up");
    await expect.element(bankId.code()).toBeVisible();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });
});
