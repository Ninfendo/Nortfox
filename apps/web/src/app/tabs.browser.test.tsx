// SPDX-License-Identifier: AGPL-3.0-only

// The browser's other tabs (issue #13, T1's cache half; plan 2.1 and D41).
// A tab tells the others of a sign-in, a company choice and a logout on a
// BroadcastChannel, and never hears its own news. A tab that hears one, or
// that gains focus or becomes visible, reads the session again before
// anything else; when the person or the company differs, it drops its
// cache, so nothing of the old company stays. The news holds no data, and
// anything else on the channel is no news. The browser suite shows two real
// tabs through Caddy (e2e/tabs.spec.ts).

import type { Session } from "@nortfox/client";
import { describe, expect, it, vi } from "vitest";
import { SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { useSession, type SessionApi } from "./session.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

/** Another tab of the same browser: its own end of the channel. */
function anotherTab() {
  const channel = new BroadcastChannel(TAB_CHANNEL);
  const heard: unknown[] = [];
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    heard.push(event.data);
  });
  return {
    heard,
    post: (data: unknown) => {
      channel.postMessage(data);
    },
    close: () => {
      channel.close();
    },
  };
}

let api: SessionApi | undefined;

/** Gives the test the session's API. */
function Grab() {
  api = useSession();
  return null;
}

/** The session's tree, whose getSession gives what `answer` gives, and each call of the client in order. */
async function renderTab(answer: () => Promise<Session>) {
  const calls: string[] = [];
  const getSession = vi.fn(() => {
    calls.push("getSession");
    return answer();
  });
  await renderSession(fakeClient({ getSession, logout: () => Promise.resolve() }), <Grab />);
  await expect.poll(shownStatus).not.toBe("loading");
  return { calls, getSession };
}

const shownCompany = () => document.querySelector("output")?.getAttribute("data-status");

describe("the other tabs", () => {
  it("reads the session again on another tab's choice, and a new company drops the cache (T1)", async () => {
    let session = SESSION_IN_COMPANY;
    const { getSession } = await renderTab(() => Promise.resolve(session));
    await expect.poll(shownStatus).toBe("signed-in");
    const first = seenCaches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBe(1);
    session = SESSION_IN_B;
    const other = anotherTab();
    other.post({ news: "company" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await expect.poll(() => seenCaches.at(-1)).not.toBe(first);
    expect(first?.getQueryCache().getAll()).toEqual([]);
    expect(JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => query.state.data))).toContain(SESSION_IN_B.company?.name);
    expect(api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    other.close();
  });

  it("keeps the cache when the session is the same person in the same company", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    const first = seenCaches.at(-1);
    const other = anotherTab();
    other.post({ news: "signed-in" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    expect(seenCaches.at(-1)).toBe(first);
    other.close();
  });

  it("shows the login page on another tab's logout", async () => {
    let signedIn = true;
    await renderTab(() => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())));
    const first = seenCaches.at(-1);
    signedIn = false;
    const other = anotherTab();
    other.post({ news: "signed-out" });
    await expect.poll(shownStatus).toBe("signed-out");
    expect(first?.getQueryCache().getAll()).toEqual([]);
    other.close();
  });

  it("signs a signed-out tab in when another tab signs in", async () => {
    let signedIn = false;
    await renderTab(() => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())));
    await expect.poll(shownStatus).toBe("signed-out");
    signedIn = true;
    const other = anotherTab();
    other.post({ news: "signed-in" });
    await expect.poll(shownStatus).toBe("signed-in");
    other.close();
  });

  it("reads the session again when the tab gains focus or becomes visible, before any other call", async () => {
    const { calls } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    calls.length = 0;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => calls).toEqual(["getSession"]);
    calls.length = 0;
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.poll(() => calls).toEqual(["getSession"]);
  });

  it("reads nothing when the tab becomes hidden", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getSession).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("reads the session once at a time", async () => {
    let answer = deferred<Session>();
    let first = true;
    const { getSession } = await renderTab(() => {
      if (first) {
        first = false;
        return Promise.resolve(SESSION_IN_COMPANY);
      }
      return answer.promise;
    });
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    answer.resolve(SESSION_IN_COMPANY);
    answer = deferred<Session>();
    await new Promise((resolve) => setTimeout(resolve, 50));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
  });

  it("keeps the page as it is when the read again fails but for a 401", async () => {
    let fail = false;
    const { getSession } = await renderTab(() => (fail ? Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.")) : Promise.resolve(SESSION_IN_COMPANY)));
    fail = true;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shownCompany()).toBe("signed-in");
  });

  it("takes nothing else on the channel for news", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    const other = anotherTab();
    for (const data of [{ news: "made-up" }, "company", null, { kind: "company" }, { news: 1 }]) {
      other.post(data);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getSession).toHaveBeenCalledTimes(1);
    other.close();
  });

  it("tells the other tabs of a sign-in, a choice and a logout, and never hears its own news", async () => {
    let signedIn = false;
    const { getSession } = await renderTab(() => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())));
    const other = anotherTab();
    signedIn = true;
    await api?.signedIn();
    await expect.poll(() => other.heard).toEqual([{ news: "signed-in" }]);
    api?.chose(SESSION_IN_COMPANY);
    await expect.poll(() => other.heard).toEqual([{ news: "signed-in" }, { news: "company" }]);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_COMPANY });
    api?.loggedOut();
    await expect.poll(() => other.heard).toEqual([{ news: "signed-in" }, { news: "company" }, { news: "signed-out" }]);
    await expect.poll(shownStatus).toBe("signed-out");
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The first read and the read of the sign-in: no read of its own news.
    expect(getSession).toHaveBeenCalledTimes(2);
    other.close();
  });
});
