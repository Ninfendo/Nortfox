// SPDX-License-Identifier: AGPL-3.0-only

// The person's logout and change of the language, kept above the routes
// (person-actions.tsx): a change of the person drops both, so a call of the
// last person's that ends after it shows nothing to the next; and of two
// choices of the language while the first runs, the later wins, whether the
// first succeeds or fails. A call that ends once the tab shows the company
// picker's page, or the session-failed look, shows there or in the frame
// that follows; and while "Försök igen" runs, its look stays, busy, with the
// focus of its button (rules.md, section 5), and so it does when that try
// fails because the browser went offline. The logout of a session that the
// tab has not read ends too. The people and the companies are made up.

import type { Operations, Profile, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import {
  ANOTHER_IN_COMPANY,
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
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { held } from "../../test/held.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { ClientContext } from "../api/client.ts";
import { reloading } from "./chunk-reload.tsx";
import { PersonActionsProvider, usePersonActions } from "./person-actions.tsx";
import { SessionProvider } from "./session.tsx";
import { TAB_CHANNEL } from "./tabs.ts";
import { englishFile } from "./texts.tsx";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** A name that starts with `text`, as Språk's does, which shows the language on its right. */
const starting = (text: string) => new RegExp(`^${text}`, "u");

/** updateMe's answer: the person with the language given. */
function profileIn(language: "sv" | "en"): Profile {
  return { user: { ...SESSION.user, language }, twoStep: "new_device_90_days", oidcLinks: [] } as unknown as Profile;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

describe("Språk while the English file loads", () => {
  // Before any test loads the English file, which the page keeps once it has come.
  it("reloads nothing when the file fails once the person has logged out: the login page keeps what was typed", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const file = deferred<{ readonly en: typeof en }>();
    const loads = vi.fn(() => file.promise);
    const load = englishFile.load;
    englishFile.load = loads;
    onTestFinished(() => {
      englishFile.load = load;
    });
    const { language, out } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    language.answer().resolve(profileIn("en"));
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await chooseLogout();
    out.answer().resolve(undefined);
    const identifier = page.getByLabelText(t("login.identifier"));
    await identifier.fill("elin@example.com");
    // The file fails, as after an upgrade: Vite tells the page, and the import gives nothing.
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    const nothing: unknown = undefined;
    file.resolve(nothing as { readonly en: typeof en });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reload).not.toHaveBeenCalled();
    expect(loads).toHaveBeenCalledTimes(1);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await identifier.click();
    await expect.element(identifier).toHaveValue("elin@example.com");
  });

  it("keeps the Swedish texts and confirms nothing until the file has come, so the page changes in one update", async () => {
    const file = deferred<{ readonly en: typeof en }>();
    const loads = vi.fn(() => file.promise);
    const load = englishFile.load;
    englishFile.load = loads;
    const { language } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    language.answer().resolve(profileIn("en"));
    await expect.poll(() => loads.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(page.getByRole("status").elements().map((status) => status.textContent).join("")).toBe("");
    expect(document.documentElement.lang).toBe("sv");
    file.resolve({ en });
    await expect.element(page.getByRole("heading", { level: 1, name: en["start.title"] })).toBeVisible();
    await expect.element(page.getByRole("status").filter({ hasText: en["user-menu.language-is-en"] })).toBeVisible();
    expect(document.documentElement.lang).toBe("en");
    englishFile.load = load;
  });
});

describe("the person's actions", () => {
  it("drop a failed logout and a failed change of the language that end after another person has signed in, in another tab", async () => {
    await page.viewport(1280, 800);
    let session: Session = SESSION_IN_COMPANY;
    const language = deferred<Profile>();
    const out = deferred<undefined>();
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(session),
        getMe: () => Promise.resolve(meIn(session, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        updateMe: () => language.promise,
        logout: () => out.promise,
      }),
      "/",
    );
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    await openUserMenu();
    await page.getByRole("menuitem", { name: t("session.logout") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    // Another tab signs in as another person, in the same company.
    session = ANOTHER_IN_COMPANY;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    language.reject(refusal(500, "internal-error", t("problem.internal-error")));
    out.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(page.getByRole("alert").elements()).toEqual([]);
    // Nothing of the last person's runs for this one: the logout is free, and the menu shows the session's language.
    await openUserMenu(ANOTHER_IN_COMPANY.user.name);
    await expect.element(page.getByRole("menuitem", { name: t("session.logout") })).not.toHaveAttribute("aria-disabled", "true");
    await expect.element(page.getByRole("menuitem", { name: `${t("user-menu.language")} ${t("language.sv")}` })).toBeVisible();
    other.close();
  });

  it("take nothing of a change of the language that succeeds after another person has signed in, in another tab", async () => {
    const { language, news } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    news(() => Promise.resolve(ANOTHER_IN_COMPANY));
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    language.answer().resolve(profileIn("en"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    expect(document.body.textContent).not.toContain(SESSION.user.name);
    expect(document.documentElement.lang).toBe("sv");
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    expect(page.getByRole("status").elements().map((status) => status.textContent).join("")).toBe("");
  });

  it("end the browser's session when a logout succeeds after another person has signed in, since its answer cleared the cookie that the tabs share", async () => {
    const { app, out, news } = await appWith(SESSION_IN_COMPANY);
    await chooseLogout();
    news(() => Promise.resolve(ANOTHER_IN_COMPANY));
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    out.answer().resolve(undefined);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("end the session on the page when a logout finds that it has ended, also once the tab has read it while the logout ran", async () => {
    const { out, reads } = await appWith(SESSION_IN_COMPANY);
    await chooseLogout();
    const before = reads();
    window.dispatchEvent(new Event("focus"));
    await expect.poll(reads).toBe(before + 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    out.answer().reject(SIGNED_OUT());
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  });

  it.each(["succeeds", "fails"] as const)("send a later choice of the other language when the first change %s, so the later choice wins", async (how) => {
    await page.viewport(1280, 800);
    const first = deferred<Profile>();
    const calls: ("sv" | "en" | undefined)[] = [];
    let saved: "sv" | "en" = "sv";
    const updateMe = vi.fn((input: { readonly language?: "sv" | "en" }) => {
      calls.push(input.language);
      if (calls.length === 1) {
        return first.promise;
      }
      saved = input.language ?? saved;
      return Promise.resolve(profileIn(saved));
    });
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve({ ...SESSION_IN_COMPANY, user: { ...SESSION.user, language: saved } }),
        getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        updateMe,
      }),
      "/",
    );
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await page.getByRole("menuitemradio", { name: t("language.sv") }).click();
    await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    if (how === "succeeds") {
      saved = "en";
      first.resolve(profileIn("en"));
    } else {
      first.reject(refusal(500, "internal-error", t("problem.internal-error")));
    }
    await expect.poll(() => calls).toEqual(["en", "sv"]);
    await expect.element(page.getByRole("status").filter({ hasText: t("user-menu.language-is-sv") })).toBeVisible();
    expect(document.documentElement.lang).toBe("sv");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("drop a later choice when the person chooses the running change's language again, so that language, the later choice, is sent once", async () => {
    await page.viewport(1280, 800);
    const first = deferred<Profile>();
    const calls: ("sv" | "en" | undefined)[] = [];
    let saved: "sv" | "en" = "sv";
    const updateMe = vi.fn((input: { readonly language?: "sv" | "en" }) => {
      calls.push(input.language);
      return first.promise;
    });
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve({ ...SESSION_IN_COMPANY, user: { ...SESSION.user, language: saved } }),
        getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        updateMe,
      }),
      "/",
    );
    for (const chosen of ["en", "sv", "en"] as const) {
      await openUserMenu();
      await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
      await page.getByRole("menuitemradio", { name: chosen === "en" ? t("language.en") : t("language.sv") }).click();
      await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
    }
    // The menu shows Engelska, the running change's language, chosen last.
    await openUserMenu();
    await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
    await expect.element(page.getByRole("menuitemradio", { name: t("language.en") })).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{Escape}");
    saved = "en";
    first.resolve(profileIn("en"));
    await expect.poll(() => document.documentElement.lang).toBe("en");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls).toEqual(["en"]);
  });
});

/** Shows the message of an error that its children throw while they render. */
class Caught extends Component<{ readonly children: ReactNode }, { readonly error?: string }> {
  override state: { readonly error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : "" };
  }
  override render() {
    return this.state.error === undefined ? this.props.children : <output data-error={this.state.error} />;
  }
}

const FAILED = () => refusal(500, "internal-error", t("problem.internal-error"));

/** The app of a session that the test changes, whose Språk and logout the test answers. */
async function appWith(first: Session) {
  await page.viewport(1280, 800);
  let session: () => Promise<Session> = () => Promise.resolve(first);
  const language = held<Profile>();
  const out = held<undefined>();
  let reads = 0;
  const app = await renderApp(
    fakeClient({
      getSession: () => {
        reads += 1;
        return session();
      },
      getMe: () => session().then((now) => meIn(now, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      updateMe: (_input, options) => language.call(options),
      logout: (options) => out.call(options),
    }),
    "/",
  );
  return {
    app,
    language,
    out,
    /** How many times the tab has read the session. */
    reads: () => reads,
    /** Another tab changed the session: this one hears of it, and reads it. */
    news: (next: () => Promise<Session>) => {
      session = next;
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
      other.close();
    },
    /** What the next read of the session gives. */
    next: (now: () => Promise<Session>) => {
      session = now;
    },
  };
}

/** Chooses Engelska in the user menu. */
async function chooseEnglish(): Promise<void> {
  await openUserMenu();
  await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
  await page.getByRole("menuitemradio", { name: t("language.en") }).click();
  await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
}

/** Chooses "Logga ut från NortFox" in the user menu. */
async function chooseLogout(): Promise<void> {
  await openUserMenu();
  await page.getByRole("menuitem", { name: t("session.logout") }).click();
  await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
}

/** Goes to the company picker's page from the switcher's foot. */
async function goToPicker(): Promise<void> {
  await page.getByRole("button", { name: starting(COMPANY.name) }).click();
  await page.getByRole("link", { name: t("companies.all") }).click();
  await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
}

const failedLogout = () => page.getByRole("alert").filter({ hasText: t("session.logout-failed") });
const failedLanguage = () => page.getByRole("alert").filter({ hasText: t("user-menu.language-failed") });
const retryIn = (look: ReturnType<typeof failedLogout>) => look.getByRole("button", { name: t("outside.retry") });

describe("the person's actions outside the frame", () => {
  it("show a failed Språk and a failed logout on the company picker's page, where the tab went while they ran, with Försök igen of each on its first key: the move reads no session", async () => {
    const { language, out, reads } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    await chooseLogout();
    const before = reads();
    await goToPicker();
    // The picker's logout is the one that runs, so it is busy, and sends no second key.
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toHaveAttribute("aria-busy", "true");
    language.answer().reject(FAILED());
    out.answer().reject(FAILED());
    await expect.element(failedLanguage()).toBeVisible();
    await expect.element(failedLogout()).toBeVisible();
    await retryIn(failedLogout()).click();
    await expect.poll(() => out.keys.length).toBe(2);
    expect(out.keys[1]).toBe(out.keys[0]);
    await retryIn(failedLanguage()).click();
    await expect.poll(() => language.keys.length).toBe(2);
    expect(language.keys[1]).toBe(language.keys[0]);
    expect(reads()).toBe(before);
    language.answer().resolve(profileIn("sv"));
    await expect.element(failedLanguage()).not.toBeInTheDocument();
    out.answer().resolve(undefined);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  });

  it.each(["the tab has read the session again", "the session has taken a change of the language"] as const)("send a failed logout of the company picker's page again on a new key once %s", async (how) => {
    const { language, out, reads } = await appWith(SESSION_IN_COMPANY);
    if (how === "the session has taken a change of the language") {
      await chooseEnglish();
    }
    await chooseLogout();
    await goToPicker();
    out.answer().reject(FAILED());
    await expect.element(failedLogout()).toBeVisible();
    const before = reads();
    if (how === "the tab has read the session again") {
      window.dispatchEvent(new Event("focus"));
      await expect.poll(reads).toBe(before + 1);
      await new Promise((resolve) => setTimeout(resolve, 200));
    } else {
      language.answer().resolve(profileIn("sv"));
      await expect.element(page.getByRole("status").filter({ hasText: t("user-menu.language-is-sv") })).toBeVisible();
      expect(reads()).toBe(before);
    }
    await retryIn(failedLogout()).click();
    await expect.poll(() => out.keys.length).toBe(2);
    // The session may be a new one of the same person: the old key would leave it as it is (login.md, section 1).
    expect(out.keys[1]).toMatch(UUID);
    expect(out.keys[1]).not.toBe(out.keys[0]);
    out.answer().resolve(undefined);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  });

  it("confirm a change of the language on the company picker's page, when it ends there", async () => {
    const { language } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    await goToPicker();
    language.answer().resolve(profileIn("en"));
    await expect.element(page.getByRole("status").filter({ hasText: en["user-menu.language-is-en"] })).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: en["companies.title"] })).toBeVisible();
  });

  it("show a failed logout on the company picker's page when another tab's news took the company meanwhile", async () => {
    const { out, news } = await appWith(SESSION_IN_COMPANY);
    await chooseLogout();
    news(() => Promise.resolve(SESSION));
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    out.answer().reject(FAILED());
    await expect.element(failedLogout()).toBeVisible();
  });

  it("show what failed under the session-failed look in the frame that Försök igen brings, since a session that could not be read is no change of the person", async () => {
    const { language, out, news, next } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    await chooseLogout();
    news(() => Promise.reject(FAILED()));
    const look = page.getByRole("alert").filter({ hasText: t("app.session-failed") });
    await expect.element(look).toBeVisible();
    language.answer().reject(FAILED());
    out.answer().reject(FAILED());
    await new Promise((resolve) => setTimeout(resolve, 50));
    next(() => Promise.resolve(SESSION_IN_B));
    await retryIn(look).click();
    await expect.element(page.getByRole("button", { name: starting(COMPANY_B.name) })).toBeVisible();
    await expect.element(failedLanguage()).toBeVisible();
    await expect.element(failedLogout()).toBeVisible();
    expect(language.keys).toHaveLength(1);
    expect(out.keys).toHaveLength(1);
  });

  it("confirm a change of the language that ended under the session-failed look, once the session is read again", async () => {
    const { language, news, next } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    news(() => Promise.reject(FAILED()));
    const look = page.getByRole("alert").filter({ hasText: t("app.session-failed") });
    await expect.element(look).toBeVisible();
    language.answer().resolve(profileIn("en"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    next(() => Promise.resolve({ ...SESSION_IN_COMPANY, user: { ...SESSION.user, language: "en" } }));
    await retryIn(look).click();
    await expect.element(page.getByRole("status").filter({ hasText: en["user-menu.language-is-en"] })).toBeVisible();
  });
});

describe("the logout of a session that the tab has not read", () => {
  // The invitation page's own sign-in makes one: the tab has read nobody signed in, so no change of the person ends the logout.
  it.each([
    ["succeeds", () => Promise.resolve()],
    ["finds that the session has ended, a 401", () => Promise.reject(SIGNED_OUT())],
  ] as const)("is over once it %s: neither busy nor failed any longer", async (_how, second) => {
    const logout = vi.fn<Operations["logout"]>().mockRejectedValueOnce(FAILED()).mockImplementationOnce(second);
    function Out() {
      const { logout: out } = usePersonActions();
      return (
        <button type="button" data-logout={out.busy ? "busy" : out.failure === undefined ? "ready" : "failed"} onClick={() => void out.run()}>
          {t("session.logout")}
        </button>
      );
    }
    await render(
      <ClientContext value={fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), logout })}>
        <SessionProvider>
          <PersonActionsProvider>
            <Out />
          </PersonActionsProvider>
        </SessionProvider>
      </ClientContext>,
    );
    const button = page.getByRole("button");
    await expect.element(button).toHaveAttribute("data-logout", "ready");
    await button.click();
    await expect.element(button).toHaveAttribute("data-logout", "failed");
    await button.click();
    await expect.poll(() => logout.mock.calls.length).toBe(2);
    await expect.element(button).toHaveAttribute("data-logout", "ready");
  });

  it("shows no failure when somebody has signed in on the page since it started, and the page could read neither whose session that one is nor whose the logout's was: it may be another person's (#238)", async () => {
    const logout = held<undefined>();
    function Actions() {
      const { logout: out, signedInHere } = usePersonActions();
      return (
        <>
          <button type="button" onClick={() => void signedInHere(() => Promise.reject(FAILED()))}>
            {t("login.submit")}
          </button>
          <button type="button" data-logout={out.busy ? "busy" : out.failure === undefined ? "ready" : "failed"} onClick={() => void out.run()}>
            {t("session.logout")}
          </button>
        </>
      );
    }
    await render(
      <ClientContext value={fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), logout: logout.call })}>
        <SessionProvider>
          <PersonActionsProvider>
            <Actions />
          </PersonActionsProvider>
        </SessionProvider>
      </ClientContext>,
    );
    const signIn = page.getByRole("button", { name: t("login.submit") });
    const out = page.getByRole("button", { name: t("session.logout") });
    await signIn.click();
    await out.click();
    await expect.poll(() => logout.keys.length).toBe(1);
    await signIn.click();
    await expect.element(out).toHaveAttribute("data-logout", "busy");
    logout.answer().reject(FAILED());
    await expect.element(out).toHaveAttribute("data-logout", "ready");
    // A logout of the session that lives still shows its failure.
    await out.click();
    await expect.poll(() => logout.keys.length).toBe(2);
    logout.answer().reject(FAILED());
    await expect.element(out).toHaveAttribute("data-logout", "failed");
  });
});

describe("Försök igen of the person's actions", () => {
  it.each(["the logout", "Språk"] as const)("keeps the look of %s while it runs, busy with its label and its focus, and after it fails again", async (which) => {
    const { language, out } = await appWith(SESSION_IN_COMPANY);
    const action = which === "the logout" ? out : language;
    await (which === "the logout" ? chooseLogout() : chooseEnglish());
    action.answer().reject(FAILED());
    const look = which === "the logout" ? failedLogout() : failedLanguage();
    const retry = retryIn(look);
    await expect.element(retry).toBeVisible();
    expect(retry.element().getAttribute("aria-busy")).toBeNull();
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await expect.element(retry).toHaveTextContent(t("outside.retry"));
    await expect.element(retry).toHaveFocus();
    expect(action.keys).toHaveLength(2);
    expect(action.keys[1]).toBe(action.keys[0]);
    action.answer().reject(FAILED());
    await expect.poll(() => retry.element().getAttribute("aria-busy")).toBeNull();
    await expect.element(look).toBeVisible();
    await expect.element(retry).toHaveFocus();
  });

  it.each(["the logout", "Språk"] as const)("goes along to another company while %s runs, and shows there when it fails again; what had ended before the move stays behind", async (which) => {
    const { language, out, news } = await appWith(SESSION_IN_COMPANY);
    await chooseEnglish();
    language.answer().reject(FAILED());
    await expect.element(failedLanguage()).toBeVisible();
    await chooseLogout();
    out.answer().reject(FAILED());
    await expect.element(failedLogout()).toBeVisible();
    const [action, look, other] = which === "the logout" ? [out, failedLogout(), failedLanguage()] : [language, failedLanguage(), failedLogout()];
    await retryIn(look).click();
    await expect.poll(() => action.keys.length).toBe(2);
    news(() => Promise.resolve(SESSION_IN_B));
    await expect.element(page.getByRole("button", { name: starting(COMPANY_B.name) })).toBeVisible();
    await expect.element(retryIn(look)).toHaveAttribute("aria-busy", "true");
    expect(other.elements()).toEqual([]);
    action.answer().reject(FAILED());
    await expect.poll(() => retryIn(look).element().getAttribute("aria-busy")).toBeNull();
    // Språk's key goes along too. The logout's does not: the tab has read the session again, which may be a new one that the old key would not end (login.md, section 1).
    await retryIn(look).click();
    await expect.poll(() => action.keys.length).toBe(3);
    expect(action.keys[1]).toBe(action.keys[0]);
    expect(action.keys[2]).toMatch(UUID);
    expect(action.keys[2] === action.keys[1]).toBe(which === "Språk");
  });

  it.each(["the logout", "Språk"] as const)("keeps the look of %s and its focus when it fails because the browser went offline, and its key once the browser is online", async (which) => {
    const { language, out } = await appWith(SESSION_IN_COMPANY);
    const action = which === "the logout" ? out : language;
    await (which === "the logout" ? chooseLogout() : chooseEnglish());
    action.answer().reject(FAILED());
    const look = which === "the logout" ? failedLogout() : failedLanguage();
    const retry = retryIn(look);
    await expect.element(retry).toBeVisible();
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => action.keys.length).toBe(2);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    action.answer().reject(new TypeError("Failed to fetch"));
    await expect.poll(() => retry.elements()[0]?.getAttribute("aria-busy")).toBeNull();
    await expect.element(look).toBeVisible();
    await expect.element(retry).toHaveFocus();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    await expect.element(retry).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => action.keys.length).toBe(3);
    expect(new Set(action.keys).size).toBe(1);
  });
});

describe("usePersonActions", () => {
  it("needs a PersonActionsProvider, which keeps them above the routes", async () => {
    function Lost() {
      usePersonActions();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) });
    const shown = await render(
      <ClientContext value={client}>
        <SessionProvider>
          <Caught>
            <Lost />
          </Caught>
        </SessionProvider>
      </ClientContext>,
    );
    expect(shown.container.querySelector("output[data-error]")?.getAttribute("data-error")).toBe("usePersonActions needs a PersonActionsProvider.");
  });
});
