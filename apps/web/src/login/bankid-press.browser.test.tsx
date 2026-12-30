// SPDX-License-Identifier: AGPL-3.0-only

// The login page in the moment after a press has opened BankID's view, or
// "Avbryt" has closed it (docs/design/screens/login.md, section 4; issue
// #153, section 9). Other controls come under the pointer and the focus that
// were on the button, so the rest of the same press must not act on them: the
// second half of a double-click, and Enter held down. So it is with the
// view's own "Försök igen", "Förläng tiden" and "Verifiera", with the QR code
// and its full screen, the help to scan, and the switch between the devices,
// and with "Logga in här i stället" of a new tab whose sign-in goes on in
// the first one (bankid/other-tab.tsx). The tests press
// with Playwright's pointer and with the browser's own keys
// (test/still-press.ts), also with a large text in the browser, which puts
// other controls where the button was. The server and the providers are made
// up.

import type { LoginMethods } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { message, sv, translator, type Message } from "@nortfox/i18n";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { holdPress, takeOpened } from "../../test/bankid-app.ts";
import { anotherBankIdTab } from "../../test/bankid-tabs.ts";
import { WITH_BANKID, bankId, loginClient, openBankId, openFullScreen, pressCancel, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, nonceOfOrder, type BankIdServer } from "../../test/bankid.ts";
import { onAPhone, runOn } from "../../test/device.ts";
import { BOTH_LINKS, SESSION, SIGNED_OUT, companiesPage, madeUpCompanies, refusal } from "../../test/fake-client.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { drawn, noticeLink } from "../../test/privacy-notice.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdKey, pressWithAStill } from "../../test/still-press.ts";
import { ClientContext } from "../api/client.ts";
import { leaving } from "../api/navigate.ts";
import { showAppearance } from "../app/look.ts";
import { SessionProvider } from "../app/session.tsx";
import { bankIdFile } from "../bankid/bankid-login.tsx";
import { SECOND_CLICK_MS, forgetSecondClick } from "../shared/second-click.ts";
import { LoginPage } from "./login-page.tsx";

const { t } = translator("sv", sv);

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

/** The windows and the text sizes of the browser that the tests of the view's opening take. */
const LOOKS: readonly (readonly [number, number])[] = [
  [320, 16],
  [1280, 16],
  [320, 24],
  [1280, 24],
];

let clock: HeldClock;
let server: BankIdServer;

/** The login page alone, with the notice that the router gives it, such as after a reset, and the operator's links: a page that the browser has loaded, which knows no press of the one that the test showed before. */
async function openLogin(notice?: Message) {
  forgetSecondClick();
  const shown = await render(
    <MemoryRouter initialEntries={["/login"]}>
      <ClientContext value={loginClient(server, { getOperatorLinks: () => Promise.resolve(BOTH_LINKS) })}>
        <SessionProvider>
          <LoginPage notice={notice} />
        </SessionProvider>
      </ClientContext>
    </MemoryRouter>,
  );
  showAppearance(DEFAULT_APPEARANCE);
  await drawn();
  await expect.element(noticeLink()).toBeVisible();
  return shown;
}

/** Double-clicks `button`, at `part` of its height, and gives what each half came down on. No skeleton comes meanwhile, so the controls stay where the first half put them, however slow the machine. */
async function doubleClick(button: ReturnType<typeof bankId.opens>, part: number): Promise<readonly (EventTarget | null)[]> {
  const targets: (EventTarget | null)[] = [];
  // Before the page's own listeners, so also the half that the page does not take.
  const hears = ({ target }: MouseEvent) => {
    targets.push(target);
  };
  window.addEventListener("mousedown", hears, { capture: true });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await button.dblClick({ position: { x: 20, y: button.element().getBoundingClientRect().height * part }, delay: 50 });
  } finally {
    vi.useRealTimers();
    window.removeEventListener("mousedown", hears, { capture: true });
  }
  await settle();
  return targets;
}

/** Hears of each click on the link to the operator's notice, and opens no tab. */
function noticePressed() {
  const pressed = vi.fn();
  const hears = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("a") !== null) {
      event.preventDefault();
      pressed();
    }
  };
  window.addEventListener("click", hears);
  onTestFinished(() => {
    window.removeEventListener("click", hears);
  });
  return pressed;
}

beforeEach(async () => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
  await setDefaultFontSize(16);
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
    await openLogin(message("reset.done"));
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

  it.each(LOOKS)("leaves the focus on the heading, and opens no notice of the operator's where that link comes under the pointer, at %i px with a text of %i px", async (width, pixels) => {
    await page.viewport(width, 800);
    await setDefaultFontSize(pixels);
    const pressed = noticePressed();
    const reached: boolean[] = [];
    for (const part of [0.5, 0.88]) {
      server = bankIdServer();
      server.start = () => new Promise(() => undefined);
      const shown = await openLogin(message("reset.done"));
      const [, second] = await doubleClick(bankId.opens(), part);
      const where = `at ${String(part)} of the button`;
      reached.push(noticeLink().element().contains(second as Node));
      expect(pressed, where).not.toHaveBeenCalled();
      await expect.element(bankId.heading()).toHaveFocus();
      // The heading has the focus from the press on, and the view asks for its order once its file is there.
      await expect.poll(() => server.newCalls(), { message: where }).toEqual(["start other-device"]);
      // The link opens the notice once the second half of a double-click can come no more.
      await secondClickPassed();
      await noticeLink().click();
      expect(pressed, where).toHaveBeenCalledTimes(1);
      pressed.mockClear();
      await shown.unmount();
    }
    // At one of the two the link did come under the pointer.
    expect(reached).toContain(true);
  });
});

describe("a double-click on Försök igen", () => {
  it.each(LOOKS)("of the view's file, which then loads, leaves the focus on the heading and opens no notice of the operator's, at %i px with a text of %i px", async (width, pixels) => {
    await page.viewport(width, 800);
    await setDefaultFontSize(pixels);
    const pressed = noticePressed();
    const file = await bankIdFile.load();
    const reached: boolean[] = [];
    for (const part of [0.5, 0.88]) {
      server = bankIdServer();
      server.start = () => new Promise(() => undefined);
      const load = vi.spyOn(bankIdFile, "load").mockImplementation(() => {
        window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
        return Promise.resolve(undefined as never);
      });
      const shown = await openLogin();
      await bankId.opens().click();
      await expect.element(bankId.retry()).toBeVisible();
      await secondClickPassed();
      load.mockResolvedValue(file);
      const [, second] = await doubleClick(bankId.retry(), part);
      const where = `at ${String(part)} of the button`;
      reached.push(noticeLink().element().contains(second as Node));
      expect(pressed, where).not.toHaveBeenCalled();
      await expect.element(bankId.heading()).toHaveFocus();
      // The heading has the focus from the press on, and the view asks for its order once its file is there.
      await expect.poll(() => server.newCalls(), { message: where }).toEqual(["start other-device"]);
      await shown.unmount();
    }
    expect(reached).toContain(true);
  });

  it("of an order that has ended leaves the focus on the heading, and presses nothing of the new order", async () => {
    server.collect = () => Promise.resolve({ status: "failed", hintCode: "expiredTransaction" });
    await openBankId(server);
    await drawn();
    await clock.pass(SECOND);
    await expect.element(bankId.retry()).toBeVisible();
    server.collect = (pending) => Promise.resolve(pending);
    server.newCalls();
    const button = bankId.retry().element();
    const [first, second] = await doubleClick(bankId.retry(), 0.5);
    expect(button.contains(first as Node)).toBe(true);
    expect(button.contains(second as Node)).toBe(false);
    await expect.element(bankId.code()).toBeVisible();
    await expect.element(bankId.heading()).toHaveFocus();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });
});

describe("a double-click on Förläng tiden", () => {
  it("leaves the focus on the QR code, and gives one new order", async () => {
    await openBankId(server);
    await drawn();
    await clock.skip(275 * SECOND);
    await expect.element(bankId.extend()).toBeVisible();
    server.newCalls();
    const button = bankId.extend().element();
    const [first, second] = await doubleClick(bankId.extend(), 0.5);
    expect(button.contains(first as Node)).toBe(true);
    expect(button.contains(second as Node)).toBe(false);
    await expect.element(bankId.code()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
  });
});

describe("a double-click on the QR code", () => {
  it("shows it in full screen, and does not close it again", async () => {
    await openBankId(server);
    await drawn();
    const [first, second] = await doubleClick(bankId.code(), 0.5);
    expect(bankId.code().element().contains(first as Node)).toBe(true);
    // The code in full screen lies under the pointer now, and a press on it closes it.
    expect(bankId.fullCode().element().contains(second as Node)).toBe(true);
    await expect.element(bankId.fullCode()).toHaveFocus();
    await secondClickPassed();
    await bankId.fullCode().click();
    expect(bankId.fullScreen().elements()).toEqual([]);
  });

  it.each([
    ["the code in full screen", bankId.fullCode, 0.5],
    ["Stäng", bankId.close, 0.5],
  ])("closes it by %s, and presses nothing of what lay behind it", async (_what, button, part) => {
    // As low as the card: what lies behind "Stäng" and the code is the view's own.
    await page.viewport(360, 640);
    const pressed = noticePressed();
    await openBankId(server, { methods: { getOperatorLinks: () => Promise.resolve(BOTH_LINKS) } });
    await drawn();
    await openFullScreen();
    server.newCalls();
    const [first, second] = await doubleClick(button(), part);
    expect(first).not.toBeNull();
    expect((second as Element).isConnected).toBe(true);
    expect(bankId.fullScreen().elements()).toEqual([]);
    await expect.element(bankId.code()).toHaveFocus();
    expect(server.newCalls()).toEqual([]);
    expect(pressed).not.toHaveBeenCalled();
    expect(bankId.scanHelpText().elements()).toEqual([]);
  });
});

describe("a double-click on Logga in här i stället", () => {
  it("gives the login form with the focus in it, and presses nothing there, whatever comes where the button stood", async () => {
    const left = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const first = anotherBankIdTab();
    const reached: boolean[] = [];
    for (const count of [0, 1, 2, 3, 4]) {
      const methods: LoginMethods = { ...WITH_BANKID, oidcProviders: PROVIDERS.slice(0, count) };
      const { shown } = await renderApp(loginClient(server, { getLoginMethods: () => Promise.resolve(methods) }), `/login#nonce=${nonceOfOrder(count)}`);
      // Among the reminders of the pages before.
      await expect.poll(() => first.heard).toContainEqual({ purpose: "login", nonce: nonceOfOrder(count) });
      first.say({ taken: nonceOfOrder(count) });
      const button = page.getByRole("button", { name: t("login.here-instead") });
      await expect.element(button).toBeVisible();
      await drawn();
      const [, second] = await doubleClick(button, 0.5);
      reached.push((second as Element).closest("button, input") !== null);
      const providers = `with ${String(count)} providers`;
      await expect.element(page.getByLabelText(t("login.identifier"))).toHaveFocus();
      expect(left.mock.calls, providers).toEqual([]);
      expect(server.calls, providers).toEqual([]);
      expect(document.querySelectorAll("[aria-invalid=true]"), providers).toHaveLength(0);
      await shown.unmount();
    }
    // At some of them a button or a field did come under the pointer.
    expect(reached).toContain(true);
  });
});

describe("a double-click on Hjälp att skanna QR-koden", () => {
  it("opens the help, and does not close it again", async () => {
    await openBankId(server);
    await drawn();
    await doubleClick(bankId.scanHelp(), 0.5);
    await expect.element(bankId.scanHelpText()).toBeVisible();
    await expect.element(bankId.scanHelp()).toHaveFocus();
  });
});

describe("a double-click on the switch between the devices", () => {
  it.each([
    ["to this device", "windows", bankId.useThisDevice, "start this-device returnPath=/login", 1],
    ["to another device", "iPhone", bankId.useOtherDevice, "start other-device", 0],
  ] as const)("%s switches once, with the focus on the heading, and opens the app at the most once", async (_way, device, button, start, opens) => {
    runOn(device, device === "iPhone" ? 5 : 0);
    holdPress(true);
    await openBankId(server);
    await drawn();
    await expect.element(button()).toBeVisible();
    server.newCalls();
    takeOpened();
    await doubleClick(button(), 0.5);
    await settle();
    expect(server.newCalls()).toEqual(["cancel 1", start]);
    await expect.element(bankId.heading()).toHaveFocus();
    expect(takeOpened()).toHaveLength(opens);
  });
});

describe("a double-click on Logga in med BankID on a phone", () => {
  it("opens the BankID app once, and leaves the focus on the heading", async () => {
    onAPhone();
    holdPress(true);
    await openLogin();
    await expect.element(bankId.opens()).toBeVisible();
    takeOpened();
    await bankId.opens().dblClick();
    await expect.element(bankId.app()).toBeVisible();
    await secondClickPassed();
    expect(server.newCalls()).toEqual(["start this-device returnPath=/login"]);
    expect(takeOpened()).toHaveLength(1);
    await expect.element(bankId.heading()).toHaveFocus();
  });
});

describe("a double-click on Verifiera", () => {
  /** The view at a person's first password. */
  async function atPassword() {
    await openBankId(server);
    await drawn();
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toHaveFocus();
    server.newCalls();
  }

  it.each([
    ["of one line, whose place Avbryt then takes", refusal(429, "too-many-attempts", "Made-up detail.", {}, 30)],
    ["of many lines", refusal(422, "sign-in-failed", t("problem.sign-in-failed.bankid-password"))],
  ])("after a message %s, which goes, sends the password once, cancels nothing and leaves the focus on the button", async (_message, error) => {
    await atPassword();
    server.confirm = () => Promise.reject(error);
    await bankId.password().fill("fel lösenord i testet");
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    await secondClickPassed();
    server.confirm = () => new Promise(() => undefined);
    server.newCalls();
    const button = bankId.verify().element();
    const [first, second] = await doubleClick(bankId.verify(), 0.5);
    expect(button.contains(first as Node)).toBe(true);
    expect(button.contains(second as Node)).toBe(false);
    expect(server.newCalls()).toEqual(["confirm 1 with fel lösenord i testet"]);
    await expect.element(bankId.passwordStep()).toBeVisible();
    await expect.element(bankId.verify()).toHaveFocus();
  });

  it("with no password leaves the focus in the field, whose text has pushed the button down", async () => {
    await atPassword();
    const button = bankId.verify().element();
    const [first, second] = await doubleClick(bankId.verify(), 0.1);
    expect(button.contains(first as Node)).toBe(true);
    expect(button.contains(second as Node)).toBe(false);
    await expect.element(bankId.password()).toHaveAccessibleDescription(t("login.password-missing"));
    await expect.element(bankId.password()).toHaveFocus();
    expect(server.newCalls()).toEqual([]);
  });
});

describe("a double-click on Verifiera whose sign-in succeeds between its halves (#274)", () => {
  /** A mark where the middle of `element` is now, which stays there and takes no press. */
  function markOn(element: Element): HTMLElement {
    const { left, top, width, height } = element.getBoundingClientRect();
    const mark = document.createElement("div");
    mark.style.cssText = `position: fixed; pointer-events: none; left: ${String(left + width / 2 - 1)}px; top: ${String(top + height / 2 - 1)}px; width: 2px; height: 2px`;
    document.body.append(mark);
    onTestFinished(() => {
      mark.remove();
    });
    return mark;
  }

  /** A mouse that stands still at `mark` clicks there, by the page's clock at `at`: the browser's own click, whatever time the machine took to come to it. Gives what the mouse was on. */
  async function clickAt(mark: Element, at: number): Promise<EventTarget | null> {
    let on: EventTarget | null = null;
    const hears = (event: MouseEvent) => {
      Object.defineProperty(event, "timeStamp", { value: at });
      on = event.target;
    };
    for (const type of ["mousedown", "click"] as const) {
      window.addEventListener(type, hears, { capture: true });
    }
    await pressWithAStill("mouse", mark);
    for (const type of ["mousedown", "click"] as const) {
      window.removeEventListener(type, hears, { capture: true });
    }
    await settle();
    return on;
  }

  it.each([
    ["after a wrong password, whose message has pushed the button down to where a company comes", true],
    ["at the first password", false],
  ])("chooses no company and leaves the focus in the picker's search field, %s; half a second after the press the picker takes each click", async (_when, wrongFirst) => {
    await page.viewport(360, 800);
    const companies = madeUpCompanies(3);
    const selectCompany = vi.fn(() => new Promise<never>(() => undefined));
    let signedIn = false;
    await openBankId(server, {
      methods: { getSession: () => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())), listCompanies: () => Promise.resolve(companiesPage(companies)), selectCompany },
    });
    await drawn();
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.password()).toHaveFocus();
    await bankId.password().fill("elins lösenord i testet");
    if (wrongFirst) {
      server.confirm = () => Promise.reject(refusal(422, "sign-in-failed", t("problem.sign-in-failed.bankid-password")));
      await bankId.verify().click();
      await expect.element(bankId.alert()).toHaveFocus();
      await secondClickPassed();
    }
    server.confirm = () => {
      signedIn = true;
      return Promise.resolve();
    };
    const button = bankId.verify().element();
    const mark = markOn(button);
    const first = performance.now();
    expect(button.contains((await clickAt(mark, first)) as Node)).toBe(true);
    const search = page.getByPlaceholder(t("companies.search"));
    await expect.element(search).toHaveFocus();
    const company = new RegExp(companies.map(({ name }) => name).join("|"), "u");
    await expect.element(page.getByRole("button", { name: company }).first()).toBeVisible();
    const second = (await clickAt(mark, first + 300)) as Element;
    expect(selectCompany).not.toHaveBeenCalled();
    await expect.element(search).toHaveFocus();
    // Where the second half came down: on a company, which takes a click once the half second is over, or beside the search field, which loses the focus then.
    expect(company.test(second.closest("button")?.textContent ?? "")).toBe(wrongFirst);
    expect(search.element().contains(second)).toBe(false);
    await clickAt(mark, performance.now() + SECOND_CLICK_MS);
    expect(selectCompany).toHaveBeenCalledTimes(wrongFirst ? 1 : 0);
    await expect.element(search).not.toHaveFocus();
  });
});

describe("Enter held down on Avbryt", () => {
  it("closes the view once, and does not open it again on the button that has the focus then, however long it is held", async () => {
    await openBankId(server);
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
