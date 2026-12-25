// SPDX-License-Identifier: AGPL-3.0-only

// The warning before the idle sign-out (issue #13, U1; plan 2.9 and D53;
// WCAG 2.2.1). The page's end is the start of the last call that the server
// counts and answered with success, in any tab, plus the session's
// idleTimeout, less one minute. Two minutes before it, on every page with a
// session, a modal alertdialog says so, with the time left and "Fortsätt",
// which has focus. "Fortsätt" and Esc call getSession, and nothing else. With
// no answer the page logs out at its end, drops the cache, tells the other
// tabs, and shows the login page, also when the logout fails. The clock is a
// fake one, which the test moves; the client, the people and the companies
// are made up. The server's half is session-idle.db.test.ts's.

import type { Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COMPANY,
  MY_APPEARANCE,
  NO_METHODS,
  SESSION,
  SESSION_IN_COMPANY,
  SIGNED_OUT,
  companiesPage,
  deferred,
  fakeClient,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { holdIdleClock, type IdleClock } from "../../test/idle-clock.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { isNews } from "../../test/tab-news.ts";
import { chooseInUserMenu, openUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { CALL_TIMEOUT_MS, call } from "../api/call.ts";
import { HIDDEN_ENDS_LATER_MS, IdleWarning, idleDialogFile } from "./idle.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);
const english = translator("en", en);

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";

/** A session in the company with 15 minutes, the shortest: the dialog comes at 12:00 and the end at 14:00. */
const QUARTER: Session = { ...SESSION_IN_COMPANY, idleTimeout: 15 };

let clock: IdleClock;

beforeEach(async () => {
  // The test's page has focus from the start: the dialog's own focus would give it, which is the tab's return.
  window.focus();
  await expect.poll(() => document.hasFocus()).toBe(true);
  clock = holdIdleClock(START);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await page.viewport(414, 896);
});

/** Moves the page's clock on to `minutes`:`seconds` after the test's start, with what its waits do on the way. */
function to(minutes: number, seconds = 0): void {
  clock.to(START + minutes * MINUTE + seconds * SECOND);
}

/** Lets a call's 30 seconds without an answer pass; the clock stands. */
function giveUp(): void {
  vi.advanceTimersByTime(CALL_TIMEOUT_MS);
  vi.useRealTimers();
}

/** Lets React, the channel and the promises of answered calls run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

/** The answer of a server that gives none: the call fails once the page gives up on it. */
const noAnswer = (options?: { readonly signal?: AbortSignal | undefined }) =>
  new Promise<never>((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => {
      reject(new DOMException("Aborted", "AbortError"));
    });
  });

/** One call of the client: the operation, and the key it was sent with, if any. */
interface Called {
  readonly name: string;
  readonly key: string | undefined;
}

/**
 * A browser with a session, and each call that the page makes, in order. A
 * logout ends the session, as the server does. `session` may change while the
 * test runs, as another tab or an administrator changes it.
 */
function browserWith(session: Session | undefined, operations: Partial<Operations> = {}) {
  const calls: Called[] = [];
  const browser = { session };
  const answers = fakeClient({
    getSession: () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session)),
    getMe: () => Promise.resolve(meIn(browser.session ?? SESSION, [])),
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    logout: () => {
      browser.session = undefined;
      return Promise.resolve();
    },
    ...operations,
  });
  const client = new Proxy(answers, {
    get:
      (target, name) =>
      (...given: readonly unknown[]) => {
        const options = given.at(-1) as { readonly idempotencyKey?: string } | undefined;
        calls.push({ name: String(name), key: options?.idempotencyKey });
        return (target[name as keyof Operations] as (...values: readonly unknown[]) => unknown)(...given);
      },
  });
  return { client, calls, browser, names: () => calls.map(({ name }) => name) };
}

/** Another tab of the same browser: its own end of the channel, with the time of each of its calls and what it hears. */
function anotherTab() {
  const channel = new BroadcastChannel(TAB_CHANNEL);
  const heard: unknown[] = [];
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    heard.push(event.data);
  });
  onTestFinished(() => {
    channel.close();
  });
  return {
    heard,
    /** The news that came, without the times of the calls. */
    news: () => heard.filter(isNews),
    /** A call of the other tab, which left at `minutes`:`seconds`, has succeeded. */
    called: async (minutes: number, seconds = 0) => {
      channel.postMessage({ called: START + minutes * MINUTE + seconds * SECOND });
      await settle();
    },
    post: async (data: unknown) => {
      channel.postMessage(data);
      await settle();
    },
  };
}

const dialog = (texts = t) => page.getByRole("alertdialog", { name: texts("idle.title") });
const continueButton = (texts = t) => dialog(texts).getByRole("button", { name: texts("idle.continue") });
const timeLeft = (time: string) => dialog().getByText(t("idle.left", { time }));
const loginShown = () => page.getByRole("button", { name: t("login.submit") });
const startShown = () => page.getByRole("heading", { level: 1, name: t("start.title") });

const anyDialog = () => document.querySelector("[role=alertdialog]");

/** Expects no dialog, now that React has rendered what the clock brought. */
async function expectNoDialog(): Promise<void> {
  await settle();
  expect(anyDialog()).toBeNull();
}

/** The dialog closes. */
async function expectClosed(): Promise<void> {
  await expect.poll(anyDialog).toBeNull();
}

/** The app in the frame, at Startsida, once its first calls have been answered; the calls start empty. */
async function inFrame(session: Session = QUARTER, operations: Partial<Operations> = {}) {
  const app = browserWith(session, operations);
  const shown = await renderApp(app.client, "/");
  await expect.element(startShown()).toBeVisible();
  await expect.poll(app.names).toContain("getMyAppearance");
  await settle();
  app.calls.length = 0;
  return { ...app, ...shown };
}

/** The app with the dialog, at 12:30. */
async function warned(session: Session = QUARTER, operations: Partial<Operations> = {}) {
  const app = await inFrame(session, operations);
  to(12, 30);
  await expect.element(dialog()).toBeVisible();
  await expect.element(continueButton()).toHaveFocus();
  return app;
}

/** The page's visibility, as the browser says it, with its event. */
function setVisibility(state: "visible" | "hidden"): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

describe("the dialog 2 minutes before the end", () => {
  it("shows at 12:00 with 15 minutes, and not at 11:59, as an alertdialog with Fortsätt focused, and counts the seconds down", async () => {
    await inFrame();
    to(11, 59);
    await expectNoDialog();
    to(12);
    await expect.element(dialog()).toBeVisible();
    await expect.element(continueButton()).toHaveFocus();
    await expect.element(timeLeft("2:00")).toBeVisible();
    // A screen reader reads the time as the dialog opens: it is the dialog's description.
    const described = dialog().element().getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(described)?.textContent).toBe(t("idle.left", { time: "2:00" }));
    to(12, 1);
    await expect.element(timeLeft("1:59")).toBeVisible();
    to(12, 55);
    await expect.element(timeLeft("1:05")).toBeVisible();
    to(13, 59);
    await expect.element(timeLeft("0:01")).toBeVisible();
    // One button and no other: the owner's "Fortsätt".
    expect(dialog().getByRole("button").elements()).toHaveLength(1);
  });

  it("shows at 1:57:00 on the company picker's page, where the session has 120 minutes", async () => {
    const app = browserWith(SESSION);
    await renderApp(app.client, "/companies");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    await settle();
    to(116, 59);
    await expectNoDialog();
    to(117);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });

  it.each([
    ["the consent page", "/oauth/authorize?request=nfq_MadeUpRequestIdOfTheConsentPageTest_0000001"],
    ["the invitation page", "/invitations/nfi_made-up-link-of-the-test"],
    ["the reset page", "/password-reset/nfr_made-up-link-of-the-test"],
    ["the reset request", "/login/forgot"],
    ["the recovery screen", "/login/recovery"],
  ])("shows on %s too, while signed in", async (_page, address) => {
    const gone = () => Promise.reject(refusal(422, "invitation-link-invalid", t("problem.invitation-link-invalid")));
    const app = browserWith(QUARTER, { getInvitation: gone, getAuthorizationRequest: () => Promise.reject(refusal(422, "authorization-request-invalid", t("problem.authorization-request-invalid"))) });
    const { location } = await renderApp(app.client, address);
    await expect.element(page.getByRole("main")).toBeVisible();
    await settle();
    to(12);
    await expect.element(dialog()).toBeVisible();
    expect(location()).toBe(address);
  });

  it("never shows to a person who is signed out", async () => {
    await renderApp(browserWith(undefined).client, "/login");
    await expect.element(loginShown()).toBeVisible();
    to(12 * 60);
    await expectNoDialog();
  });

  it("is in the person's language", async () => {
    const app = browserWith({ ...QUARTER, user: { ...QUARTER.user, language: "en" } });
    await renderApp(app.client, "/");
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    await settle();
    to(12);
    await expect.element(dialog(english.t)).toBeVisible();
    await expect.element(continueButton(english.t)).toBeVisible();
    await expect.element(dialog(english.t).getByText(english.t("idle.left", { time: "2:00" }))).toBeVisible();
    expect(swedishTexts()).toEqual([]);
  });

  it("is narrower than a phone's screen, and nothing on the page scrolls sideways", async () => {
    await page.viewport(360, 640);
    await warned();
    const box = dialog().element().getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(16);
    expect(box.right).toBeLessThanOrEqual(344);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
  });

  it("shows within ten seconds after the computer slept, with the time that is left", async () => {
    await inFrame();
    to(5);
    clock.sleepTo(START + 13 * MINUTE);
    to(13, 10);
    await expect.element(timeLeft("0:50")).toBeVisible();
  });

  it("comes over Kortkommandon, and leaves it open: Esc and ? in the warning do not reach it, and focus goes back into it", async () => {
    await page.viewport(1280, 800);
    const { names } = await inFrame();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    const shortcuts = () => document.querySelector("[role=dialog]");
    const close = page.getByRole("dialog").getByRole("button", { name: t("dialog.close") });
    await expect.element(close).toHaveFocus();
    const behind = close.element();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expectClosed();
    expect(names()).toEqual(["getSession"]);
    expect(shortcuts()).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(behind);
    // Again, 12 minutes later, with a click.
    to(24);
    await expect.element(continueButton()).toHaveFocus();
    await continueButton().click();
    await expectClosed();
    expect(shortcuts()).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(behind);
  });

  it("lets no key through to the page behind it: ? opens nothing, also after a click beside the dialog, and Esc still continues", async () => {
    await page.viewport(1280, 800);
    const { names } = await warned();
    await userEvent.keyboard("?");
    await settle();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    // A click on the dimmed page closes nothing.
    await userEvent.click(document.documentElement, { position: { x: 5, y: 5 }, force: true });
    await settle();
    await expect.element(dialog()).toBeVisible();
    await userEvent.keyboard("?");
    await settle();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(names()).toEqual([]);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expectClosed();
    expect(names()).toEqual(["getSession"]);
  });

  it("takes focus from an open menu, and gives it back to the menu's button", async () => {
    await page.viewport(1280, 800);
    await inFrame();
    await openUserMenu();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await continueButton().click();
    await expectClosed();
    await expect.element(userMenuButton()).toHaveFocus();
  });

  it("does without its file while that fails, asks again when the warning is due, and the end still comes", async () => {
    const load = vi.spyOn(idleDialogFile, "load").mockResolvedValue(undefined as never);
    const { names } = await inFrame();
    // Not with the page's own first files.
    expect(load).not.toHaveBeenCalled();
    to(0, 10);
    expect(load).toHaveBeenCalledTimes(1);
    to(12);
    await expectNoDialog();
    to(12, 1);
    await expectNoDialog();
    expect(load).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[role=alert]")).toBeNull();
    to(14);
    await expect.element(loginShown()).toBeVisible();
    expect(names()).toContain("logout");
  });
});

describe("Fortsätt calls getSession only", () => {
  it.each([
    ["a click on Fortsätt", () => continueButton().click()],
    ["Enter on Fortsätt", () => userEvent.keyboard("{Enter}")],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("by %s: once, with no key; the dialog closes, focus goes back, and the next dialog comes 12 minutes after the call", async (_way, keep) => {
    await page.viewport(1280, 800);
    const { calls } = await inFrame();
    const before = page.getByRole("button", { name: t("frame.menu") }).element();
    (before as HTMLElement).focus();
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    await keep();
    await expectClosed();
    expect(calls).toEqual([{ name: "getSession", key: undefined }]);
    await expect.poll(() => document.activeElement).toBe(before);
    to(24, 29);
    await expectNoDialog();
    to(24, 30);
    await expect.element(timeLeft("2:00")).toBeVisible();
    expect(calls).toHaveLength(1);
  });

  it("leaves a form as the person filled it in, with focus in its field", async () => {
    const app = browserWith(QUARTER);
    await renderApp(app.client, "/login/recovery");
    const email = page.getByLabelText(t("recovery.email"));
    await email.fill("elin@example.com");
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expectClosed();
    await expect.element(email).toHaveFocus();
    await expect.element(email).toHaveValue("elin@example.com");
  });

  it("is busy while the call runs, and sends no second one", async () => {
    const answer = deferred<Session>();
    let held = false;
    const { names } = await inFrame(QUARTER, { getSession: () => (held ? answer.promise : Promise.resolve(QUARTER)) });
    held = true;
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    await settle();
    expect(names()).toEqual(["getSession"]);
    await expect.element(dialog()).toBeVisible();
    answer.resolve(QUARTER);
    await expectClosed();
  });

  it("takes the idle time of the answer: an administrator's 30 minutes give the next dialog 27 minutes after the call", async () => {
    const { browser } = await warned();
    browser.session = { ...QUARTER, idleTimeout: 30 };
    await continueButton().click();
    await expectClosed();
    to(12 + 27, 29);
    await expectNoDialog();
    to(12 + 27, 30);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });

  it.each([
    ["answered with a 500", () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"), { errorId: ERROR_ID })), true],
    ["lost on the network", () => Promise.reject(dropped()), false],
  ])("keeps the dialog with the server-failed text when it is %s, and the logout still comes at 14:00", async (_how, failing, copies) => {
    let fails = false;
    const { names } = await inFrame(QUARTER, { getSession: () => (fails ? failing() : Promise.resolve(QUARTER)) });
    fails = true;
    to(12, 30);
    await continueButton().click();
    await expect.element(dialog().getByRole("alert").getByText(t("idle.failed"))).toBeVisible();
    expect(dialog().getByRole("button", { name: t("outside.copy-error-id") }).elements()).toHaveLength(copies ? 1 : 0);
    await expect.element(continueButton()).toHaveFocus();
    await expect.element(timeLeft("1:30")).toBeVisible();
    // Fortsätt is the dialog's one primary button.
    expect([...document.querySelectorAll("[role=alertdialog] .cn-button-variant-default")].map((button) => button.textContent)).toEqual([t("idle.continue")]);
    to(13, 59);
    await expect.element(timeLeft("0:01")).toBeVisible();
    expect(names()).toEqual(["getSession"]);
    to(14);
    await expect.element(loginShown()).toBeVisible();
    expect(names().filter((name) => name === "logout")).toHaveLength(1);
  });

  it("keeps the session with Försök igen after a failure, and a later warning starts without the old failure", async () => {
    let fails = false;
    await inFrame(QUARTER, { getSession: () => (fails ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(QUARTER)) });
    fails = true;
    to(12, 30);
    await continueButton().click();
    const again = dialog().getByRole("button", { name: t("outside.retry") });
    await expect.element(again).toBeVisible();
    fails = false;
    await again.click();
    await expectClosed();
    to(24, 30);
    await expect.element(dialog()).toBeVisible();
    expect(dialog().getByRole("alert").elements()).toEqual([]);
  });

  it("keeps the dialog with the server-failed text when it gets no answer in 30 seconds, and the logout still comes at 14:00", async () => {
    let hangs = false;
    const { names } = await inFrame(QUARTER, { getSession: (options) => (hangs ? noAnswer(options) : Promise.resolve(QUARTER)) });
    hangs = true;
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await userEvent.keyboard("{Enter}");
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    to(13);
    giveUp();
    await expect.element(dialog().getByRole("alert").getByText(t("idle.failed"))).toBeVisible();
    to(13, 59);
    await settle();
    expect(names()).toEqual(["getSession"]);
    to(14);
    await expect.element(loginShown()).toBeVisible();
    expect(names()).toContain("logout");
  });

  it("says that it needs a connection while the browser is offline, sends nothing then, and works again once online", async () => {
    // A page that reads nothing again once online: any call that counts would close the dialog.
    const app = browserWith(QUARTER);
    await renderApp(app.client, "/login/recovery");
    await expect.element(page.getByLabelText(t("recovery.email"))).toBeVisible();
    await settle();
    app.calls.length = 0;
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    goOffline();
    await expect.element(dialog().getByText(t("idle.offline"))).toBeVisible();
    await expect.element(continueButton()).toHaveAttribute("aria-disabled", "true");
    await expect.element(continueButton()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(app.names()).toEqual([]);
    await expect.element(dialog()).toBeVisible();
    goOnline();
    await expect.element(dialog().getByText(t("idle.offline"))).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expectClosed();
    expect(app.names()).toEqual(["getSession"]);
  });

  it("keeps the dialog with the offline text when the browser went offline as it ran, and the page still ends at 14:00", async () => {
    let lost = false;
    const { names } = await inFrame(QUARTER, {
      getSession: () => {
        if (!lost) {
          return Promise.resolve(QUARTER);
        }
        // The browser is offline, and has not told the page of it yet.
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        return Promise.reject(dropped());
      },
      logout: () => Promise.reject(dropped()),
    });
    lost = true;
    to(12, 30);
    await continueButton().click();
    await expect.element(dialog().getByText(t("idle.offline"))).toBeVisible();
    expect(names()).toEqual(["getSession"]);
    to(14);
    await expect.element(loginShown()).toBeVisible();
  });

  it("holds the end while it runs: pressed at 13:59 and answered after 14:00, it brings no logout, and moves the clock", async () => {
    const answer = deferred<Session>();
    let held = false;
    const { names } = await inFrame(QUARTER, { getSession: () => (held ? answer.promise : Promise.resolve(QUARTER)) });
    held = true;
    to(13, 59);
    await continueButton().click();
    to(14, 5);
    await expect.element(timeLeft("0:00")).toBeVisible();
    expect(names()).toEqual(["getSession"]);
    answer.resolve(QUARTER);
    await expectClosed();
    expect(names()).toEqual(["getSession"]);
    to(13 + 12, 58);
    await expectNoDialog();
    to(13 + 12, 59);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });

  it("brings the end as soon as it fails after 14:00", async () => {
    const answer = deferred<Session>();
    let held = false;
    const { names } = await inFrame(QUARTER, { getSession: () => (held ? answer.promise : Promise.resolve(QUARTER)) });
    held = true;
    to(13, 59);
    await continueButton().click();
    to(14, 5);
    await settle();
    expect(names()).toEqual(["getSession"]);
    answer.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.element(loginShown()).toBeVisible();
    expect(names().filter((name) => name === "logout")).toHaveLength(1);
  });

  it("shows the login page on a 401, before the end and after it, and makes no logout", async () => {
    const answer = deferred<Session>();
    let held = false;
    const { names } = await inFrame(QUARTER, { getSession: () => (held ? answer.promise : Promise.resolve(QUARTER)) });
    held = true;
    to(13, 59);
    await continueButton().click();
    to(14, 5);
    answer.reject(SIGNED_OUT());
    await expect.element(loginShown()).toBeVisible();
    await expectNoDialog();
    expect(names()).not.toContain("logout");
  });
});

describe("the page's clock", () => {
  /** The session's tree with the warning, whose end each test finds by the logout. */
  async function clockOf(operations: Partial<Operations> = {}, session: Session = QUARTER) {
    const app = browserWith(session, operations);
    await renderSession(app.client, <IdleWarning />);
    await expect.poll(shownStatus).toBe("signed-in");
    await settle();
    app.calls.length = 0;
    return app;
  }

  /** Expects the page's end at `minutes`:`seconds`, and not a second before. */
  async function expectEndAt(names: () => readonly string[], minutes: number, seconds = 0): Promise<void> {
    to(minutes, seconds - 1);
    await settle();
    expect(names()).not.toContain("logout");
    to(minutes, seconds);
    expect(names()).toContain("logout");
  }

  it("moves with the start of each call of the page that the server answered with success", async () => {
    const { names } = await clockOf();
    to(5);
    const answer = deferred<undefined>();
    const slow = call(() => answer.promise);
    to(5, 20);
    answer.resolve(undefined);
    await slow;
    // The call left at 5:00.
    await expectEndAt(names, 19);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a refused call", () => call(() => Promise.reject(refusal(422, "company-not-available", "Made-up detail.")))],
    ["a network failure", () => call(() => Promise.reject(dropped()))],
    ["a call of a public operation, made with {counts: false}", () => call(() => Promise.resolve(NO_METHODS), { counts: false })],
  ])("does not move with %s", async (_what, made) => {
    const { names } = await clockOf();
    const other = anotherTab();
    to(5);
    await made().catch(() => undefined);
    await settle();
    expect(other.heard).toEqual([]);
    await expectEndAt(names, 14);
  });

  it("does not move with a call that got no answer in 30 seconds", async () => {
    const { names } = await clockOf();
    to(5);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hung = call(noAnswer);
    giveUp();
    await hung.catch(() => undefined);
    await expectEndAt(names, 14);
  });

  it("tells the other tabs the start of a call that succeeded, and nothing of the login page's getLoginMethods", async () => {
    await clockOf();
    const other = anotherTab();
    to(5);
    await call(() => Promise.resolve(42));
    await expect.poll(() => other.heard).toEqual([{ called: START + 5 * MINUTE }]);
  });

  it("does not move with the login page's own read of the sign-in methods, nor with the consent page's", async () => {
    const other = anotherTab();
    const app = browserWith(undefined);
    await renderApp(app.client, "/login");
    await expect.element(loginShown()).toBeVisible();
    await settle();
    expect(app.names()).toContain("getLoginMethods");
    expect(other.heard).toEqual([]);
  });

  it("asks the consent page's sign-in methods as a call that does not count", async () => {
    const other = anotherTab();
    const app = browserWith(undefined, { getAuthorizationRequest: () => Promise.reject(SIGNED_OUT()) });
    await renderApp(app.client, "/oauth/authorize?request=nfq_MadeUpRequestIdOfTheConsentPageTest_0000001");
    await expect.poll(app.names).toContain("getLoginMethods");
    await settle();
    expect(other.heard).toEqual([]);
  });

  it("moves with another tab's call, which closes this tab's dialog, makes no call here, and never moves it back", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    to(12, 30);
    await expect.element(dialog()).toBeVisible();
    await other.called(12, 20);
    await expectClosed();
    // An older call of a slower tab.
    await other.called(3);
    await expectNoDialog();
    expect(names()).toEqual([]);
    to(24, 19);
    await expectNoDialog();
    to(24, 20);
    await expect.element(timeLeft("2:00")).toBeVisible();
    expect(names()).toEqual([]);
  });

  it("takes nothing else on the channel for a time, and other tabs' news never for one", async () => {
    const { names } = await clockOf();
    const other = anotherTab();
    to(5);
    for (const data of [null, "called", { called: "5" }, { called: Number.NaN }, { time: START + 5 * MINUTE }]) {
      await other.post(data);
    }
    expect(names()).toEqual([]);
    await expectEndAt(names, 14);
  });

  it("counts from the sign-in, not from the page's start, and with the new session's idle time", async () => {
    const app = browserWith(undefined, {
      loginWithPassword: () => {
        app.browser.session = QUARTER;
        return Promise.resolve({ outcome: "signed-in" as const });
      },
    });
    await renderApp(app.client, "/login");
    to(60);
    await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
    await page.getByLabelText(t("login.password"), { exact: true }).fill("elins lösenord i testet");
    await loginShown().click();
    await expect.element(startShown()).toBeVisible();
    await settle();
    to(71, 59);
    await expectNoDialog();
    to(72);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });
});

describe("no answer logs out", () => {
  it("at 14:00: logout once with a key, the cache dropped, the other tabs told, and the login page", async () => {
    const other = anotherTab();
    const { calls, location } = await inFrame();
    to(13, 59);
    await settle();
    expect(calls).toEqual([]);
    expect(other.news()).toEqual([]);
    to(14);
    await expect.element(loginShown()).toBeVisible();
    await expectNoDialog();
    expect(location()).toBe("/login");
    expect(calls.filter(({ name }) => name === "logout")).toEqual([{ name: "logout", key: expect.stringMatching(UUID) as string }]);
    expect(calls.map(({ name }) => name)).not.toContain("getSession");
    await expect.poll(other.news).toEqual([{ news: "signed-out" }]);
    // The login page has focus in its first field, as after any other sign-out.
    await expect.element(page.getByLabelText(t("login.identifier"))).toHaveFocus();
  });

  it("drops the cache at once, before the logout is answered, and tells the other tabs only after", async () => {
    const answer = deferred<undefined>();
    const app = browserWith(QUARTER, { logout: () => answer.promise });
    await renderSession(app.client, <IdleWarning />);
    await expect.poll(shownStatus).toBe("signed-in");
    const cache = seenCaches.at(-1);
    await expect.poll(() => cache?.getQueryCache().getAll().length).toBe(1);
    const other = anotherTab();
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    expect(cache?.getQueryCache().getAll()).toEqual([]);
    expect(seenCaches.at(-1)).not.toBe(cache);
    await settle();
    expect(other.news()).toEqual([]);
    answer.resolve(undefined);
    await expect.poll(other.news).toEqual([{ news: "signed-out" }]);
  });

  it("shows the login page when the session had ended already, and tells no tab, since each has the same clock", async () => {
    const other = anotherTab();
    const { names } = await inFrame(QUARTER, { logout: () => Promise.reject(SIGNED_OUT()) });
    to(14);
    await expect.element(loginShown()).toBeVisible();
    await settle();
    expect(names().filter((name) => name === "logout")).toHaveLength(1);
    expect(other.news()).toEqual([]);
    // The server has no session either, so the tab's return reads it again, as on any login page.
    expect(names()).not.toContain("getSession");
    window.dispatchEvent(new Event("focus"));
    await expect.poll(names).toContain("getSession");
  });

  it.each([
    ["offline", dropped],
    ["with a 500", () => refusal(500, "internal-error", t("problem.internal-error"))],
  ])("shows the login page and drops the cache when the logout fails %s, and the tab's return does not bring the session back", async (_how, failure) => {
    const app = browserWith(QUARTER, { logout: () => Promise.reject(failure()) });
    await renderSession(app.client, <IdleWarning />);
    await expect.poll(shownStatus).toBe("signed-in");
    await settle();
    app.calls.length = 0;
    const cache = seenCaches.at(-1);
    const other = anotherTab();
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    expect(cache?.getQueryCache().getAll()).toEqual([]);
    await settle();
    // The server may hold the session for a moment yet.
    window.dispatchEvent(new Event("focus"));
    setVisibility("visible");
    await settle();
    expect(app.names()).toEqual(["logout"]);
    expect(shownStatus()).toBe("signed-out");
    expect(other.news()).toEqual([]);
    // Another tab's sign-in still signs the tab in, and its returns read the session again then.
    await other.post({ news: "signed-in" });
    await expect.poll(shownStatus).toBe("signed-in");
    app.calls.length = 0;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(app.names).toEqual(["getSession"]);
  });

  it("reads the session again on the tab's return after a logout that succeeded, as after any other", async () => {
    const { names, calls } = await inFrame();
    to(14);
    await expect.element(loginShown()).toBeVisible();
    await settle();
    calls.length = 0;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(names).toEqual(["getSession"]);
  });

  it("does not sign out a person who has signed in anew on the login page when the old logout gets its 401", async () => {
    const answer = deferred<undefined>();
    const app = browserWith(QUARTER, { logout: () => answer.promise });
    await renderSession(app.client, <IdleWarning />);
    await expect.poll(shownStatus).toBe("signed-in");
    const other = anotherTab();
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    await other.post({ news: "signed-in" });
    await expect.poll(shownStatus).toBe("signed-in");
    answer.reject(SIGNED_OUT());
    await settle();
    expect(shownStatus()).toBe("signed-in");
  });

  it("leaves a page that stays when the session ends, with its form, as a 401 does", async () => {
    const app = browserWith(QUARTER);
    const { location } = await renderApp(app.client, "/login/recovery");
    const email = page.getByLabelText(t("recovery.email"));
    await email.fill("elin@example.com");
    to(14);
    await settle();
    await expectNoDialog();
    expect(app.names()).toContain("logout");
    expect(location()).toBe("/login/recovery");
    await expect.element(email).toHaveValue("elin@example.com");
  });

  it("logs out at once when the tab is shown again after its end, and does not read the session", async () => {
    const { names } = await inFrame();
    setVisibility("hidden");
    // The tab's timers did not run while it was hidden.
    clock.sleepTo(START + 14 * MINUTE);
    setVisibility("visible");
    window.dispatchEvent(new Event("focus"));
    await expect.element(loginShown()).toBeVisible();
    await expect.poll(names).toEqual(["logout", "getLoginMethods"]);
  });

  it("reads the session when the tab is shown again before its end, which keeps the session, and the dialog goes", async () => {
    const { names } = await inFrame();
    setVisibility("hidden");
    to(13);
    await settle();
    expect(names()).toEqual([]);
    setVisibility("visible");
    await expect.poll(names).toContain("getSession");
    await expectClosed();
    to(24, 59);
    await expectNoDialog();
    to(25);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });

  it("ends a hidden tab half a minute later, so a Fortsätt that another tab sent in time still keeps the session", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    setVisibility("hidden");
    expect(HIDDEN_ENDS_LATER_MS).toBeGreaterThan(CALL_TIMEOUT_MS);
    to(14, HIDDEN_ENDS_LATER_MS / SECOND - 1);
    await settle();
    expect(names()).toEqual([]);
    // Sent at 13:59 in the tab that the person looks at, and answered 30 seconds later.
    await other.called(13, 59);
    to(27, 58 + HIDDEN_ENDS_LATER_MS / SECOND);
    await settle();
    expect(names()).toEqual([]);
    to(27, 59 + HIDDEN_ENDS_LATER_MS / SECOND);
    expect(names()).toEqual(["logout"]);
  });

  it("reads the session once the end has not come after all, when the tab was shown again while a call still ran", async () => {
    const answer = deferred<undefined>();
    const { names } = await inFrame();
    to(13, 59);
    void call(() => answer.promise);
    to(14, 1);
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(names()).toEqual([]);
    answer.resolve(undefined);
    await expect.poll(names).toContain("getSession");
    expect(names()).not.toContain("logout");
  });

  it("waits for each call that left before the end, also when one from before the page's clock ends first", async () => {
    const [early, late] = [deferred<undefined>(), deferred<undefined>()];
    // It left before the page showed, so the clock never heard of it.
    const before = call(() => early.promise);
    const { names } = await inFrame();
    to(13, 59);
    void call(() => late.promise);
    early.resolve(undefined);
    await before;
    to(14, 1);
    await settle();
    expect(names()).toEqual([]);
    late.resolve(undefined);
    await expectClosed();
    expect(names()).toEqual([]);
  });

  it("stops with the page: nothing is asked and nothing is told once it is gone", async () => {
    const app = browserWith(QUARTER);
    const shown = await renderSession(app.client, <IdleWarning />);
    await expect.poll(shownStatus).toBe("signed-in");
    await settle();
    const other = anotherTab();
    await shown.unmount();
    app.calls.length = 0;
    await call(() => Promise.resolve(42));
    to(20);
    await settle();
    expect(app.calls).toEqual([]);
    expect(other.heard).toEqual([]);
  });
});
