// SPDX-License-Identifier: AGPL-3.0-only

// The screens' texts in the session's language (plan 2.1; D6, D8, D45 and
// D46; I26's screen half). Before the sign-in and on the login page they
// are Swedish, with <html lang="sv">; once the person has signed in, they
// are the person's, with lang following and the direction ltr; after a
// logout, Swedish again. A read of the session that fails is no logout: its
// look keeps the person's language. English comes in a file of its own, loaded once
// through loadChunk: while it loads, the page shows nothing, so no page
// shows two languages, and a file that fails reloads the page once. While
// the browser is offline, the page says "Kräver anslutning", in the language
// it had, and the file is loaded again once the browser is online. The
// people and companies are made up.

import type { Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, MY_APPEARANCE, NO_LINKS, NO_METHODS, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { chooseInUserMenu } from "../../test/user-menu.ts";
import { forgetReload, pageLoad, reloading } from "./chunk-reload.tsx";
import { SKELETON_AFTER_MS } from "./loading.tsx";
import { TAB_CHANNEL } from "./tabs.ts";
import { englishFile } from "./texts.tsx";

const { t } = translator("sv", sv);
const english = translator("en", en);

/** A session of a person whose language is English. */
const inEnglish = (session: Session): Session => ({ ...session, user: { ...session.user, language: "en" } });

const load = englishFile.load;

afterEach(async () => {
  vi.restoreAllMocks();
  forgetReload();
  window.dispatchEvent(new Event("online"));
  englishFile.load = load;
  document.documentElement.lang = "sv";
  await page.viewport(1280, 800);
});

describe("the screens' texts", () => {
  it("are Swedish before the sign-in, on the login page, with lang sv and the direction ltr (D8)", async () => {
    await renderApp(fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) }), "/login");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(document.documentElement.lang).toBe("sv");
    expect(document.documentElement.dir).toBe("ltr");
  });

  // Before any test loads the English file, which the page keeps once it has come.
  it("reload the page once when the English file fails after an upgrade (D46)", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    // A page load with no mark of a reload: the first failure reloads.
    pageLoad.startedAt = Date.now();
    pageLoad.failed = false;
    sessionStorage.clear();
    // Vite tells the page of a failed file with vite:preloadError, and its import then gives nothing.
    englishFile.load = () => {
      window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
      return Promise.resolve(undefined as unknown as { readonly en: typeof en });
    };
    await renderApp(fakeClient({ getSession: () => Promise.resolve(inEnglish(SESSION)) }), "/companies");
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    expect(document.body.textContent).not.toContain(t("companies.title"));
    sessionStorage.clear();
  });

  // Before any test loads the English file too: the second load never ends here.
  it("say Kräver anslutning while the English file waits for the connection, in the one language that the page has, and the file is loaded again once the browser is online", async () => {
    const loads = vi.fn((): ReturnType<typeof load> => {
      if (navigator.onLine) {
        return new Promise(() => undefined);
      }
      window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
      return Promise.resolve(undefined as unknown as { readonly en: typeof en });
    });
    englishFile.load = loads;
    const session = deferred<Session>();
    await renderApp(fakeClient({ getSession: () => session.promise }), "/companies");
    // The browser goes offline as the session answers, before the texts have come.
    goOffline();
    session.resolve(inEnglish(SESSION));
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    const area = () => document.querySelector("[data-slot=page-loading]");
    const place = page.getByText(t("outside.needs-connection"));
    await expect.element(place).toBeVisible();
    expect(area()?.contains(place.element())).toBe(true);
    expect(area()?.getAttribute("aria-busy")).toBe("false");
    expect(document.querySelector("[data-slot=loading]")).toBeNull();
    expect(document.documentElement.lang).toBe("sv");
    expect(document.body.textContent).not.toContain(english.t("outside.needs-connection"));
    goOnline();
    await expect.poll(() => loads.mock.calls.length).toBe(2);
    await expect.poll(() => document.querySelector("[data-slot=page-loading][aria-busy=true] [data-slot=loading]"), { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    expect(place.elements()).toEqual([]);
  });

  it("are the person's once signed in: English from its own file, with lang en, and nothing shown until it has come (D45)", async () => {
    const file = deferred<{ readonly en: typeof en }>();
    const loads = vi.fn(() => file.promise);
    englishFile.load = loads;
    const session = inEnglish(SESSION);
    await renderApp(
      fakeClient({ getSession: () => Promise.resolve(session), listCompanies: () => Promise.resolve(companiesPage([COMPANY])), listRecentCompanies: () => Promise.resolve({ companies: [] }) }),
      "/companies",
    );
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // While the English texts load, the page shows nothing: no Swedish text of the picker either.
    expect(document.body.textContent).not.toContain(t("companies.title"));
    expect(document.body.textContent).not.toContain(english.t("companies.title"));
    file.resolve({ en });
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("companies.title") })).toBeVisible();
    expect(document.body.textContent).not.toContain(t("companies.search"));
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("are Swedish again after a logout from an English session", async () => {
    let signedIn = true;
    const session = inEnglish(SESSION_IN_COMPANY);
    await page.viewport(1280, 800);
    await renderApp(
      fakeClient({
        getSession: () => (signedIn ? Promise.resolve(session) : Promise.reject(SIGNED_OUT())),
        getMe: () => Promise.resolve(meIn(session, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        getLoginMethods: () => Promise.resolve(NO_METHODS),
        getOperatorLinks: () => Promise.resolve(NO_LINKS),
        logout: () => {
          signedIn = false;
          return Promise.resolve();
        },
      }),
      "/",
    );
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    expect(document.documentElement.lang).toBe("en");
    await chooseInUserMenu(english.t("session.logout"), session.user.name);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(document.documentElement.lang).toBe("sv");
  });

  it("stay the person's under the session-failed look, with lang en, since a failed read is no logout", async () => {
    await page.viewport(1280, 800);
    const session = inEnglish(SESSION_IN_COMPANY);
    let fail = false;
    await renderApp(
      fakeClient({
        getSession: () => (fail ? Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.")) : Promise.resolve(session)),
        getMe: () => Promise.resolve(meIn(session, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      }),
      "/",
    );
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    fail = true;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    await expect.element(page.getByRole("alert").getByText(english.t("app.session-failed"))).toBeVisible();
    await expect.element(page.getByRole("button", { name: english.t("outside.retry") })).toBeVisible();
    expect(document.body.textContent).not.toContain(t("outside.skip"));
    expect(document.documentElement.lang).toBe("en");
    fail = false;
    await page.getByRole("button", { name: english.t("outside.retry") }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
    other.close();
  });
});
