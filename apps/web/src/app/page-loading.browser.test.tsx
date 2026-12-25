// SPDX-License-Identifier: AGPL-3.0-only

// A page that loads (docs/design/rules.md, section 5; login.md, section 1;
// issue #13, I31): while the session is read, and then while the page's file
// comes, the page is busy, shows nothing for 300 ms and then a skeleton,
// which stays from the one wait to the next, and no text. While the browser
// is offline, a page whose file has not come says "Kräver anslutning"
// there, and is not busy, in the person's language. A page that loads later
// waits 300 ms of its own. So does a page that a move inside the app goes to
// (page-moves.browser.test.tsx has the other way). The page keeps a file
// once it has come, so one test here holds the company picker's file, and
// three hold the frame's. The people and companies are made up.

import type { Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { COMPANY, MY_APPEARANCE, SESSION, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { PageLoading, SKELETON_AFTER_MS } from "./loading.tsx";
import { pageFiles } from "./router.tsx";

const { t } = translator("sv", sv);

const files = { ...pageFiles };

/** The frame's file, which the page asks for once: the first test that shows the frame's page holds it, and the last lets it come. */
const frameFile = deferred<Awaited<ReturnType<typeof pageFiles.frame>>>();

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
  Object.assign(pageFiles, files);
  await page.viewport(1280, 800);
});

const area = () => document.querySelector("[data-slot=page-loading][aria-busy=true]");
const skeleton = () => area()?.querySelector("[data-slot=loading]") ?? null;

/** Watches the page until the watch is stopped, and counts the frames that show no skeleton. */
function countBlankFrames(): () => number {
  let blank = 0;
  let watching = true;
  const look = () => {
    if (watching) {
      blank += skeleton() === null ? 1 : 0;
      requestAnimationFrame(look);
    }
  };
  requestAnimationFrame(look);
  return () => {
    watching = false;
    return blank;
  };
}

describe("a page that loads", () => {
  it("is busy, with no skeleton at 299 ms and one at 300 ms (I31)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await render(<PageLoading />);
    expect(area()).not.toBeNull();
    vi.advanceTimersByTime(299);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(skeleton()).toBeNull();
    vi.advanceTimersByTime(1);
    await expect.poll(skeleton).not.toBeNull();
  });

  it("shows a skeleton once the session has been read for 300 ms, which stays while the company picker's file comes, and then the picker", async () => {
    const session = deferred<Session>();
    const file = deferred<Awaited<ReturnType<typeof pageFiles.companies>>>();
    pageFiles.companies = () => file.promise;
    await renderApp(
      fakeClient({ getSession: () => session.promise, listCompanies: () => Promise.resolve(companiesPage([COMPANY])), listRecentCompanies: () => Promise.resolve({ companies: [] }) }),
      "/companies",
    );
    expect(area()).not.toBeNull();
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    expect(area()?.textContent).toBe("");
    // The session has come, and the file has not: the same skeleton to the person, with no blank between.
    const blankFrames = countBlankFrames();
    session.resolve(SESSION);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(blankFrames()).toBe(0);
    file.resolve(await files.companies());
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    expect(area()).toBeNull();
  });

  it("shows itself when the person chooses the company that the session works in on the picker's page, while the frame's file comes: busy at once, and a skeleton after 300 ms", async () => {
    pageFiles.frame = () => frameFile.promise;
    const app = await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION_IN_COMPANY),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
        selectCompany: () => Promise.resolve(SESSION_IN_COMPANY),
      }),
      "/companies",
    );
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    await expect.poll(area).not.toBeNull();
    expect(app.location()).toBe("/");
    expect(page.getByRole("heading", { name: t("companies.title") }).elements()).toEqual([]);
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
  });

  it("says that the frame's file needs the connection in English to a person whose language is English (I26)", async () => {
    pageFiles.frame = () => frameFile.promise;
    const session: Session = { ...SESSION_IN_COMPANY, user: { ...SESSION.user, language: "en" } };
    await renderApp(fakeClient({ getSession: () => Promise.resolve(session) }), "/");
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    await expect.poll(() => document.documentElement.lang).toBe("en");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(page.getByText(en["outside.needs-connection"])).toBeVisible();
    expect(document.body.textContent).not.toContain(t("outside.needs-connection"));
  });

  it("shows a skeleton while the frame's file comes, Kräver anslutning in its place while the browser is offline, and then the frame", async () => {
    pageFiles.frame = () => frameFile.promise;
    await renderApp(
      fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), getMyAppearance: () => Promise.resolve(MY_APPEARANCE) }),
      "/",
    );
    await expect.poll(area).not.toBeNull();
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    const place = page.getByText(t("outside.needs-connection"));
    await expect.element(place).toBeVisible();
    expect(area()).toBeNull();
    expect(document.querySelector("[data-slot=loading]")).toBeNull();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.poll(skeleton).not.toBeNull();
    expect(place.elements()).toEqual([]);
    frameFile.resolve(await files.frame());
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(area()).toBeNull();
  });

  it("waits 300 ms of its own when it loads later than the last one, whose skeleton had shown", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const passes = async (ms: number) => {
      now += ms;
      vi.advanceTimersByTime(ms);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    const first = await render(<PageLoading />);
    await passes(SKELETON_AFTER_MS);
    await expect.poll(skeleton).not.toBeNull();
    await first.unmount();
    await passes(5_000);
    await render(<PageLoading />);
    expect(area()).not.toBeNull();
    expect(skeleton()).toBeNull();
    await passes(SKELETON_AFTER_MS - 1);
    expect(skeleton()).toBeNull();
    await passes(1);
    await expect.poll(skeleton).not.toBeNull();
  });
});
