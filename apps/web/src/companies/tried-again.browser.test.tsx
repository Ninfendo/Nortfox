// SPDX-License-Identifier: AGPL-3.0-only

// What runs in the company picker and the switcher, and what is tried again
// (issue #13, I30 and I31; plan 2.9; docs/design/rules.md, section 5). While
// a choice or a leave runs, the control that started it is busy, with a
// spinner. While "Försök igen" sends a failed one again, or reads failed
// lists again, the look stays, busy, with the focus on its button; so it
// does when that try fails too, also because the browser went offline. The
// look of a failed search goes with it, when the next search runs. When
// the lists come, the focus goes on to the search field. The thin line of
// lists that are read again moves no row. The people and companies are made
// up.

import type { Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, SESSION, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { held } from "../../test/held.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { readsAgain } from "../../test/read-again.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

/** A name that starts with `text`. */
const starting = (text: string) => new RegExp(`^${text}`, "u");

const FAILED = () => refusal(500, "internal-error", t("problem.internal-error"));

const PLACES = ["the company picker", "the switcher"] as const;
type Place = (typeof PLACES)[number];

/** The page with its lists open, on the picker's page or in the switcher's popover. */
async function openLists(place: Place, more: Parameters<typeof fakeClient>[0]) {
  await page.viewport(1280, 800);
  const session = place === "the switcher" ? SESSION_IN_COMPANY : SESSION;
  await renderApp(
    fakeClient({
      getSession: () => Promise.resolve(session),
      getMe: () => Promise.resolve(meIn(session, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      ...more,
    }),
    place === "the switcher" ? "/" : "/companies",
  );
  if (place === "the switcher") {
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
  }
}

/** COMPANY_B's row: a button on the picker's page, an option in the switcher. */
const rowIn = (place: Place) => page.getByRole(place === "the switcher" ? "option" : "button", { name: starting(COMPANY_B.name) });

const menuOfB = () => page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY_B.name }) });

/** Each action of a row: how it starts, the control that is busy while it runs, and the words of its failure. */
const ACTIONS = {
  "a choice in the company picker": {
    place: PLACES[0],
    start: () => rowIn(PLACES[0]).click(),
    control: () => rowIn(PLACES[0]),
    failed: t("companies.choose-failed"),
  },
  "a choice in the switcher": {
    place: PLACES[1],
    start: () => rowIn(PLACES[1]).click(),
    control: () => rowIn(PLACES[1]),
    failed: t("companies.choose-failed"),
  },
  "a leave": {
    place: PLACES[0],
    start: async () => {
      await menuOfB().click();
      await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    },
    control: menuOfB,
    failed: t("companies.leave-failed"),
  },
} as const;
const NAMES = Object.keys(ACTIONS) as (keyof typeof ACTIONS)[];

/** Starts an action whose calls the test answers. */
async function started(name: keyof typeof ACTIONS) {
  const action = ACTIONS[name];
  const choice = held<Session>();
  const leave = held<undefined>();
  await openLists(action.place, { selectCompany: (_input, options) => choice.call(options), leaveCompany: (_input, options) => leave.call(options) });
  await action.start();
  const run = name === "a leave" ? leave : choice;
  await expect.poll(() => run.keys.length).toBe(1);
  return { control: action.control(), look: page.getByRole("alert").filter({ hasText: action.failed }), run };
}

const spinnerIn = (element: Element) => element.querySelector("[data-slot=spinner]");

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
});

describe("a row's action that runs", () => {
  it.each(NAMES)("shows on the control that started %s: busy, with a spinner, until it has ended (rules.md, section 5)", async (name) => {
    const { control, look, run } = await started(name);
    await expect.element(control).toHaveAttribute("aria-busy", "true");
    expect(spinnerIn(control.element())).not.toBeNull();
    // The other row is not the one that runs.
    expect(document.querySelectorAll("[data-slot=spinner]")).toHaveLength(1);
    run.answer().reject(FAILED());
    await expect.element(look).toBeVisible();
    await expect.element(control).not.toHaveAttribute("aria-busy");
    expect(spinnerIn(control.element())).toBeNull();
  });
});

describe("Försök igen in the lists of companies", () => {
  it.each(NAMES)("keeps the look of %s while it runs, busy with its focus, and after it fails again or the browser goes offline; the key stays the same", async (name) => {
    const { look, run } = await started(name);
    run.answer().reject(FAILED());
    const retry = look.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => run.keys.length).toBe(2);
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await expect.element(retry).toHaveFocus();
    run.answer().reject(FAILED());
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    await expect.element(retry).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => run.keys.length).toBe(3);
    goOffline();
    run.answer().reject(dropped());
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
    await expect.element(retry).toHaveFocus();
    // While the browser is offline, "Försök igen" starts nothing.
    await userEvent.keyboard("{Enter}");
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    expect(run.keys).toHaveLength(3);
    goOnline();
    await expect.element(retry).not.toHaveAttribute("aria-disabled");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => run.keys.length).toBe(4);
    expect(new Set(run.keys).size).toBe(1);
  });

  it.each(PLACES)("keeps the look of failed lists in %s while they are read again, busy with its focus, which goes to the search once they come", async (place) => {
    let answer = deferred<ReturnType<typeof companiesPage>>();
    const listCompanies = vi.fn(() => answer.promise);
    await openLists(place, { listCompanies });
    await expect.poll(() => listCompanies.mock.calls.length).toBe(1);
    answer.reject(FAILED());
    const look = page.getByRole("alert").filter({ hasText: t("companies.list-failed") });
    const retry = look.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    (retry.element() as HTMLElement).focus();
    for (const failure of [FAILED(), dropped()]) {
      answer = deferred();
      const calls = listCompanies.mock.calls.length;
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => listCompanies.mock.calls.length).toBe(calls + 1);
      await expect.element(retry).toHaveAttribute("aria-busy", "true");
      await expect.element(retry).toHaveFocus();
      if (failure instanceof TypeError) {
        goOffline();
      }
      answer.reject(failure);
      await expect.element(retry).not.toHaveAttribute("aria-busy");
      await expect.element(retry).toHaveFocus();
    }
    // The data cache reads the failed lists again by itself once the browser is online.
    answer = deferred();
    goOnline();
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    answer.resolve(companiesPage([COMPANY, COMPANY_B]));
    await expect.element(rowIn(place)).toBeVisible();
    await expect.element(look).not.toBeInTheDocument();
    await expect.element(page.getByRole(place === "the switcher" ? "combobox" : "searchbox", { name: t("companies.search") })).toHaveFocus();
  });
});

describe("a search that failed", () => {
  it.each(PLACES)("takes its look with it in %s: the next search shows none while it runs", async (place) => {
    const next = deferred<ReturnType<typeof companiesPage>>();
    const listCompanies = vi.fn((input?: { readonly query?: string | undefined }) =>
      input?.query === undefined ? Promise.resolve(companiesPage([COMPANY, COMPANY_B])) : input.query === "aa" ? Promise.reject(FAILED()) : next.promise,
    );
    await openLists(place, { listCompanies });
    await expect.element(rowIn(place)).toBeVisible();
    const search = page.getByRole(place === "the switcher" ? "combobox" : "searchbox", { name: t("companies.search") });
    await search.fill("aa");
    const look = page.getByRole("alert").filter({ hasText: t("companies.list-failed") });
    await expect.element(look).toBeVisible();
    await search.fill("aab");
    await expect.poll(() => listCompanies.mock.calls.some(([input]) => input?.query === "aab")).toBe(true);
    await expect.element(look).not.toBeInTheDocument();
    next.resolve(companiesPage([COMPANY_B]));
    await expect.element(rowIn(place)).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });
});

describe("the thin line of lists that are read again", () => {
  it.each(PLACES)("moves no row in %s when it comes and goes", async (place) => {
    let answer = deferred<ReturnType<typeof companiesPage>>();
    const listCompanies = vi.fn(() => answer.promise);
    const readAgain = readsAgain();
    await openLists(place, { listCompanies });
    answer.resolve(companiesPage([COMPANY, COMPANY_B]));
    await expect.element(rowIn(place)).toBeVisible();
    const line = () => document.querySelector("[data-slot=refreshing]");
    await expect.poll(line).toBeNull();
    // The look and its font have come, and the popover has come to rest.
    await expect.poll(() => document.documentElement.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
    await document.fonts.ready;
    await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running").length).toBe(0);
    const top = () => rowIn(place).element().getBoundingClientRect().top;
    const before = top();
    answer = deferred();
    readAgain();
    await expect.poll(line).not.toBeNull();
    expect(top()).toBe(before);
    // The line stands between the search and the rows, over neither.
    const drawn = line()?.getBoundingClientRect();
    const field = page.getByRole(place === "the switcher" ? "combobox" : "searchbox").element().getBoundingClientRect();
    expect(drawn?.top).toBeGreaterThan(field.bottom);
    expect(drawn?.bottom).toBeLessThanOrEqual(before);
    expect(drawn?.width).toBeGreaterThan(200);
    answer.resolve(companiesPage([COMPANY, COMPANY_B]));
    await expect.poll(line).toBeNull();
    expect(top()).toBe(before);
  });
});
