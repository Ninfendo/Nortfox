// SPDX-License-Identifier: AGPL-3.0-only

// The consent page for an MCP client through Caddy (issue #13, W1 and W2,
// and this page's halves of I35 and I38; plan 2.17). The MCP SDK's client
// starts its login against the stack, and the person's browser opens the
// consent page with the request's login cookie (support/mcp.ts). The owner
// signs in on the page, after a wrong password, chooses the company and
// approves; a click at once after the page shows approves nothing. The spec
// holds the page's clock still but for 100 ms, in which the browser draws
// the page and the gate's second starts, so a slow machine cannot let that
// second pass first. The browser goes back to the client, the one request
// to another origin, which the spec answers itself, and the client takes
// its tokens. Kontoaktivitet names the client as the application of both
// sign-ins on the page, and the web app as that of a sign-in on the login
// page in another tab, which leaves the page's request working. Nothing of
// the page keeps the id, the answer or a password. Each document carries
// D23's CSP, and axe finds no violation in light and in dark, signed out
// and signed in. The fixture fails each test on a request that the app must
// not make, and on a violation of the CSP. The texts come from the
// catalogue. The client's names are made up.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { CLIENT_ORIGIN, startAuthorization } from "./support/mcp.ts";
import { roomFor } from "./support/pace.ts";
import { bringDevice, expectCsp, expectNoAxeViolations, signInHere } from "./support/pages.ts";
import { sessionOf, world } from "./support/people.ts";
import { Jar, SESSION_COOKIE, origin } from "./support/stack.ts";
import { keptBy } from "./support/traces.ts";

const { t } = translator("sv", sv);

// The one way out of the consent page: back to the MCP client, on this machine.
test.use({ wayOut: [CLIENT_ORIGIN] });

/** The request's page, signed in. */
const requestShown = (page: Page) => expect(page.getByRole("heading", { level: 1, name: t("consent.title") })).toBeVisible();

/** Answers the client's redirect, where nothing listens, and gives the address that the browser went to. */
async function answerTheClient(page: Page): Promise<() => URL> {
  let back: URL | undefined;
  await page.context().route(`${CLIENT_ORIGIN}/**`, async (route) => {
    back = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="sv"><title>Testklienten</title><link rel="icon" href="data:,"><p>Klar</p></html>' });
  });
  return () => {
    if (back === undefined) {
      throw new Error("The browser did not go back to the MCP client.");
    }
    return back;
  };
}

/** Chooses the company, lets the page's gate open (D42), and approves. */
async function approveFor(page: Page, company: string): Promise<void> {
  await page.getByRole("radio", { name: new RegExp(`^${company}`) }).click();
  await page.waitForTimeout(1_100);
  await page.getByRole("button", { name: t("consent.approve") }).click();
  await page.waitForURL(`${CLIENT_ORIGIN}/**`);
}

test("Kontoaktivitet names the client: an MCP client's login through the consent page, a sign-in on the page after a wrong password, the company chosen, approved, and back to the client (W1, W2, I35, I38)", async ({ page, context }) => {
  const { owner, alfa } = world();
  const clientName = "Testklienten i webbsviten";
  const flow = await startAuthorization(clientName);
  await flow.giveTo(context);
  await bringDevice(page, owner);
  const site = new URL(origin()).origin;
  const others: string[] = [];
  const approvals: string[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== site) {
      others.push(url.href);
    }
    if (url.pathname.endsWith("/approve")) {
      approvals.push(url.pathname);
    }
  });
  const backAddress = await answerTheClient(page);
  await page.clock.install();
  const wrongPassword = "ett lösenord som inte är ägarens";

  // Signed out: the page's own form, which carries the request's id.
  expectCsp(await page.goto(flow.address));
  await expect(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
  await expect(page.getByText(t("consent.sign-in-intro"))).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByLabel(t("login.identifier")).fill(owner.email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(wrongPassword);
  await roomFor(1);
  await page.getByRole("button", { name: t("login.submit") }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  // The page's clock stands still from before the request's page shows until the click at once has had its answer, but
  // for the 100 ms below: the gate counts its second from the page's first frame, which waits for that clock too.
  await page.clock.pauseAt(new Date(Date.now() + 10_000));
  await signInHere(page, owner, () => requestShown(page), "owner");

  // A click at once after the page shows does nothing: not even the missing company's text.
  const approve = page.getByRole("button", { name: t("consent.approve") });
  await expect(approve).toBeVisible();
  await page.clock.runFor(100);
  await approve.click();
  await page.waitForTimeout(200);
  await expect(page.getByText(t("consent.choose-company"))).toHaveCount(0);
  expect(approvals).toEqual([]);
  await page.clock.resume();

  await expect(page.getByText(clientName, { exact: true })).toBeVisible();
  await expect(page.getByText(`${t("consent.sends-back-to")} 127.0.0.1`)).toBeVisible();
  await expect(page.getByRole("region", { name: t("signed-in.label") }).getByText(owner.email)).toBeVisible();
  await expectNoAxeViolations(page);
  await approveFor(page, alfa.name);
  expect(approvals).toHaveLength(1);

  // The client gets its code, and with it its tokens: its tool gives the company chosen.
  const back = backAddress();
  expect(`${back.origin}${back.pathname}`).toBe(`${CLIENT_ORIGIN}/callback`);
  expect(back.searchParams.get("iss")).toBe(origin());
  expect(await flow.finish(back)).toBe(alfa.id);
  expect(others).toEqual([back.href]);

  // Kontoaktivitet names the client as the application of the failed sign-in and of the sign-in on the page (W2).
  const session = await sessionOf(page);
  const { events } = await new Jar({ [SESSION_COOKIE]: session }).client().listMyActivity();
  const signIns = events.filter((event) => event.kind === "sign-in").slice(0, 2);
  expect(signIns.map(({ details }) => ({ outcome: details.outcome, application: details.application, clientName: details.clientName }))).toEqual([
    { outcome: "succeeded", application: "mcp-client", clientName },
    { outcome: "failed", application: "mcp-client", clientName },
  ]);

  // Back on the page, the request is used up, and nothing of the page keeps its id, the code, the redirect or a password.
  await page.goBack();
  await expect(page.getByText(t("consent.request-invalid"))).toBeVisible();
  const kept = await keptBy(page);
  for (const secret of [flow.requestId, back.href, back.searchParams.get("code") ?? "", back.searchParams.get("state") ?? "", owner.password, wrongPassword]) {
    expect(secret).not.toBe("");
    expect(kept.text.includes(secret), "a secret of the request or a password is kept").toBe(false);
  }
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
});

test("a sign-in on the login page in another tab of the browser names no client, and leaves the page's request working (W2)", async ({ page, context }) => {
  const { alfa } = world();
  const clientName = "Testklienten med två flikar";
  const flow = await startAuthorization(clientName);
  await flow.giveTo(context);
  await bringDevice(page, world().owner);
  await answerTheClient(page);
  expectCsp(await page.goto(flow.address));
  await signInHere(page, world().owner, () => requestShown(page), "owner");

  // The other tab logs out, so the page shows its form for the same request; then it signs in on the login page.
  const other = await context.newPage();
  await other.goto("/companies");
  await other.getByRole("button", { name: t("session.logout") }).click();
  await expect(other.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: t("consent.sign-in-title") })).toBeVisible();
  await signInHere(other, world().owner, () => expect(other.getByRole("heading", { name: t("companies.title") })).toBeVisible(), "owner");

  // The page hears the sign-in, and its request still works.
  await page.bringToFront();
  await requestShown(page);
  await approveFor(page, alfa.name);

  const { events } = await new Jar({ [SESSION_COOKIE]: await sessionOf(other) }).client().listMyActivity();
  const signIns = events.filter((event) => event.kind === "sign-in").slice(0, 2);
  expect(signIns.map(({ details }) => ({ application: details.application, clientName: details.clientName }))).toEqual([
    { application: "web", clientName: undefined },
    { application: "mcp-client", clientName },
  ]);
});
