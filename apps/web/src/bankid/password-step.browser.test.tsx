// SPDX-License-Identifier: AGPL-3.0-only

// The password step of a person's first sign-in with BankID
// (docs/design/screens/login.md, section 4; issue #153, section 9, W9): what
// takes the QR code's place, with the focus in "Lösenord" and no countdown;
// a wrong password, whose refusal stands over the field and leaves the order
// for another try; "Avbryt", which cancels the order; and a right password,
// after which the company picker follows. The step's own calls are
// use-order.browser.test.tsx's. The person, the company and the password
// are made up.

import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import type { Operations } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { bankId, openBankId, pressCancel, secondClickPassed } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { seeCaches } from "../../test/cached.ts";
import { BOTH_LINKS, COMPANY, SESSION, SIGNED_OUT, deferred, refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { expectLastLine } from "../../test/privacy-notice.ts";
import { renderAppInHistory } from "../../test/render-app.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const PASSWORD = "elins lösenord i testet";
const ERROR_ID = "3c9a1b7e-5d2f-4e6a-8b0c-7f1e2d3c4b5a";

/** The server's own refusal of a password at the step, which also covers an order that has ended. */
const WRONG = () => refusal(422, "sign-in-failed", t("problem.sign-in-failed.bankid-password"));

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** The primary buttons of the page. */
const primaries = () => [...document.querySelectorAll(".cn-button-variant-default")].map((button) => button.textContent);

/** The orders are scanned from now on, and then signed by a person who has not signed in with BankID before. */
async function signs(): Promise<void> {
  server.collect = (pending) => Promise.resolve({ ...pending, hintCode: "userSign" });
  await clock.pass(SECOND);
  server.collect = () => Promise.resolve({ status: "password-step" });
  await clock.pass(SECOND);
  await expect.element(bankId.password()).toBeVisible();
  server.newCalls();
}

/** The login page with BankID's view at the password step. */
async function atStep(methods: Partial<Operations> = {}) {
  const app = await openBankId(server, { methods });
  await signs();
  return app;
}

/** A browser that has the session from the password that the server takes on: `read` holds the answer of the read of it. */
function sessionAfter(read: Promise<unknown> = Promise.resolve()): Partial<Operations> {
  let signedIn = false;
  server.confirm = (password) => {
    if (password !== PASSWORD) {
      return Promise.reject(WRONG());
    }
    signedIn = true;
    return Promise.resolve();
  };
  return { getSession: () => (signedIn ? read.then(() => SESSION) : Promise.reject(SIGNED_OUT())) };
}

describe("the step", () => {
  it("takes the QR code's place, with its own heading and text, and the focus in Lösenord", async () => {
    await atStep({ getOperatorLinks: () => Promise.resolve(BOTH_LINKS) });
    await expect.element(bankId.password()).toHaveFocus();
    await expect.element(bankId.passwordStep()).toBeVisible();
    expect([...document.querySelectorAll("main :is(h1, h2)")].map((heading) => heading.textContent)).toEqual(["Verifiera med lösenord"]);
    await expect.element(page.getByText("Verifiera aktiveringen av e-legitimation genom att ange ditt lösenord.")).toBeVisible();
    expect(bankId.code().elements()).toEqual([]);
    expect(document.querySelector("main svg.lucide-smartphone")).toBeNull();
    expect(document.querySelector("main [data-slot=loading], main [aria-busy=true]")).toBeNull();
    expect(bankId.status().textContent).toBe("");
    expect(bankId.alert().elements()).toEqual([]);
    await expectLastLine();
  });

  it.each([
    ["at once", false],
    ["after the scan showed", true],
  ])("has the focus in Lösenord too when the person signed in the code's last seconds, and it takes the time-out's place %s", async (_when, scanShows) => {
    await openBankId(server);
    await clock.pass(5 * MINUTE);
    await expect.element(bankId.alert()).toHaveFocus();
    if (scanShows) {
      server.collect = (pending) => Promise.resolve({ ...pending, hintCode: "userSign" });
      await clock.pass(SECOND);
    }
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    await expect.element(bankId.passwordStep()).toBeVisible();
    await expect.element(bankId.password()).toHaveFocus();
  });

  it("is a form with the step's name and text for a screen reader, whose field is the current password's and is not checked for spelling", async () => {
    await atStep();
    const form = page.getByRole("form", { name: "Verifiera med lösenord" });
    await expect.element(form).toBeVisible();
    await expect.element(form).toHaveAccessibleDescription(t("bankid-view.password-intro"));
    const field = bankId.password().element();
    expect(form.element().contains(field)).toBe(true);
    expect([field.getAttribute("type"), field.getAttribute("autocomplete"), field.getAttribute("spellcheck")]).toEqual(["password", "current-password", "false"]);
  });

  it("shows no countdown, says no time and asks no more, for as long as the order lives", async () => {
    await atStep();
    await clock.pass(9 * MINUTE);
    expect(bankId.time()).toBeUndefined();
    expect(bankId.spoken().textContent).toBe("");
    expect(bankId.extend().elements()).toEqual([]);
    await expect.element(bankId.password()).toHaveFocus();
    expect(server.newCalls()).toEqual([]);
  });

  it("has the Tab order Lösenord, Visa lösenord, Verifiera and Avbryt", async () => {
    await atStep();
    const names: (string | null | undefined)[] = [];
    for (let stop = 0; stop < 3; stop += 1) {
      await userEvent.keyboard("{Tab}");
      names.push(document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
    }
    expect(names).toEqual([t("login.show-password"), "Verifiera", "Avbryt"]);
  });

  it("has Verifiera as its one primary, and Avbryt as a link", async () => {
    await atStep();
    expect(primaries()).toEqual(["Verifiera"]);
    expect(bankId.cancel().element().classList.contains("cn-button-variant-link")).toBe(true);
  });
});

describe("a password", () => {
  it("that is right signs the person in: the step stays, busy, until the page has read the session, and the company picker follows", async () => {
    const read = deferred<undefined>();
    const app = await atStep(sessionAfter(read.promise));
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.verify()).toHaveAttribute("aria-busy", "true");
    // Neither another press nor Enter in the field sends the used order again.
    await bankId.verify().click({ force: true });
    await bankId.password().click();
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(server.newCalls()).toEqual([`confirm 1 with ${PASSWORD}`]);
    await expect.element(bankId.passwordStep()).toBeVisible();
    read.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(server.newCalls()).toEqual([]);
  });

  it("is sent by Enter in the field too", async () => {
    await atStep(sessionAfter());
    await bankId.password().fill(PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(server.newCalls()).toEqual([`confirm 1 with ${PASSWORD}`]);
  });

  it("that is wrong shows the server's refusal over the field, with the focus on it, and the order waits for another try", async () => {
    await atStep(sessionAfter());
    await bankId.password().fill("fel lösenord i testet");
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe(t("problem.sign-in-failed.bankid-password"));
    expect(bankId.alert().element().getAttribute("data-look")).toBe("refusal");
    expect(bankId.alert().element().compareDocumentPosition(bankId.password().element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The refusal names no field, and a refusal has no "Försök igen": the person changes the password.
    expect(bankId.password().element().getAttribute("aria-invalid")).not.toBe("true");
    expect(bankId.retry().elements()).toEqual([]);
    await expect.element(bankId.verify()).not.toHaveAttribute("aria-busy");
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(["confirm 1 with fel lösenord i testet"]);
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(server.newCalls()).toEqual([`confirm 1 with ${PASSWORD}`]);
  });

  it("that is wrong twice gives a new message, which takes the focus again", async () => {
    await atStep(sessionAfter());
    await bankId.password().fill("fel lösenord i testet");
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    await bankId.verify().click();
    await expect.poll(() => server.calls.filter((call) => call.startsWith("confirm"))).toHaveLength(2);
    await expect.element(bankId.alert()).toHaveFocus();
  });

  it("that is sent after a wrong one takes the old message away while the server checks it", async () => {
    await atStep(sessionAfter());
    await bankId.password().fill("fel lösenord i testet");
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    const answer = deferred<undefined>();
    server.confirm = () => answer.promise;
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.verify()).toHaveAttribute("aria-busy", "true");
    expect(bankId.alert().elements()).toEqual([]);
    answer.reject(WRONG());
    await expect.element(bankId.alert()).toHaveFocus();
  });

  it("that is missing gets the login page's own text on the field, with the focus there, and nothing is sent", async () => {
    await atStep(sessionAfter());
    await bankId.password().fill("fel lösenord i testet");
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    server.newCalls();
    await bankId.password().fill("");
    await bankId.verify().click();
    await expect.element(bankId.password()).toHaveFocus();
    await expect.element(bankId.password()).toHaveAccessibleDescription(t("login.password-missing"));
    expect(bankId.password().element().getAttribute("aria-invalid")).toBe("true");
    // The message before goes: it was about another password.
    expect(page.getByText(t("problem.sign-in-failed.bankid-password")).elements()).toEqual([]);
    expect(server.newCalls()).toEqual([]);
    // Spaces alone are a password.
    await bankId.password().fill(" ");
    await bankId.verify().click();
    await expect.poll(() => server.newCalls()).toEqual(["confirm 1 with  "]);
    expect(bankId.password().element().getAttribute("aria-invalid")).not.toBe("true");
  });

  it.each([
    ["429", refusal(429, "too-many-attempts", "Made-up detail of too-many-attempts.", {}, 30)],
    ["503", refusal(503, "server-busy", "Made-up detail of server-busy.", {}, 2)],
  ])("that gets a %s shows the server's text in the warning look, and the page sends nothing by itself", async (_status, error) => {
    await atStep();
    server.confirm = () => Promise.reject(error);
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().getAttribute("data-look")).toBe("warning");
    expect(bankId.alert().element().textContent).toBe(error.problem?.detail);
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    await expect.element(bankId.passwordStep()).toBeVisible();
  });

  it("whose session does not come, as in a browser that kept no cookie, shows the login's failure text under the view's own heading", async () => {
    await atStep();
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe("Inloggningen misslyckades. Försök igen eller logga in på annat sätt.");
    await expect.element(bankId.heading()).toBeVisible();
    expect(bankId.passwordStep().elements()).toEqual([]);
    expect(bankId.password().elements()).toEqual([]);
    // "Försök igen" starts a new order, whose code shows, and the used one is not cancelled.
    server.newCalls();
    server.collect = (pending) => Promise.resolve(pending);
    await bankId.retry().click();
    await expect.element(bankId.code()).toBeVisible();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });
});

describe("a password that the server gave no answer to", () => {
  it("shows the server-failed look, and Försök igen sends it again, busy with its message and the focus, until the answer comes", async () => {
    await atStep(sessionAfter());
    const { confirm } = server;
    server.confirm = () => Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: ERROR_ID }));
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    await expect.element(bankId.alert().getByText(t("outside.server-failed"))).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
    // The step keeps its one primary.
    expect(primaries()).toEqual(["Verifiera"]);
    const answer = deferred<undefined>();
    server.confirm = (password) => answer.promise.then(() => confirm(password));
    server.newCalls();
    await bankId.retry().click();
    await expect.element(bankId.retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(bankId.verify()).toHaveAttribute("aria-busy", "true");
    await expect.element(bankId.retry()).toHaveFocus();
    await expect.element(bankId.alert().getByText(t("outside.server-failed"))).toBeVisible();
    expect(server.newCalls()).toEqual([`confirm 1 with ${PASSWORD}`]);
    answer.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
  });

  it("checks the field at Försök igen first: an empty one gets its text and the focus, the message goes, and nothing is sent", async () => {
    await atStep();
    server.confirm = () => Promise.reject(dropped());
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.retry()).toBeVisible();
    server.newCalls();
    await bankId.password().fill("");
    await bankId.retry().click();
    await expect.element(bankId.password()).toHaveFocus();
    await expect.element(bankId.password()).toHaveAccessibleDescription(t("login.password-missing"));
    expect(bankId.alert().getByText(t("outside.server-failed")).elements()).toEqual([]);
    expect(server.newCalls()).toEqual([]);
  });

  it("since the browser went offline shows the bar, and leaves a message that stood and its Försök igen with the focus, which need a connection", async () => {
    await atStep();
    server.confirm = () => Promise.reject(dropped());
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.retry()).toBeVisible();
    server.confirm = () => {
      // The browser knows, and has not told the page yet.
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    };
    await bankId.retry().click();
    await expect.element(page.getByText(t("outside.offline"))).toBeVisible();
    await expect.element(bankId.retry()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.retry()).toHaveFocus();
    await expect.element(bankId.alert().getByText(t("outside.server-failed"))).toBeVisible();
    await expect.element(bankId.verify()).toHaveAccessibleDescription(t("outside.needs-connection"));
    goOnline();
    await expect.element(bankId.retry()).not.toHaveAttribute("aria-disabled");
  });
});

describe("while the browser is offline", () => {
  it("Verifiera needs a connection, and takes no press and no Enter, while Avbryt works", async () => {
    await atStep();
    await bankId.password().fill(PASSWORD);
    goOffline();
    await expect.element(bankId.verify()).toHaveAttribute("aria-disabled", "true");
    await expect.element(bankId.verify()).toHaveAccessibleDescription(t("outside.needs-connection"));
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(server.newCalls()).toEqual([]);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });
});

describe("Avbryt", () => {
  it("cancels the order, and gives the login page back with the focus on Logga in med BankID", async () => {
    await atStep();
    await bankId.password().fill(PASSWORD);
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(server.newCalls()).toEqual(["cancel 1"]);
    expect(bankId.passwordStep().elements()).toEqual([]);
    // The login form has not taken the password.
    expect((bankId.password().element() as HTMLInputElement).value).toBe("");
    // The view opens anew with its own heading and an order of its own.
    server.collect = (pending) => Promise.resolve(pending);
    await secondClickPassed();
    await bankId.opens().click();
    await expect.element(bankId.code()).toBeVisible();
    await expect.element(bankId.heading()).toHaveFocus();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("is the way on when the order's 10 minutes are over: the step shows sign-in-failed, and the person starts again", async () => {
    await atStep();
    server.confirm = () => Promise.reject(WRONG());
    server.cancel = () => Promise.reject(refusal(422, "sign-in-failed", t("problem.sign-in-failed.bankid-order")));
    await clock.pass(10 * MINUTE);
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    expect(bankId.alert().element().textContent).toBe(t("problem.sign-in-failed.bankid-password"));
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    expect(bankId.alert().elements()).toEqual([]);
  });

  it("while a password is checked closes the view, and a right one still signs the person in", async () => {
    const app = await atStep(sessionAfter());
    const { confirm } = server;
    const answer = deferred<undefined>();
    server.confirm = (password) => answer.promise.then(() => confirm(password));
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await pressCancel();
    await expect.element(bankId.opens()).toHaveFocus();
    answer.resolve(undefined);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
  });
});

describe("the password", () => {
  it("stays in the page's memory: in no storage, no history state and no data cache", async () => {
    const caches = seeCaches();
    await openBankId(server, { render: renderAppInHistory });
    await signs();
    server.confirm = () => Promise.reject(WRONG());
    await bankId.password().fill(PASSWORD);
    await bankId.verify().click();
    await expect.element(bankId.alert()).toHaveFocus();
    await expectNowhere(PASSWORD);
    await caches.expectNotCached(PASSWORD);
  });
});
