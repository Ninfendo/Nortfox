// SPDX-License-Identifier: AGPL-3.0-only

// The company picker through Caddy (issue #13: I15, I16, I17, I19, I21,
// I22 and I25; plan 2.5). The owner has fourteen companies; the global
// setup invited a member to Testbolaget Alfa AB and an auditor to
// Testbolaget Beta AB, through the mail sink. The fixture fails each test
// on a request that the app must not make and on a violation of the CSP.
// The texts come from the catalogue.

import { randomUUID } from "node:crypto";
import { ApiError } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { sessionOf, signIn, world } from "./support/people.ts";
import { Jar, SESSION_COOKIE } from "./support/stack.ts";

const { t } = translator("sv", sv);

const rowOf = (name: string) => ({ name: new RegExp(`^${name}`) });

test("fourteen companies, searched by name and by organisation number with and without the hyphen (I15)", async ({ page }) => {
  const { alfa, beta, others } = world();
  await signIn(page, "owner");
  const all = page.getByRole("region", { name: t("companies.all") });
  await expect(all.getByRole("listitem")).toHaveCount(14);
  for (const company of [alfa, beta, ...others]) {
    await expect(all.getByRole("button", rowOf(company.name))).toHaveCount(1);
  }
  const search = page.getByRole("searchbox", { name: t("companies.search") });
  for (const query of ["Testbolaget Beta", beta.organizationNumber, beta.organizationNumber.replace("-", "")]) {
    // The page asks once the person has paused, and shows the last answer until then: the checks wait for this
    // query's own answer, so they never pass on the last query's list.
    const answered = page.waitForResponse((answer) => {
      const url = new URL(answer.url());
      return url.pathname === "/v1/companies" && url.searchParams.get("query") === query;
    });
    await search.fill(query);
    expect((await answered).status()).toBe(200);
    await expect(all.getByRole("listitem")).toHaveCount(1);
    await expect(all.getByRole("button", rowOf(beta.name))).toBeVisible();
  }
});

test("lands on Startsida after a choice, and Senaste shows the three companies chosen last (I16, I22)", async ({ page }) => {
  const { others } = world();
  await signIn(page, "owner");
  const chosen = others.slice(0, 3);
  for (const company of chosen) {
    await page.goto("/companies");
    await page.getByRole("region", { name: t("companies.all") }).getByRole("button", rowOf(company.name)).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  }
  await page.goto("/companies");
  const recent = page.getByRole("region", { name: t("companies.recent") }).getByRole("listitem");
  await expect(recent).toHaveCount(3);
  for (const [place, company] of chosen.toReversed().entries()) {
    await expect(recent.nth(place).getByRole("button", rowOf(company.name))).toBeVisible();
  }
});

test("gives an invited person the same refusal for another person's company as for an id that does not exist (I19)", async ({ page }) => {
  const { alfa, beta } = world();
  await signIn(page, "member");
  const shown = page.getByRole("region", { name: t("companies.all") }).getByRole("listitem");
  await expect(shown).toHaveCount(1);
  await expect(shown.getByRole("button", rowOf(alfa.name))).toBeVisible();
  const client = new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
  const refusalOf = async (companyId: string) => {
    try {
      await client.selectCompany({ companyId }, { idempotencyKey: randomUUID() });
    } catch (error) {
      if (error instanceof ApiError) {
        const { status, problem } = error;
        return { status, code: problem?.code, detail: problem?.detail, pointer: problem?.pointer };
      }
      throw error;
    }
    throw new Error("The choice of a company where the person is no member was not refused.");
  };
  const another = await refusalOf(beta.id);
  expect({ ...another, detail: undefined }).toEqual({ status: 422, code: "company-not-available", detail: undefined, pointer: "/companyId" });
  expect(another.detail).toEqual(expect.any(String));
  expect(await refusalOf(randomUUID())).toEqual(another);
});

test("lets an invited person leave the company, which leaves the picker, and refuses the last system administrator (I21, I17)", async ({ page }) => {
  const { alfa } = world();
  await signIn(page, "member");
  await page.getByRole("button", { name: t("companies.row-menu", { company: alfa.name }) }).first().click();
  await page.getByRole("menuitem", { name: t("companies.leave") }).click();
  await expect(page.getByRole("status").getByText(t("companies.left", { company: alfa.name }))).toBeVisible();
  await expect(page.getByText(t("companies.none"))).toBeVisible();
  await expect(page.getByRole("button", { name: t("session.logout") })).toBeVisible();

  await page.getByRole("button", { name: t("session.logout") }).click();
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await signIn(page, "owner");
  const row = page.getByRole("region", { name: t("companies.all") }).getByRole("listitem").filter({ hasText: alfa.name });
  await row.getByRole("button", { name: t("companies.row-menu", { company: alfa.name }) }).click();
  await page.getByRole("menuitem", { name: t("companies.leave") }).click();
  await expect(row.getByRole("alert")).toHaveAttribute("data-look", "not-allowed");
  await expect(row.getByRole("button", rowOf(alfa.name))).toBeVisible();
});

test("lets an invited auditor sign in, pick the company and see the frame (I25)", async ({ page }) => {
  const { beta } = world();
  await signIn(page, "auditor");
  // The frame reads the auditor's permissions in the company, and shows its failed look when it cannot.
  const me = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/me");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", rowOf(beta.name)).click();
  expect((await me).status()).toBe(200);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await expect(page.getByRole("navigation", { name: t("frame.menu") }).getByRole("link", { name: t("start.title") })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();
  await expect(page.getByText(t("frame.me-failed"))).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
