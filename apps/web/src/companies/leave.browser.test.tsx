// SPDX-License-Identifier: AGPL-3.0-only

// "Koppla bort användaren" (issue #13, I21's screen half; plan 2.5 and D31;
// login.md, section 5): the row's menu "Fler val för {företag}" holds it.
// It calls leaveCompany at once, with a key and no confirmation, and the
// row leaves both lists with "Du är bortkopplad från {företag}.", in a status
// that is there before the leave, also when the empty state follows. The last
// system administrator's refusal shows the you-may-not look under the row
// with the server's text, and the row stays. A row shows the failure of
// the last action the person took there, a choice or a leave; a second
// leave while one runs starts nothing and hides no refusal. After a leave
// with the keys, focus goes to the row now in its place, or the one before
// it, or to the search field, or to the page's heading after the last
// company; focus that the person moved meanwhile stays. After a second try
// that is refused, the row takes the focus of "Försök igen", unless the
// person has moved on. Leaving the
// company the session is in ends the session, the login page shows, and
// the other tabs hear of it: the tab reads the session after each leave,
// so a session that a choice of this tab's or another tab's moved before
// the server took the leave lives on, and no tab hears of an end. A read
// after a leave that fails keeps the page, and the next read tells of the
// end. A leave of the last company during a search shows the empty state.
// The server's side is slice 2c's, and the browser suite's
// (e2e/companies.spec.ts).

import type { Company, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COMPANY,
  COMPANY_B,
  MY_APPEARANCE,
  NO_LINKS,
  NO_METHODS,
  SESSION,
  SESSION_IN_B,
  SESSION_IN_COMPANY,
  SIGNED_OUT,
  choiceOf,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { isNews } from "../../test/tab-news.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const rowOf = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });

/** Opens a row's menu and chooses "Koppla bort användaren". */
async function leave(company: Company) {
  await page.getByRole("button", { name: t("companies.row-menu", { company: company.name }) }).first().click();
  await page.getByRole("menuitem", { name: t("companies.leave") }).click();
}

describe("Koppla bort användaren", () => {
  it("leaves with a key, and the row leaves both lists (I21)", async () => {
    let member = [COMPANY, COMPANY_B];
    const leaveCompany = vi.fn<(input: { readonly companyId: string }, options: { readonly idempotencyKey: string }) => Promise<void>>((input) => {
      member = member.filter((company) => company.id !== input.companyId);
      return Promise.resolve();
    });
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: member.filter((company) => company.id === COMPANY_B.id).map((company) => choiceOf(company)) }),
      leaveCompany,
    });
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
    await leave(COMPANY_B);
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY_B.name }))).toBeVisible();
    await expect.poll(() => rowOf(COMPANY_B.name).elements().length).toBe(0);
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    expect(leaveCompany).toHaveBeenCalledTimes(1);
    expect(leaveCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
    expect(leaveCompany.mock.calls[0]?.[1]).toMatchObject({ idempotencyKey: expect.stringMatching(UUID) as string });
  });

  it("shows the empty state, and the confirmation, once the person has left the last company", async () => {
    let member = [COMPANY];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => {
        member = [];
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    // A live region that comes with its text already in it may not be read: the confirmation's status is there before the leave.
    const statuses = [...document.querySelectorAll("[role=status]")];
    await leave(COMPANY);
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
    const confirmation = [...document.querySelectorAll("[role=status]")].find((status) => status.textContent === t("companies.left", { company: COMPANY.name }));
    expect(statuses).toContain(confirmation);
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toBeVisible();
  });

  it("shows a refusal for a company in both lists under the row that the person used alone", async () => {
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve({ items: [choiceOf(COMPANY), choiceOf(COMPANY_B, "owner")], total: 2 }),
      listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B, "owner")] }),
      leaveCompany: () => Promise.reject(refusal(422, "last-system-administrator", t("problem.last-system-administrator"))),
    });
    await renderApp(client, "/companies");
    const recent = page.getByRole("region", { name: t("companies.recent") });
    await recent.getByRole("button", { name: t("companies.row-menu", { company: COMPANY_B.name }) }).click();
    await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    await expect.element(recent.getByRole("alert")).toHaveTextContent(t("problem.last-system-administrator"));
    expect(page.getByRole("alert").elements()).toHaveLength(1);
  });

  it("shows the last system administrator's refusal in the you-may-not look under the row, and keeps the row (I21, D31)", async () => {
    const detail = t("problem.last-system-administrator");
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve({ items: [choiceOf(COMPANY, "owner")], total: 1 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => Promise.reject(refusal(422, "last-system-administrator", detail)),
    });
    await renderApp(client, "/companies");
    await leave(COMPANY);
    const item = page.getByRole("listitem").filter({ hasText: COMPANY.name });
    const look = item.getByRole("alert");
    await expect.element(look).toHaveTextContent(detail);
    expect(look.element().getAttribute("data-look")).toBe("not-allowed");
    expect(page.getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
  });

  it.each([
    ["the first of two rows", [COMPANY, COMPANY_B], 0, COMPANY_B.name],
    ["the last of two rows", [COMPANY, COMPANY_B], 1, COMPANY.name],
  ] as const)("keeps focus in the picker after a leave with the keys from %s: on the row now in its place, or the one before it", async (_case, companies, index, focused) => {
    for (const answer of ["at once", "later"]) {
      let member: readonly Company[] = companies;
      const client = fakeClient({
        getSession: () => Promise.resolve(SESSION),
        listCompanies: () => Promise.resolve(companiesPage(member)),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
        leaveCompany: async (input) => {
          if (answer === "later") {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          member = member.filter((company) => company.id !== input.companyId);
        },
      });
      const app = await renderApp(client, "/companies");
      await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
      await userEvent.keyboard(index === 0 ? "{ArrowDown}" : "{ArrowDown}{ArrowDown}");
      await userEvent.tab();
      await expect.element(page.getByRole("button", { name: t("companies.row-menu", { company: companies[index].name }) })).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      // The menu has moved focus to its item, so Enter chooses it and does not reach the menu's button.
      await expect.element(page.getByRole("menuitem", { name: t("companies.leave") })).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByRole("status").getByText(t("companies.left", { company: companies[index].name }))).toBeVisible();
      await expect.element(rowOf(focused)).toHaveFocus();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect.element(rowOf(focused)).toHaveFocus();
      await app.shown.unmount();
    }
  });

  it.each([
    ["Alla företag", "{ArrowDown}{ArrowDown}{ArrowDown}", 1],
    ["Senaste", "{ArrowDown}", 0],
  ] as const)("puts focus on the row now in the left row's place in the same list, after a leave from %s of a company in both lists (#211)", async (list, keys, after) => {
    const [third, fourth] = madeUpCompanies(2);
    if (third === undefined || fourth === undefined) {
      throw new Error("The test needs two more companies.");
    }
    let member: readonly Company[] = [COMPANY, third, fourth];
    let recent: readonly Company[] = [COMPANY, COMPANY_B];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: recent.map((company) => choiceOf(company)) }),
      leaveCompany: (input) => {
        member = member.filter((company) => company.id !== input.companyId);
        recent = recent.filter((company) => company.id !== input.companyId);
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await expect.element(rowOf(fourth.name)).toBeVisible();
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    // The rows: Senaste's A and B, then Alla företag's A, C and D. The keys move to A in the list given.
    await userEvent.keyboard(keys);
    const region = page.getByRole("region", { name: list === "Senaste" ? t("companies.recent") : t("companies.all") });
    await expect.element(region.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    // The menu has moved focus to its item, so Enter chooses it and does not reach the menu's button.
    await expect.element(page.getByRole("menuitem", { name: t("companies.leave") })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
    // Senaste's B and Alla företag's C and D are left: the row now in A's place in the same list has focus.
    const now = after === 0 ? COMPANY_B.name : third.name;
    await expect.element(rowOf(now)).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect.element(rowOf(now)).toHaveFocus();
  });

  it("leaves the focus where the person put it while the leave ran", async () => {
    const answer = deferred<undefined>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => answer.promise,
    });
    await renderApp(client, "/companies");
    await leave(COMPANY);
    await page.getByRole("searchbox").click();
    await expect.element(page.getByRole("searchbox")).toHaveFocus();
    answer.resolve(undefined);
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect.element(page.getByRole("searchbox")).toHaveFocus();
  });

  it("puts focus on the search field after a leave of a search's last match, and on the page's heading after the last company", async () => {
    let member: readonly Company[] = [COMPANY, COMPANY_B];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: (input) => Promise.resolve(companiesPage(member.filter((company) => company.name.includes(input?.query ?? "")))),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: (input) => {
        member = member.filter((company) => company.id !== input.companyId);
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await page.getByRole("searchbox").fill("My");
    await expect.poll(() => rowOf(COMPANY.name).elements().length).toBe(0);
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    // The menu has moved focus to its item, so Enter chooses it and does not reach the menu's button.
    await expect.element(page.getByRole("menuitem", { name: t("companies.leave") })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(t("companies.no-match", { text: "My" }))).toBeVisible();
    await expect.element(page.getByRole("searchbox")).toHaveFocus();
    await page.getByRole("searchbox").fill("");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    // The menu has moved focus to its item, so Enter chooses it and does not reach the menu's button.
    await expect.element(page.getByRole("menuitem", { name: t("companies.leave") })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toHaveFocus();
  });

  it("shows the empty state, and no line of the search, when the person leaves the last company during a search (I17)", async () => {
    let member: readonly Company[] = [COMPANY];
    const whole = deferred<ReturnType<typeof companiesPage>>();
    const listCompanies = vi.fn((input?: { readonly query?: string; readonly limit?: number }) => {
      const found = companiesPage(member.filter((company) => company.name.includes(input?.query ?? "")));
      // The read of the whole list, which decides whether the person has a company left, waits for the test.
      return input?.query === undefined && input?.limit === 1 ? whole.promise : Promise.resolve(found);
    });
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies,
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => {
        member = [];
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await page.getByRole("searchbox").fill("Lambda");
    await expect.poll(() => listCompanies.mock.calls.some(([input]) => input?.query === "Lambda")).toBe(true);
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await leave(COMPANY);
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
    await expect.poll(() => listCompanies.mock.calls.some(([input]) => input?.query === undefined && input?.limit === 1)).toBe(true);
    // Until the whole list answers, the page does not say that no company matches.
    expect(page.getByText(t("companies.no-match", { text: "Lambda" })).elements()).toEqual([]);
    whole.resolve(companiesPage([]));
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    expect(page.getByText(t("companies.no-match", { text: "Lambda" })).elements()).toEqual([]);
    expect(page.getByRole("searchbox").elements()).toEqual([]);
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toHaveFocus();
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toBeVisible();
  });

  it("says that no company matches the search when the whole list cannot be read after a leave of the search's last match", async () => {
    let member: readonly Company[] = [COMPANY, COMPANY_B];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: (input) =>
        input?.query === undefined && input?.limit === 1
          ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error")))
          : Promise.resolve(companiesPage(member.filter((company) => company.name.includes(input?.query ?? "")))),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: (input) => {
        member = member.filter((company) => company.id !== input.companyId);
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await page.getByRole("searchbox").fill("My");
    await expect.poll(() => rowOf(COMPANY.name).elements().length).toBe(0);
    await leave(COMPANY_B);
    await expect.element(page.getByText(t("companies.no-match", { text: "My" }))).toBeVisible();
    expect(page.getByText(t("companies.none")).elements()).toEqual([]);
    await expect.element(page.getByRole("searchbox")).toBeVisible();
  });

  it("shows the failure of the row's last action: a refused leave after a failed choice of the same row (login.md, section 5)", async () => {
    const detail = t("problem.last-system-administrator");
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve({ items: [choiceOf(COMPANY, "owner")], total: 1 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))),
      leaveCompany: () => Promise.reject(refusal(422, "last-system-administrator", detail)),
    });
    await renderApp(client, "/companies");
    await rowOf(COMPANY.name).click();
    await expect.element(page.getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    await leave(COMPANY);
    const look = page.getByRole("listitem").filter({ hasText: COMPANY.name }).getByRole("alert");
    await expect.element(look).toHaveTextContent(detail);
    expect(look.element().getAttribute("data-look")).toBe("not-allowed");
    expect(page.getByRole("alert").elements()).toHaveLength(1);
  });

  it.each([
    ["a failed choice, then a failed leave", "leave", t("companies.leave-failed")],
    ["a failed leave, then a failed choice", "choose", t("companies.choose-failed")],
  ] as const)("sends the row's last action again with Försök igen, after %s, with its own key", async (_case, last, text) => {
    const chosen: string[] = [];
    const left: string[] = [];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: (_input, { idempotencyKey }) => {
        chosen.push(idempotencyKey);
        return Promise.reject(refusal(500, "internal-error", t("problem.internal-error")));
      },
      leaveCompany: (_input, { idempotencyKey }) => {
        left.push(idempotencyKey);
        return Promise.reject(refusal(500, "internal-error", t("problem.internal-error")));
      },
    });
    await renderApp(client, "/companies");
    const choose = async () => {
      await rowOf(COMPANY.name).click();
      await expect.poll(() => chosen.length).toBeGreaterThan(0);
    };
    const leaveIt = async () => {
      await leave(COMPANY);
      await expect.poll(() => left.length).toBeGreaterThan(0);
    };
    if (last === "leave") {
      await choose();
      await leaveIt();
    } else {
      await leaveIt();
      await choose();
    }
    await expect.element(page.getByRole("alert").getByText(text)).toBeVisible();
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    const [choices, leaves] = [chosen.length, left.length];
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => (last === "leave" ? left.length : chosen.length)).toBe((last === "leave" ? leaves : choices) + 1);
    expect(last === "leave" ? chosen.length : left.length).toBe(last === "leave" ? choices : leaves);
    const keys = last === "leave" ? left : chosen;
    expect(keys.at(-1)).toBe(keys[0]);
  });

  it("shows the server-failed look under the row, and Försök igen sends the same key", async () => {
    const keys: string[] = [];
    let member = [COMPANY, COMPANY_B];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: (input, { idempotencyKey }) => {
        keys.push(idempotencyKey);
        if (keys.length === 1) {
          return Promise.reject(refusal(500, "internal-error", t("problem.internal-error")));
        }
        member = member.filter((company) => company.id !== input.companyId);
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await leave(COMPANY_B);
    await expect.element(page.getByRole("alert").getByText(t("companies.leave-failed"))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => rowOf(COMPANY_B.name).elements().length).toBe(0);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  /** A leave of COMPANY_B has failed, and its "Försök igen", which has the focus, has sent a try that the server refuses: the refusal's look has no button. */
  async function tryAgainAndBeRefused() {
    let tries = 0;
    const refuse = deferred<undefined>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: async () => {
        tries += 1;
        if (tries === 1) {
          throw refusal(500, "internal-error", t("problem.internal-error"));
        }
        await refuse.promise;
        throw refusal(422, "last-system-administrator", t("problem.last-system-administrator"));
      },
    });
    await renderApp(client, "/companies");
    await leave(COMPANY_B);
    const button = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(button).toBeVisible();
    const retry = button.element() as HTMLElement;
    retry.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => tries).toBe(2);
    return {
      retry,
      refuse: async () => {
        refuse.resolve(undefined);
        await expect.element(page.getByRole("alert")).toHaveTextContent(t("problem.last-system-administrator"));
      },
    };
  }

  it("gives the focus of Försök igen to the row when the next try is refused, whose look has no button", async () => {
    const { refuse } = await tryAgainAndBeRefused();
    await refuse();
    await expect.element(rowOf(COMPANY_B.name)).toHaveFocus();
  });

  it("leaves the focus where the person put it as soon as Försök igen had gone", async () => {
    const { retry, refuse } = await tryAgainAndBeRefused();
    const logout = page.getByRole("button", { name: t("session.logout") }).element() as HTMLElement;
    // What had the focus when the button had gone, before the picker gives it to the row: nothing.
    const between: (Element | null)[] = [];
    const watch = new MutationObserver(() => {
      if (!retry.isConnected && between.length === 0) {
        between.push(document.activeElement);
        logout.focus();
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await refuse();
    await new Promise((resolve) => setTimeout(resolve, 100));
    watch.disconnect();
    expect(between).toEqual([document.body]);
    expect(document.activeElement).toBe(logout);
  });

  it.each([
    ["the choice's answer comes first", "choice"],
    ["the leave's answer comes first", "leave"],
  ] as const)(
    "stays in the company that the tab chose while a leave of the session's company ran, and tells no tab of an end, when %s",
    async (_case, first) => {
      // The server's one session: a choice moves it, and a leave ends it only while it works in the company left.
      let current: Session | undefined = SESSION_IN_COMPANY;
      const left = deferred<undefined>();
      const chosen = deferred<Session>();
      const client = fakeClient({
        getSession: () => (current === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(current)),
        getLoginMethods: () => Promise.resolve(NO_METHODS),
        getOperatorLinks: () => Promise.resolve(NO_LINKS),
        getMe: () => Promise.resolve(meIn(SESSION_IN_B, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
        selectCompany: () => {
          current = SESSION_IN_B;
          return chosen.promise;
        },
        leaveCompany: async () => {
          await left.promise;
          if (current?.company?.id === COMPANY.id) {
            current = undefined;
          }
        },
      });
      const app = await renderApp(client, "/companies");
      const other = new BroadcastChannel(TAB_CHANNEL);
      const heard: unknown[] = [];
      other.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (isNews(event.data)) {
          heard.push(event.data);
        }
      });
      await leave(COMPANY);
      await rowOf(COMPANY_B.name).click();
      /** The frame at Startsida: the address that the screen shows, and the page's heading, which the picker lacks. The frame's file loads first. */
      const inFrame = async () => {
        await expect.poll(() => app.location()).toBe("/");
        await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
      };
      // The server took the choice of B before the leave of A, so the session lives on in B.
      if (first === "choice") {
        chosen.resolve(SESSION_IN_B);
        await inFrame();
        left.resolve(undefined);
      } else {
        left.resolve(undefined);
        await new Promise((resolve) => setTimeout(resolve, 100));
        chosen.resolve(SESSION_IN_B);
      }
      await inFrame();
      // Nothing changes afterwards: the read after the leave finds the session in B.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(app.location()).toBe("/");
      expect(page.getByRole("button", { name: t("login.submit") }).elements()).toEqual([]);
      expect(current).toEqual(SESSION_IN_B);
      expect(heard).toEqual([{ news: "company" }]);
      other.close();
    },
  );

  it("keeps the session that lives on after a leave of its company, when another tab chose another company meanwhile", async () => {
    let current: Session | undefined = SESSION_IN_COMPANY;
    let member: readonly Company[] = [COMPANY, COMPANY_B];
    const left = deferred<undefined>();
    const getSession = vi.fn(() => (current === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(current)));
    const client = fakeClient({
      getSession,
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: async () => {
        await left.promise;
        member = [COMPANY_B];
        if (current?.company?.id === COMPANY.id) {
          current = undefined;
        }
      },
    });
    const app = await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    const reads = getSession.mock.calls.length;
    const heard: unknown[] = [];
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    });
    await leave(COMPANY);
    // Another tab chose B before the server took the leave; its news has not come yet.
    current = SESSION_IN_B;
    left.resolve(undefined);
    // The tab reads the session, finds it in B, and stays on the picker's page.
    await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app.location()).toBe("/companies");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    expect(page.getByRole("button", { name: t("login.submit") }).elements()).toEqual([]);
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    expect(rowOf(COMPANY.name).elements()).toEqual([]);
    expect(heard).toEqual([]);
    other.close();
  });

  it("shows the login page after the person leaves the company the session works in", async () => {
    let signedIn = true;
    const client = fakeClient({
      getSession: () => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => {
        signedIn = false;
        return Promise.resolve();
      },
    });
    const app = await renderApp(client, "/companies");
    // The leave ends the session on the server, so the other tabs hear of it.
    const other = new BroadcastChannel(TAB_CHANNEL);
    const heard: unknown[] = [];
    other.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    });
    await leave(COMPANY);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
    await expect.poll(() => heard).toEqual([{ news: "signed-out" }]);
    other.close();
  });

  it("keeps the page when the read after a leave fails, and the next read that finds the session ended tells the other tabs", async () => {
    let signedIn = true;
    let failing = false;
    const getSession = vi.fn(() =>
      failing ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT()),
    );
    const client = fakeClient({
      getSession,
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      listCompanies: () => Promise.resolve(companiesPage(signedIn ? [COMPANY, COMPANY_B] : [COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => {
        signedIn = false;
        failing = true;
        return Promise.resolve();
      },
    });
    const app = await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    const other = new BroadcastChannel(TAB_CHANNEL);
    const heard: unknown[] = [];
    other.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    });
    const reads = getSession.mock.calls.length;
    await leave(COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The read failed: the page stays as it is, with no failed look.
    expect(app.location()).toBe("/companies");
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
    expect(page.getByText(t("app.session-failed")).elements()).toEqual([]);
    expect(heard).toEqual([]);
    // The tab's return reads the session again, and finds that the leave ended it.
    failing = false;
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    await expect.poll(() => heard).toEqual([{ news: "signed-out" }]);
    other.close();
  });

  it("tells no tab of an end that another tab's news brings, once the read after a leave found the session alive", async () => {
    let signedIn = true;
    let member: readonly Company[] = [COMPANY, COMPANY_B];
    const getSession = vi.fn(() => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())));
    const client = fakeClient({
      getSession,
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => {
        member = [COMPANY];
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    const other = new BroadcastChannel(TAB_CHANNEL);
    const heard: unknown[] = [];
    other.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    });
    const reads = getSession.mock.calls.length;
    // A leave of a company that the session does not work in: the read after it finds the session alive.
    await leave(COMPANY_B);
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY_B.name }))).toBeVisible();
    await expect.poll(() => getSession.mock.calls.length).toBeGreaterThan(reads);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Another tab logs out, and tells this one.
    signedIn = false;
    other.postMessage({ news: "signed-out" });
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    // The end came from another tab, which told the others: this tab tells nothing, so two tabs never echo each other.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(heard).toEqual([]);
    other.close();
  });

  it("sends one leave at a time", async () => {
    let answer: () => void = () => undefined;
    const leaveCompany = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany,
    });
    await renderApp(client, "/companies");
    await leave(COMPANY);
    await leave(COMPANY_B);
    expect(leaveCompany).toHaveBeenCalledTimes(1);
    answer();
    await expect.element(page.getByRole("status").getByText(t("companies.left", { company: COMPANY.name }))).toBeVisible();
  });

  it("shows a refused leave under its own row when the person chose to leave another company while it ran", async () => {
    const detail = t("problem.last-system-administrator");
    const answer = deferred<undefined>();
    const leaveCompany = vi.fn(() => answer.promise);
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve({ items: [choiceOf(COMPANY, "owner"), choiceOf(COMPANY_B)], total: 2 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany,
    });
    await renderApp(client, "/companies");
    await leave(COMPANY);
    // The leave runs, so this one starts nothing.
    await leave(COMPANY_B);
    expect(leaveCompany).toHaveBeenCalledTimes(1);
    answer.reject(refusal(422, "last-system-administrator", detail));
    const look = page.getByRole("listitem").filter({ hasText: COMPANY.name }).getByRole("alert");
    await expect.element(look).toHaveTextContent(detail);
    expect(look.element().getAttribute("data-look")).toBe("not-allowed");
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
  });

  it.each([
    ["a 403", () => refusal(403, "permission-missing", "Made-up detail of permission-missing."), "not-allowed"],
    ["a 429 in the warning look", () => refusal(429, "too-many-requests", "Made-up detail of too-many-requests."), "warning"],
    ["a refusal that the page has no words for", () => refusal(422, "made-up-rule", "Made-up detail of made-up-rule."), "refusal"],
  ])("shows %s under the row with the server's text, and keeps the row", async (_case, answer, look) => {
    const refused = answer();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      leaveCompany: () => Promise.reject(refused),
    });
    await renderApp(client, "/companies");
    await leave(COMPANY);
    const shown = page.getByRole("listitem").filter({ hasText: COMPANY.name }).getByRole("alert");
    await expect.element(shown).toHaveTextContent(refused.problem?.detail ?? "");
    expect(shown.element().getAttribute("data-look")).toBe(look);
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
  });
});
