// SPDX-License-Identifier: AGPL-3.0-only

// A switch from company A to company B in the frame (issue #13, I20's cache
// half; plan 2.1 and 2.5; D54): one selectCompany with a key, whose answer
// the session takes as it is, with no getSession. The cache of A goes, and
// the new cache holds nothing of A. No page loads: the route stays where it
// exists in B, and a route that names a record of A lands on Startsida. The
// browser suite checks the page, storage and the Cache API through Caddy
// (e2e/switch.spec.ts).

import type { Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { useQuery } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { MemoryRouter, useLocation } from "react-router";
import { COMPANY, COMPANY_B, SESSION_IN_B, SESSION_IN_COMPANY, choiceOf, companiesPage, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderSession, seenCaches } from "../../test/session-probe.tsx";
import { AppRoutes } from "../app/router.tsx";
import { useSession } from "../app/session.tsx";
import type { MenuItem } from "../frame/menu.ts";

const { t } = translator("sv", sv);

/** A page that reads data of the company, which the cache keeps by its key. */
function CompanyData() {
  const { state } = useSession();
  const name = state.status === "signed-in" ? (state.session.company?.name ?? "") : "";
  const { data } = useQuery({ queryKey: ["made-up", "company-data"], queryFn: () => Promise.resolve({ company: name }) });
  return <p data-testid="company-data">{data?.company}</p>;
}

/** Startsida, a page that every company has, and a page that names a record of the company it shows. */
const MENU: readonly MenuItem[] = [
  { id: "start", path: "/", label: "start.title", operation: null },
  { id: "kept", path: "/test/kept", label: "companies.title", operation: null },
  { id: "record", path: "/test/record", label: "companies.all", operation: null, namesRecord: true },
];

let here = "";

function Where() {
  here = useLocation().pathname;
  return null;
}

async function renderSwitch(path: string) {
  let current = SESSION_IN_COMPANY;
  const getSession = vi.fn(() => Promise.resolve(current));
  const selectCompany = vi.fn<(input: { readonly companyId: string }, options: { readonly idempotencyKey: string }) => Promise<Session>>(() => {
    current = SESSION_IN_B;
    return Promise.resolve(SESSION_IN_B);
  });
  const client = fakeClient({
    getSession,
    getMe: () => Promise.resolve(meIn(current, [])),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
    listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
    selectCompany,
  });
  await renderSession(
    client,
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes frame={{ menu: MENU, pages: { start: <CompanyData />, kept: <CompanyData />, record: <CompanyData /> } }} />
      <Where />
    </MemoryRouter>,
  );
  await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
  // The test's frame gains focus with its first click, and a tab that gains focus reads the session (D41): that read
  // comes first, so the switch's own calls are counted alone.
  await page.getByTestId("company-data").click();
  await expect.poll(() => document.hasFocus()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { getSession, selectCompany };
}

async function switchToB() {
  await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
  await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).first().click();
  await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
}

// The sidebar beside the content, with the switcher in view.
beforeEach(async () => {
  await page.viewport(1280, 800);
});

describe("a switch of company", () => {
  it("calls selectCompany once and getSession never, and the cache holds nothing of A (I20)", async () => {
    const { getSession, selectCompany } = await renderSwitch("/");
    const reads = getSession.mock.calls.length;
    const before = seenCaches.at(-1);
    await switchToB();
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
    expect(selectCompany).toHaveBeenCalledTimes(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
    expect(getSession).toHaveBeenCalledTimes(reads);
    const now = seenCaches.at(-1);
    expect(now).not.toBe(before);
    expect(before?.getQueryCache().getAll()).toEqual([]);
    const kept = JSON.stringify(now?.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
    expect(kept).not.toContain(COMPANY.id);
    expect(kept).not.toContain(COMPANY.name);
    expect(kept).toContain(COMPANY_B.name);
    expect(document.body.textContent).not.toContain(COMPANY.name);
  });

  it("keeps the route that exists in B, with no page load", async () => {
    await renderSwitch("/test/kept");
    await switchToB();
    expect(here).toBe("/test/kept");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
  });

  it("lands on Startsida from a route that names a record of A (D54)", async () => {
    await renderSwitch("/test/record");
    await switchToB();
    await expect.poll(() => here).toBe("/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  });
});
