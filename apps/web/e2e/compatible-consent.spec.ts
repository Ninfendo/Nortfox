// SPDX-License-Identifier: AGPL-3.0-only

// The consent page for a client of the compatible API, through Caddy (issue
// #14, the authorization step; docs/design/screens/login.md, section 6).
// The owner registers a program in a company of the world, and its request
// opens at the established path (support/compatible.ts). The owner signs in
// on the page, after a wrong password, picks a company from the list, which
// comes first, and takes the scopes as the program asked for them. A click
// at once after the pick approves nothing. The spec holds the page's clock
// still but for 100 ms, in which the browser draws the step and the gate's
// second starts, so a slow machine cannot let that second pass first.
// The browser goes back to the program, the one request to another origin,
// which the spec answers itself, with a code and the state as it was sent.
// The consent stands in the company picked, and the session's own company
// stays as it was, or none. Kontoaktivitet names the program as the
// application of both sign-ins on the page. A second test denies, in a
// session with a current company. Nothing of the page keeps the id, the
// answer or a password. Each document carries D23's CSP, and axe finds no
// violation in light and in dark, on each step. The program redeems its
// code at the token step, for tokens that read the company picked on /3,
// and once only. The texts come from the catalogue. The programs' names are
// made up.

import { randomUUID } from "node:crypto";
import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { ASKED, PROGRAM_ORIGIN, answerTheProgram, companyRead, openProgramRequest, redeem, registerProgram } from "./support/compatible.ts";
import { expect, test } from "./support/fixture.ts";
import { ownerClient } from "./support/invite.ts";
import { roomFor } from "./support/pace.ts";
import { bringDevice, expectCsp, expectNoAxeViolations, signInHere } from "./support/pages.ts";
import { sessionOf, signIn, world } from "./support/people.ts";
import { Jar, SESSION_COOKIE, origin } from "./support/stack.ts";
import { keptBy } from "./support/traces.ts";

const { t } = translator("sv", sv);

// The one way out of the consent page: back to the program, on this machine.
test.use({ wayOut: [PROGRAM_ORIGIN] });

/** A state with the characters that a query gives a meaning, a space and letters outside ASCII. */
const STATE = "made up & state=1 + 100 % # åäö";

const listHeading = (page: Page) => page.getByRole("heading", { level: 1, name: t("companies.title"), exact: true });
const activationHeading = (page: Page) => page.getByRole("heading", { level: 1, name: t("consent.activation-title"), exact: true });
const approve = (page: Page) => page.getByRole("button", { name: t("consent.activate"), exact: true });

/** Picks a company from the whole list. */
async function pick(page: Page, company: string): Promise<void> {
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${company}`) }).click();
  await expect(activationHeading(page)).toBeVisible();
}

/** Lets the step's gate open (D42): a second, after which the pointer moves to the button that is clicked. */
const gateOpens = (page: Page) => page.waitForTimeout(1_100);

test("a compatible client's activation: a sign-in on the page after a wrong password, the company list first, the scopes as asked, and back to the program with a code and the state, and the code gives tokens that read the company picked (L18, L7, D19, D22, D46)", async ({ page, context }) => {
  const { owner, alfa, beta } = world();
  const program = await registerProgram(await ownerClient(), alfa, "Testprogrammet i webbsviten");
  const flow = await openProgramRequest(program.clientId, STATE);
  await flow.giveTo(context);
  await bringDevice(page, world().owner);
  const site = new URL(origin()).origin;
  const others: string[] = [];
  const writes: string[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== site) {
      others.push(url.href);
    } else if (request.method() !== "GET" && !url.pathname.startsWith("/v1/auth/")) {
      writes.push(url.pathname);
    }
  });
  const backAddress = await answerTheProgram(page);
  await page.clock.install();
  const wrongPassword = "ett lösenord som inte är ägarens";

  // Signed out: the page's own form, which carries the request's id.
  expectCsp(await page.goto(flow.address));
  await expect(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
  await page.getByLabel(t("login.identifier")).fill(owner.email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(wrongPassword);
  await roomFor(1);
  await page.getByRole("button", { name: t("login.submit") }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  // Signed in: the company list, with who is signed in, and not yet what the program asks for.
  await signInHere(page, world().owner, () => expect(listHeading(page)).toBeVisible(), "owner");
  await expect(page.getByRole("region", { name: t("signed-in.label") }).getByText(owner.email)).toBeVisible();
  await expect(page.getByText(program.name)).toHaveCount(0);
  await expectNoAxeViolations(page);

  // The page's clock stands still from before the pick until the click at once has had its answer, but for the 100 ms
  // below: the gate counts its second from the step's first frame, which waits for that clock too. That click does nothing.
  await page.clock.pauseAt(new Date(Date.now() + 10_000));
  await pick(page, beta.name);
  await expect(approve(page)).toBeVisible();
  await page.clock.runFor(100);
  await approve(page).click();
  await page.waitForTimeout(200);
  expect(writes).toEqual([]);
  await page.clock.resume();

  // The scopes in the order asked, with no way to drop one. The page names no host and no company.
  await expect(page.getByText(t("consent.activation-intro", { client: program.name }))).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveText([t("scope.bookkeeping"), t("scope.companyinformation")]);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByText("127.0.0.1")).toHaveCount(0);
  await expect(page.getByText(beta.name)).toHaveCount(0);
  await expectNoAxeViolations(page);
  await gateOpens(page);
  await approve(page).click();
  await page.waitForURL(`${PROGRAM_ORIGIN}/**`);
  expect(writes).toEqual([`/v1/oauth/requests/${flow.requestId}/approve`]);

  // The program gets a code and its state, byte for byte, and no issuer.
  const back = backAddress();
  expect(`${back.origin}${back.pathname}`).toBe(`${PROGRAM_ORIGIN}/callback`);
  expect([...back.searchParams.keys()].toSorted()).toEqual(["code", "state"]);
  expect(back.searchParams.get("code")).toMatch(/^nfe_[0-9a-f]{36}$/);
  expect(back.searchParams.get("state")).toBe(STATE);
  expect(back.search.includes("+"), "a space of the state is sent as %20").toBe(false);
  expect(others).toEqual([back.href]);

  // The consent stands in the company picked, with the scopes in the order asked. The pick gave the session no company.
  const client = new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
  expect((await client.getSession()).company).toBeUndefined();
  // Kontoaktivitet names the program as the application of the failed sign-in and of the sign-in on the page.
  const { events } = await client.listMyActivity();
  const signIns = events.filter((event) => event.kind === "sign-in").slice(0, 2);
  expect(signIns.map(({ details }) => ({ outcome: details.outcome, application: details.application, clientName: details.clientName }))).toEqual([
    { outcome: "succeeded", application: "compatible-client", clientName: program.name },
    { outcome: "failed", application: "compatible-client", clientName: program.name },
  ]);
  await client.selectCompany({ companyId: beta.id }, { idempotencyKey: randomUUID() });
  const consents = (await client.listConsents()).items.map(({ kind, client: { clientId }, scopes }) => ({ kind, clientId, scopes }));
  expect(consents).toContainEqual({ kind: "user", clientId: program.clientId, scopes: [...ASKED] });

  // The program redeems its code: the tokens hold the scopes in the order asked, and read the company picked, not the session's or the program's own.
  const code = back.searchParams.get("code") ?? "";
  const tokens = await redeem(program, code);
  expect(tokens).toEqual({
    status: 200,
    type: "application/json",
    body: { access_token: expect.stringMatching(/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/), expires_in: 3600, token_type: "bearer", scope: ASKED.join(" "), refresh_token: expect.stringMatching(/^nfh_[0-9a-f]{36}$/) },
  });
  expect(await companyRead(String(tokens.body["access_token"]))).toEqual({ name: beta.name, databaseNumber: beta.databaseNumber });
  // The code works once.
  expect(await redeem(program, code)).toEqual({
    status: 400,
    type: "text/html; charset=UTF-8",
    body: { error: "invalid_grant", error_description: "Authorization code doesn't exist or is invalid for the client" },
  });

  // Back on the page, the request is used up, and nothing of the page keeps its id, the code, the redirect or a password.
  await page.goBack();
  await expect(page.getByText(t("consent.request-invalid"))).toBeVisible();
  const kept = await keptBy(page);
  for (const secret of [flow.requestId, back.href, code, STATE, owner.password, wrongPassword]) {
    expect(secret).not.toBe("");
    expect(kept.text.includes(secret), "a secret of the request or a password is kept").toBe(false);
  }
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
});

test("the company list comes first in a session with a current company too, and Avbryt sends the browser back with access_denied and the state (L18, D19)", async ({ page, context }) => {
  const { alfa, beta } = world();
  const program = await registerProgram(await ownerClient(), alfa, "Testprogrammet som nekas");
  const flow = await openProgramRequest(program.clientId, STATE);
  await signIn(page, "owner");
  const client = new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
  await client.selectCompany({ companyId: alfa.id }, { idempotencyKey: randomUUID() });
  await flow.giveTo(context);
  const backAddress = await answerTheProgram(page);

  expectCsp(await page.goto(flow.address));
  await expect(listHeading(page)).toBeVisible();
  await pick(page, beta.name);
  await gateOpens(page);
  await page.getByRole("button", { name: t("consent.cancel"), exact: true }).click();
  await page.waitForURL(`${PROGRAM_ORIGIN}/**`);
  expect(Object.fromEntries(backAddress().searchParams)).toEqual({ error: "access_denied", state: STATE });

  // The pick changed no company of the session.
  expect((await client.getSession()).company?.id).toBe(alfa.id);
});
