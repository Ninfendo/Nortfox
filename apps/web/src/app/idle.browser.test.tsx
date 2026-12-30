// SPDX-License-Identifier: AGPL-3.0-only

// The warning before the idle sign-out (issue #13, U1; plan 2.9 and D53;
// WCAG 2.2.1). The page's end is the start of the last call that the server
// counts and answered with success, in any tab, plus the session's
// idleTimeout, less one minute. Two minutes before it, on every page with a
// session, a modal alertdialog says so, with the time left and "Fortsätt",
// which has focus. "Fortsätt" and Esc call getSession, and nothing else, and
// the dialog stays half a second after them, over the page behind it. With
// no answer the page logs out at its end, drops the cache, tells the other
// tabs, and shows the login page, also when the logout fails. The clock is a
// fake one, which the test moves; the client, the people and the companies
// are made up. The server's half is session-idle.db.test.ts's, and axe's run
// on the dialog is e2e/a11y.spec.ts's.

import type { AppearanceValues, LoginMethods, Operations, Session } from "@nortfox/client";
import { OPERATION_MAP } from "@nortfox/client/operation-map";
import { APPEARANCE_SETTINGS } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { withMeTexts } from "@nortfox/i18n/me";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COMPANY,
  COMPANY_B,
  MY_APPEARANCE,
  NO_LINKS,
  NO_METHODS,
  SESSION,
  SESSION_IN_B,
  SESSION_IN_COMPANY,
  SIGNED_OUT,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { ownAppearance } from "../../test/appearance-server.ts";
import { cutSides, RING } from "../../test/focus-ring.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { holdIdleClock, type IdleClock } from "../../test/idle-clock.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { tapWithAStillFinger } from "../../test/still-press.ts";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { openPanel, option, panel } from "../../test/switcher.ts";
import { isNews } from "../../test/tab-news.ts";
import { chooseInUserMenu, openUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { wordsPast } from "../../test/words-past.ts";
import { CALL_TIMEOUT_MS, call, type CountedCall, type CountedStep } from "../api/call.ts";
import { STAYS_MS } from "./idle-dialog.tsx";
import { HOLDS_MS, IdleWarning, idleDialogFile } from "./idle.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);
const me = withMeTexts(translator("sv", sv));
const english = translator("en", en);

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";

/** The sign-in methods of an install with one provider. */
const GOOGLE: LoginMethods = { bankId: false, oidcProviders: [{ id: "google", name: "Google", kind: "google" }], logos: [] };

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

/** Moves the page's clock on to `minutes`:`seconds`.`ms` after the test's start, with what its waits do on the way. */
function to(minutes: number, seconds = 0, ms = 0): void {
  clock.to(START + minutes * MINUTE + seconds * SECOND + ms);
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
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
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

/** The public operations, all that the client has: the server never reads the session's cookie for them. */
const PUBLIC: readonly string[] = Object.entries(OPERATION_MAP)
  .filter(([, { permission }]) => permission === "public")
  .map(([name]) => name);

/** The calls that count, of those that the page made. */
const counted = (names: readonly string[]) => names.filter((name) => !PUBLIC.includes(name));

/** The consent page of a client of the compatible API. */
const COMPATIBLE_ADDRESS = "/oauth/authorize?request=nfw_MadeUpRequestIdOfTheConsentPageTest_0000001";

/** That page at its last step, Aktivering, once the person has picked the company; the calls start empty. */
async function atActivation() {
  const app = browserWith(QUARTER, {
    getAuthorizationRequest: () =>
      app.browser.session === undefined
        ? Promise.reject(SIGNED_OUT())
        : Promise.resolve({ kind: "compatible", clientName: "Testprogrammet Orderboken", redirectHost: "client.example.com", scopes: ["bookkeeping"], serviceAccount: false, companies: [] }),
  });
  const shown = await renderApp(app.client, COMPATIBLE_ADDRESS);
  await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
  await expect.element(activationShown()).toBeVisible();
  await settle();
  app.calls.length = 0;
  return { ...app, ...shown };
}

const activationShown = () => page.getByRole("heading", { level: 1, name: t("consent.activation-title") });

/** Whether a message on the channel is of a call that counts. */
const isCall = (data: unknown): data is CountedCall => typeof data === "object" && data !== null && "at" in data;

/** Whether a message on the channel is the idle time of a session that a tab has read or chosen. */
const isIdleTime = (data: unknown): boolean => typeof data === "object" && data !== null && "idleTimeout" in data;

/** Another tab of the same browser: its own end of the channel, with each of its calls and what it hears. */
function anotherTab() {
  const channel = new BroadcastChannel(TAB_CHANNEL);
  const heard: unknown[] = [];
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    heard.push(event.data);
  });
  onTestFinished(() => {
    channel.close();
  });
  const post = async (data: unknown) => {
    channel.postMessage(data);
    await settle();
  };
  return {
    heard,
    /** The news that came, without the calls and the idle times. */
    news: () => heard.filter(isNews),
    /** The calls that came. */
    calls: () => heard.filter(isCall),
    /** The idle times that came. */
    idleTimes: () => heard.filter(isIdleTime),
    /** What a call of the other tab that left at `minutes`:`seconds` did. */
    call: (step: CountedStep, minutes: number, seconds = 0) => post({ at: START + minutes * MINUTE + seconds * SECOND, step, signsIn: false }),
    post,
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

/** The dialog closes. Its animation runs on real frames, which a busy machine draws late. */
async function expectClosed(): Promise<void> {
  await expect.poll(anyDialog, { timeout: 10_000 }).toBeNull();
}

/** A half of a click on `element`: the pointer goes down there, or up. */
function pointer(step: "down" | "up", element: Element): void {
  element.dispatchEvent(new PointerEvent(`pointer${step}`, { bubbles: true, cancelable: true }));
}

/** The dialog closes after a press on "Fortsätt" or Esc that kept the session, once the time that it stays after a press has passed. */
async function expectKept(): Promise<void> {
  clock.to(Date.now() + STAYS_MS);
  await expectClosed();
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

/**
 * The session's tree with the warning, once the tab is signed in and has
 * heard the idle time of its own first read. If a test moved the clock past
 * the end sooner, that message would come after the end: the page would take
 * it for another session's, and give its logout up.
 */
async function signedInTab(client: Operations) {
  const tab = anotherTab();
  const shown = await renderSession(client, <IdleWarning />);
  await expect.poll(shownStatus).toBe("signed-in");
  await expect.poll(tab.idleTimes).toHaveLength(1);
  await settle();
  return shown;
}

/**
 * The page's own ends of the channel, as in a tab that the browser froze: it
 * hears its messages then, but React renders nothing until it runs again.
 * Call before the app renders. The function that it gives brings the
 * messages at once, so nothing renders between them and what the test does
 * next in the same turn.
 */
function messagesInOneTurn(): (...messages: readonly unknown[]) => void {
  const ends: BroadcastChannel[] = [];
  vi.stubGlobal(
    "BroadcastChannel",
    class extends BroadcastChannel {
      constructor(name: string) {
        super(name);
        ends.push(this);
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return (...messages) => {
    for (const data of messages) {
      for (const end of ends) {
        end.dispatchEvent(new MessageEvent("message", { data }));
      }
    }
  };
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
    ["the consent page of a client of the compatible API", COMPATIBLE_ADDRESS],
    ["the invitation page", "/invitations/nfi_made-up-link-of-the-test"],
    ["the reset page", "/password-reset/nfr_made-up-link-of-the-test"],
    ["the reset request", "/login/forgot"],
    ["the recovery screen", "/login/recovery"],
    ["the profile page", "/me"],
    ["the link page", "/me/oidc/google/callback"],
  ])("shows on %s too, while signed in, and Fortsätt leaves the page there", async (_page, address) => {
    const gone = () => Promise.reject(refusal(422, "invitation-link-invalid", t("problem.invitation-link-invalid")));
    const app = browserWith(QUARTER, { getInvitation: gone, getAuthorizationRequest: () => Promise.reject(refusal(422, "authorization-request-invalid", t("problem.authorization-request-invalid"))) });
    const { location } = await renderApp(app.client, address);
    await expect.element(page.getByRole("main")).toBeVisible();
    await settle();
    app.calls.length = 0;
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    expect(location()).toBe(address);
    await userEvent.keyboard("{Enter}");
    await expectKept();
    expect(app.names()).toEqual(["getSession"]);
    expect(location()).toBe(address);
  });

  /** Chooses the company on the picker's page. */
  const chooseCompany = () => page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();

  it("counts the idle time of the company that the person chooses: 15 minutes after the picker's 120", async () => {
    const app = browserWith(SESSION, {
      selectCompany: () => {
        app.browser.session = QUARTER;
        return Promise.resolve(QUARTER);
      },
    });
    await renderApp(app.client, "/companies");
    to(5);
    await chooseCompany();
    await expect.element(startShown()).toBeVisible();
    await settle();
    // No read of the session tells the idle time after the choice: the answer does.
    expect(app.names().filter((name) => name === "getSession")).toHaveLength(1);
    to(16, 59);
    await expectNoDialog();
    to(17);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });

  it("counts the idle time of the company that the person switches to: 120 minutes after 15", async () => {
    await page.viewport(1280, 800);
    const inB: Session = { ...SESSION_IN_B, idleTimeout: 120 };
    const { names } = await inFrame(QUARTER, { selectCompany: () => Promise.resolve(inB), listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])) });
    to(5);
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") }).click();
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`, "u") })).toBeVisible();
    await settle();
    expect(names()).not.toContain("getSession");
    to(5 + 116, 59);
    await expectNoDialog();
    to(5 + 117);
    await expect.element(timeLeft("2:00")).toBeVisible();
  });

  it("reads the session after a choice that is tried again, whose answer is the first one's: an idle time that was lowered meanwhile holds", async () => {
    let tries = 0;
    const app = browserWith(SESSION, {
      selectCompany: () => {
        tries += 1;
        // The server gives the first try's answer again for the same key.
        return tries === 1 ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve({ ...QUARTER, idleTimeout: 480 });
      },
    });
    await renderApp(app.client, "/companies");
    const reads = () => app.names().filter((name) => name === "getSession");
    await chooseCompany();
    // The read behind the failure (issue #208) comes before the server takes that first try.
    await expect.poll(() => reads().length).toBe(2);
    await settle();
    app.browser.session = QUARTER;
    await page.getByRole("alert").getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(startShown()).toBeVisible();
    await settle();
    expect(reads()).toHaveLength(3);
    to(11, 59);
    await expectNoDialog();
    to(12);
    await expect.element(timeLeft("2:00")).toBeVisible();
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
    const shortcuts = () => document.querySelector("[role=dialog][data-open]");
    const close = page.getByRole("dialog").getByRole("button", { name: t("dialog.close") });
    await expect.element(close).toHaveFocus();
    const behind = close.element();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expectKept();
    expect(names()).toEqual(["getSession"]);
    expect(shortcuts()).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(behind);
    // Again, 12 minutes later, with a click.
    to(24);
    await expect.element(continueButton()).toHaveFocus();
    await continueButton().click();
    await expectKept();
    expect(shortcuts()).not.toBeNull();
    await expect.poll(() => document.activeElement).toBe(behind);
    // And once more, with Esc after a click beside the warning, which took focus out of it.
    to(36);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.click(document.documentElement, { position: { x: 5, y: 5 }, force: true });
    expect(dialog().element().contains(document.activeElement)).toBe(false);
    await userEvent.keyboard("{Escape}");
    await expectKept();
    expect(names()).toEqual(["getSession", "getSession", "getSession"]);
    expect(shortcuts()).not.toBeNull();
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
    await expectKept();
    expect(names()).toEqual(["getSession"]);
  });

  it("takes focus from an open menu, and gives it back to the menu's button", async () => {
    await page.viewport(1280, 800);
    await inFrame();
    await openUserMenu();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await continueButton().click();
    await expectKept();
    await expect.element(userMenuButton()).toHaveFocus();
  });

  /** What stands open with focus in it as the dialog comes: opens it with a click, and gives its button and itself. */
  const POPUPS = [
    [
      "the user menu",
      async () => {
        await inFrame();
        await openUserMenu();
        return [userMenuButton(), page.getByRole("menu")] as const;
      },
    ],
    [
      "a company's menu on the picker's page",
      async () => {
        await renderApp(browserWith(QUARTER).client, "/companies");
        const button = page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) });
        await button.click();
        // The menu opens a frame after the press. One that opens after the warning would take its focus.
        await expect.element(page.getByRole("menu")).toBeVisible();
        return [button, page.getByRole("menu")] as const;
      },
    ],
    [
      "the company switcher",
      async () => {
        await inFrame();
        const button = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
        await button.click();
        return [button, page.getByRole("dialog", { name: t("companies.switch") })] as const;
      },
    ],
  ] as const;

  it.each(POPUPS)("leaves %s open behind it after Enter and Esc, with focus where it was, and closes it with a click, which gives focus to its button", async (_what, open) => {
    await page.viewport(1280, 800);
    const [button, popup] = await open();
    await expect.poll(() => popup.element().contains(document.activeElement)).toBe(true);
    const before = document.activeElement;
    for (const [minutes, key] of [
      [12, "{Enter}"],
      [24, "{Escape}"],
    ] as const) {
      to(minutes);
      await expect.element(continueButton()).toHaveFocus();
      await userEvent.keyboard(key);
      await expectKept();
      await expect.poll(() => document.activeElement).toBe(before);
      await expect.element(popup).toBeVisible();
    }
    to(36);
    await expect.element(continueButton()).toHaveFocus();
    await continueButton().click();
    await expectKept();
    await expect.element(button).toHaveFocus();
    await expect.element(popup).not.toBeInTheDocument();
  });

  it.each([
    ["a click, which closes the list", () => continueButton().click(), false],
    ["Enter, which leaves the list open", () => userEvent.keyboard("{Enter}"), true],
  ])("takes focus from the open list of a select, and gives it back after %s: to the select, or to its option", async (_way, keep, stays) => {
    await page.viewport(360, 740);
    await renderApp(browserWith(QUARTER).client, "/me");
    const select = page.getByRole("combobox", { name: me.t("me.page.section") });
    await select.click();
    const chosen = page.getByRole("option", { name: me.t("me.sections.personal") });
    await expect.element(chosen).toHaveFocus();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await keep();
    await expectKept();
    await expect.element(stays ? chosen : select).toHaveFocus();
    expect(page.getByRole("option").elements().length > 0).toBe(stays);
  });

  it.each([
    ["Avsnitt", 360, "a tap", me.t("me.page.section"), me.t("me.sections.activity"), () => tapWithAStillFinger(continueButton().element())],
    ["Språk", 1280, "a click", t("user-menu.language"), t("language.en"), () => continueButton().click()],
  ] as const)("closes the list of %s (%i px) after %s also when the pointer has left it, which takes focus from its option to the box around the list: focus goes to the select", async (_which, width, _way, name, pointedAt, keep) => {
    await page.viewport(width, 740);
    await renderApp(browserWith(QUARTER).client, "/me");
    const select = page.getByRole("combobox", { name });
    await select.click();
    const pointed = page.getByRole("option", { name: pointedAt });
    await pointed.hover();
    await expect.element(pointed).toHaveFocus();
    const list = page.getByRole("listbox").element();
    await userEvent.hover(document.documentElement, { position: { x: 5, y: 5 }, force: true });
    await expect.poll(() => list.contains(document.activeElement)).toBe(false);
    expect(document.activeElement?.contains(list)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await keep();
    await expectKept();
    await expect.element(select).toHaveFocus();
    await expect.element(select).toHaveAttribute("aria-expanded", "false");
    await expect.poll(() => page.getByRole("option").elements()).toEqual([]);
  });

  it.each(
    POPUPS.flatMap(([what, open]) => [
      [what, "a click", open, () => continueButton().click()] as const,
      [what, "a tap", open, () => tapWithAStillFinger(continueButton().element())] as const,
    ]),
  )("gives focus to the button of %s after %s without the ring that a key brings, since no key was pressed", async (_what, _way, open, keep) => {
    await page.viewport(1280, 800);
    const [button] = await open();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await keep();
    await expectKept();
    await expect.element(button).toHaveFocus();
    expect(button.element().matches(":focus-visible")).toBe(false);
  });

  it.each([
    ["at the page's side", 1280],
    ["as a sheet", 360],
  ])("comes over the panel Utseende %s, and leaves it open, with focus where it was", async (_how, width) => {
    await page.viewport(width, 800);
    await inFrame();
    await openPanel();
    const light = option(t("appearance.setting.mode"), t("appearance.mode.light"));
    (light.element() as HTMLElement).focus();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await continueButton().click();
    await expectKept();
    await expect.element(light).toHaveFocus();
    await expect.element(panel()).toBeVisible();
  });

  it("does without its file while that fails, asks again when the warning is due, and the end still comes", async () => {
    const load = vi.spyOn(idleDialogFile, "load").mockResolvedValue(undefined as never);
    const { names } = await inFrame();
    // Not with the page's own first files.
    to(0, 9);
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

  it("asks for its file again each five seconds while the warning is due, and shows once the file has come", async () => {
    const { load } = idleDialogFile;
    let fails = true;
    const asked = vi.spyOn(idleDialogFile, "load").mockImplementation(() => (fails ? Promise.resolve(undefined as never) : load()));
    await inFrame();
    /** Moves the clock on a second at a time, as the warning does, with React's part of each. */
    const eachSecond = async (from: number, until: number) => {
      for (let second = from; second <= until; second += 1) {
        to(12, second);
        await settle();
      }
    };
    to(0, 10);
    await settle();
    to(11, 59);
    // The network that took the file away ten seconds after the sign-in is no reason to ask on and on.
    expect(asked).toHaveBeenCalledTimes(1);
    await eachSecond(0, 4);
    expect(asked).toHaveBeenCalledTimes(2);
    await eachSecond(5, 9);
    expect(asked).toHaveBeenCalledTimes(3);
    fails = false;
    await eachSecond(10, 11);
    await expect.element(timeLeft("1:49")).toBeVisible();
    await expect.element(continueButton()).toHaveFocus();
    await eachSecond(12, 17);
    expect(asked).toHaveBeenCalledTimes(4);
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
    await expectKept();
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
    await expectKept();
    await expect.element(email).toHaveFocus();
    await expect.element(email).toHaveValue("elin@example.com");
  });

  it("leaves the consent of a compatible client's request at its step, with the company that the person picked", async () => {
    const { names, location } = await atActivation();
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expectKept();
    expect(names()).toEqual(["getSession"]);
    await expect.element(activationShown()).toBeVisible();
    expect(location()).toBe(COMPATIBLE_ADDRESS);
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
    await expectKept();
  });

  it("stays half a second after a click, busy, so the second half of a double-click on the company picker does not choose the company behind Fortsätt", async () => {
    await page.viewport(1280, 800);
    const app = browserWith(QUARTER, { listCompanies: () => Promise.resolve(companiesPage(madeUpCompanies(32))) });
    const { location } = await renderApp(app.client, "/companies");
    await expect.element(page.getByRole("button", { name: /^Testbolaget Nummer 32 AB/u })).toBeVisible();
    await settle();
    app.calls.length = 0;
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    const { left, top, width, height } = continueButton().element().getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    const press = () => userEvent.click(document.documentElement, { position: { x, y }, force: true });
    await press();
    await expect.poll(app.names).toEqual(["getSession"]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await press();
    await settle();
    expect(app.names()).toEqual(["getSession"]);
    to(12, 0, STAYS_MS - 1);
    await settle();
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    to(12, 0, STAYS_MS);
    await expectClosed();
    expect(app.names()).toEqual(["getSession"]);
    expect(location()).toBe("/companies");
    // The place of the press is a company's now.
    expect(document.elementFromPoint(x, y)?.closest("button")?.textContent).toMatch(/Testbolaget Nummer/u);
  });

  it("stays half a second from when the pointer goes down, so a double-click in a window without focus, whose return reads the session before the click, does not choose the company behind Fortsätt", async () => {
    await page.viewport(1280, 800);
    const app = browserWith(QUARTER, { listCompanies: () => Promise.resolve(companiesPage(madeUpCompanies(32))) });
    const { location } = await renderApp(app.client, "/companies");
    await expect.element(page.getByRole("button", { name: /^Testbolaget Nummer 32 AB/u })).toBeVisible();
    await settle();
    app.calls.length = 0;
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    const { left, top, width, height } = continueButton().element().getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    const button = document.elementFromPoint(x, y) as HTMLElement;
    // The browser gives the window focus as the pointer goes down, a moment before it tells the page of the pointer.
    window.dispatchEvent(new Event("focus"));
    pointer("down", button);
    await expect.poll(app.names).toEqual(["getSession"]);
    await settle();
    // The answer has come, and the button is let go: the first click.
    pointer("up", button);
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await userEvent.click(document.documentElement, { position: { x, y }, force: true });
    await settle();
    expect(app.names()).toEqual(["getSession"]);
    expect(location()).toBe("/companies");
    await expect.element(continueButton()).toHaveAttribute("aria-busy", "true");
    await expectKept();
    expect(app.names()).toEqual(["getSession"]);
    expect(location()).toBe("/companies");
    // The place of the press is a company's now.
    expect(document.elementFromPoint(x, y)?.closest("button")?.textContent).toMatch(/Testbolaget Nummer/u);
  });

  it("stays half a second from when the pointer goes down on Försök igen too, and from when it goes up, once the answer has come between the two", async () => {
    let fails = false;
    const { calls, names } = await inFrame(QUARTER, { getSession: () => (fails ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(QUARTER)) });
    fails = true;
    to(12, 30);
    await continueButton().click();
    const again = dialog().getByRole("button", { name: t("outside.retry") });
    await expect.element(again).toBeVisible();
    fails = false;
    calls.length = 0;
    to(12, 40);
    window.dispatchEvent(new Event("focus"));
    const button = again.element();
    pointer("down", button);
    await expect.poll(names).toContain("getSession");
    to(12, 40, STAYS_MS - 1);
    await settle();
    await expect.element(again).toHaveAttribute("aria-busy", "true");
    expect(document.querySelector("[role=alertdialog][data-open]")).not.toBeNull();
    pointer("up", button);
    to(12, 40, 2 * STAYS_MS - 2);
    await settle();
    expect(document.querySelector("[role=alertdialog][data-open]")).not.toBeNull();
    to(12, 40, 2 * STAYS_MS - 1);
    await expectClosed();
    expect(names().filter((name) => name === "getSession")).toHaveLength(1);
  });

  it("keeps the time of the press while it stays and while it closes", async () => {
    const { names } = await warned();
    const popup = dialog().element();
    const time = t("idle.left", { time: "1:30" });
    await expect.element(timeLeft("1:30")).toBeVisible();
    await continueButton().click();
    await expect.poll(names).toEqual(["getSession"]);
    await settle();
    expect(popup.hasAttribute("data-open")).toBe(true);
    expect(popup.textContent).toContain(time);
    to(12, 30, STAYS_MS);
    await expect.poll(() => popup.hasAttribute("data-closed"), { interval: 5 }).toBe(true);
    expect(popup.textContent).toContain(time);
    await expectClosed();
  });

  it("stays half a second after Esc too, so a second Esc does not close what is behind it, and counts it from the last press", async () => {
    await page.viewport(1280, 800);
    let fails = false;
    const { names } = await inFrame(QUARTER, { getSession: () => (fails ? Promise.reject(dropped()) : Promise.resolve(QUARTER)) });
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(page.getByRole("dialog").getByRole("button", { name: t("dialog.close") })).toHaveFocus();
    fails = true;
    to(12);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog().getByText(t("idle.failed"))).toBeVisible();
    fails = false;
    to(12, 0, STAYS_MS - 1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(names).toEqual(["getSession", "getSession"]);
    to(12, 0, STAYS_MS);
    await settle();
    await userEvent.keyboard("{Escape}");
    await settle();
    expect(document.querySelector("[role=alertdialog][data-open]")).not.toBeNull();
    expect(names()).toEqual(["getSession", "getSession"]);
    await expectKept();
    expect(document.querySelector("[role=dialog][data-open]")).not.toBeNull();
  });

  it("takes no press while it closes: the session is kept, and the dialog does not come back", async () => {
    const { names } = await warned();
    const popup = dialog().element();
    const button = continueButton().element() as HTMLElement;
    await continueButton().click();
    await expect.poll(names).toEqual(["getSession"]);
    await settle();
    to(12, 30, STAYS_MS);
    await expect.poll(() => popup.hasAttribute("data-closed"), { interval: 5 }).toBe(true);
    pointer("down", button);
    pointer("up", button);
    button.click();
    await expectClosed();
    expect(names()).toEqual(["getSession"]);
  });

  it("closes at once when another tab keeps the session, however long this tab's own Fortsätt still runs", async () => {
    let held = false;
    await inFrame(QUARTER, { getSession: (options) => (held ? noAnswer(options) : Promise.resolve(QUARTER)) });
    held = true;
    const other = anotherTab();
    to(12);
    await continueButton().click();
    to(12, 1);
    await other.call("answered", 12);
    await expectClosed();
  });

  it("takes the idle time of the answer: an administrator's 30 minutes give the next dialog 27 minutes after the call", async () => {
    const { browser } = await warned();
    browser.session = { ...QUARTER, idleTimeout: 30 };
    await continueButton().click();
    await expectKept();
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
    await expectKept();
    to(24, 30);
    await expect.element(dialog()).toBeVisible();
    expect(dialog().getByRole("alert").elements()).toEqual([]);
  });

  it("keeps the server-failed look, with focus on its Försök igen, when that try fails since the browser went offline", async () => {
    let failing: (() => Promise<Session>) | undefined;
    await inFrame(QUARTER, { getSession: () => failing?.() ?? Promise.resolve(QUARTER) });
    failing = () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error")));
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const again = dialog().getByRole("button", { name: t("outside.retry") });
    await expect.element(again).toBeVisible();
    failing = () => {
      // The browser is offline, and has not told the page of it yet.
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    };
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(again).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog().getByText(t("idle.offline"))).toBeVisible();
    await expect.element(dialog().getByRole("alert").getByText(t("idle.failed"))).toBeVisible();
    await expect.element(again).toHaveFocus();
  });

  it.each([
    ["a 503", 503, "server-busy"],
    ["a 429", 429, "too-many-attempts"],
  ] as const)("keeps focus on Försök igen while the look stays, and gives it to Fortsätt when that try gets %s, whose look has no button", async (_what, status, code) => {
    let answered = 0;
    const { names } = await inFrame(QUARTER, {
      getSession: () => {
        answered += 1;
        return answered === 1 ? Promise.resolve(QUARTER) : Promise.reject(answered < 4 ? refusal(500, "internal-error", t("problem.internal-error")) : refusal(status, code, "Made-up detail."));
      },
    });
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const again = dialog().getByRole("button", { name: t("outside.retry") });
    await expect.element(again).toBeVisible();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(again).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(names).toHaveLength(2);
    await settle();
    await expect.element(again).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector("[role=alertdialog] [data-look=warning]")).not.toBeNull();
    expect(names()).toHaveLength(3);
    expect(document.activeElement).toBe(continueButton().element());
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
    const app = await inFrame();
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
    // Coming online is no sign of the person: the frame reads nothing again, and the dialog stays.
    await settle();
    expect(app.names()).toEqual([]);
    await expect.element(dialog()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expectKept();
    expect(app.names()).toEqual(["getSession"]);
  });

  const LANGUAGES = { sv: t, en: english.t } as const;
  const tip = () => document.querySelector("[data-slot=reason-tip]");
  /** Whether an icon has its room: under 12 rem of window the words take it (rules.md, section 5). */
  const iconRoom = () => document.documentElement.clientWidth >= 12 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  /** Whether the first icon under `element` shows. */
  const iconShows = (element: Element | null | undefined) => (element?.querySelector("svg")?.getClientRects().length ?? 0) > 0;
  /** Shows the frame's start page in a style, a body font and a language, with the session of 15 minutes, and what `failing` gives in place of the session when it gives something. */
  async function startIn(style: AppearanceValues["style"], language: keyof typeof LANGUAGES, body: AppearanceValues["body"] = "inter", failing: () => Promise<Session> | undefined = () => undefined) {
    const session: Session = { ...QUARTER, user: { ...QUARTER.user, language } };
    const app = browserWith(session, { getSession: () => failing() ?? Promise.resolve(session), getMyAppearance: () => Promise.resolve(ownAppearance({ style, body })) });
    await renderApp(app.client, "/");
    await expect.element(page.getByRole("heading", { level: 1, name: LANGUAGES[language]("start.title") })).toBeVisible();
    await expect.poll(() => document.documentElement.classList.contains(`style-${style}`), { timeout: 10_000 }).toBe(true);
    // The page's layout asks for its fonts, and then they load.
    document.body.getBoundingClientRect();
    await document.fonts.ready;
    await settle();
  }
  /** Gives the window a size and the browser a font size while the dialog shows, and waits until nothing in it moves: a style's transition takes the button to its new size. */
  async function showIn(width: number, height: number, font: number) {
    await setDefaultFontSize(font);
    await page.viewport(width, height);
    await expect.poll(() => [document.documentElement.clientWidth, document.documentElement.clientHeight]).toEqual([width, height]);
    await settle();
    await expect.poll(() => anyDialog()?.getAnimations({ subtree: true })).toEqual([]);
  }
  /**
   * Asks where the reason comes to stand once the dialog is at rest: under
   * the button and its focus ring, 6 px from it or as near as the window's
   * edge leaves it, when the window has the room there, and else over it. It
   * covers nothing of the button, its ring or the offline text, and nothing
   * of it is outside the window. The dialog shows the whole button and its
   * ring, also when it scrolls. It holds all it shows between its sides, so
   * it never scrolls sideways, and the words of "Fortsätt" stand inside it.
   * The bar's icon shows where it has its room.
   * `fits` is whether the window has the room for the reason, where the test
   * knows it.
   */
  async function expectReasonClear(texts: (typeof LANGUAGES)[keyof typeof LANGUAGES], fits?: boolean) {
    const words = dialog(texts).getByText(texts("idle.offline"));
    await expect.element(words).toBeVisible();
    await expect.poll(() => tip()?.textContent).toBe(texts("outside.needs-connection"));
    await document.fonts.ready;
    await expect.poll(() => dialog(texts).element().getAnimations({ subtree: true })).toEqual([]);
    await settle();
    const measured = () => {
      const over = tip()?.getBoundingClientRect() ?? new DOMRect();
      const button = continueButton(texts).element().getBoundingClientRect();
      const ringed = new DOMRect(button.x - RING, button.y - RING, button.width + 2 * RING, button.height + 2 * RING);
      const meets = (one: DOMRect) => over.top < one.bottom && over.bottom > one.top && over.left < one.right && over.right > one.left;
      const height = document.documentElement.clientHeight;
      const room = over.top - button.bottom;
      const under = Math.abs(room - 6) < 0.5 || (room > 0 && room < 6 && Math.abs(height - over.bottom) < 0.5);
      const box = dialog(texts).element();
      return {
        fits: ringed.bottom + over.height <= height,
        stands: under ? "under" : over.bottom < button.top ? "over" : `${String(room)} px under`,
        covers: [...(meets(words.element().getBoundingClientRect()) ? ["the text"] : []), ...(meets(ringed) ? ["the button or its ring"] : []), ...(over.bottom > height + 0.5 ? ["the window's edge"] : [])],
        cut: cutSides(continueButton(texts).element()),
        sideways: box.scrollWidth - box.clientWidth,
        wordsPast: wordsPast(box),
        icon: iconShows(box.querySelector("[data-look=offline]")),
      };
    };
    const room = fits ?? measured().fits;
    // The reason is placed again as the browser tells of a motion's end, which on a busy computer comes a while after the motion is over.
    const { clientWidth, clientHeight } = document.documentElement;
    await expect.poll(measured, { timeout: 5000, message: `${String(clientWidth)} x ${String(clientHeight)} px` }).toEqual({
      fits: room,
      stands: room ? "under" : "over",
      covers: [],
      cut: [],
      sideways: 0,
      wordsPast: [],
      icon: iconRoom(),
    });
  }

  it.each(APPEARANCE_SETTINGS.style.flatMap((style) => (["sv", "en"] as const).map((language) => [style, language] as const)))("shows the reason of Fortsätt clear of the offline text on a narrow screen: %s, %s (#257)", async (style, language) => {
    const texts = LANGUAGES[language];
    await page.viewport(360, 740);
    await startIn(style, language);
    to(12, 30);
    await expect.element(continueButton(texts)).toHaveFocus();
    goOffline();
    // The last is a window of 1280 x 1024 px at a zoom of 400 % (WCAG 2.2, 1.4.10), where the dialog scrolls in most styles and leaves the reason its room.
    for (const [width, height] of [[320, 740], [360, 740], [320, 256]] as const) {
      await page.viewport(width, height);
      await expect.poll(() => [document.documentElement.clientWidth, document.documentElement.clientHeight]).toEqual([width, height]);
      await expectReasonClear(texts, true);
    }
  });

  /** Each style in the default font, and two with the widest letters, whose reason takes two lines. */
  const LOOKS = [...APPEARANCE_SETTINGS.style.map((style) => ({ style, body: "inter" as const })), ...(["nova", "sera"] as const).map((style) => ({ style, body: "jetbrains-mono" as const }))];

  it.each(
    LOOKS.flatMap((look) =>
      (
        [
          ["sv", 360, 740, 16],
          ["en", 360, 740, 32],
          ["sv", 320, 256, 16],
          ["sv", 320, 740, 32],
          ["en", 320, 740, 32],
        ] as const
      ).map(([language, width, height, font]) => ({ ...look, language, width, height, font })),
    ),
  )("shows the reason of Fortsätt clear of the button, its focus ring and the offline text when the browser was offline as the dialog opened, which zooms in: $style in $body, $language, $width x $height px, a font of $font px (#257)", async ({ style, body, language, width, height, font }) => {
    onTestFinished(() => setDefaultFontSize(16));
    await setDefaultFontSize(font);
    await page.viewport(width, height);
    await startIn(style, language, body);
    goOffline();
    to(12, 30);
    await expect.element(continueButton(LANGUAGES[language])).toHaveFocus();
    // Nothing moves the page or the window: only the end of a motion, the dialog's zoom or the button's own as it gets its focus, tells of the button's place.
    await expectReasonClear(LANGUAGES[language]);
  });

  it.each(LOOKS.flatMap((look) => ([320, 360] as const).flatMap((width) => (["sv", "en"] as const).map((language) => ({ ...look, width, language })))))(
    "keeps Fortsätt, which has focus, in the part of the dialog that shows as the browser goes offline, with its reason clear of the text: $style in $body, $language, $width x 740 px, a font of 32 px (#257)",
    async ({ style, body, language, width }) => {
      const texts = LANGUAGES[language];
      onTestFinished(() => setDefaultFontSize(16));
      await setDefaultFontSize(32);
      await page.viewport(width, 740);
      await startIn(style, language, body);
      to(12, 30);
      await expect.element(continueButton(texts)).toHaveFocus();
      await expect.poll(() => dialog(texts).element().getAnimations({ subtree: true })).toEqual([]);
      // The bar comes above the button, and the dialog has no more room to grow in.
      goOffline();
      await expectReasonClear(texts);
      await expect.element(continueButton(texts)).toHaveFocus();
    },
  );

  it.each(LOOKS)("shows the reason of Fortsätt clear of the offline text in a low window with a larger font: $style in $body (#257)", async ({ style, body }) => {
    onTestFinished(() => setDefaultFontSize(16));
    await startIn(style, "sv", body);
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    for (const [width, height, font] of [
      [320, 224, 16],
      [320, 256, 20],
      [768, 256, 20],
      [360, 384, 24],
      [768, 320, 24],
      [768, 448, 32],
    ] as const) {
      // The bar comes in each window anew: the dialog keeps how far it was scrolled in the one before.
      goOnline();
      await expect.element(dialog().getByText(t("idle.offline"))).not.toBeInTheDocument();
      await showIn(width, height, font);
      goOffline();
      await expectReasonClear(t);
    }
  });

  it.each(LOOKS.flatMap((look) => (["sv", "en"] as const).map((language) => ({ ...look, language }))))(
    "keeps Fortsätt, which has focus, in the part of the dialog that shows when it fails, with nothing past the dialog's sides and every button's words inside it: $style in $body, $language (#257)",
    async ({ style, body, language }) => {
      const texts = LANGUAGES[language];
      onTestFinished(() => setDefaultFontSize(16));
      let failing: (() => Promise<Session>) | undefined;
      await startIn(style, language, body, () => failing?.());
      to(12, 30);
      await expect.element(continueButton(texts)).toHaveFocus();
      for (const [width, height, font] of [
        [320, 740, 32],
        // The width that a scrollbar of 15 px leaves, as the dialog has in Chrome on Windows. The test's browser hides its own.
        [305, 740, 32],
        [320, 256, 32],
        [320, 256, 16],
      ] as const) {
        await showIn(width, height, font);
        for (const [status, code, look] of [
          [500, "internal-error", "[role=alert] button"],
          [503, "server-busy", "[role=alert][data-look=warning]"],
        ] as const) {
          failing = () => Promise.reject(refusal(status, code, "Made-up detail.", { errorId: ERROR_ID }));
          await userEvent.keyboard("{Enter}");
          const box = dialog(texts).element();
          await expect.poll(() => box.querySelector(look)).not.toBeNull();
          await settle();
          const where = `${String(status)} in ${String(width)} x ${String(height)} px, a font of ${String(font)} px`;
          expect({ where, focused: document.activeElement === continueButton(texts).element(), cut: cutSides(continueButton(texts).element()), sideways: box.scrollWidth - box.clientWidth, wordsPast: wordsPast(box) }).toEqual({ where, focused: true, cut: [], sideways: 0, wordsPast: [] });
          if (status === 500) {
            expect(iconShows(box.querySelector("[role=alert]")), where).toBe(iconRoom());
          }
        }
      }
    },
  );

  it("hides the reason over Fortsätt with Esc while the browser is offline, sends nothing, and leaves Kortkommandon open behind it", async () => {
    await page.viewport(1280, 800);
    const { names } = await inFrame();
    await chooseInUserMenu(t("user-menu.shortcuts"));
    await expect.element(page.getByRole("dialog").getByRole("button", { name: t("dialog.close") })).toHaveFocus();
    to(12, 30);
    await expect.element(continueButton()).toHaveFocus();
    // 420 px wide (app-shell.md), once its opening has run, whatever width a style gives a dialog.
    await expect.poll(() => dialog().element().getBoundingClientRect().width).toBe(420);
    const reason = () => document.querySelector("[data-slot=reason-tip]")?.textContent;
    expect(reason()).toBeUndefined();
    goOffline();
    await expect.poll(reason).toBe(t("outside.needs-connection"));
    await userEvent.keyboard("{Escape}");
    await expect.poll(reason).toBeUndefined();
    await settle();
    expect(document.querySelector("[role=alertdialog][data-open]")).not.toBeNull();
    expect(document.querySelector("[role=dialog][data-open]")).not.toBeNull();
    expect(document.activeElement).toBe(continueButton().element());
    expect(names()).toEqual([]);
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
    await signedInTab(app.client);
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

  it("counts the parts of a second: a call that left 0.4 seconds past the minute moves the end as much, and the dialog says a second that has begun", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    to(5, 0, 400);
    await call(() => Promise.resolve(42));
    to(17, 0, 399);
    await expectNoDialog();
    to(17, 0, 400);
    await expect.element(timeLeft("2:00")).toBeVisible();
    // The page looks at the clock at another part of a second, as it does when a call ends: 90.4 seconds are left.
    to(17, 30);
    await other.call("left", 17, 29);
    await other.call("failed", 17, 29);
    await expect.element(timeLeft("1:31")).toBeVisible();
    to(17, 30, 400);
    await expect.element(timeLeft("1:30")).toBeVisible();
    to(19, 0, 399);
    await expect.element(timeLeft("0:01")).toBeVisible();
    expect(names()).toEqual([]);
    to(19, 0, 400);
    expect(names()).toEqual(["logout"]);
  });

  it.each<[string, () => Promise<unknown>, readonly string[]]>([
    ["a refused call", () => call(() => Promise.reject(refusal(422, "company-not-available", "Made-up detail."))), ["left", "failed"]],
    ["a network failure", () => call(() => Promise.reject(dropped())), ["left", "failed"]],
    ["a call of a public operation, made with {counts: false}", () => call(() => Promise.resolve(NO_METHODS), { counts: false }), []],
  ])("does not move with %s", async (_what, made, told) => {
    const { names } = await clockOf();
    const other = anotherTab();
    to(5);
    await made().catch(() => undefined);
    await settle();
    expect(other.calls().map(({ step }) => step)).toEqual(told);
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

  it("tells the other tabs of a call as it leaves and as it succeeds, with the time that it left", async () => {
    await clockOf();
    const other = anotherTab();
    to(5);
    const answer = deferred<number>();
    const given = call(() => answer.promise);
    await expect.poll(() => other.heard).toEqual([{ at: START + 5 * MINUTE, step: "left", signsIn: false }]);
    to(5, 20);
    answer.resolve(42);
    await given;
    await expect.poll(() => other.heard).toEqual([
      { at: START + 5 * MINUTE, step: "left", signsIn: false },
      { at: START + 5 * MINUTE, step: "answered", signsIn: false },
    ]);
  });

  it("does not move with the login page's own reads of the sign-in methods and of the operator's links", async () => {
    const other = anotherTab();
    const app = browserWith(undefined);
    await renderApp(app.client, "/login");
    await expect.element(loginShown()).toBeVisible();
    await settle();
    expect(app.names().toSorted()).toEqual(["getLoginMethods", "getOperatorLinks", "getSession"]);
    // The first read of the session, which got a 401.
    expect(other.calls().map(({ step }) => step)).toEqual(["left", "failed"]);
  });

  it("asks the consent page's sign-in methods as a call that does not count", async () => {
    const other = anotherTab();
    const app = browserWith(undefined, { getAuthorizationRequest: () => Promise.reject(SIGNED_OUT()) });
    await renderApp(app.client, "/oauth/authorize?request=nfq_MadeUpRequestIdOfTheConsentPageTest_0000001");
    await expect.poll(app.names).toContain("getLoginMethods");
    await settle();
    expect(other.calls().filter(({ step }) => step === "left")).toHaveLength(counted(app.names()).length);
    expect(other.calls().map(({ step }) => step)).not.toContain("answered");
  });

  it.each([
    ["the invitation page", "/invitations/nfi_made-up-link-of-the-test", "getInvitation"],
    ["the profile page", "/me", "getMe"],
  ])("asks the operator's links on %s as a call that does not count", async (_page, address, own) => {
    const other = anotherTab();
    const app = browserWith(QUARTER, {
      getInvitation: () =>
        Promise.resolve({ name: "Nora Vik", firstName: "Nora", lastName: "Vik", email: "nora.vik@example.org", expiresAt: "2090-03-20T10:00:00.000Z", companyName: COMPANY.name, inviterName: "Elsa Lind" }),
    });
    await renderApp(app.client, address);
    await expect.poll(app.names).toContain("getOperatorLinks");
    await settle();
    expect(app.names()).toContain(own);
    expect(other.calls().filter(({ step }) => step === "left")).toHaveLength(counted(app.names()).length);
  });

  it("asks the link page's sign-in methods, which name the provider, as a call that does not count, and the page makes no other of its own", async () => {
    const other = anotherTab();
    const app = browserWith(QUARTER, { getLoginMethods: () => Promise.resolve(GOOGLE) });
    await renderApp(app.client, "/me/oidc/google/callback");
    await expect.poll(app.names).toContain("getLoginMethods");
    await settle();
    expect(app.names().toSorted()).toEqual(["getLoginMethods", "getSession"]);
    expect(other.calls().filter(({ step }) => step === "left")).toHaveLength(counted(app.names()).length);
  });

  it("asks Kontoaktivitet's sign-in methods, which name a provider, as a call that does not count", async () => {
    const other = anotherTab();
    const app = browserWith(QUARTER, {
      listMyActivity: () => Promise.resolve({ events: [{ kind: "oidc-linked", at: "2026-11-28T10:02:00Z", details: { provider: "google" } }] }),
      getLoginMethods: () => Promise.resolve(GOOGLE),
    });
    await renderApp(app.client, "/me/activity");
    await expect.poll(app.names).toContain("getLoginMethods");
    await settle();
    expect(app.names()).toContain("listMyActivity");
    expect(other.calls().filter(({ step }) => step === "left")).toHaveLength(counted(app.names()).length);
  });

  it("moves with another tab's call, which closes this tab's dialog, makes no call here, and never moves it back", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    to(12, 30);
    await expect.element(dialog()).toBeVisible();
    await other.call("answered", 12, 20);
    await expectClosed();
    // An older call of a slower tab.
    await other.call("answered", 3);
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
    const at = START + 5 * MINUTE;
    for (const data of [null, "answered", { at: String(at), step: "answered" }, { at: Number.NaN, step: "answered" }, { at, step: "made-up" }, { at }, { idleTimeout: "60" }, { idleTimeout: Number.NaN }]) {
      await other.post(data);
    }
    expect(names()).toEqual([]);
    await expectEndAt(names, 14);
  });

  it("takes the idle time that another tab read, with no call: a raise from 15 to 60 minutes moves the end, in a tab that no one sees too, and a lower one brings it nearer", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    setVisibility("hidden");
    to(10);
    await other.call("answered", 10);
    // An administrator raised it, and the other tab read the session.
    await other.post({ idleTimeout: 60 });
    to(66, 59);
    await expectNoDialog();
    expect(names()).toEqual([]);
    to(67);
    await expect.element(timeLeft("2:00")).toBeVisible();
    await other.call("answered", 67);
    await expectClosed();
    await other.post({ idleTimeout: 30 });
    to(67 + 26, 59);
    await expectNoDialog();
    expect(names()).toEqual([]);
    to(67 + 27);
    await expect.element(timeLeft("2:00")).toBeVisible();
    to(67 + 29);
    await expect.element(loginShown()).toBeVisible();
  });

  it.each([
    ["chose a company with 120 minutes there", [{ news: "company" }, { idleTimeout: 120 }]],
    ["read there that an administrator had raised the 15 minutes to 120", [{ idleTimeout: 120 }]],
  ])("keeps the session in a tab that the browser froze, shown again 20 minutes after the person %s: React has rendered nothing of it when the tab looks at the clock", async (_what, told) => {
    const hear = messagesInOneTurn();
    const { names, browser } = await inFrame();
    setVisibility("hidden");
    browser.session = { ...QUARTER, idleTimeout: 120 };
    to(5);
    hear({ at: START + 5 * MINUTE, step: "left", signsIn: false }, { at: START + 5 * MINUTE, step: "answered", signsIn: false }, ...told);
    clock.sleepTo(START + 25 * MINUTE);
    setVisibility("visible");
    expect(names()).not.toContain("logout");
    await expect.poll(names).toContain("getSession");
    await expectNoDialog();
    await expect.element(startShown()).toBeVisible();
    expect(names()).not.toContain("logout");
  });

  it("tells the other tabs the idle time of each read of the session that it takes: its first and Fortsätt's", async () => {
    const other = anotherTab();
    const { browser } = await warned();
    expect(other.idleTimes()).toEqual([{ idleTimeout: 15 }]);
    browser.session = { ...QUARTER, idleTimeout: 30 };
    await continueButton().click();
    await expect.poll(other.idleTimes).toEqual([{ idleTimeout: 15 }, { idleTimeout: 30 }]);
  });

  it.each([
    ["the frame", QUARTER, "/", 14],
    ["the company picker", SESSION, "/companies", 119],
  ] as const)("does not move when the network goes and comes back with nobody there: %s reads nothing again, and the end comes", async (_where, session, address, end) => {
    const { client, calls, names } = browserWith(session);
    await renderApp(client, address);
    await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect.poll(names).toContain(address === "/" ? "getMyAppearance" : "listCompanies");
    await settle();
    calls.length = 0;
    for (const minutes of [5, end - 4, end - 1]) {
      to(minutes);
      goOffline();
      goOnline();
      await settle();
      expect(names()).toEqual([]);
    }
    await expect.element(timeLeft("1:00")).toBeVisible();
    to(end);
    await expect.element(loginShown()).toBeVisible();
    expect(names()).toContain("logout");
  });

  it("reads what failed again once the browser is online, and no more once that has succeeded", async () => {
    let fails = true;
    const { client, names } = browserWith(QUARTER, { getMe: () => (fails ? Promise.reject(dropped()) : Promise.resolve(meIn(QUARTER, []))) });
    await renderApp(client, "/");
    await expect.element(page.getByRole("alert").getByText(t("frame.me-failed"))).toBeVisible();
    fails = false;
    const reads = () => names().filter((name) => name === "getMe").length;
    expect(reads()).toBe(1);
    for (let index = 0; index < 2; index += 1) {
      goOffline();
      goOnline();
      await expect.poll(reads).toBe(2);
      await settle();
    }
    expect(reads()).toBe(2);
  });

  it("goes back with the computer's clock: the end stays 14 minutes after the last call, but for the ten seconds until the page looks at the clock", async () => {
    const { names } = await clockOf();
    to(5);
    // The clock was an hour fast.
    clock.sleepTo(START - 55 * MINUTE);
    to(-46, -1);
    await settle();
    expect(names()).toEqual([]);
    to(-46, 10);
    expect(names()).toContain("logout");
  });

  it("goes back with the computer's clock, and moves with a call after that", async () => {
    const { names } = await clockOf();
    to(5);
    clock.sleepTo(START - 55 * MINUTE);
    to(-54);
    await call(() => Promise.resolve(42));
    await expectEndAt(names, -40);
  });

  it("goes back with the computer's clock while a call runs, which then counts from its answer", async () => {
    const { names } = await clockOf();
    to(5);
    const answer = deferred<undefined>();
    const slow = call(() => answer.promise);
    clock.sleepTo(START - 55 * MINUTE);
    to(-55, 10);
    answer.resolve(undefined);
    await slow;
    await expectEndAt(names, -41, 10);
  });

  it("still waits for a call that left before the end when the computer's clock goes back while it runs", async () => {
    const { names } = await clockOf();
    to(13, 50);
    const answer = deferred<undefined>();
    const slow = call(() => answer.promise);
    clock.sleepTo(START - 46 * MINUTE - 10 * SECOND);
    to(-46, 15);
    await settle();
    expect(names()).toEqual([]);
    answer.reject(dropped());
    await slow.catch(() => undefined);
    // Its time is not the one that it left with any more, so it holds the end for as long as a call can last.
    to(-45, 25);
    expect(names()).toContain("logout");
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
    await signedInTab(app.client);
    const cache = seenCaches.at(-1);
    await expect.poll(() => cache?.getQueryCache().getAll().length).toBe(1);
    const other = anotherTab();
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    expect(cache?.getQueryCache().getAll()).toEqual([]);
    expect(seenCaches.at(-1)).not.toBe(cache);
    // Nor does the tab's return read the session that the logout is about to end.
    app.calls.length = 0;
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(app.names()).toEqual([]);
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
    await signedInTab(app.client);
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

  /** The tab comes back, and reads the session or not. */
  async function comeBack(): Promise<void> {
    window.dispatchEvent(new Event("focus"));
    await settle();
  }

  /** The tab after its end at `minutes`, whose logout failed; the calls start empty. */
  async function afterAFailedLogout(minutes: number, failure: () => Error) {
    const app = browserWith(QUARTER, { logout: () => Promise.reject(failure()) });
    await signedInTab(app.client);
    clock.sleepTo(START + minutes * MINUTE);
    setVisibility("visible");
    await expect.poll(shownStatus).toBe("signed-out");
    await settle();
    expect(app.names()).toEqual(["getSession", "logout"]);
    app.calls.length = 0;
    return app;
  }

  /** A night's sleep past the end: the computer wakes with no network yet. */
  const NIGHT = 9 * 60;

  it("reads the session on the tab's return after a failed logout once another tab has read one, as the page that an OIDC sign-in brings does", async () => {
    const app = await afterAFailedLogout(NIGHT, dropped);
    const other = anotherTab();
    await comeBack();
    expect(app.names()).toEqual([]);
    await other.call("left", NIGHT);
    await other.call("answered", NIGHT);
    await other.post({ idleTimeout: 15 });
    // The message alone reads nothing.
    expect(app.names()).toEqual([]);
    await comeBack();
    expect(app.names()).toEqual(["getSession"]);
    expect(shownStatus()).toBe("signed-in");
  });

  it.each(["this tab", "another tab"])("reads the session on the tab's return after a failed logout once a sign-in in %s has made one, and not when that sign-in asks for a code first", async (where) => {
    const app = await afterAFailedLogout(NIGHT, dropped);
    const other = anotherTab();
    /** A step of a sign-in that the server took: `made` says whether it made a session, or asks for the code. */
    const step = (made: boolean) =>
      where === "this tab" ? call(() => Promise.resolve(made), { signsIn: (answer) => answer }) : other.post({ at: START + NIGHT * MINUTE, step: "answered", signsIn: made });
    await step(false);
    await comeBack();
    expect(app.names()).toEqual([]);
    await step(true);
    await comeBack();
    expect(app.names()).toEqual(["getSession"]);
  });

  it("reads the session on the tab's return after a failed logout, with no sign-in that it has heard of, once the server cannot hold the session any more: an idle time after that logout, which it may have counted", async () => {
    const app = await afterAFailedLogout(14, () => refusal(500, "internal-error", t("problem.internal-error")));
    to(28, 59);
    await comeBack();
    expect(app.names()).toEqual([]);
    to(29);
    await comeBack();
    expect(app.names()).toEqual(["getSession"]);
  });

  it("counts that time with the computer's clock when it is set back", async () => {
    const app = await afterAFailedLogout(14, dropped);
    clock.sleepTo(START - 46 * MINUTE);
    await comeBack();
    to(-31, -1);
    await comeBack();
    expect(app.names()).toEqual([]);
    to(-31);
    await comeBack();
    expect(app.names()).toEqual(["getSession"]);
  });

  it("reads the session on the tab's return once the person has signed in after a failed logout, and has logged out themselves", async () => {
    await page.viewport(1280, 800);
    let fails = true;
    const { browser, calls, names } = await inFrame(QUARTER, {
      logout: () => {
        if (fails) {
          return Promise.reject(dropped());
        }
        browser.session = undefined;
        return Promise.resolve();
      },
    });
    to(14);
    await expect.element(loginShown()).toBeVisible();
    await settle();
    fails = false;
    await anotherTab().post({ news: "signed-in" });
    await expect.element(startShown()).toBeVisible();
    await chooseInUserMenu(t("session.logout"));
    await expect.element(loginShown()).toBeVisible();
    await settle();
    calls.length = 0;
    await comeBack();
    expect(names()).toEqual(["getSession"]);
  });

  it("starts a new sign-in on the same page without the old session's warning", async () => {
    const { browser } = await inFrame(QUARTER, {
      loginWithPassword: () => {
        browser.session = QUARTER;
        return Promise.resolve({ outcome: "signed-in" as const });
      },
    });
    to(14);
    await expect.element(loginShown()).toBeVisible();
    await expectNoDialog();
    let seen = false;
    const observer = new MutationObserver(() => {
      seen ||= anyDialog() !== null;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => {
      observer.disconnect();
    });
    await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
    await page.getByLabelText(t("login.password"), { exact: true }).fill("elins lösenord i testet");
    await loginShown().click();
    await expect.element(startShown()).toBeVisible();
    await settle();
    expect(seen).toBe(false);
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

  /** A logout that the network holds until the test lets it go, and a sign-in that a password makes. A logout whose page has given it up changes nothing in the browser. */
  function slowLogout() {
    const signals: (AbortSignal | undefined)[] = [];
    const answer = deferred<undefined>();
    const app = browserWith(QUARTER, {
      logout: ({ signal }) =>
        new Promise((resolve, reject) => {
          signals.push(signal);
          signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
          void answer.promise.then(() => {
            if (signal?.aborted !== true) {
              // Its answer clears the browser's cookie, whichever session it holds.
              app.browser.session = undefined;
              resolve();
            }
          });
        }),
      loginWithPassword: ({ password }) => {
        if (password === "fel") {
          return Promise.reject(refusal(422, "sign-in-failed", "Made-up detail."));
        }
        app.browser.session = QUARTER;
        return Promise.resolve({ outcome: "signed-in" as const });
      },
    });
    return { ...app, signals, answer: answer.resolve };
  }

  /** Signs in on the login page. */
  async function signIn(password: string): Promise<void> {
    await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
    await page.getByLabelText(t("login.password"), { exact: true }).fill(password);
    await loginShown().click();
  }

  it("gives up a logout that still runs as a sign-in leaves, so its late answer does not sign the person out again", async () => {
    const other = anotherTab();
    const app = slowLogout();
    await renderApp(app.client, "/");
    await expect.element(startShown()).toBeVisible();
    await settle();
    to(14);
    await expect.element(loginShown()).toBeVisible();
    expect(app.signals.map((signal) => signal?.aborted)).toEqual([false]);
    // A sign-in that fails gives it up too. The server may hold the session yet, so the tab's return reads nothing.
    await signIn("fel");
    await expect.element(page.getByRole("alert")).toBeVisible();
    expect(app.signals.map((signal) => signal?.aborted)).toEqual([true]);
    app.calls.length = 0;
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(app.names()).toEqual([]);
    await signIn("elins lösenord i testet");
    await expect.element(startShown()).toBeVisible();
    app.answer(undefined);
    await settle();
    await expect.element(startShown()).toBeVisible();
    expect(other.news()).toEqual([{ news: "signed-in" }]);
    expect(app.names()).not.toContain("logout");
  });

  it("gives up a logout that still runs as a sign-in leaves another tab, and not for any other call there", async () => {
    const other = anotherTab();
    const app = slowLogout();
    await signedInTab(app.client);
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    await other.call("left", 14, 1);
    expect(app.signals.map((signal) => signal?.aborted)).toEqual([false]);
    await other.post({ at: START + 14 * MINUTE + 2 * SECOND, step: "left", signsIn: true });
    expect(app.signals.map((signal) => signal?.aborted)).toEqual([true]);
  });

  it("gives up a logout that still runs once another tab has read a session, as the page that an OIDC sign-in brings does, so its late answer signs no one out there", async () => {
    const other = anotherTab();
    const app = slowLogout();
    await signedInTab(app.client);
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    // The browser's cookie holds the session of the sign-in now.
    app.browser.session = QUARTER;
    await other.call("left", 14, 10);
    await other.call("answered", 14, 10);
    await other.post({ idleTimeout: 15 });
    expect(app.signals.map((signal) => signal?.aborted)).toEqual([true]);
    app.answer(undefined);
    await settle();
    expect(app.browser.session).toBe(QUARTER);
    expect(other.news()).toEqual([]);
    app.calls.length = 0;
    await comeBack();
    expect(app.names()).toEqual(["getSession"]);
    expect(shownStatus()).toBe("signed-in");
  });

  it("does not sign out a person who has signed in anew on the login page when the old logout gets its 401", async () => {
    const answer = deferred<undefined>();
    const app = browserWith(QUARTER, { logout: () => answer.promise });
    await signedInTab(app.client);
    const other = anotherTab();
    to(14);
    await expect.poll(shownStatus).toBe("signed-out");
    await other.post({ news: "signed-in" });
    await expect.poll(shownStatus).toBe("signed-in");
    answer.reject(SIGNED_OUT());
    await settle();
    expect(shownStatus()).toBe("signed-in");
  });

  it("does nothing more once the person has logged out: no dialog, no second logout, and the tab's return reads the session", async () => {
    await page.viewport(1280, 800);
    const { names } = await inFrame();
    to(5);
    await chooseInUserMenu(t("session.logout"));
    await expect.element(loginShown()).toBeVisible();
    to(13);
    await expectNoDialog();
    to(60);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => names().at(-1)).toBe("getSession");
    await settle();
    expect(names().filter((name) => name === "logout")).toHaveLength(1);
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

  it("shows the sign-in of a compatible client's request on its page, and nothing of the request, as a 401 does", async () => {
    const { names, location } = await atActivation();
    to(14);
    await expect.element(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
    await expectNoDialog();
    await expect.element(activationShown()).not.toBeInTheDocument();
    expect(names().filter((name) => name === "logout")).toHaveLength(1);
    expect(names()).not.toContain("denyAuthorizationRequest");
    expect(location()).toBe(COMPATIBLE_ADDRESS);
  });

  it("logs out at once when the tab is shown again after its end, and does not read the session", async () => {
    const { names } = await inFrame();
    setVisibility("hidden");
    // The tab's timers did not run while it was hidden.
    clock.sleepTo(START + 14 * MINUTE);
    setVisibility("visible");
    window.dispatchEvent(new Event("focus"));
    await expect.element(loginShown()).toBeVisible();
    await expect.poll(() => names().toSorted()).toEqual(["getLoginMethods", "getOperatorLinks", "logout"]);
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

  it.each(["visible", "hidden"] as const)("waits in a tab that is %s for a Fortsätt that left another tab before the end, and its success keeps the session", async (visibility) => {
    const { names } = await inFrame();
    const other = anotherTab();
    setVisibility(visibility);
    await settle();
    const before = names();
    await other.call("left", 13, 50);
    to(14, 5);
    await settle();
    expect(names()).toEqual(before);
    await other.call("answered", 13, 50);
    await expectClosed();
    to(27, 49);
    await settle();
    expect(names()).toEqual(before);
    to(27, 50);
    expect(names()).toEqual([...before, "logout"]);
  });

  it("ends as soon as the call that it waits for fails in the other tab, and waits for none that left there after the end", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    await other.call("left", 13, 50);
    to(14, 5);
    await other.call("left", 14, 2);
    expect(names()).toEqual([]);
    await other.call("failed", 13, 50);
    expect(names()).toContain("logout");
  });

  it("waits 31 seconds at the most for a call whose tab was closed meanwhile, and so tells nothing more", async () => {
    const { names } = await inFrame();
    const other = anotherTab();
    expect(HOLDS_MS).toBeGreaterThan(CALL_TIMEOUT_MS);
    await other.call("left", 13, 50);
    to(13, 50 + HOLDS_MS / SECOND);
    await settle();
    expect(names()).toEqual([]);
    await expect.element(timeLeft("0:00")).toBeVisible();
    to(13, 51 + HOLDS_MS / SECOND);
    expect(names()).toContain("logout");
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

  it("waits for the other of two calls that left in the same millisecond, once one of them has failed", async () => {
    const [one, other] = [deferred<undefined>(), deferred<undefined>()];
    const { names } = await inFrame();
    to(13, 59);
    const failing = call(() => one.promise);
    void call(() => other.promise);
    one.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await failing.catch(() => undefined);
    to(14, 1);
    await settle();
    expect(names()).toEqual([]);
    other.resolve(undefined);
    await expectClosed();
    expect(names()).toEqual([]);
  });

  it("does not wait for a call that left after the end, once the one that held it has failed", async () => {
    const [before, after] = [deferred<undefined>(), deferred<undefined>()];
    const { names } = await inFrame();
    to(13, 59);
    const held = call(() => before.promise);
    to(14, 1);
    void call(() => after.promise);
    before.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await held.catch(() => undefined);
    expect(names()).toContain("logout");
    after.resolve(undefined);
  });

  it("stops with the page: nothing is asked and nothing is told once it is gone", async () => {
    const app = browserWith(QUARTER);
    const shown = await signedInTab(app.client);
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
