// SPDX-License-Identifier: AGPL-3.0-only

// The three failure looks (issue #13, I30; S2's frame half; plan 2.9;
// docs/design/rules.md, section 5). In the frame: a 403 shows the
// you-may-not look, with what is needed and no retry; a 500 the
// server-failed look, with "Försök igen" and "Kopiera fel-ID", which copies
// the answer's error id; a timeout the same look with no error id; offline
// one bar under the top bar, in the warning look with wifi-off, and every
// action that needs the server says "Kräver anslutning" and sends nothing;
// a call that the browser's going offline failed shows the bar alone, never
// the server-failed look; a refusal whose pointer names a field on the
// screen shows on that field.
// The company picker's page, outside the frame, keeps login.md's way: a bar
// at the top, and the same reason on its actions. The people and companies
// are made up.

import type { Me, MyAppearance, Operations } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, NO_METHODS, SESSION, SESSION_IN_COMPANY, choiceOf, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openUserMenu } from "../../test/user-menu.ts";
import { CallFailed } from "../api/call.ts";

const { t } = translator("sv", sv);

const ERROR_ID = "0c0ffee0-0000-4000-8000-0000000000e2";

/** The frame in COMPANY, whose getMe answers as `me` gives. */
function frameClient(me: () => Promise<Me>, more: Partial<Operations> = {}) {
  return fakeClient({
    getSession: () => Promise.resolve(SESSION_IN_COMPANY),
    getMe: me,
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    ...more,
  });
}

/** The browser goes offline, as navigator.onLine and its event tell the page. */
function goOffline() {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
}

const content = () => document.querySelector("#content");

afterEach(async () => {
  vi.restoreAllMocks();
  // The data cache hears the browser's online event too, and pauses its reads while offline: the next test starts online.
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
});

describe("the failures in the frame (I30)", () => {
  it("shows the you-may-not look for a 403: what is needed, and no retry", async () => {
    await page.viewport(1280, 800);
    const detail = "Made-up detail of permission-missing: the permission users:read.";
    await renderApp(frameClient(() => Promise.reject(refusal(403, "permission-missing", detail))), "/");
    const look = page.getByRole("alert").filter({ hasText: detail });
    await expect.element(look).toBeVisible();
    expect(look.element().getAttribute("data-look")).toBe("not-allowed");
    expect(content()?.contains(look.element())).toBe(true);
    expect(page.getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
    expect(page.getByText(t("frame.me-failed")).elements()).toEqual([]);
  });

  it("shows the server-failed look for a 500, whose Kopiera fel-ID copies the answer's error id, and Försök igen reads again (S2)", async () => {
    await page.viewport(1280, 800);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    let fail = true;
    await renderApp(frameClient(() => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"), { errorId: ERROR_ID })) : Promise.resolve(meIn(SESSION_IN_COMPANY, [])))), "/");
    const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    await expect.element(look).toBeVisible();
    expect(content()?.contains(look.element())).toBe(true);
    await look.getByRole("button", { name: t("outside.copy-error-id") }).click();
    expect(writeText).toHaveBeenCalledWith(ERROR_ID);
    fail = false;
    await look.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the same look for a timeout, with no error id", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.reject(new CallFailed({ kind: "timeout" }))), "/");
    const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    await expect.element(look).toBeVisible();
    await expect.element(look.getByRole("button", { name: t("outside.retry") })).toBeVisible();
    expect(look.getByRole("button", { name: t("outside.copy-error-id") }).elements()).toEqual([]);
  });

  it("shows one bar under the top bar while offline, and Kräver anslutning on the actions that need the server, which send nothing", async () => {
    await page.viewport(1280, 800);
    const selectCompany = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY));
    await renderApp(frameClient(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))), { selectCompany }), "/");
    await expect.element(page.getByRole("alert").filter({ hasText: t("frame.me-failed") })).toBeVisible();
    // The switcher's lists are read while online, so its rows show while offline, where the cache reads nothing new.
    const switcher = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
    await switcher.click();
    await expect.element(page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    goOffline();
    const bar = page.getByText(t("frame.offline"));
    await expect.element(bar).toBeVisible();
    const look = bar.element().closest("[data-look=offline]");
    expect(look).not.toBeNull();
    expect(look?.querySelector("svg")).not.toBeNull();
    // Directly under the top bar, the whole width of the content.
    const header = document.querySelector("header");
    expect(look?.getBoundingClientRect().top).toBe(header?.getBoundingClientRect().bottom);
    expect(look?.getBoundingClientRect().width).toBe(header?.getBoundingClientRect().width);
    expect(content()?.contains(look ?? null)).toBe(false);
    // Försök igen of the failure.
    await expect.element(page.getByRole("button", { name: t("outside.retry") })).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(page.getByRole("button", { name: t("outside.retry") })).toHaveAttribute("aria-disabled", "true");
    // The switcher's rows.
    await switcher.click();
    const row = page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") });
    await expect.element(row).toHaveAttribute("aria-disabled", "true");
    await expect.element(row).toHaveAccessibleDescription(t("outside.needs-connection"));
    await row.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(selectCompany).not.toHaveBeenCalled();
    // The bar goes by itself once the browser is online again.
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(bar).not.toBeInTheDocument();
  });

  it("shows a refusal whose pointer names a field on that field: the switcher's search", async () => {
    await page.viewport(1280, 800);
    const detail = "Made-up detail of invalid-value at /query.";
    const problem = refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "invalid-value", pointer: "/query", detail }] });
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { listCompanies: () => Promise.reject(problem) }), "/");
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const search = page.getByRole("combobox", { name: t("companies.search") });
    await expect.element(search).toHaveAttribute("aria-invalid", "true");
    await expect.element(search).toHaveAccessibleDescription(detail);
  });
});

describe("the company picker's page while offline", () => {
  it("shows a bar at the top, and Kräver anslutning on the rows, the leave and the logout, which send nothing", async () => {
    const selectCompany = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY));
    const leaveCompany = vi.fn(() => Promise.resolve());
    const logout = vi.fn(() => Promise.resolve());
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
        listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
        selectCompany,
        leaveCompany,
        logout,
        getLoginMethods: () => Promise.resolve(NO_METHODS),
      }),
      "/companies",
    );
    const row = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
    await expect.element(row).toBeVisible();
    goOffline();
    const bar = page.getByText(t("companies.offline"));
    await expect.element(bar).toBeVisible();
    expect(bar.element().closest("[data-look=offline]")).not.toBeNull();
    // The bar stands at the top of the card, before the heading.
    expect(bar.element().compareDocumentPosition(page.getByRole("heading", { level: 1 }).element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect.element(row).toHaveAttribute("aria-disabled", "true");
    await expect.element(row).toHaveAccessibleDescription(t("outside.needs-connection"));
    await row.click({ force: true });
    const out = page.getByRole("button", { name: t("session.logout") });
    await expect.element(out).toHaveAccessibleDescription(t("outside.needs-connection"));
    await out.click({ force: true });
    await page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).click();
    const leave = page.getByRole("menuitem", { name: t("companies.leave") });
    await expect.element(leave).toHaveAttribute("aria-disabled", "true");
    await expect.element(leave).toHaveAccessibleDescription(t("outside.needs-connection"));
    await leave.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(selectCompany).not.toHaveBeenCalled();
    expect(leaveCompany).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });
});

describe("a call that fails because the browser went offline while it ran", () => {
  /** The browser's own failure of a request that the network dropped. */
  const dropped = () => new TypeError("Failed to fetch");

  it.each(["Språk", "the logout", "the permissions' read", "Kortkommandon's read of the switch"] as const)(
    "shows %s's failure as the bar alone, not the server-failed look (rules.md, section 5)",
    async (what) => {
      await page.viewport(1280, 800);
      const held = deferred<never>();
      const client = frameClient(() => (what === "the permissions' read" ? held.promise : Promise.resolve(meIn(SESSION_IN_COMPANY, []))), {
        updateMe: () => held.promise,
        logout: () => held.promise,
        getMyAppearance: () => (what === "Kortkommandon's read of the switch" ? held.promise : Promise.resolve(MY_APPEARANCE)),
      });
      await renderApp(client, "/");
      await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
      if (what === "Språk") {
        await openUserMenu();
        await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
        await page.getByRole("menuitemradio", { name: t("language.en") }).click();
      } else if (what === "the logout") {
        await openUserMenu();
        await page.getByRole("menuitem", { name: t("session.logout") }).click();
      } else if (what === "Kortkommandon's read of the switch") {
        await openUserMenu();
        await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.shortcuts")}`, "u") }).click();
        await expect.element(page.getByRole("dialog", { name: t("shortcuts.title") })).toBeVisible();
      }
      await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
      goOffline();
      held.reject(dropped());
      await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(page.getByRole("alert").elements()).toEqual([]);
      expect(document.querySelector(".lucide-server-off")).toBeNull();
      expect(document.body.textContent).not.toContain(t("outside.retry"));
    },
  );

  it("reads Kortkommandon's switch again once the browser is online, with a skeleton where the switch goes meanwhile", async () => {
    await page.viewport(1280, 800);
    let held = deferred<MyAppearance>();
    const getMyAppearance = vi.fn(() => held.promise);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { getMyAppearance }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.shortcuts")}`, "u") }).click();
    const dialog = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(dialog).toBeVisible();
    goOffline();
    held.reject(dropped());
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    await expect.poll(() => dialog.element().querySelector("[aria-busy=true]")).toBeNull();
    held = deferred<MyAppearance>();
    vi.restoreAllMocks();
    window.dispatchEvent(new Event("online"));
    await expect.poll(() => getMyAppearance.mock.calls.length).toBe(2);
    await expect.poll(() => dialog.element().querySelector("[aria-busy=true] [data-slot=loading]")).not.toBeNull();
    held.resolve(MY_APPEARANCE);
    await expect.element(dialog.getByRole("switch", { name: t("shortcuts.single-key") })).toBeVisible();
    expect(dialog.element().querySelector("[data-slot=loading]")).toBeNull();
  });
});

describe("the user menu while offline", () => {
  it("is in the frame with the bar, and says Kräver anslutning on the logout", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, []))), "/");
    goOffline();
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    await openUserMenu();
    await expect.element(page.getByRole("menuitem", { name: t("session.logout") })).toHaveAccessibleDescription(t("outside.needs-connection"));
  });
});
