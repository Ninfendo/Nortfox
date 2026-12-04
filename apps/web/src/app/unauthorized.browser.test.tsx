// SPDX-License-Identifier: AGPL-3.0-only

// A 401 during use shows the login page (issue #13, I29; plan D32): any call
// of the page that gets one has met a session that ended, so the page signs
// out, drops the cache, and shows the login page. Nothing is remembered.

import { sv, translator } from "@nortfox/i18n";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { NO_METHODS, SESSION_IN_COMPANY, SIGNED_OUT, fakeClient } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { caches, renderSession, shownStatus } from "../../test/session-probe.tsx";
import { call } from "../api/call.ts";
import { useSession } from "./session.tsx";

const { t } = translator("sv", sv);

afterEach(() => {
  vi.restoreAllMocks();
});

/** A call of the page that meets a session that ended. */
const callAfterTheEnd = () => call(() => Promise.reject(SIGNED_OUT())).catch(() => undefined);

describe("a 401 during use", () => {
  it("shows the login page (I29)", async () => {
    let signedIn = true;
    const client = fakeClient({
      getSession: () => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
    });
    const app = await renderApp(client, "/");
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    signedIn = false;
    await callAfterTheEnd();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("drops the cache of the person and the company", async () => {
    await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }));
    await expect.poll(shownStatus).toBe("signed-in");
    // The cache of the signed-in person and company: the last one the probe saw.
    const first = caches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBe(1);
    await callAfterTheEnd();
    await expect.poll(shownStatus).toBe("signed-out");
    expect(first?.getQueryCache().getAll()).toEqual([]);
  });

  it("is heard only while the session's tree is on the page", async () => {
    const shown = await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }));
    await expect.poll(shownStatus).toBe("signed-in");
    await shown.unmount();
    await callAfterTheEnd();
    expect(shownStatus()).toBeUndefined();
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
