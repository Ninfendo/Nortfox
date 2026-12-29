// SPDX-License-Identifier: AGPL-3.0-only

// The way back from the BankID app on this device (issue #153, section 9,
// "This device", items 3 and 4; docs/design/screens/login.md, section 4): the
// app opens the return URL, with the order's nonce in its fragment, in the
// tab that started the order or in a new one. The whole page runs here, in
// the browser's own history where the address matters
// (test/render-app.tsx). Where a test shows two tabs, it renders the app
// twice on one made-up server: the two hear each other as tabs of one browser
// do. The channel's messages are nonce-tabs.browser.test.ts's, the order's
// calls use-order.browser.test.tsx's, and where the page keeps no nonce
// tokens.browser.test.tsx's. The test holds the order's clock and the wait
// for another tab.

import type { Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { StrictMode, type ReactNode } from "react";
import { BrowserRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allHeard, anotherBankIdTab, holdAnswerWait } from "../../test/bankid-tabs.ts";
import { bankId, holdEnter, loginClient, openBankId, pressCancel, pressRetry, pressVerify, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, nonceOfOrder, type BankIdServer } from "../../test/bankid.ts";
import { onAPhone } from "../../test/device.ts";
import { SESSION, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { renderSession } from "../../test/session-probe.tsx";
import { GoTo } from "../app/go.tsx";
import { SKELETON_AFTER_MS } from "../app/loading.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { Root } from "../root.tsx";
import { NonceReturn } from "./nonce-return.tsx";
import { answerWait } from "./nonce-tabs.ts";

const { t } = withBankIdTexts(translator("sv", sv));

const SECOND = 1_000;
const ERROR_ID = "9a1c3e5b-7d2f-4c6a-8e0b-1f3d5a7c9e2b";
const NONCE = nonceOfOrder(1);
const RETURNED = `#nonce=${NONCE}`;
const WITH_NONCE = `collect 1 nonce=${NONCE}`;

/** What a tab says of a nonce on the channel, and what the one that takes it answers. */
const GIVEN = { purpose: "login", nonce: NONCE };
const TAKEN = { taken: NONCE };

const FAILED = "Inloggningen misslyckades. Försök igen eller logga in på annat sätt.";

let clock: HeldClock;
let server: BankIdServer;
let wait: ReturnType<typeof holdAnswerWait>;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
  wait = holdAnswerWait();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** What a tab says when the sign-in goes on in another one, and its way to the login form. */
const ELSEWHERE = "Inloggningen fortsätter i fliken där du började. Gå dit om den här sidan inte går vidare av sig själv.";
const elsewhere = () => page.getByText(ELSEWHERE);
const hereInstead = () => page.getByRole("button", { name: "Logga in här i stället", exact: true });

const submit = () => page.getByRole("button", { name: t("login.submit"), exact: true });
const identifier = () => page.getByLabelText(t("login.identifier"));
const alert = () => page.getByRole("alert");
const companies = () => page.getByRole("heading", { name: t("companies.title") });

/** The browser comes back to `app` at its own address with a nonce in the fragment, as when the BankID app opens the address of a tab that is there. Ends once the page has taken it out, both of the browser's address and of its own, which follows when React shows the router's move. */
async function comeBack(app: { readonly address: () => string }, returned = RETURNED): Promise<void> {
  location.hash = returned;
  await expect.poll(() => location.hash).toBe("");
  await expect.poll(app.address).not.toContain("#");
}

/** Watches the page for a message that shows, if only for one render, until the function that it gives back is called, which gives all that were seen. */
function watchAlerts(): () => string[] {
  const seen: string[] = [];
  const observer = new MutationObserver(() => {
    seen.push(...[...document.querySelectorAll("[role=alert]")].map(({ textContent }) => textContent));
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    return seen;
  };
}

/** Both tabs, or `count` of them, show the company picker, whose file each loads first. */
async function atCompanies(count = 2): Promise<void> {
  await expect.poll(() => companies().elements(), { timeout: 10_000 }).toHaveLength(count);
}

/** A browser whose session comes with the order's complete collect. */
function browserOf() {
  let session: Session | undefined;
  return {
    methods: { getSession: () => (session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(session)) },
    /** The order is complete from the next collect that has its nonce. */
    complete: () => {
      server.collect = (pending) => {
        if (server.calls.at(-1) !== WITH_NONCE) {
          return Promise.resolve({ status: "pending" });
        }
        session = SESSION;
        return Promise.resolve({ ...pending, status: "complete" });
      };
    },
  };
}

describe("a new tab that the BankID app opens", () => {
  it("hands the nonce to the tab that holds the order, whose collects have it from then on, and says that the sign-in goes on there; once the order is complete both tabs go on", async () => {
    onAPhone();
    const browser = browserOf();
    const first = await openBankId(server, { methods: browser.methods });
    await clock.pass(SECOND);
    server.newCalls();
    const second = await renderAppInHistory(loginClient(server, browser.methods), `/login${RETURNED}`);
    await expect.element(elsewhere()).toHaveFocus();
    expect(location.hash).toBe("");
    await expect.poll(second.address).toBe("/login");
    expect(alert().elements()).toEqual([]);
    // As the nonce came, and then each second.
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual([WITH_NONCE, WITH_NONCE]);
    browser.complete();
    await clock.pass(SECOND);
    await atCompanies();
    expect([first.location(), second.location()]).toEqual(["/companies", "/companies"]);
  });

  it("shows nothing of the login page before the answer, with a skeleton when that takes a while, and has the nonce out of its address meanwhile", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    expect(location.hash).toBe("");
    await expect.poll(app.address).toBe("/login");
    await expect.poll(() => document.querySelector("[data-slot=page-loading] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    expect(submit().elements()).toEqual([]);
    expect(wait.running()).toEqual([1_000]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toBeVisible();
    expect(wait.running()).toEqual([]);
    expect(app.location()).toBe("/login");
    expect(alert().elements()).toEqual([]);
  });

  it("goes on when the browser holds the first tab's waits back, as it does in a tab that no one sees: the new one, which the person looks at, reminds it each second", async () => {
    onAPhone();
    const browser = browserOf();
    await openBankId(server, { methods: browser.methods });
    server.newCalls();
    await renderAppInHistory(loginClient(server, browser.methods), `/login${RETURNED}`);
    await expect.element(elsewhere()).toBeVisible();
    // The server had asked BankID a moment before, so it does not know of the signature yet.
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    browser.complete();
    clock.holdBackTo(Date.now() + 30 * SECOND);
    await atCompanies();
    expect(server.newCalls()).toEqual([WITH_NONCE]);
  });

  /** The first tab with an order for this device, and the new one that the app has opened, whose nonce the first has. */
  async function handedOver() {
    onAPhone();
    let session: Session | undefined;
    const methods = { getSession: () => (session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(session)) };
    const first = await openBankId(server, { methods });
    const second = await renderAppInHistory(loginClient(server, methods), `/login${RETURNED}`);
    await expect.element(elsewhere()).toBeVisible();
    server.newCalls();
    return {
      first: () => first.shown.container.textContent,
      second: () => second.shown.container.textContent,
      places: () => [first.location(), second.location()],
      signIn: () => {
        session = SESSION;
      },
    };
  }

  /** All that the new tab shows while the sign-in goes on in the first one: neither the form nor "Logga in med BankID", whose press would cancel the order while that waits. */
  const SAYS_WHERE = `Hoppa till innehålletNortFoxLogga in med BankID${ELSEWHERE}Logga in här i stället`;

  it("shows no form and no button for BankID, whose order would cancel the one that waits, for as long as the first tab still asks", async () => {
    const tabs = await handedOver();
    await clock.pass(20 * SECOND);
    expect(server.newCalls()).toEqual(Array.from({ length: 20 }, () => WITH_NONCE));
    expect(tabs.second()).toBe(SAYS_WHERE);
    expect(bankId.opens().elements()).toEqual([]);
    await expect.element(page.getByRole("heading", { name: "Logga in med BankID" }).nth(1)).toBeVisible();
  });

  it("says so too when a person's first sign-in needs the password, which the first tab asks for; that one then signs both in", async () => {
    const tabs = await handedOver();
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.passwordStep()).toBeVisible();
    expect(tabs.first()).toContain("Verifiera med lösenord");
    await clock.pass(20 * SECOND);
    expect(tabs.second()).toBe(SAYS_WHERE);
    server.confirm = () => {
      tabs.signIn();
      return Promise.resolve();
    };
    await bankId.password().fill("elins lösenord i testet");
    await pressVerify();
    await atCompanies();
    expect(tabs.places()).toEqual(["/companies", "/companies"]);
  });

  it.each([
    ["bankid-unknown-person", "Inget NortFox ID har det här personnumret. Logga in på annat sätt och lägg till personnumret under Hantera NortFox ID."],
    ["sign-in-failed", FAILED],
  ])("says so too when the first tab gets the refusal %s, and shows it, and the way to the form is there", async (code, text) => {
    const tabs = await handedOver();
    server.collect = () => Promise.reject(refusal(422, code, `Made-up detail of ${code}.`));
    await clock.pass(SECOND);
    await expect.element(alert()).toBeVisible();
    expect(tabs.first()).toContain(text);
    await clock.pass(20 * SECOND);
    expect(tabs.second()).toBe(SAYS_WHERE);
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    await hereInstead().click();
    await expect.element(submit()).toBeVisible();
    await expect.element(bankId.opens()).toBeVisible();
  });

  it("gives the login form at the press on Logga in här i stället, with the focus in it, and the second half of a double-click presses nothing there", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login?error=oidc-account-not-linked${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toHaveFocus();
    await hereInstead().dblClick();
    await expect.element(submit()).toBeVisible();
    await expect.element(bankId.opens()).toBeVisible();
    await expect.element(identifier()).toHaveFocus();
    expect(elsewhere().elements()).toEqual([]);
    expect(alert().elements()).toEqual([]);
    expect(app.address()).toBe("/login");
    expect(server.calls).toEqual([]);
    // BankID works here from then on, and "Avbryt" gives the form again.
    await secondClickPassed();
    await bankId.opens().click();
    await expect.element(bankId.heading()).toHaveFocus();
    await pressCancel();
    await expect.element(submit()).toBeVisible();
    expect(elsewhere().elements()).toEqual([]);
  });

  it("reminds the first tab for as long as it says so, and no longer", async () => {
    const other = anotherBankIdTab();
    const reminders = () => other.heard.filter((data) => JSON.stringify(data) === JSON.stringify({ purpose: "login", waits: true })).length;
    await renderAppInHistory(loginClient(server), `/login${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toBeVisible();
    await expect.poll(reminders, { timeout: 10_000 }).toBeGreaterThan(0);
    await hereInstead().click();
    await expect.element(submit()).toBeVisible();
    await allHeard();
    const before = reminders();
    await new Promise((resolve) => {
      setTimeout(resolve, 1_300);
    });
    await allHeard();
    expect(reminders()).toBe(before);
    expect(JSON.stringify(other.heard.slice(1))).not.toContain(NONCE);
  });

  it("takes one press of Enter that is held down on Logga in här i stället: the form that it gives is not sent, and says nothing of its empty fields", async () => {
    const other = anotherBankIdTab();
    await renderAppInHistory(loginClient(server), `/login${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(hereInstead()).toHaveFocus();
    await holdEnter();
    await expect.element(identifier()).toHaveFocus();
    expect(document.querySelectorAll("[aria-invalid=true]")).toHaveLength(0);
    expect(page.getByText(t("login.identifier-missing")).elements()).toEqual([]);
    expect(server.calls).toEqual([]);
    // A press of its own sends the form, which then says what is missing.
    await userEvent.keyboard("{Enter}");
    await expect.element(identifier()).toHaveAttribute("aria-invalid", "true");
  });

  it("does not say so any more once the person has been signed in, as when they then log out in another tab", async () => {
    let session: Session | undefined;
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server, { getSession: () => (session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(session)) }), `/login${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toBeVisible();
    const tab = new BroadcastChannel(TAB_CHANNEL);
    onTestFinished(() => {
      tab.close();
    });
    session = SESSION;
    tab.postMessage({ news: "signed-in" });
    await expect.element(companies()).toBeVisible();
    session = undefined;
    tab.postMessage({ news: "signed-out" });
    await expect.element(submit()).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(elsewhere().elements()).toEqual([]);
  });

  it("shows no refusal of an earlier sign-in, which the address of the first tab still had, once that tab has the nonce", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login?error=oidc-account-not-linked&x=%C3%A5${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toHaveFocus();
    await expect.poll(app.address).toBe("/login?x=%C3%A5");
    expect(alert().elements()).toEqual([]);
  });

  it.each(["/login", "/login?error=oidc-account-not-linked"])("shows that the sign-in failed when no tab has the order within a second, from the first moment that the page shows (%s)", async (path) => {
    const pushes = vi.spyOn(history, "pushState");
    const without: string[] = [];
    const observer = new MutationObserver(() => {
      if (submit().elements().length > 0 && document.querySelector("[role=alert]") === null) {
        without.push(document.body.textContent);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const app = await renderAppInHistory(loginClient(server), `${path}${RETURNED}`);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    observer.disconnect();
    expect(alert().element().textContent).toBe(FAILED);
    expect(without).toEqual([]);
    expect(app.address()).toBe("/login?error=sign-in-failed");
    expect(location.hash).toBe("");
    expect(pushes).not.toHaveBeenCalled();
    await expect.element(submit()).toBeVisible();
  });

  it("goes on by itself all the same when the first tab was held still for longer than the second, and then signs the person in", async () => {
    onAPhone();
    const browser = browserOf();
    await openBankId(server, { methods: browser.methods });
    server.newCalls();
    // The second is over before any tab can answer.
    vi.spyOn(answerWait, "start").mockImplementation((end) => {
      queueMicrotask(end);
      return 0;
    });
    await renderAppInHistory(loginClient(server, browser.methods), `/login${RETURNED}`);
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
    // The first tab hears of the nonce in a task of its own, which may come after the message shows.
    await expect.poll(() => server.calls.at(-1)).toBe(WITH_NONCE);
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    browser.complete();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    await atCompanies();
    expect(alert().elements()).toEqual([]);
  });

  it("shows the person's own start with no text when the browser is signed in already, also when it learns so after the second", async () => {
    for (const late of [false, true]) {
      const read = deferred<Session>();
      const app = await renderAppInHistory(loginClient(server, { getSession: () => (late ? read.promise : Promise.resolve(SESSION)) }), `/login${RETURNED}`);
      await expect.poll(wait.running).toEqual([1_000]);
      if (!late) {
        // The session has been read, but the page waits for the answer.
        await settle();
        expect(companies().elements()).toEqual([]);
      }
      wait.pass();
      await settle();
      read.resolve(SESSION);
      await expect.element(companies()).toBeVisible();
      expect(app.address()).toBe("/companies");
      expect(alert().elements()).toEqual([]);
      await app.shown.unmount();
    }
  });
});

describe("the tab that started the order, when the BankID app comes back to it", () => {
  it("takes the nonce out of its address and sends it with each collect, and nothing else on the page changes", async () => {
    onAPhone();
    const replaces = vi.spyOn(history, "replaceState");
    const app = await openBankId(server, { path: "/login?error=sign-in-failed", render: renderAppInHistory });
    await clock.pass(SECOND);
    (bankId.app().element() as HTMLElement).focus();
    const before = [bankId.heading().element(), bankId.app().element(), bankId.status()];
    server.newCalls();
    replaces.mockClear();
    await comeBack(app);
    await allHeard();
    await allHeard();
    expect(wait.running()).toEqual([]);
    expect(app.address()).toBe("/login?error=sign-in-failed");
    expect(replaces.mock.calls.map(([, , url]) => url)).toEqual(["/login?error=sign-in-failed"]);
    // As the nonce came, and then each second.
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual([WITH_NONCE, WITH_NONCE]);
    expect([bankId.heading().element(), bankId.app().element(), bankId.status()]).toEqual(before);
    await expect.element(bankId.app()).toHaveFocus();
    expect(alert().elements()).toEqual([]);
    // The sign-in went on here, and in no other tab.
    await pressCancel();
    await expect.element(submit()).toBeVisible();
    expect(elsewhere().elements()).toEqual([]);
  });

  it("gives the login form, and says nothing of another tab, to a person who goes back to a page before it and then to the login page again, where the order is gone", async () => {
    onAPhone();
    const app = await renderAppInHistory(loginClient(server), "/login/forgot");
    const toLogin = page.getByRole("link", { name: t("forgot.back") });
    await toLogin.click();
    await bankId.opens().click();
    await expect.element(bankId.app()).toBeVisible();
    await comeBack(app);
    await allHeard();
    await allHeard();
    await clock.pass(SECOND);
    expect(server.calls.at(-1)).toBe(WITH_NONCE);
    // Past the entry that the app's return made, and past the login page.
    history.back();
    await settle();
    history.back();
    await expect.element(toLogin).toBeVisible();
    await secondClickPassed();
    await toLogin.click();
    await expect.element(submit()).toBeVisible();
    await expect.element(bankId.opens()).toBeVisible();
    expect(elsewhere().elements()).toEqual([]);
  });

  it("signs the person in as the nonce comes, with the collect that has it", async () => {
    onAPhone();
    const browser = browserOf();
    const app = await openBankId(server, { methods: browser.methods, render: renderAppInHistory });
    browser.complete();
    await clock.pass(3 * SECOND);
    await expect.element(bankId.app()).toBeVisible();
    await comeBack(app);
    await atCompanies(1);
    expect(app.address()).toBe("/companies");
  });

  it("copies the error's id alone with Kopiera fel-ID, when NortFox fails after the return", async () => {
    onAPhone();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const app = await openBankId(server, { render: renderAppInHistory });
    await comeBack(app);
    await allHeard();
    server.collect = () => Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: ERROR_ID }));
    server.newCalls();
    await clock.pass(31 * SECOND);
    expect(server.newCalls()).toContain(WITH_NONCE);
    await page.getByRole("button", { name: t("outside.copy-error-id") }).click();
    expect(writeText.mock.calls).toEqual([[ERROR_ID]]);
    expect(document.documentElement.outerHTML).not.toContain(NONCE);
  });
});

describe("a page that is up already, and holds no order that waits for the nonce", () => {
  it("stays while it asks the other tabs, and then shows that the sign-in failed, with the focus on the text", async () => {
    const app = await renderAppInHistory(loginClient(server), "/login");
    await expect.element(identifier()).toHaveFocus();
    const form = identifier().element();
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    expect(identifier().element()).toBe(form);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });

  it("says that the sign-in goes on in the other tab when that takes the nonce, at its own address, and the form that it then gives says nothing of an old refusal", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), "/login?error=oidc-account-not-linked&x=%C3%A5");
    await expect.element(alert()).toHaveFocus();
    await comeBack(app);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    await expect.element(submit()).toBeVisible();
    other.say(TAKEN);
    await expect.element(elsewhere()).toHaveFocus();
    expect(submit().elements()).toEqual([]);
    expect(bankId.opens().elements()).toEqual([]);
    expect(app.address()).toBe("/login?error=oidc-account-not-linked&x=%C3%A5");
    const pushes = vi.spyOn(history, "pushState");
    const seen = watchAlerts();
    await hereInstead().click();
    await expect.element(identifier()).toHaveFocus();
    await settle();
    await expect.element(identifier()).toHaveFocus();
    expect(seen()).toEqual([]);
    expect(alert().elements()).toEqual([]);
    // The address does not have it any more either, so a reload does not show it again.
    expect(app.address()).toBe("/login?x=%C3%A5");
    expect(pushes).not.toHaveBeenCalled();
  });

  it.each([
    ["opened with the first nonce", undefined],
    ["was up already", "/login"],
    ["was up already, and showed the same failure", "/login?error=sign-in-failed"],
  ])("shows the failure after Logga in här i stället too, when a later nonce comes to no tab, in a page that %s", async (_which, path) => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), path ?? `/login${RETURNED}`);
    if (path !== undefined) {
      await expect.element(submit()).toBeVisible();
      await comeBack(app);
    }
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toHaveFocus();
    await hereInstead().click();
    await expect.element(identifier()).toHaveFocus();
    expect(alert().elements()).toEqual([]);
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    expect(alert().elements()).toEqual([]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });

  it("puts the focus in the form at Logga in här i stället also after Avbryt, when another tab took the nonce that came then, and shows a later failure", async () => {
    onAPhone();
    const other = anotherBankIdTab();
    const app = await openBankId(server, { render: renderAppInHistory });
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    await comeBack(app);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toHaveFocus();
    await secondClickPassed();
    await hereInstead().click();
    await expect.element(identifier()).toHaveFocus();
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
  });

  it("shows the failure in place of that line when the next nonce comes to no tab", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(elsewhere()).toBeVisible();
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
    expect(elsewhere().elements()).toEqual([]);
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });

  it("keeps the view of an order of its own that has ended when another tab takes the nonce, and gives the form at Avbryt", async () => {
    onAPhone();
    const other = anotherBankIdTab();
    const app = await openBankId(server, { render: renderAppInHistory });
    server.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    await expect.element(alert()).toHaveFocus();
    await comeBack(app);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.poll(wait.running).toEqual([]);
    await settle();
    expect(alert().element().textContent).toBe(t("bankid-view.rfa6"));
    await expect.element(alert()).toHaveFocus();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(elsewhere().elements()).toEqual([]);
  });

  it("shows no failure under the view of an order that has ended, which says itself how it did", async () => {
    onAPhone();
    const app = await openBankId(server, { render: renderAppInHistory });
    server.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    await expect.element(alert()).toHaveFocus();
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.poll(app.address).toBe("/login?error=sign-in-failed");
    expect(alert().elements()).toHaveLength(1);
    expect(alert().element().textContent).toBe(t("bankid-view.rfa6"));
    // The next order has no nonce of the one before.
    server.collect = (pending) => Promise.resolve(pending);
    server.newCalls();
    await pressRetry();
    await clock.pass(SECOND);
    expect(server.newCalls().at(-1)).toBe("collect 2");
  });

  it("keeps the form that the person has turned to after Avbryt, with what they have typed, and says nothing", async () => {
    onAPhone();
    const app = await openBankId(server, { render: renderAppInHistory });
    await pressCancel();
    await identifier().fill("elin@example.com");
    const form = identifier().element();
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.poll(app.address).toBe("/login?error=sign-in-failed");
    expect(identifier().element()).toBe(form);
    await expect.element(identifier()).toHaveValue("elin@example.com");
    await expect.element(identifier()).toHaveFocus();
    expect(alert().elements()).toEqual([]);
  });

  it("leaves the person where they are when another tab has signed them in within the second", async () => {
    const getSession = vi.fn<() => Promise<Session>>(() => Promise.reject(SIGNED_OUT()));
    const app = await renderAppInHistory(loginClient(server, { getSession }), "/login");
    await expect.element(submit()).toBeVisible();
    await comeBack(app);
    await expect.poll(wait.running).toEqual([1_000]);
    getSession.mockImplementation(() => Promise.resolve(SESSION));
    const tab = new BroadcastChannel(TAB_CHANNEL);
    onTestFinished(() => {
      tab.close();
    });
    tab.postMessage({ news: "signed-in" });
    await expect.element(companies()).toBeVisible();
    const replaces = vi.spyOn(history, "replaceState");
    wait.pass();
    await settle();
    expect(replaces).not.toHaveBeenCalled();
    expect(app.address()).toBe("/companies");
  });

  it("does not come back to the login page when that sends the person on at the same moment, as when a session has come", async () => {
    const before = `${location.pathname}${location.search}`;
    onTestFinished(() => {
      history.replaceState(null, "", before);
    });
    history.replaceState(null, "", "/login");
    /** A page that leaves its address as the nonce comes to it. */
    function Leaves(): ReactNode {
      return useLocation().hash === "" ? null : <GoTo to="/companies" replace />;
    }
    await renderSession(
      fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()) }),
      <BrowserRouter>
        <NonceReturn>
          <Leaves />
        </NonceReturn>
      </BrowserRouter>,
    );
    const replaces = vi.spyOn(history, "replaceState");
    location.hash = RETURNED;
    await expect.poll(() => location.pathname).toBe("/companies");
    await settle();
    expect(replaces.mock.calls.map(([, , url]) => url)).toEqual(["/login", "/companies"]);
  });
});

describe("the login page at an address that spells it with an escape or in capitals, as the routes read it", () => {
  it.each(["/%6Cogin", "/log%69n?x=1", "/LOGIN"])("takes the nonce to the order that it has started, in the same tab: %s", async (path) => {
    onAPhone();
    const browser = browserOf();
    const app = await openBankId(server, { path, methods: browser.methods, render: renderAppInHistory });
    expect(server.newCalls()).toEqual([`start this-device returnPath=${path}`]);
    browser.complete();
    await comeBack(app);
    await atCompanies(1);
    expect(app.address()).toBe("/companies");
  });

  it("hands the nonce over in a new tab, and says where the sign-in goes on", async () => {
    onAPhone();
    const browser = browserOf();
    await openBankId(server, { path: "/%6Cogin", methods: browser.methods });
    server.newCalls();
    const second = await renderAppInHistory(loginClient(server, browser.methods), `/%6Cogin${RETURNED}`);
    await expect.element(elsewhere()).toHaveFocus();
    await expect.poll(second.address).toBe("/%6Cogin");
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    browser.complete();
    await clock.pass(SECOND);
    await atCompanies();
  });

  it("says that the sign-in failed when no tab has the order", async () => {
    const app = await renderAppInHistory(loginClient(server), `/%6Cogin${RETURNED}`);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });
});

describe("an address with a nonce that no order of the page's could have made", () => {
  it.each([
    ["a page that starts no order", "/login/forgot", "/login/forgot"],
    ["no page of the app", "/no-such-page?x=1", "/login"],
    ["a path that the app cannot go to", "/a//b", "/login"],
    ["the profile, whose orders are no sign-ins", "/me", "/login"],
    ["the login page's with an escaped slash, which is no page", "/login%2F", "/login"],
    ["the login page's with an escape that does not decode", "/login%FF", "/login"],
  ])("loses the nonce, which comes to no sign-in: %s", async (_what, path, after) => {
    onAPhone();
    await openBankId(server);
    const app = await renderAppInHistory(loginClient(server), `${path}${RETURNED}`);
    await expect.poll(() => location.hash).toBe("");
    await allHeard();
    wait.pass();
    await expect.poll(() => app.address()).toBe(after);
    expect(alert().elements()).toEqual([]);
    expect(elsewhere().elements()).toEqual([]);
    server.newCalls();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it("is written to no console when its path does not decode, since that may hold a token", async () => {
    const written: unknown[] = [];
    for (const way of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, way).mockImplementation((...parts: unknown[]) => {
        written.push(...parts);
      });
    }
    const app = await renderAppInHistory(loginClient(server), `/no-such-page/made-up-token%FF${RETURNED}`);
    await expect.element(submit()).toBeVisible();
    await expect.poll(app.address).toBe("/login");
    expect(written.filter((part) => String(part).includes("made-up-token"))).toEqual([]);
  });

  it("is the login page's with a slash after it too", async () => {
    const app = await renderAppInHistory(loginClient(server), `/login/${RETURNED}`);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });

  it.each(["#content", "#nonce=", `${RETURNED}0`, "#nonce=nfn_too-short"])("stays as it is, and asks no tab, when the fragment is no nonce: %s", async (hash) => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login${hash}`);
    await expect.element(submit()).toBeVisible();
    await settle();
    await allHeard();
    expect(app.address()).toBe(`/login${hash}`);
    expect(location.hash).toBe(hash);
    expect(wait.running()).toEqual([]);
    expect(other.heard.filter((data) => typeof data === "object")).toEqual([]);
  });
});

describe("the reader", () => {
  it("gives a nonce once in React's development mode, which runs a page's effects twice, and goes on when it has its answer", async () => {
    const other = anotherBankIdTab();
    const before = `${location.pathname}${location.search}`;
    onTestFinished(() => {
      history.replaceState(null, "", before);
    });
    history.replaceState(null, "", `/login${RETURNED}`);
    await render(
      <StrictMode>
        <BrowserRouter>
          <Root client={loginClient(server)} />
        </BrowserRouter>
      </StrictMode>,
    );
    await expect.poll(() => other.heard).toContainEqual(GIVEN);
    await allHeard();
    expect(other.heard.filter((data) => typeof data === "object")).toEqual([GIVEN]);
    expect(wait.running()).toEqual([1_000]);
    expect(location.hash).toBe("");
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
  });

  it("gives each nonce that comes to one page", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), "/login");
    await expect.element(submit()).toBeVisible();
    for (const number of [1, 2, 2]) {
      await comeBack(app, `#nonce=${nonceOfOrder(number)}`);
    }
    await expect.poll(() => other.heard).toEqual([1, 2, 2].map((number) => ({ purpose: "login", nonce: nonceOfOrder(number) })));
  });

  it("moves nothing once its page has gone", async () => {
    const app = await renderAppInHistory(loginClient(server), `/login${RETURNED}`);
    await expect.poll(wait.running).toEqual([1_000]);
    await app.shown.unmount();
    const replaces = vi.spyOn(history, "replaceState");
    wait.pass();
    await settle();
    expect(replaces).not.toHaveBeenCalled();
  });

  it("works in a memory router as in the browser's own, so a test of any page may use either", async () => {
    const app = await renderApp(loginClient(server), `/login${RETURNED}`);
    await expect.poll(wait.running).toEqual([1_000]);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });
});
