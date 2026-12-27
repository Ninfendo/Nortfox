// SPDX-License-Identifier: AGPL-3.0-only

// The login page's BankID view by the QR way (docs/design/screens/login.md,
// section 4; issue #153, section 9, W3): what takes the card's place, the QR
// code as a button that keeps focus and its name while the code changes, the
// time that a screen reader does not hear each second, what it hears of the
// time and of the order and when, the Tab order, "Avbryt", and what shows
// once the code is scanned. The order itself, with its calls and their
// times, is use-order.browser.test.tsx's. The server is made up
// (test/bankid.ts), and the test holds the clock.

import type { BankIdLoginStatus } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { message, sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { MemoryRouter } from "react-router";
import { encode } from "uqr";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { bankId, loginClient, openBankId, pressCancel, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { BOTH_LINKS, COMPANY, SESSION, SIGNED_OUT, deferred } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { goOffline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { expectLastLine } from "../../test/privacy-notice.ts";
import { ClientContext } from "../api/client.ts";
import { SKELETON_AFTER_MS } from "../app/loading.tsx";
import { showAppearance } from "../app/look.ts";
import { SessionProvider } from "../app/session.tsx";
import { LoginPage } from "../login/login-page.tsx";
import { qrPath } from "../shared/qr-code.tsx";
import { QrWay } from "./qr-way.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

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

/** The path of the QR code that holds `text`. */
const pathOf = (text: string) => qrPath(encode(text, { border: 4, ecc: "M" }).data);

/** Every collect from now on says `answer`, with the QR code that a collect gives by itself. */
const says = (answer: Partial<BankIdLoginStatus>) => {
  server.collect = (pending) => Promise.resolve({ ...pending, ...answer });
};

/** Tells of each change inside `element` from now on: what its text is after it. */
function changesOf(element: Element): string[] {
  const heard: string[] = [];
  const observer = new MutationObserver((records) => {
    heard.push(...records.map(() => element.textContent));
  });
  observer.observe(element, { childList: true, characterData: true, subtree: true, attributes: true });
  onTestFinished(() => {
    observer.disconnect();
  });
  return heard;
}

describe("the view", () => {
  it("takes the place of the sign-in buttons and the form, with the focus on its heading, and leaves the privacy notice as the page's last line", async () => {
    await openBankId(server, { methods: { getOperatorLinks: () => Promise.resolve(BOTH_LINKS) } });
    await expect.element(bankId.heading()).toHaveFocus();
    expect(bankId.opens().elements()).toEqual([]);
    expect(page.getByLabelText(t("login.password"), { exact: true }).elements()).toEqual([]);
    expect(page.getByText(t("login.or"), { exact: true }).elements()).toEqual([]);
    await expectLastLine();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("shows a skeleton after 300 ms until the first order answers, and then its code, with the focus still on the heading", async () => {
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    await openBankId(server);
    const skeleton = () => document.querySelector("main [data-slot=loading]");
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    expect(skeleton()?.closest("[aria-busy=true]")).not.toBeNull();
    // As wide as the button under it: a centred column would shrink it to nothing.
    expect(skeleton()?.getBoundingClientRect().width).toBe(bankId.cancel().element().getBoundingClientRect().width);
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.status().textContent).toBe("");
    started.resolve(undefined);
    await expect.element(bankId.code()).toBeVisible();
    expect(skeleton()).toBeNull();
    expect(document.querySelector("main [aria-busy=true]")).toBeNull();
    await expect.element(bankId.heading()).toHaveFocus();
  });

  it("keeps the skeleton when a start gives no code, until a collect gives one", async () => {
    server.start = ({ orderId, kind }) => Promise.resolve({ orderId, kind });
    await openBankId(server);
    expect(bankId.code().elements()).toEqual([]);
    expect(document.querySelector("main [aria-busy=true]")).not.toBeNull();
    await clock.pass(SECOND);
    await expect.element(bankId.code()).toBeVisible();
    expect(bankId.drawn()).toBe(pathOf(qrCode(1, 1)));
  });

  it("does nothing on Esc, which is no way out of a view that is no dialog", async () => {
    await openBankId(server);
    server.newCalls();
    await userEvent.keyboard("{Escape}");
    await settle();
    await expect.element(bankId.code()).toBeVisible();
    await expect.element(bankId.heading()).toHaveFocus();
    expect(server.newCalls()).toEqual([]);
  });
});

describe("the QR code", () => {
  it("draws the code of the start, and then the code of each collect", async () => {
    await openBankId(server);
    expect(bankId.drawn()).toBe(pathOf(qrCode(1, 0)));
    await clock.pass(SECOND);
    expect(bankId.drawn()).toBe(pathOf(qrCode(1, 1)));
    await clock.pass(SECOND);
    expect(bankId.drawn()).toBe(pathOf(qrCode(1, 2)));
  });

  it("is a button named for what it is, whose picture a screen reader does not hear", async () => {
    await openBankId(server);
    const button = bankId.code().element();
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    await expect.element(bankId.code()).toHaveAccessibleName("QR-kod för BankID. Tryck för att visa den i helskärm.");
    const picture = button.querySelector("svg");
    expect(picture?.getAttribute("aria-hidden")).toBe("true");
    expect(picture?.hasAttribute("role")).toBe(false);
    // A button holds no block of the page's own flow, such as a div.
    expect(button.querySelectorAll("div")).toHaveLength(0);
  });

  it("keeps the focus and its name while the code changes for five seconds, since only the path in it changes", async () => {
    await openBankId(server);
    await userEvent.keyboard("{Tab}");
    await expect.element(bankId.code()).toHaveFocus();
    const button = bankId.code().element();
    const changed: string[] = [];
    const observer = new MutationObserver((records) => {
      changed.push(...records.map(({ type, target, attributeName }) => `${type} ${target.nodeName} ${attributeName ?? ""}`));
    });
    observer.observe(button, { childList: true, characterData: true, subtree: true, attributes: true });
    const codes = new Set<string | null | undefined>();
    for (let second = 0; second < 5; second += 1) {
      await clock.pass(SECOND);
      codes.add(bankId.drawn());
      expect(bankId.code().element()).toBe(button);
      expect(document.activeElement).toBe(button);
      await expect.element(bankId.code()).toHaveAccessibleName(t("bankid-view.qr-code"));
    }
    observer.disconnect();
    expect(codes.size).toBe(5);
    expect(changed).toEqual(Array.from({ length: 5 }, () => "attributes path d"));
  });

  // Each style of packages/ui sizes the pictures in its own Button to an icon's.
  it.each(["nova", "luma"] as const)("is 200 px wide and high in the style %s", async (style) => {
    await showAppearance({ ...DEFAULT_APPEARANCE, style }).ready;
    onTestFinished(async () => {
      await showAppearance(DEFAULT_APPEARANCE).ready;
    });
    await render(<QrWay qrData={qrCode(1, 0)} secondsLeft={300} online onPress={() => undefined} onExtend={() => undefined} />);
    const box = bankId.code().element().querySelector("svg")?.getBoundingClientRect();
    expect([box?.width, box?.height]).toEqual([200, 200]);
  });
});

describe("the time left", () => {
  it("shows under the code as minutes and seconds, and is hidden from screen readers", async () => {
    await openBankId(server);
    const shown = page.getByText(t("bankid-view.time-left", { time: "5:00" }));
    await expect.element(shown).toBeVisible();
    expect(shown.element().getAttribute("aria-hidden")).toBe("true");
    expect(bankId.code().element().compareDocumentPosition(shown.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await clock.pass(15 * SECOND);
    expect(shown.elements()).toEqual([]);
    await expect.element(page.getByText("Tid kvar 4:45")).toBeVisible();
  });

  it("is said at 5, 4, 3, 2 and 1 minutes and at 50, 40, 30, 20 and 10 seconds, and at no other moment; at 30 it names Förläng tiden", async () => {
    // The first collect gives no answer, so nothing but the time changes.
    server.collect = () => new Promise(() => undefined);
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    await openBankId(server);
    const region = bankId.spoken();
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
    const heard: [string | undefined, string][] = [];
    const observer = new MutationObserver(() => {
      heard.push([bankId.time(), region.textContent]);
    });
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    started.resolve(undefined);
    await settle();
    for (let second = 1; second < 300; second += 1) {
      clock.to(START + second * SECOND);
      await settle();
    }
    expect(bankId.time()).toBe("0:01");
    observer.disconnect();
    expect(heard).toEqual([
      ["5:00", "5 minuter kvar."],
      ["4:00", "4 minuter kvar."],
      ["3:00", "3 minuter kvar."],
      ["2:00", "2 minuter kvar."],
      ["1:00", "1 minut kvar."],
      ["0:50", "50 sekunder kvar."],
      ["0:40", "40 sekunder kvar."],
      ["0:30", "30 sekunder kvar. Välj Förläng tiden för att få mer tid."],
      ["0:20", "20 sekunder kvar."],
      ["0:10", "10 sekunder kvar."],
    ]);
    // It is for a screen reader alone.
    expect(region.getBoundingClientRect().width).toBeLessThanOrEqual(1);
  });
});

describe("the status line", () => {
  it("changes only when its text does: not with a code, a second, a hint code of the same text or a new order behind the code", async () => {
    await openBankId(server);
    const line = bankId.status();
    expect(line.textContent).toBe(t("bankid-view.rfa1"));
    const changes = changesOf(line);
    const spoken = changesOf(bankId.spoken());
    says({ hintCode: "noClient" });
    await clock.pass(10 * SECOND);
    server.newCalls();
    says({ status: "failed", hintCode: "startFailed" });
    await clock.pass(SECOND);
    says({});
    await clock.pass(5 * SECOND);
    // A new order took the old one's place, and its codes show.
    expect(server.newCalls().slice(0, 3)).toEqual(["collect 1", "start other-device", "collect 2"]);
    expect(bankId.drawn()).toBe(pathOf(qrCode(2, 5)));
    expect(changes).toEqual([]);
    expect(spoken).toEqual([]);
    expect(bankId.status()).toBe(line);
    says({ hintCode: "processing" });
    await clock.pass(SECOND);
    expect(changes).toEqual([t("bankid-view.rfa21")]);
  });
});

describe("the Tab order", () => {
  it("is the QR code, Förläng tiden from 30 seconds left, the help to scan, the switch to this device, and Avbryt", async () => {
    await openBankId(server);
    const order = async () => {
      const names: (string | null)[] = [];
      (bankId.heading().element() as HTMLElement).focus();
      for (let stop = 0; stop < 5; stop += 1) {
        await userEvent.keyboard("{Tab}");
        const { activeElement } = document;
        names.push(activeElement?.getAttribute("aria-label") ?? activeElement?.textContent ?? null);
      }
      return names;
    };
    expect((await order()).slice(0, 4)).toEqual([t("bankid-view.qr-code"), t("bankid-view.scan-help"), t("bankid-view.use-this-device"), t("outside.cancel")]);
    clock.to(START + 271 * SECOND);
    await settle();
    expect(await order()).toEqual([t("bankid-view.qr-code"), t("bankid-view.extend"), t("bankid-view.scan-help"), t("bankid-view.use-this-device"), t("outside.cancel")]);
  });
});

describe("Avbryt", () => {
  it("cancels the order, asks no more, and gives the login page back with the focus on Logga in med BankID", async () => {
    await openBankId(server);
    await clock.pass(3 * SECOND);
    server.newCalls();
    const focused: string[] = [];
    const onFocus = ({ target }: FocusEvent) => {
      focused.push((target as HTMLElement).textContent);
    };
    document.addEventListener("focusin", onFocus);
    onTestFinished(() => {
      document.removeEventListener("focusin", onFocus);
    });
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    // The form that comes back takes no focus on the way.
    expect(focused).toEqual([t("outside.cancel"), t("login.with-bankid")]);
    expect(bankId.heading().elements()).toEqual([]);
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });

  it("gives back the page's own notice, and not the refusal that a sign-in at a provider came back with", async () => {
    const refused = t("oidc-login-refusal.oidc-account-not-linked");
    await openBankId(server, { path: "/login?error=oidc-account-not-linked" });
    expect(page.getByText(refused).elements()).toEqual([]);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(page.getByText(refused).elements()).toEqual([]);
    expect(bankId.alert().elements()).toEqual([]);
  });

  it("works while the browser is offline, and the view can be opened again after it", async () => {
    await openBankId(server);
    server.newCalls();
    goOffline();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1"]);
    window.dispatchEvent(new Event("online"));
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await secondClickPassed();
    await bankId.opens().click();
    await expect.element(bankId.code()).toBeVisible();
    await expect.element(bankId.heading()).toHaveFocus();
    expect(server.newCalls()).toEqual(["start other-device"]);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
  });
});

describe("the scan", () => {
  it.each(["the QR code", "Förläng tiden", "Avbryt"])("gives the code, the time and Förläng tiden way to a phone and the status line, which takes the focus from %s", async (from) => {
    await openBankId(server);
    clock.to(START + 280 * SECOND);
    await settle();
    const focused = { "the QR code": bankId.code, "Förläng tiden": bankId.extend, Avbryt: bankId.cancel }[from];
    (focused?.().element() as HTMLElement).focus();
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    const line = bankId.status();
    expect(line.textContent).toBe(t("bankid-view.rfa9"));
    expect(document.activeElement).toBe(line);
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.extend().elements()).toEqual([]);
    expect(bankId.time()).toBeUndefined();
    expect(bankId.spoken().textContent).toBe("");
    const [phone] = document.querySelectorAll("main svg.lucide-smartphone");
    if (phone === undefined) {
      throw new Error("The page shows no phone.");
    }
    expect(phone.getAttribute("aria-hidden")).toBe("true");
    expect(line.compareDocumentPosition(phone) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await expect.element(bankId.cancel()).toBeVisible();
    // The time has stopped: nothing runs out, and the code does not come back with another hint code.
    says({ hintCode: "processing" });
    await clock.pass(MINUTE);
    expect(line.textContent).toBe(t("bankid-view.rfa21"));
    expect(bankId.code().elements()).toEqual([]);
    expect(document.activeElement).toBe(line);
  });

  it("leaves the focus where the person puts it after it", async () => {
    await openBankId(server);
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    (bankId.cancel().element() as HTMLElement).focus();
    says({ hintCode: "processing" });
    await clock.pass(3 * SECOND);
    await expect.element(bankId.cancel()).toHaveFocus();
  });
});

describe("a complete order", () => {
  it("keeps the phone and its text, busy, until the page has read the session, and the company picker follows", async () => {
    const read = deferred<undefined>();
    let signedIn = false;
    const app = await openBankId(server, { methods: { getSession: () => (signedIn ? read.promise.then(() => SESSION) : Promise.reject(SIGNED_OUT())) } });
    says({ hintCode: "userSign" });
    await clock.pass(SECOND);
    server.collect = () => {
      signedIn = true;
      return Promise.resolve({ status: "complete" });
    };
    const since = performance.now();
    await clock.pass(SECOND);
    expect(bankId.status().textContent).toBe(t("bankid-view.rfa9"));
    expect(document.querySelector("main svg.lucide-smartphone")?.closest("[aria-busy=true]")).not.toBeNull();
    // A wait of its own, long after the one for the first code: its skeleton waits 300 ms too.
    await expect.poll(() => document.querySelector("main [data-slot=loading]"), { interval: 20, timeout: SKELETON_AFTER_MS + 5_000 }).not.toBeNull();
    expect(performance.now() - since).toBeGreaterThanOrEqual(SKELETON_AFTER_MS);
    read.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it.each([
    ["on the first collect", 0],
    ["after collects that told of no scan", 3],
    ["on a collect after the time ran out", 300],
  ])("that comes %s, before the page has seen a scan, tells of a signature under way, with the focus on it, and never says to start the app", async (_when, seconds) => {
    const read = deferred<undefined>();
    let signedIn = false;
    await openBankId(server, { methods: { getSession: () => (signedIn ? read.promise.then(() => SESSION) : Promise.reject(SIGNED_OUT())) } });
    await clock.skip(seconds * SECOND);
    const line = bankId.status();
    const said: string[] = [];
    const heard = new MutationObserver(() => {
      said.push(line.textContent);
    });
    heard.observe(line, { childList: true, subtree: true, characterData: true });
    onTestFinished(() => {
      heard.disconnect();
    });
    server.collect = () => {
      signedIn = true;
      return Promise.resolve({ status: "complete" });
    };
    await clock.pass(SECOND);
    expect(line.textContent).toBe("En identifiering eller underskrift pågår.");
    expect(document.activeElement).toBe(line);
    expect(document.querySelector("main svg.lucide-smartphone")?.closest("[aria-busy=true]")).not.toBeNull();
    expect(bankId.code().elements()).toEqual([]);
    expect(bankId.alert().elements()).toEqual([]);
    expect([...new Set(said)]).toEqual(["En identifiering eller underskrift pågår."]);
    read.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
  });

  it("whose session does not come, as in a browser that kept no cookie, shows the login's failure text, and asks no more", async () => {
    await openBankId(server);
    says({ status: "complete" });
    await clock.pass(SECOND);
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Inloggningen misslyckades. Försök igen eller logga in på annat sätt.");
    await expect.element(bankId.retry()).toBeVisible();
    await expect.element(bankId.cancel()).toBeVisible();
    server.newCalls();
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });
});

describe("the login page around it", () => {
  it("shows its notice again once the view has closed", async () => {
    await render(
      <MemoryRouter initialEntries={["/login"]}>
        <ClientContext value={loginClient(server)}>
          <SessionProvider>
            <LoginPage notice={message("reset.done")} />
          </SessionProvider>
        </ClientContext>
      </MemoryRouter>,
    );
    const notice = page.getByText(t("reset.done"));
    await expect.element(notice).toBeVisible();
    await bankId.opens().click();
    await expect.element(bankId.code()).toBeVisible();
    expect(notice.elements()).toEqual([]);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    await expect.element(notice).toBeVisible();
  });
});
