// SPDX-License-Identifier: AGPL-3.0-only

// The language of the pages that slice 2c's links open (issue #13, I26; plan
// 2.1 and 2.17, part 6; docs/design/screens/login.md, sections 1 and 6 to
// 9): Swedish before the sign-in, and the person's language after it. The
// consent page shows its sign-in form in Swedish, and the request in English
// to a person whose language is English. The invitation page, the reset page,
// the reset request and the recovery screen stay when a person signs in or
// out in another tab, so what a page says already, on a field or as its
// message, changes its language with the page, the server's own text too;
// and while the English file loads, the page stays, in Swedish, with what
// the person has filled in. The first test holds that file, before any test
// loads it. A refusal that the server wrote in English for a person who
// signed in on a Swedish page shows in Swedish. The people, the company and
// the client are made up.

import type { AuthorizationRequest, Invitation, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, NO_METHODS, SESSION, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { TAB_CHANNEL } from "./tabs.ts";
import { englishFile } from "./texts.tsx";

const { t } = translator("sv", sv);
const { t: english } = translator("en", en);

/** A session of a person whose language is English. */
const ENGLISH: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };

/** A browser that is signed out, and that a sign-in or another tab signs in. */
function signedOutBrowser(more: Partial<Operations>) {
  const browser: { session: Session | undefined } = { session: undefined };
  const client = fakeClient({
    getSession: () => (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session)),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    loginWithPassword: () => {
      browser.session = ENGLISH;
      return Promise.resolve({ outcome: "signed-in" as const });
    },
    logout: () => {
      browser.session = undefined;
      return Promise.resolve();
    },
    ...more,
  });
  return {
    client,
    /** Another tab signs a person in, or out with none, and this one hears of it. */
    elsewhere: (session: Session | undefined) => {
      browser.session = session;
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: session === undefined ? "signed-out" : "signed-in" });
      other.close();
    },
  };
}

/** Signs in on the login form of the Swedish page that shows. */
async function signInHere(): Promise<void> {
  await page.getByLabelText(t("login.identifier")).fill("elin@example.com");
  await page.getByLabelText(t("login.password"), { exact: true }).fill("ett påhittat lösenord");
  await page.getByRole("button", { name: t("login.submit") }).click();
}

const heading = (name: string) => page.getByRole("heading", { level: 1, name });

const load = englishFile.load;

afterEach(() => {
  vi.restoreAllMocks();
  englishFile.load = load;
  document.documentElement.lang = "sv";
});

describe("a page that stays when a person signs in in another tab", () => {
  // Before any test loads the English file, which the page keeps once it has come.
  it("keeps its form, in Swedish, while the English file loads, and then changes the language of the page and of what it says on a field", async () => {
    const file = deferred<{ readonly en: typeof en }>();
    const loads = vi.fn(() => file.promise);
    englishFile.load = loads;
    const { client, elsewhere } = signedOutBrowser({});
    await renderApp(client, "/login/recovery");
    await page.getByLabelText(t("recovery.email")).fill("elin@example.com");
    await page.getByRole("button", { name: t("recovery.continue") }).click();
    await expect.element(page.getByText(t("recovery.code-missing"))).toBeVisible();
    const field = page.getByLabelText(t("recovery.email")).element();
    elsewhere(ENGLISH);
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(heading(t("recovery.title"))).toBeVisible();
    expect(page.getByLabelText(t("recovery.email")).element()).toBe(field);
    expect(document.documentElement.lang).toBe("sv");
    file.resolve({ en });
    await expect.element(heading(english("recovery.title"))).toBeVisible();
    expect(page.getByLabelText(english("recovery.email")).element()).toBe(field);
    await expect.element(page.getByLabelText(english("recovery.email"))).toHaveValue("elin@example.com");
    await expect.element(page.getByText(english("recovery.code-missing"))).toBeVisible();
    await expect.poll(() => document.documentElement.lang).toBe("en");
    expect(swedishTexts()).toEqual([]);
  });

  it.each([
    ["the server failed", refusal(500, "internal-error", sv["problem.internal-error"]), sv["outside.server-failed-then"].replace("{what}", sv["recovery.not-changed"]), en["outside.server-failed-then"].replace("{what}", en["recovery.not-changed"])],
    ["the server refused, in its own text", refusal(429, "too-many-attempts", sv["problem.too-many-attempts"]), sv["problem.too-many-attempts"], en["problem.too-many-attempts"]],
    ["the server refused a field, in its own text", refusal(400, "invalid-request", sv["problem.invalid-request"], { errors: [{ code: "not-valid", detail: t("field.not-valid", { field: t("field.subject", { pointer: "/mobile" }) }), pointer: "/mobile" }] }), t("field.not-valid", { field: t("field.subject", { pointer: "/mobile" }) }), english("field.not-valid", { field: english("field.subject", { pointer: "/mobile" }) })],
  ] as const)("changes the language of its message with its own, when %s, and back once that person has logged out", async (_why, failure, inSwedish, inEnglish) => {
    const { client, elsewhere } = signedOutBrowser({ useRecoveryCode: () => Promise.reject(failure) });
    await renderApp(client, "/login/recovery");
    await page.getByLabelText(t("recovery.email")).fill("elin@example.com");
    await page.getByLabelText(t("recovery.code")).fill("A2C4-E6G7-I3K5-M2O4-Q6S7-U3W5-Y2");
    await page.getByLabelText(t("recovery.new-mobile")).fill("070-174 06 07");
    await page.getByRole("button", { name: t("recovery.continue") }).click();
    await expect.element(page.getByText(inSwedish)).toBeVisible();
    elsewhere(ENGLISH);
    await expect.element(page.getByText(inEnglish)).toBeVisible();
    expect(swedishTexts()).toEqual([]);
    elsewhere(undefined);
    await expect.element(page.getByText(inSwedish)).toBeVisible();
    await expect.element(heading(t("recovery.title"))).toBeVisible();
    await expect.poll(() => document.documentElement.lang).toBe("sv");
  });
});

describe("the consent page", () => {
  const REQUEST: AuthorizationRequest = {
    clientName: "Testklienten Kassaboken",
    redirectHost: "127.0.0.1",
    scopes: ["profile", "companies"],
    companies: [{ id: COMPANY.id, name: COMPANY.name, organizationNumber: COMPANY.organizationNumber, databaseNumber: COMPANY.databaseNumber }],
  };

  it("is in Swedish before the sign-in, and in the person's language once a person whose language is English has signed in on it (login.md, section 6)", async () => {
    const { client } = signedOutBrowser({ getAuthorizationRequest: () => Promise.resolve(REQUEST) });
    await renderApp(client, "/oauth/authorize?request=nfq_MadeUpRequestIdOfTheLanguageTest_0000000001");
    await expect.element(heading(t("consent.sign-in-title"))).toBeVisible();
    expect(document.documentElement.lang).toBe("sv");
    await signInHere();
    await expect.element(heading(english("consent.title"))).toBeVisible();
    await expect.element(page.getByText(REQUEST.clientName, { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: english("consent.approve") })).toBeVisible();
    await expect.poll(() => document.documentElement.lang).toBe("en");
    expect(swedishTexts()).toEqual([]);
    await page.getByRole("button", { name: english("session.logout") }).click();
    await expect.element(heading(t("consent.sign-in-title"))).toBeVisible();
    await expect.poll(() => document.documentElement.lang).toBe("sv");
  });
});

describe("the invitation page", () => {
  const INVITATION: Invitation = { name: "Nora Vik", email: "nora.vik@example.org", expiresAt: "2026-12-30T10:00:00.000Z", companyName: COMPANY.name, inviterName: "Elsa Lind" };

  /** Joins with an identity on the page, whose acceptance the server refuses in `written`. */
  async function refusedInEnglish(written: string, readable: boolean): Promise<void> {
    let signedIn = false;
    const { client } = signedOutBrowser({
      getSession: () => (signedIn && readable ? Promise.resolve(ENGLISH) : Promise.reject(signedIn ? refusal(500, "internal-error", "Made-up detail.") : SIGNED_OUT())),
      loginWithPassword: () => {
        signedIn = true;
        return Promise.resolve({ outcome: "signed-in" as const });
      },
      getInvitation: () => Promise.resolve(INVITATION),
      acceptInvitation: () => Promise.reject(refusal(422, "already-member", written)),
    });
    await renderApp(client, "/invitations/nfi_MadeUpInvitationTokenOfTheLanguageTest_1");
    await page.getByRole("radio", { name: t("invitation.existing-identity") }).click();
    await signInHere();
  }

  it("shows in Swedish, its own language, the refusal that the server wrote in English for the person who signed in on it", async () => {
    await refusedInEnglish(en["problem.already-member"], true);
    await expect.element(page.getByText(sv["problem.already-member"])).toBeVisible();
    expect(page.getByText(en["problem.already-member"]).elements()).toEqual([]);
    expect(document.documentElement.lang).toBe("sv");
  });

  it("shows the refusal too when the page cannot read whose session its sign-in made", async () => {
    await refusedInEnglish(sv["problem.already-member"], false);
    await expect.element(page.getByText(sv["problem.already-member"])).toBeVisible();
    expect(document.documentElement.lang).toBe("sv");
  });
});
