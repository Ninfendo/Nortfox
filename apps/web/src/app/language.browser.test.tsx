// SPDX-License-Identifier: AGPL-3.0-only

// One language on the screen (issue #13, I26; plan 2.8): a change by "Språk"
// holds, whatever answers later. A choice of company whose answer holds the
// person as they were before the change moves the company alone, and the
// session is read then; so does a retried choice whose key gives its first
// answer again (D18). A refusal that stays on the screen, on a search field,
// or in the switcher's closed popover, follows the language, also the
// server's own text. And the change's confirmation shows in one place: the frame's, or
// the company picker's page. The people and the companies are made up.

import type { Operations, Profile, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openUserMenu } from "../../test/user-menu.ts";

const { t } = translator("sv", sv);
const { t: english } = translator("en", en);

/** A name that starts with `text`. */
const starting = (text: string) => new RegExp(`^${text}`, "u");

/** The session with its person's language in English. */
const inEnglish = (session: Session): Session => ({ ...session, user: { ...session.user, language: "en" } });

/** The app of a session that the test changes. updateMe saves the language in it, as the server does. */
async function appOf(first: Session, path: string, more: Partial<Operations> = {}) {
  await page.viewport(1280, 800);
  let session: () => Promise<Session> = () => Promise.resolve(first);
  const getSession = vi.fn(() => session());
  const app = await renderApp(
    fakeClient({
      getSession,
      getMe: () => Promise.resolve(meIn(first, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      updateMe: () => {
        session = () => Promise.resolve(inEnglish(first));
        return Promise.resolve({ user: inEnglish(first).user, twoStep: "new_device_90_days", oidcLinks: [] } as unknown as Profile);
      },
      ...more,
    }),
    path,
  );
  return {
    app,
    getSession,
    /** What the next reads of the session give. */
    next: (now: () => Promise<Session>) => {
      session = now;
    },
  };
}

/** Chooses Engelska in the user menu, and waits until the page is in English. */
async function chooseEnglish(): Promise<void> {
  await openUserMenu();
  await page.getByRole("menuitem", { name: starting(t("user-menu.language")) }).click();
  await page.getByRole("menuitemradio", { name: t("language.en") }).click();
  await expect.poll(() => document.documentElement.lang).toBe("en");
  await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
}

/** Opens the switcher and chooses COMPANY_B in it. */
async function switchToB(): Promise<void> {
  await page.getByRole("button", { name: starting(COMPANY.name) }).click();
  await page.getByRole("option", { name: starting(COMPANY_B.name) }).click();
}

/** Every language that the page has had since the call. */
function languagesSeen(): () => readonly string[] {
  const seen = [document.documentElement.lang];
  const watch = new MutationObserver(() => {
    seen.push(document.documentElement.lang);
  });
  watch.observe(document.documentElement, { attributeFilter: ["lang"] });
  return () => {
    watch.disconnect();
    return seen;
  };
}

const FAILED = () => refusal(500, "internal-error", t("problem.internal-error"));

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
  document.documentElement.lang = "sv";
});

describe("the language of a choice's older answer", () => {
  it.each(["and the session is read again", "also when that read fails"])("never takes the screen back to the language before Språk's change, %s", async (how) => {
    const chosen = deferred<Session>();
    const selectCompany = vi.fn(() => chosen.promise);
    const { getSession, next } = await appOf(SESSION_IN_COMPANY, "/", { selectCompany });
    await switchToB();
    await expect.poll(() => selectCompany.mock.calls.length).toBe(1);
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await chooseEnglish();
    const seen = languagesSeen();
    const reads = getSession.mock.calls.length;
    next(how === "also when that read fails" ? () => Promise.reject(FAILED()) : () => Promise.resolve(inEnglish(SESSION_IN_B)));
    // The server read the person for the choice before it saved the change.
    chosen.resolve(SESSION_IN_B);
    await expect.element(page.getByRole("button", { name: starting(COMPANY_B.name) })).toBeVisible();
    await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(new Set(seen())).toEqual(new Set(["en"]));
    await expect.element(page.getByRole("heading", { level: 1, name: en["start.title"] })).toBeVisible();
  });

  it("holds when Försök igen gets the key's first answer again, which is from before the change (D18)", async () => {
    const keys: string[] = [];
    const { next } = await appOf(SESSION_IN_COMPANY, "/", {
      selectCompany: (_input, { idempotencyKey }) => {
        keys.push(idempotencyKey);
        // The server took the first try, and its answer was lost on the way.
        return keys.length === 1 ? Promise.reject(FAILED()) : Promise.resolve(SESSION_IN_B);
      },
    });
    await switchToB();
    await expect.element(page.getByRole("alert").filter({ hasText: t("companies.choose-failed") })).toBeVisible();
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await chooseEnglish();
    const seen = languagesSeen();
    next(() => Promise.resolve(inEnglish(SESSION_IN_B)));
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await page.getByRole("button", { name: en["outside.retry"] }).click();
    await expect.element(page.getByRole("button", { name: starting(COMPANY_B.name) })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(seen())).toEqual(new Set(["en"]));
  });

  it("gives way to a change that another tab made, once the session is read after the choice (D41)", async () => {
    const { next } = await appOf(SESSION_IN_COMPANY, "/", { selectCompany: () => Promise.resolve(inEnglish(SESSION_IN_B)) });
    next(() => Promise.resolve(inEnglish(SESSION_IN_B)));
    await switchToB();
    await expect.element(page.getByRole("button", { name: starting(COMPANY_B.name) })).toBeVisible();
    await expect.poll(() => document.documentElement.lang).toBe("en");
  });
});

describe("a refusal that stays on the screen while the language changes", () => {
  it("shows the server's text of a refused leave in the new language, which another tab chose", async () => {
    const { next } = await appOf(SESSION, "/companies", { leaveCompany: () => Promise.reject(refusal(422, "last-system-administrator", t("problem.last-system-administrator"))) });
    await page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).click();
    await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    const look = page.getByRole("alert");
    await expect.element(look).toHaveTextContent(t("problem.last-system-administrator"));
    next(() => Promise.resolve(inEnglish(SESSION)));
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("heading", { level: 1, name: en["companies.title"] })).toBeVisible();
    await expect.element(look).toHaveTextContent(english("problem.last-system-administrator"));
    expect(document.body.textContent).not.toContain(t("problem.last-system-administrator"));
  });

  it("shows the server's text of a refused switch in the new language when the switcher opens again", async () => {
    await appOf(SESSION_IN_COMPANY, "/", { selectCompany: () => Promise.reject(refusal(409, "idempotency-key-in-use", t("problem.idempotency-key-in-use"))) });
    await switchToB();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("problem.idempotency-key-in-use"));
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await chooseEnglish();
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent(english("problem.idempotency-key-in-use"));
    expect(document.body.textContent).not.toContain(t("problem.idempotency-key-in-use"));
  });

  it("shows a refused permission in the new language, with the permission's label", async () => {
    const permission = "users:read";
    const { next } = await appOf(SESSION_IN_COMPANY, "/", { getMe: () => Promise.reject(refusal(403, "permission-missing", t("problem.permission-missing", { permission }), { permission })) });
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("not-allowed.needs", { permission: t("permission.users:read") }));
    next(() => Promise.resolve(inEnglish(SESSION_IN_COMPANY)));
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByRole("alert")).toHaveTextContent(english("not-allowed.needs", { permission: english("permission.users:read") }));
  });

  it.each(["the company picker", "the switcher"] as const)("shows the server's text of a refused search in the new language, on the search field of %s", async (place) => {
    /** The server's text of a query that it refuses, in a language. */
    const refused = (texts: typeof t) => texts("field.not-valid", { field: texts("field.subject", { pointer: "/query" }) });
    const session = place === "the switcher" ? SESSION_IN_COMPANY : SESSION;
    const { next } = await appOf(session, place === "the switcher" ? "/" : "/companies", {
      listCompanies: (input) =>
        input?.query === undefined
          ? Promise.resolve(companiesPage([COMPANY, COMPANY_B]))
          : Promise.reject(refusal(400, "invalid-request", t("problem.invalid-request"), { errors: [{ code: "invalid-value", pointer: "/query", detail: refused(t) }] })),
    });
    if (place === "the switcher") {
      await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    }
    const search = (name: string) => page.getByRole(place === "the switcher" ? "combobox" : "searchbox", { name });
    await search(t("companies.search")).fill("Lambda");
    await expect.element(search(t("companies.search"))).toHaveAccessibleDescription(refused(t));
    next(() => Promise.resolve(inEnglish(session)));
    window.dispatchEvent(new Event("focus"));
    await expect.element(search(english("companies.search"))).toHaveAccessibleDescription(refused(english));
    await expect.element(page.getByText(refused(english))).toBeVisible();
    expect(document.body.textContent).not.toContain(refused(t));
  });
});

describe("the confirmation of Språk's change", () => {
  const confirmed = () => page.getByRole("status").filter({ hasText: en["user-menu.language-is-en"] });

  it("shows in the frame alone: not again on the picker's page, nor on the way back", async () => {
    await appOf(SESSION_IN_COMPANY, "/", { selectCompany: () => Promise.resolve(inEnglish(SESSION_IN_COMPANY)) });
    await chooseEnglish();
    await expect.element(confirmed()).toBeVisible();
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await page.getByRole("link", { name: en["companies.all"] }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: en["companies.title"] })).toBeVisible();
    expect(confirmed().elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed().elements()).toEqual([]);
    // The row of the company that the session works in leads back to the frame.
    await page.getByRole("button", { name: starting(COMPANY.name) }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: en["start.title"] })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed().elements()).toEqual([]);
  });
});
