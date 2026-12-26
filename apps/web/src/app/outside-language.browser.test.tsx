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
// the person has filled in. A page that opens for a person whose language is
// English shows no text before that file has come. The first tests hold the
// file, before any test loads it. The people, the company and the client are
// made up.

import type { AuthorizationRequest, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, NO_METHODS, SESSION, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { swedishTexts } from "../../test/swedish-texts.ts";
import { SKELETON_AFTER_MS } from "./loading.tsx";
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

describe("a page that stays, opened by a person whose language is English", () => {
  // Before any test loads the English file, which the page keeps once it has come: here it never comes. The page's own file has come, and what it reads, so the English file is all that it waits for.
  it.each([
    ["/login/recovery", () => import("../login/recovery-page.tsx")],
    ["/login/forgot", () => import("../login/forgot-page.tsx")],
    ["/password-reset/nfp_MadeUpTokenOfTheLanguageTest_00000000000001", () => import("../password-reset/reset-page.tsx")],
    ["/invitations/nfi_MadeUpTokenOfTheLanguageTest_00000000000001", () => import("../invitations/invitation-page.tsx")],
  ] as const)("shows no text before the English file has come, but the page that loads: %s", async (address, pageFile) => {
    await pageFile();
    const loads = vi.fn((): ReturnType<typeof load> => new Promise(() => undefined));
    englishFile.load = loads;
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(ENGLISH),
        getInvitation: () => Promise.resolve({ name: "Nora Vik", email: "nora.vik@example.org", expiresAt: "2026-12-30T10:00:00.000Z", companyName: COMPANY.name, inviterName: "Elsa Lind" }),
      }),
      address,
    );
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await expect.poll(() => document.querySelector("[data-slot=page-loading][aria-busy=true] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    expect(page.getByRole("heading").elements()).toEqual([]);
    expect(swedishTexts()).toEqual([]);
  });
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
  ] as const)("changes the language of its message with its own, when %s, and back once that person has logged out, and leaves focus where the person has put it", async (_why, failure, inSwedish, inEnglish) => {
    const { client, elsewhere } = signedOutBrowser({ useRecoveryCode: () => Promise.reject(failure) });
    await renderApp(client, "/login/recovery");
    await page.getByLabelText(t("recovery.email")).fill("elin@example.com");
    await page.getByLabelText(t("recovery.code")).fill("A2C4-E6G7-I3K5-M2O4-Q6S7-U3W5-Y2");
    await page.getByLabelText(t("recovery.new-mobile")).fill("070-174 06 07");
    await page.getByRole("button", { name: t("recovery.continue") }).click();
    await expect.element(page.getByText(inSwedish)).toBeVisible();
    const email = page.getByLabelText(t("recovery.email")).element() as HTMLElement;
    email.focus();
    elsewhere(ENGLISH);
    await expect.element(page.getByText(inEnglish)).toBeVisible();
    expect(swedishTexts()).toEqual([]);
    expect(document.activeElement).toBe(email);
    elsewhere(undefined);
    await expect.element(page.getByText(inSwedish)).toBeVisible();
    await expect.element(heading(t("recovery.title"))).toBeVisible();
    expect(document.activeElement).toBe(email);
    await expect.poll(() => document.documentElement.lang).toBe("sv");
  });
});

describe("the consent page", () => {
  const REQUEST: AuthorizationRequest = {
    kind: "mcp",
    clientName: "Testklienten Kassaboken",
    redirectHost: "127.0.0.1",
    scopes: ["profile", "companies"],
    serviceAccount: false,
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
