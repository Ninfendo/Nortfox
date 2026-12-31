// SPDX-License-Identifier: AGPL-3.0-only

// The app's second style file, through Caddy (slice 3a, part 4;
// apps/web/src/signed-in.css): it holds the classes of the frame, the
// company picker's page and Hantera NortFox ID, and comes with each of them.
// None of the three ever shows without it, on a slow line neither, nor when
// it is gone after an upgrade: the page reloads once then, and shows no
// failure before the new page has come, also when the page's script is gone
// too (app/chunk-reload.tsx). A page outside the three asks for no such file.
// scripts/guards/style-files.test.ts holds each page outside to that, and
// the two files' rules to each other.

import type { Page, Route } from "@playwright/test";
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
  { path: "/me/security", heading: t("me.page.title"), script: /\/assets\/routes-[\w-]{8}\.js$/u },
] as const;

/** Signs the owner in, with a company chosen, so each of the three has something to show. */
async function signInToCompany(page: Page): Promise<void> {
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(world().alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
}

/**
 * From the next page load on, marks in the tab's storage that a heading
 * stood on the page while the second style file did not, or that the page
 * said that it could not be loaded. The browser keeps the link of a file
 * that got 404 among the page's style sheets, with no rules in it.
 */
async function watchForWrong(page: Page): Promise<() => Promise<string | null>> {
  await page.addInitScript((failed) => {
    new MutationObserver(() => {
      const styled = [...document.styleSheets].some((sheet) => sheet.href?.includes("/assets/signed-in-") === true && sheet.cssRules.length > 0);
      if (document.querySelector("h1") !== null && !styled) {
        sessionStorage.setItem("made-up:wrong", `${location.pathname} without its style file`);
      } else if ([...document.querySelectorAll("[role=alert]")].some((look) => look.textContent.includes(failed))) {
        sessionStorage.setItem("made-up:wrong", `${location.pathname} with a failure`);
      }
    }).observe(document, { childList: true, subtree: true });
  }, t("app.page-failed"));
  return () => page.evaluate(() => sessionStorage.getItem("made-up:wrong"));
}

/**
 * How long the style file is held back once the page's script has come, and
 * the reload's page once it is asked for: longer than the 300 ms for which
 * React keeps what shows while a page loads. So a page that would show
 * without its style file, or say that it could not be loaded, has the time
 * to do it before the test looks.
 */
const HELD_MS = 1_500;

/** Waits for as long as that. */
const held = () => new Promise((resolve) => setTimeout(resolve, HELD_MS));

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
  const wrong = await watchForWrong(page);
  let release: () => void = () => undefined;
  let released = Promise.resolve();
  await page.route(SECOND, async (route) => {
    await released;
    await route.continue();
  });
  for (const { path, heading, script } of PAGES) {
    released = new Promise((resolve) => {
      release = resolve;
    });
    const asked = page.waitForRequest(SECOND);
    const came = page.waitForResponse(script);
    await page.goto(path, { waitUntil: "commit" });
    await asked;
    await (await came).finished();
    await held();
    // The page's script has been there for long enough to show the page, and its place still loads.
    await expect(page.locator("[data-slot=page-loading]")).toBeVisible();
    const title = page.getByRole("heading", { level: 1, name: heading });
    await expect(title).toHaveCount(0);
    expect(await wrong(), path).toBeNull();
    release();
    await expect(title).toBeVisible();
    expect(await wrong(), path).toBeNull();
  }
});

for (const { gone, script } of [
  { gone: "it is gone", script: false },
  { gone: "it is gone, and the page's script too", script: true },
]) {
  test(`reloads once when ${gone}, as after an upgrade, and until the new page comes shows neither the page without it nor a failure`, async ({ page }) => {
    await signInToCompany(page);
    const wrong = await watchForWrong(page);
    const { path, heading, script: file } = PAGES[2];
    let pageLoads = 0;
    let asks = 0;
    // The files are gone for the page that was open, also while its reload is on its way. The new page has its own.
    let anew = false;
    const answer = (route: Route) => (anew ? route.continue() : route.fulfill({ status: 404, headers: { "cache-control": "no-cache" }, body: "" }));
    await page.route(path, async (route) => {
      pageLoads += 1;
      if (pageLoads > 1) {
        await held();
        anew = true;
      }
      await route.continue();
    });
    await page.route(SECOND, async (route) => {
      asks += 1;
      await answer(route);
    });
    if (script) {
      await page.route(file, answer);
    }
    await page.goto(path, { waitUntil: "commit" });
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    expect(await wrong()).toBeNull();
    expect(asks).toBe(2);
    expect(pageLoads).toBe(2);
  });
}
