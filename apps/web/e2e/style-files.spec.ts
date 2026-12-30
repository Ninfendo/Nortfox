// SPDX-License-Identifier: AGPL-3.0-only

// The app's second style file, through Caddy (slice 3a, part 4;
// apps/web/src/signed-in.css): it holds the classes of the frame, the
// company picker's page and Hantera NortFox ID, and comes with each of them.
// None of the three ever shows without it, on a slow line neither, nor when
// it is gone after an upgrade: the page reloads once then
// (app/chunk-reload.tsx). A page outside the three asks for no such file.
// scripts/guards/style-files.test.ts holds the two files' rules to each
// other.

import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";
import { meTexts } from "./support/profile.ts";

const { t } = meTexts;

/** The second style file, by the name that the build gives it. */
const SECOND = /\/assets\/signed-in-[\w-]{8}\.css$/u;

/** The three, each at an address of its own, by its heading and the file of its script. */
const PAGES = [
  { path: "/", heading: t("start.title"), script: /\/assets\/frame-[\w-]{8}\.js$/u },
  { path: "/companies", heading: t("companies.title"), script: /\/assets\/companies-page-[\w-]{8}\.js$/u },
  { path: "/me/security", heading: t("me.sections.security"), script: /\/assets\/routes-[\w-]{8}\.js$/u },
] as const;

/** Signs the owner in, with a company chosen, so each of the three has something to show. */
async function signInToCompany(page: Page): Promise<void> {
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(world().alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
}

/** From the next page load on, marks in the tab's storage that a heading stood on the page while the second style file did not. */
async function watchForBare(page: Page): Promise<() => Promise<string | null>> {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("h1") !== null && ![...document.styleSheets].some((sheet) => sheet.href?.includes("/assets/signed-in-") === true)) {
        sessionStorage.setItem("made-up:bare", location.pathname);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => sessionStorage.getItem("made-up:bare"));
}

test("shows the login page with no request for it", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    asked.push(new URL(request.url()).pathname);
  });
  await page.goto("/login", { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  expect(asked.filter((path) => path.endsWith(".css"))).not.toEqual([]);
  expect(asked.filter((path) => SECOND.test(path))).toEqual([]);
});

test("shows neither the frame, the picker's page nor Hantera NortFox ID before it is there, on a slow line, at an address that is opened first", async ({ page }) => {
  await signInToCompany(page);
  const bare = await watchForBare(page);
  let release: () => void = () => undefined;
  let held = Promise.resolve();
  await page.route(SECOND, async (route) => {
    await held;
    await route.continue();
  });
  for (const { path, heading, script } of PAGES) {
    held = new Promise((resolve) => {
      release = resolve;
    });
    const asked = page.waitForRequest(SECOND);
    const came = page.waitForResponse(script);
    await page.goto(path, { waitUntil: "commit" });
    await asked;
    await (await came).finished();
    // The page's script is there, and its place still loads.
    await expect(page.locator("[data-slot=page-loading]")).toBeVisible();
    const title = page.getByRole("heading", { level: 1, name: heading });
    await expect(title).toHaveCount(0);
    release();
    await expect(title).toBeVisible();
    expect(await bare(), path).toBeNull();
  }
});

test("reloads once when it is gone, as after an upgrade, and never shows the page without it", async ({ page }) => {
  await signInToCompany(page);
  const bare = await watchForBare(page);
  let asks = 0;
  await page.route(SECOND, async (route) => {
    asks += 1;
    await (asks === 1 ? route.fulfill({ status: 404, headers: { "cache-control": "no-cache" }, body: "" }) : route.continue());
  });
  let pageLoads = 0;
  page.on("request", (request) => {
    pageLoads += request.isNavigationRequest() ? 1 : 0;
  });
  await page.goto("/me/security");
  await expect(page.getByRole("heading", { level: 1, name: t("me.sections.security") })).toBeVisible();
  expect(asks).toBe(2);
  expect(pageLoads).toBe(2);
  expect(await bare()).toBeNull();
});
