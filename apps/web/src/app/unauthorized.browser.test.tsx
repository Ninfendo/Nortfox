// SPDX-License-Identifier: AGPL-3.0-only

// A 401 during use shows the login page (issue #13, I29; plan D32): any call
// of the page that gets one has met a session that ended, so the page signs
// out, drops the cache, and shows the login page. Nothing is remembered.

import { sv, translator } from "@nortfox/i18n";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { MY_APPEARANCE, NO_LINKS, NO_METHODS, SESSION_IN_COMPANY, SIGNED_OUT, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { call } from "../api/call.ts";
import { useSession } from "./session.tsx";

const { t } = translator("sv", sv);

/** How many 401s the listeners that the session gave onSignedOut have heard. */
const heard = vi.hoisted(() => ({ count: 0 }));

// Each listener that the session gives onSignedOut is counted when it hears
// a 401, so a test sees whether the session still listens: once its tree is
// gone, the page no longer shows what a listener does.
vi.mock(import("../api/call.ts"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    onSignedOut: (listener: () => void) =>
      actual.onSignedOut(() => {
        heard.count += 1;
        listener();
      }),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A call of the page that meets a session that ended. */
const callAfterTheEnd = () => call(() => Promise.reject(SIGNED_OUT())).catch(() => undefined);

describe("a 401 during use", () => {
  it("shows the login page (I29)", async () => {
    let signedIn = true;
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    const client = fakeClient({
      getSession: () => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      getMe,
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    });
    const app = await renderApp(client, "/");
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    // The frame has read the permissions, and shows no failure before the 401.
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.getByRole("alert").elements()).toEqual([]);
    signedIn = false;
    await callAfterTheEnd();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("drops the cache of the person and the company", async () => {
    await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }));
    await expect.poll(shownStatus).toBe("signed-in");
    // The cache of the signed-in person and company: the last one the probe saw.
    const first = seenCaches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBe(1);
    await callAfterTheEnd();
    await expect.poll(shownStatus).toBe("signed-out");
    expect(first?.getQueryCache().getAll()).toEqual([]);
  });

  it("is heard only while the session's tree is on the page", async () => {
    const shown = await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }));
    await expect.poll(shownStatus).toBe("signed-in");
    heard.count = 0;
    await callAfterTheEnd();
    expect(heard.count).toBe(1);
    await shown.unmount();
    await callAfterTheEnd();
    expect(heard.count).toBe(1);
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

describe("useSession", () => {
  it("needs a SessionProvider", async () => {
    function Lost() {
      useSession();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const shown = await render(
      <Caught>
        <Lost />
      </Caught>,
    );
    expect(shown.container.querySelector("output")?.getAttribute("data-error")).toBe("useSession needs a SessionProvider.");
  });
});
