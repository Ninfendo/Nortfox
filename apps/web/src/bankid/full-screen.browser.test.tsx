// SPDX-License-Identifier: AGPL-3.0-only

// The QR code of the login page's BankID view in full screen (issue #153,
// section 9, W5; docs/design/screens/login.md, section 4): what opens it and
// what closes it, by each press and key, where the focus goes then, what it
// shows, that Tab goes round in it and that nothing is kept from scrolling,
// that no key of the page extends the time, and what takes it away by itself.
// A scan does too, which is scan.browser.test.tsx's, and its size and its
// colours are layout.browser.test.tsx's and axe.browser.test.tsx's. The
// server is made up (test/bankid.ts), and the test holds the clock.

import type { BankIdLoginStatus } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { encode } from "uqr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { bankId, holdEnter, openBankId, openFullScreen, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { BOTH_LINKS, refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { goOffline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { drawn, noticeLink } from "../../test/privacy-notice.ts";
import { clickAt, holdKey, placeIn } from "../../test/still-press.ts";
import { qrPath } from "../shared/qr-code.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(START);
  server = bankIdServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
});

/** The path of the QR code that holds `text`. */
const pathOf = (text: string) => qrPath(encode(text, { border: 4, ecc: "M" }).data);

/** Every collect from now on says `answer`. */
const says = (answer: Partial<BankIdLoginStatus>) => {
  server.collect = (pending) => Promise.resolve({ ...pending, ...answer });
};

/** Moves the clock on to where the code has 29 seconds left, so "Förläng tiden" shows: the view's own, and with full screen that one's too. */
async function inTheLastSeconds(): Promise<void> {
  clock.to(START + 271 * SECOND);
  await settle();
  await expect.element(bankId.extend().first()).toBeVisible();
}

/** The focus goes to `element`, as after a Tab. */
function focus(element: Element): void {
  (element as HTMLElement).focus();
}

/** Nothing has the focus but the page itself, as when what had it has gone. */
async function leaveFocus(): Promise<void> {
  (document.activeElement as HTMLElement | null)?.blur();
  await settle();
}

/** A mouse clicks the white of the full screen, on its left edge, beside `element`. */
async function clickTheWhiteBeside(element: Element): Promise<void> {
  const layer = bankId.fullScreen().element();
  const { top, height } = element.getBoundingClientRect();
  const [down, across] = [(top + height / 2) / window.innerHeight, 6 / window.innerWidth];
  expect(document.elementFromPoint(6, top + height / 2)?.closest("button")).toBeNull();
  await clickAt(placeIn(layer, down, across));
  await settle();
}

/** Presses the control that has the focus with a key. */
async function pressKey(key: "{Enter}" | " " | "{Escape}"): Promise<void> {
  await secondClickPassed();
  await userEvent.keyboard(key);
  await settle();
}

describe("the QR code in full screen", () => {
  it.each(["a click", "Enter", "Space"])("opens by %s on the QR code, over the whole window, with the focus on the code in it", async (by) => {
    await openBankId(server);
    if (by === "a click") {
      await bankId.code().click();
    } else {
      focus(bankId.code().element());
      await pressKey(by === "Enter" ? "{Enter}" : " ");
    }
    await expect.element(bankId.fullScreen()).toBeVisible();
    await expect.element(bankId.fullCode()).toHaveFocus();
    const { left, top, width, height } = bankId.fullScreen().element().getBoundingClientRect();
    expect([left, top, width, height]).toEqual([0, 0, window.innerWidth, window.innerHeight]);
    // Nothing of the page behind it shows at any of these places.
    for (const [x, y] of [
      [1, 1],
      [window.innerWidth / 2, 60],
      [window.innerWidth - 2, window.innerHeight - 2],
    ] as const) {
      expect(bankId.fullScreen().element().contains(document.elementFromPoint(x, y))).toBe(true);
    }
    // It is no order of its own, and no way out of one.
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("is a layer with a name that does not hide the page from a screen reader, whose two regions go on speaking", async () => {
    await openBankId(server);
    await openFullScreen();
    await expect.element(bankId.fullScreen()).toHaveAccessibleName("QR-kod för BankID i helskärm");
    expect(bankId.fullScreen().element().hasAttribute("aria-modal")).toBe(false);
    for (const region of [bankId.status(), bankId.spoken()]) {
      expect(bankId.fullScreen().element().contains(region)).toBe(false);
      expect(region.closest("[aria-hidden=true], [inert]")).toBeNull();
    }
    says({ hintCode: "processing" });
    clock.to(START + 270 * SECOND);
    await clock.pass(SECOND);
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa21"));
    expect(bankId.spoken().textContent).toBe("30 sekunder kvar. Välj Förläng tiden för att få mer tid.");
  });

  it("shows the code of each second, the time under it, which a screen reader does not hear, and Stäng; Förläng tiden comes at 30 seconds left and moves no focus", async () => {
    await openBankId(server);
    await openFullScreen();
    const layer = bankId.fullScreen().element();
    const code = bankId.fullCode().element();
    expect(code.tagName).toBe("BUTTON");
    await expect.element(bankId.fullCode()).toHaveAccessibleName("QR-kod för BankID. Tryck för att stänga helskärmen.");
    expect(code.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(code.querySelector("path")?.getAttribute("d")).toBe(pathOf(qrCode(1, 0)));
    const time = [...layer.querySelectorAll("p")].find((line) => line.textContent.startsWith("Tid kvar"));
    expect(time?.textContent).toBe("Tid kvar 5:00");
    expect(time?.getAttribute("aria-hidden")).toBe("true");
    expect(time?.getBoundingClientRect().top).toBeGreaterThanOrEqual(code.getBoundingClientRect().bottom);
    await expect.element(bankId.close()).toBeVisible();
    await clock.pass(2 * SECOND);
    expect(code.querySelector("path")?.getAttribute("d")).toBe(pathOf(qrCode(1, 2)));
    expect(time?.textContent).toBe("Tid kvar 4:58");
    expect(bankId.fullExtend().elements()).toEqual([]);
    const before = code.getBoundingClientRect().toJSON() as unknown;
    clock.to(START + 270 * SECOND);
    await settle();
    await expect.element(bankId.fullExtend()).toBeVisible();
    expect(document.activeElement).toBe(code);
    expect(bankId.fullCode().element()).toBe(code);
    // The code stands still, also as "Förläng tiden" comes: a phone may be reading it.
    expect(code.getBoundingClientRect().toJSON()).toEqual(before);
    expect(bankId.fullExtend().element().getBoundingClientRect().top).toBeGreaterThanOrEqual(time?.getBoundingClientRect().bottom ?? Number.NaN);
  });

  it.each([
    ["a press on the code", bankId.fullCode],
    ["Stäng", bankId.close],
  ])("closes by %s, by a click, by Enter and by Space, and gives the focus back to the QR code", async (_what, control) => {
    await openBankId(server);
    for (const key of [undefined, "{Enter}", " "] as const) {
      await openFullScreen();
      if (key === undefined) {
        await control().click();
      } else {
        focus(control().element());
        await pressKey(key);
      }
      await settle();
      expect(bankId.fullScreen().elements(), String(key)).toEqual([]);
      await expect.element(bankId.code()).toHaveFocus();
    }
    // The order goes on as it was.
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it.each<readonly [string, () => void | Promise<void>]>([
    [
      "on the code",
      () => {
        focus(bankId.fullCode().element());
      },
    ],
    [
      "on Stäng",
      () => {
        focus(bankId.close().element());
      },
    ],
    ["on the layer itself, as after a click on its white", () => clickTheWhiteBeside(bankId.close().element())],
    ["on nothing", leaveFocus],
  ])("closes by Esc when the focus is %s, and does nothing else: a second Esc closes nothing", async (_where, goes) => {
    await openBankId(server);
    await openFullScreen();
    await goes();
    await pressKey("{Escape}");
    expect(bankId.fullScreen().elements()).toEqual([]);
    await expect.element(bankId.code()).toHaveFocus();
    await pressKey("{Escape}");
    await expect.element(bankId.code()).toHaveFocus();
    await expect.element(bankId.heading()).toBeVisible();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("puts the focus on Förläng tiden, as it opens and as it closes, when that shows", async () => {
    await openBankId(server);
    await inTheLastSeconds();
    for (const close of [
      () => bankId.fullCode().click(),
      () => bankId.close().click(),
      () => pressKey("{Escape}"),
    ]) {
      await openFullScreen();
      await expect.element(bankId.fullExtend()).toHaveFocus();
      await close();
      await settle();
      expect(bankId.fullScreen().elements()).toEqual([]);
      await expect.element(bankId.extend()).toHaveFocus();
    }
  });

  it("puts the focus on Förläng tiden as it closes also when that came while it was open", async () => {
    await openBankId(server);
    await openFullScreen();
    await inTheLastSeconds();
    await expect.element(bankId.fullCode()).toHaveFocus();
    await bankId.close().click();
    await expect.element(bankId.extend()).toHaveFocus();
  });
});

describe("Förläng tiden in full screen", () => {
  it("gives 5 minutes again with a new order, and puts the focus on the code there, which stays open", async () => {
    await openBankId(server);
    await inTheLastSeconds();
    await openFullScreen();
    server.newCalls();
    const code = bankId.fullCode().element();
    await bankId.fullExtend().click();
    await settle();
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
    expect(bankId.fullCode().element()).toBe(code);
    expect(document.activeElement).toBe(code);
    expect(code.querySelector("path")?.getAttribute("d")).toBe(pathOf(qrCode(2, 0)));
    expect(bankId.fullExtend().elements()).toEqual([]);
    expect(bankId.time()).toBe("5:00");
    await secondClickPassed();
    await bankId.close().click();
    await expect.element(bankId.code()).toHaveFocus();
  });

  it("needs a connection while the browser is offline, and shows why over the white", async () => {
    await openBankId(server);
    await inTheLastSeconds();
    await openFullScreen();
    goOffline();
    await expect.element(bankId.fullExtend()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.fullExtend()).toHaveAccessibleDescription("Kräver anslutning");
    const reason = document.querySelector<HTMLElement>("[data-slot=reason-tip]");
    if (reason === null) {
      throw new Error("No reason shows.");
    }
    // It takes no pointer, so it is asked for as if it did.
    reason.style.pointerEvents = "auto";
    const { left, top, width, height } = reason.getBoundingClientRect();
    expect(reason.contains(document.elementFromPoint(left + width / 2, top + height / 2))).toBe(true);
    await bankId.close().click();
    expect(bankId.fullScreen().elements()).toEqual([]);
  });
});

describe("the keys", () => {
  it("Tab goes round in it, the code, Förläng tiden when it shows, and Stäng, and to nothing behind it", async () => {
    await openBankId(server);
    await openFullScreen();
    const stops = async (key: string, count: number) => {
      const names: (string | null)[] = [];
      for (let stop = 0; stop < count; stop += 1) {
        await userEvent.keyboard(key);
        const { activeElement } = document;
        names.push(activeElement?.getAttribute("aria-label") ?? activeElement?.textContent ?? null);
      }
      return names;
    };
    const [code, extend, close] = [t("bankid-view.full-screen-code"), t("bankid-view.extend"), t("dialog.close")];
    expect(await stops("{Tab}", 3)).toEqual([close, code, close]);
    expect(await stops("{Shift>}{Tab}{/Shift}", 3)).toEqual([code, close, code]);
    await inTheLastSeconds();
    expect(await stops("{Tab}", 4)).toEqual([extend, close, code, extend]);
    expect(await stops("{Shift>}{Tab}{/Shift}", 3)).toEqual([code, close, extend]);
    // From the layer itself, which has the focus after a click on its white, and from the page.
    for (const leaves of [() => clickTheWhiteBeside(bankId.close().element()), leaveFocus]) {
      for (const [key, first] of [
        ["{Tab}", code],
        ["{Shift>}{Tab}{/Shift}", close],
      ] as const) {
        await leaves();
        expect(bankId.fullScreen().element().querySelector(":focus")).toBeNull();
        expect(await stops(key, 1)).toEqual([first]);
      }
    }
  });

  it("a Tab that is held down goes on, from the QR code in the view and in full screen", async () => {
    await openBankId(server);
    focus(bankId.code().element());
    await holdKey("Tab", "down");
    await holdKey("Tab", "repeat");
    await holdKey("Tab", "up");
    await expect.element(bankId.useThisDevice()).toHaveFocus();
    await openFullScreen();
    await holdKey("Tab", "down");
    await expect.element(bankId.close()).toHaveFocus();
    await holdKey("Tab", "repeat");
    await expect.element(bankId.fullCode()).toHaveFocus();
    await holdKey("Tab", "repeat");
    await holdKey("Tab", "up");
    await expect.element(bankId.close()).toHaveFocus();
  });

  it.each([
    ["Tab, which Safari on a Mac takes past the buttons by itself", {}],
    ["Option with Tab, its key for every control, which tells of Alt", { altKey: true }],
  ])("moves the focus itself at each %s, both ways round, so it never goes behind the layer", async (_key, held) => {
    await openBankId(server);
    await inTheLastSeconds();
    await openFullScreen();
    const stops = [bankId.fullCode().element(), bankId.fullExtend().element(), bankId.close().element()];
    for (const [shiftKey, order] of [
      [false, [2, 0, 1, 2]],
      [true, [1, 0, 2, 1]],
    ] as const) {
      for (const stop of order) {
        // No key of the browser's own: only the page moves the focus here.
        const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, shiftKey, ...held });
        document.activeElement?.dispatchEvent(tab);
        expect(tab.defaultPrevented).toBe(true);
        expect(stops.findIndex((element) => element === document.activeElement)).toBe(stop);
      }
    }
  });

  it("brings the focus back that comes to the page behind it, as a Tab from the browser's own bar does: to the first button from over it, and to the last from under it", async () => {
    await openBankId(server, { methods: { getOperatorLinks: () => Promise.resolve(BOTH_LINKS) } });
    await drawn();
    await openFullScreen();
    for (const [behind, button] of [
      [page.getByText(t("outside.skip")), bankId.fullCode],
      [bankId.code(), bankId.fullCode],
      [bankId.cancel(), bankId.close],
      [noticeLink(), bankId.close],
    ] as const) {
      focus(behind.element());
      await expect.element(button()).toHaveFocus();
    }
    // Once it has closed, the page has its focus as before.
    await pressKey("{Escape}");
    await expect.element(bankId.code()).toHaveFocus();
    focus(bankId.cancel().element());
    await expect.element(bankId.cancel()).toHaveFocus();
  });

  it("leaves Tab with Ctrl or the system's key to the browser", async () => {
    await openBankId(server);
    await openFullScreen();
    focus(bankId.close().element());
    for (const held of ["ctrlKey", "metaKey"]) {
      const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, [held]: true });
      bankId.close().element().dispatchEvent(tab);
      expect(tab.defaultPrevented, held).toBe(false);
      await expect.element(bankId.close()).toHaveFocus();
    }
  });

  it.each(["the view", "full screen"])("extend no time by Space off a control, in %s: only Förläng tiden does", async (where) => {
    await openBankId(server);
    await inTheLastSeconds();
    if (where === "full screen") {
      await openFullScreen();
    }
    server.newCalls();
    const off = [
      // The full screen lets nothing behind it have the focus.
      ...(where === "the view"
        ? [
            async () => {
              focus(bankId.heading().element());
              await settle();
            },
          ]
        : []),
      leaveFocus,
      ...(where === "full screen" ? [() => clickTheWhiteBeside(bankId.close().element())] : []),
    ];
    for (const leaves of off) {
      await leaves();
      await pressKey(" ");
      expect(bankId.time()).toBe("0:29");
    }
    expect(server.newCalls()).toEqual([]);
    expect(bankId.fullScreen().elements()).toHaveLength(where === "full screen" ? 1 : 0);
    // Space on the button is a press on it, as on any other.
    focus((where === "full screen" ? bankId.fullExtend() : bankId.extend()).element());
    await pressKey(" ");
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
    expect(bankId.time()).toBe("5:00");
  });

  // What the first press shows has the focus by the time that the key repeats: the other code, and in the last seconds Förläng tiden.
  it.each([
    ["the QR code opens it once", "early", undefined, bankId.code, bankId.fullCode],
    ["the QR code opens it once, and extends no time", "late", undefined, bankId.code, bankId.fullExtend],
    ["the code in it closes it once", "early", "open", bankId.fullCode, bankId.code],
    ["the code in it closes it once, and extends no time", "late", "open", bankId.fullCode, bankId.extend],
    ["Stäng closes it once", "early", "open", bankId.close, bankId.code],
    ["Stäng closes it once, and extends no time", "late", "open", bankId.close, bankId.extend],
  ] as const)("do no more while Enter is held down: on %s", async (_what, when, open, control, after) => {
    await openBankId(server);
    if (when === "late") {
      await inTheLastSeconds();
    }
    if (open !== undefined) {
      await openFullScreen();
    }
    server.newCalls();
    focus(control().element());
    await holdEnter();
    expect(bankId.fullScreen().elements()).toHaveLength(open === undefined ? 1 : 0);
    expect(server.newCalls()).toEqual([]);
    await expect.element(after()).toHaveFocus();
  });

  it.each(["the view", "full screen"])("do no more while Enter is held down on Förläng tiden in %s: one new order, and the QR code stays as it was", async (where) => {
    await openBankId(server);
    await inTheLastSeconds();
    if (where === "full screen") {
      await openFullScreen();
    }
    server.newCalls();
    focus((where === "full screen" ? bankId.fullExtend() : bankId.extend()).element());
    await holdEnter();
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
    expect(bankId.fullScreen().elements()).toHaveLength(where === "full screen" ? 1 : 0);
  });
});

describe("scrolling", () => {
  it("is not blocked: in a low window the full screen itself scrolls down to Stäng, and the page behind it scrolls as before", async () => {
    await openBankId(server);
    await drawn();
    await page.viewport(320, 256);
    const overflow = () => [document.documentElement, document.body].map((element) => getComputedStyle(element).overflow);
    const before = overflow();
    await openFullScreen();
    expect(overflow()).toEqual(before);
    const layer = bankId.fullScreen().element();
    expect(layer.scrollHeight).toBeGreaterThan(layer.clientHeight);
    expect(layer.scrollWidth).toBeLessThanOrEqual(layer.clientWidth);
    expect(layer.scrollTop).toBe(0);
    await userEvent.wheel(layer, { delta: { y: 400 } });
    await expect.poll(() => layer.scrollTop).toBeGreaterThan(0);
    await expect.poll(() => bankId.close().element().getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    window.scrollTo(0, 40);
    expect(window.scrollY).toBe(40);
  });

  it.each([
    ["a click", 320, 256],
    ["Enter", 546, 260],
    ["Space", 455, 217],
  ])("starts at the top in the last 30 seconds too: opened by %s in a window of %i by %i px, it shows the whole code, though Förläng tiden, which stands lower, has the focus", async (by, width, height) => {
    await openBankId(server);
    await inTheLastSeconds();
    await page.viewport(width, height);
    if (by === "a click") {
      await openFullScreen();
    } else {
      focus(bankId.code().element());
      await pressKey(by === "Enter" ? "{Enter}" : " ");
    }
    await expect.element(bankId.fullExtend()).toHaveFocus();
    const layer = bankId.fullScreen().element();
    expect(layer.scrollHeight).toBeGreaterThan(layer.clientHeight);
    expect(layer.scrollTop).toBe(0);
    const inSight = (element: Element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return top >= 0 && bottom <= window.innerHeight;
    };
    expect(inSight(bankId.fullCode().element())).toBe(true);
    // Tab takes the person down to what stands there, and a new order up to its code again.
    await userEvent.keyboard("{Tab}");
    await expect.element(bankId.close()).toHaveFocus();
    await expect.poll(() => inSight(bankId.close().element())).toBe(true);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(bankId.fullExtend()).toHaveFocus();
    await expect.poll(() => inSight(bankId.fullExtend().element())).toBe(true);
    await pressKey("{Enter}");
    await expect.element(bankId.fullCode()).toHaveFocus();
    await expect.poll(() => inSight(bankId.fullCode().element())).toBe(true);
  });
});

describe("a press on the white", () => {
  it.each([
    ["a small window", 320, 256],
    ["a phone on its side", 667, 331],
    ["a wider phone on its side", 844, 300],
  ])("moves nothing in %s, where the layer is scrolled down to Stäng: the layer has the focus itself", async (_where, width, height) => {
    await openBankId(server);
    await page.viewport(width, height);
    await openFullScreen();
    const layer = bankId.fullScreen().element();
    layer.scrollTo(0, layer.scrollHeight);
    const { scrollTop } = layer;
    const at = () => bankId.close().element().getBoundingClientRect().top;
    const before = at();
    expect(scrollTop).toBeGreaterThan(20);
    await clickTheWhiteBeside(bankId.close().element());
    expect(document.activeElement).toBe(layer);
    expect(layer.scrollTop).toBe(scrollTop);
    expect(at()).toBe(before);
    // No ring stands round the whole window, not even where the browser would show one, as after a key.
    await userEvent.keyboard("{Tab}");
    focus(layer);
    expect(layer.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(layer).outlineStyle).toBe("none");
    await bankId.close().click();
    await expect.element(bankId.code()).toHaveFocus();
  });
});

describe("what ends the QR code", () => {
  it.each([
    ["its time runs out", "Tiden för QR-koden har gått ut.", () => clock.skip(29 * SECOND)],
    [
      "the order fails",
      "Åtgärden avbröts.",
      () => {
        says({ status: "failed", hintCode: "userCancel" });
        return clock.pass(SECOND);
      },
    ],
    [
      "a call is refused",
      t("bankid-view.unknown-person"),
      () => {
        server.collect = () => Promise.reject(refusal(422, "bankid-unknown-person", "Made-up detail of bankid-unknown-person."));
        return clock.pass(SECOND);
      },
    ],
  ])("takes the full screen away too when %s, and the message has the focus, not the code", async (_why, text, ends) => {
    await openBankId(server);
    await inTheLastSeconds();
    await openFullScreen();
    await ends();
    expect(bankId.fullScreen().elements()).toEqual([]);
    expect(bankId.alert().element().textContent).toBe(text);
    await expect.element(bankId.alert()).toHaveFocus();
    // "Försök igen" gives the code in the card, and not in full screen.
    says({});
    await secondClickPassed();
    await bankId.retry().click();
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.fullScreen().elements()).toEqual([]);
  });

  it("takes nothing away when a new order goes behind the code: it stays open, with the focus where it was", async () => {
    await openBankId(server);
    await openFullScreen();
    const code = bankId.fullCode().element();
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    says({});
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "collect 1", "start other-device", "collect 2"]);
    expect(bankId.fullCode().element()).toBe(code);
    expect(document.activeElement).toBe(code);
    expect(code.querySelector("path")?.getAttribute("d")).toBe(pathOf(qrCode(2, 1)));
  });
});
