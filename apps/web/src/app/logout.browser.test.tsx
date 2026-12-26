// SPDX-License-Identifier: AGPL-3.0-only

// "Logga ut från NortFox" (issue #13, I28; plan 2.8): logout with a key,
// from the user menu's entry in the frame and from the company picker's
// button, then the page drops the cache and shows the login page. "Försök igen"
// sends the same key. A 401 means the session had ended already, as when
// the answer of a logout that the server took was lost: the login page
// shows, and the browser's other tabs hear of the logout, once (D41). The
// old cookie's refusal on the next call is the server's, which the browser
// suite checks through Caddy (e2e/login.spec.ts).

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { MY_APPEARANCE, NO_LINKS, NO_METHODS, SESSION_IN_COMPANY, SIGNED_OUT, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { isNews } from "../../test/tab-news.ts";
import { chooseInUserMenu } from "../../test/user-menu.ts";
import { LogoutButton } from "./logout.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The news that another tab of the browser hears from this one, until the test ends. */
function anotherTab(): readonly unknown[] {
  const heard: unknown[] = [];
  const channel = new BroadcastChannel(TAB_CHANNEL);
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (isNews(event.data)) {
      heard.push(event.data);
    }
  });
  onTestFinished(() => {
    channel.close();
  });
  return heard;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the logout", () => {
  it("logs out with a key, and shows the login page (I28)", async () => {
    let signedIn = true;
    const logout = vi.fn<(options: { readonly idempotencyKey: string }) => Promise<void>>(() => {
      signedIn = false;
      return Promise.resolve();
    });
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    const client = fakeClient({
      getSession: () => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      getMe,
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      logout,
    });
    const app = await renderApp(client, "/");
    // The frame has read the permissions, and shows no failure while the logout is tested.
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.getByRole("alert").elements()).toEqual([]);
    await chooseInUserMenu(t("session.logout"));
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(logout).toHaveBeenCalledTimes(1);
    expect(logout.mock.calls[0]?.[0]).toMatchObject({ idempotencyKey: expect.stringMatching(UUID) as string });
  });

  it("drops the cache of the person and the company, and keeps nothing of it (D19)", async () => {
    await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), logout: () => Promise.resolve() }), <LogoutButton />);
    await expect.poll(shownStatus).toBe("signed-in");
    // The cache of the signed-in person and company: the last one the probe saw.
    const first = seenCaches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBe(1);
    await page.getByRole("button", { name: t("session.logout") }).click();
    await expect.poll(shownStatus).toBe("signed-out");
    expect(first?.getQueryCache().getAll()).toEqual([]);
    expect(seenCaches.at(-1)).not.toBe(first);
    expect(seenCaches.at(-1)?.getQueryCache().getAll()).toEqual([]);
  });

  it("shows what did not happen when the server failed, and Försök igen sends the same key", async () => {
    const keys: string[] = [];
    const logout = vi.fn(({ idempotencyKey }: { readonly idempotencyKey: string }) => {
      keys.push(idempotencyKey);
      return keys.length === 1 ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve();
    });
    await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), logout }), <LogoutButton />);
    await page.getByRole("button", { name: t("session.logout") }).click();
    await expect.element(page.getByRole("alert").getByText(t("session.logout-failed"))).toBeVisible();
    expect(shownStatus()).toBe("signed-in");
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(shownStatus).toBe("signed-out");
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("shows the login page when the session had ended already, with no failure, and tells the other tabs once", async () => {
    await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), logout: () => Promise.reject(SIGNED_OUT()) }), <LogoutButton />);
    const heard = anotherTab();
    await page.getByRole("button", { name: t("session.logout") }).click();
    await expect.poll(shownStatus).toBe("signed-out");
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.poll(() => heard).toEqual([{ news: "signed-out" }]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(heard).toHaveLength(1);
  });

  it("tells the other tabs once when the answer of a logout that the server took was lost, and Försök igen gets the 401 of the old cookie (T1, D41)", async () => {
    let signedIn = true;
    const logout = vi.fn(() => {
      if (!signedIn) {
        return Promise.reject(SIGNED_OUT());
      }
      signedIn = false;
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    const app = await renderApp(
      fakeClient({
        getSession: () => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())),
        getLoginMethods: () => Promise.resolve(NO_METHODS),
        getOperatorLinks: () => Promise.resolve(NO_LINKS),
        getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        logout,
      }),
      "/",
    );
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    const heard = anotherTab();
    await chooseInUserMenu(t("session.logout"));
    const look = page.getByRole("alert").filter({ hasText: t("session.logout-failed") });
    await expect.element(look).toBeVisible();
    expect(heard).toEqual([]);
    await look.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(logout).toHaveBeenCalledTimes(2);
    await expect.poll(() => heard).toEqual([{ news: "signed-out" }]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(heard).toHaveLength(1);
  });
});
