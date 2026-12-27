// SPDX-License-Identifier: AGPL-3.0-only

// Loading (issue #13, I31; plan 2.9; docs/design/rules.md, section 5): a
// skeleton only once a place has loaded for 300 ms, none before; on a
// refetch the old data stays, with a thin progress line; a busy button
// keeps its label, and gains a spinner and aria-busy. The company picker's
// lists, the switcher's and the frame's menu use them. The people and
// companies are made up.

import type { CompanySummary } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { COMPANY, MY_APPEARANCE, SESSION, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { renderSession } from "../../test/session-probe.tsx";
import { LogoutButton } from "./logout.tsx";
import { Loading, Refreshing, SKELETON_AFTER_MS } from "./loading.tsx";

const { t } = translator("sv", sv);

const skeletons = () => document.querySelectorAll("[data-slot=loading]");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Gives React a frame to render what a timer started, before a look at what must not show. What must show is polled for: on a slow page it comes a frame later. */
const rendered = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("the loading parts", () => {
  it("show no skeleton at 299 ms and one at 300 ms (I31)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await render(<Loading />);
    expect(SKELETON_AFTER_MS).toBe(300);
    vi.advanceTimersByTime(299);
    await rendered();
    expect(skeletons()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    await expect.poll(() => skeletons().length).toBe(1);
    expect(skeletons()[0]?.querySelectorAll("[data-slot=skeleton]").length).toBeGreaterThan(0);
  });

  it("show a skeleton at once in the next part of a wait that has lasted 300 ms, and else once the whole of it has", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const now = vi.spyOn(performance, "now").mockReturnValue(10_000);
    await render(<Loading since={9_700} />);
    expect(skeletons()).toHaveLength(1);
    await render(<Loading since={9_900} />);
    expect(skeletons()).toHaveLength(1);
    vi.advanceTimersByTime(199);
    await rendered();
    expect(skeletons()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await expect.poll(() => skeletons().length).toBe(2);
    now.mockRestore();
  });

  it("show a thin progress line on a refetch, and nothing when no refetch runs", async () => {
    const shown = await render(<Refreshing active />);
    const line = document.querySelector<HTMLElement>("[data-slot=refreshing]");
    expect(line?.getBoundingClientRect().height).toBeLessThanOrEqual(2);
    await shown.rerender(<Refreshing active={false} />);
    expect(document.querySelector("[data-slot=refreshing]")).toBeNull();
  });

  it("keep a busy button's label, with a spinner and aria-busy, while its call runs (I31)", async () => {
    const answer = deferred<undefined>();
    await renderSession(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), logout: () => answer.promise }), <LogoutButton />);
    const button = page.getByRole("button", { name: t("session.logout") });
    await button.click();
    await expect.element(button).toHaveAttribute("aria-busy", "true");
    expect(button.element().textContent).toContain(t("session.logout"));
    expect(button.element().querySelector("[data-slot=spinner], svg")).not.toBeNull();
    answer.resolve(undefined);
  });

  it("show a skeleton where the company picker's lists will be, once they have loaded for 300 ms, and the rows then", async () => {
    const companies = deferred<{ readonly items: readonly { readonly company: CompanySummary }[]; readonly total: number }>();
    await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies: () => companies.promise, listRecentCompanies: () => Promise.resolve({ companies: [] }) }), "/companies");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    // The page's file may take longer than 300 ms to come: the first test holds the 300 ms with a fake clock.
    await expect.poll(() => skeletons().length, { timeout: SKELETON_AFTER_MS + 2000 }).toBe(1);
    companies.resolve(companiesPage([COMPANY]));
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") })).toBeVisible();
    expect(skeletons()).toHaveLength(0);
  });

  it("show a skeleton in the switcher while its lists load, and in the menu while the permissions load", async () => {
    const me = deferred<ReturnType<typeof meIn>>();
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION_IN_COMPANY),
        getMe: () => me.promise,
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        listCompanies: () => new Promise(() => undefined),
        listRecentCompanies: () => new Promise(() => undefined),
      }),
      "/",
    );
    await page.viewport(1280, 800);
    const menu = () => document.querySelector("nav[data-slot=menu]") ?? document.querySelector("nav");
    await expect.poll(() => menu()?.querySelectorAll("[data-slot=loading]").length, { timeout: SKELETON_AFTER_MS + 2000 }).toBe(1);
    me.resolve(meIn(SESSION_IN_COMPANY, []));
    await expect.poll(() => menu()?.querySelectorAll("[data-slot=loading]").length).toBe(0);
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const popover = page.getByRole("dialog", { name: t("companies.switch") });
    await expect.poll(() => popover.element().querySelectorAll("[data-slot=loading]").length, { timeout: SKELETON_AFTER_MS + 2000 }).toBe(1);
  });
});
