// SPDX-License-Identifier: AGPL-3.0-only

// The person's logout and change of the language, kept above the routes
// (person-actions.tsx): a change of the person drops both, so a call of the
// last person's that ends after it shows nothing to the next; and of two
// choices of the language while the first runs, the later wins, whether the
// first succeeds or fails. The people and the companies are made up.

import type { Profile, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ANOTHER_IN_COMPANY, MY_APPEARANCE, SESSION, SESSION_IN_COMPANY, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { ClientContext } from "../api/client.ts";
import { usePersonActions } from "./person-actions.tsx";
import { SessionProvider } from "./session.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);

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
