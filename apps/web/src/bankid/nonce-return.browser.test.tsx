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
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allHeard, anotherBankIdTab, holdAnswerWait } from "../../test/bankid-tabs.ts";
import { bankId, loginClient, openBankId, pressCancel, pressRetry } from "../../test/bankid-view.ts";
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

const submit = () => page.getByRole("button", { name: t("login.submit"), exact: true });
const identifier = () => page.getByLabelText(t("login.identifier"));
const alert = () => page.getByRole("alert");
const companies = () => page.getByRole("heading", { name: t("companies.title") });

/** The browser comes back to the page at its own address with the nonce in the fragment, as when the BankID app opens the address of a tab that is there. */
async function comeBack(): Promise<void> {
  location.hash = RETURNED;
  await expect.poll(() => location.hash).toBe("");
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
  it("hands the nonce to the tab that holds the order, whose collects have it from then on, and shows the login page; once the order is complete both tabs go on", async () => {
    onAPhone();
    const browser = browserOf();
    const first = await openBankId(server, { methods: browser.methods });
    await clock.pass(SECOND);
    server.newCalls();
    const second = await renderAppInHistory(loginClient(server, browser.methods), `/login${RETURNED}`);
    await expect.element(submit()).toBeVisible();
    expect(location.hash).toBe("");
    expect(second.address()).toBe("/login");
    expect(alert().elements()).toEqual([]);
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual([WITH_NONCE, WITH_NONCE]);
    browser.complete();
    await clock.pass(SECOND);
    await expect.poll(() => companies().elements()).toHaveLength(2);
    expect([first.location(), second.location()]).toEqual(["/companies", "/companies"]);
  });

  it("shows nothing of the login page before the answer, with a skeleton when that takes a while, and has the nonce out of its address meanwhile", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    expect(location.hash).toBe("");
    expect(app.address()).toBe("/login");
    await expect.poll(() => document.querySelector("[data-slot=page-loading] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2_000 }).not.toBeNull();
    expect(submit().elements()).toEqual([]);
    expect(wait.running()).toEqual([1_000]);
    other.say(TAKEN);
    await expect.element(submit()).toBeVisible();
    expect(wait.running()).toEqual([]);
    expect(app.location()).toBe("/login");
    expect(alert().elements()).toEqual([]);
  });

  it("shows no refusal of an earlier sign-in, which the address of the first tab still had, once that tab has the nonce", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), `/login?error=oidc-account-not-linked&x=%C3%A5${RETURNED}`);
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.element(submit()).toBeVisible();
    expect(app.address()).toBe("/login?x=%C3%A5");
    expect(alert().elements()).toEqual([]);
    await expect.element(identifier()).toHaveFocus();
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
    browser.complete();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual([WITH_NONCE]);
    await expect.poll(() => companies().elements()).toHaveLength(2);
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
    await comeBack();
    await allHeard();
    await allHeard();
    expect(wait.running()).toEqual([]);
    expect(app.address()).toBe("/login?error=sign-in-failed");
    expect(replaces.mock.calls.map(([, , url]) => url)).toEqual(["/login?error=sign-in-failed"]);
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual([WITH_NONCE, WITH_NONCE]);
    expect([bankId.heading().element(), bankId.app().element(), bankId.status()]).toEqual(before);
    await expect.element(bankId.app()).toHaveFocus();
    expect(alert().elements()).toEqual([]);
  });

  it("signs the person in with the collect that has it", async () => {
    onAPhone();
    const browser = browserOf();
    const app = await openBankId(server, { methods: browser.methods, render: renderAppInHistory });
    browser.complete();
    await clock.pass(3 * SECOND);
    await expect.element(bankId.app()).toBeVisible();
    await comeBack();
    await allHeard();
    await clock.pass(SECOND);
    await expect.element(companies()).toBeVisible();
    expect(app.address()).toBe("/companies");
  });

  it("copies the error's id alone with Kopiera fel-ID, when NortFox fails after the return", async () => {
    onAPhone();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await openBankId(server, { render: renderAppInHistory });
    await comeBack();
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
    await comeBack();
    await expect.poll(wait.running).toEqual([1_000]);
    expect(identifier().element()).toBe(form);
    wait.pass();
    await expect.element(alert()).toHaveFocus();
    expect(alert().element().textContent).toBe(FAILED);
    expect(app.address()).toBe("/login?error=sign-in-failed");
  });

  it("stays as it is when another tab takes the nonce", async () => {
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(loginClient(server), "/login?error=oidc-account-not-linked");
    await expect.element(alert()).toHaveFocus();
    const form = identifier().element();
    await comeBack();
    await expect.poll(() => other.heard).toEqual([GIVEN]);
    other.say(TAKEN);
    await expect.poll(wait.running).toEqual([]);
    await settle();
    expect(identifier().element()).toBe(form);
    expect(app.address()).toBe("/login?error=oidc-account-not-linked");
  });

  it("shows no failure under the view of an order that has ended, which says itself how it did", async () => {
    onAPhone();
    const app = await openBankId(server, { render: renderAppInHistory });
    server.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    await expect.element(alert()).toHaveFocus();
    await comeBack();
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
    await comeBack();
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
    await comeBack();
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

describe("an address with a nonce that no order of the page's could have made", () => {
  it.each([
    ["a page that starts no order", "/login/forgot", "/login/forgot"],
    ["no page of the app", "/no-such-page?x=1", "/login"],
    ["a path that the app cannot go to", "/a//b", "/login"],
    ["the profile, whose orders are no sign-ins", "/me", "/login"],
  ])("loses the nonce, which comes to no sign-in: %s", async (_what, path, after) => {
    onAPhone();
    await openBankId(server);
    const app = await renderAppInHistory(loginClient(server), `${path}${RETURNED}`);
    await expect.poll(() => location.hash).toBe("");
    await allHeard();
    wait.pass();
    await expect.poll(() => app.address()).toBe(after);
    expect(alert().elements()).toEqual([]);
    server.newCalls();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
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
    await renderAppInHistory(loginClient(server), "/login");
    await expect.element(submit()).toBeVisible();
    for (const number of [1, 2, 2]) {
      location.hash = `#nonce=${nonceOfOrder(number)}`;
      await expect.poll(() => location.hash).toBe("");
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
