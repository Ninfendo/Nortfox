// SPDX-License-Identifier: AGPL-3.0-only

// The fixture's probes (issue #13, G1): each test makes one fault that the
// fixture must find, so the test fails, and Playwright expects it to
// (test.fail). A page with no fault passes. The other origin is made up,
// and Playwright answers it itself, so no request leaves the machine.

import { expect, test } from "./support/fixture.ts";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("main")).toBeVisible();
});

test("passes a page with no fault", async ({ page }) => {
  await page.waitForLoadState("networkidle");
});

test("fails a request to the server's path that is not the client's fetch: an image of /v1", async ({ page }) => {
  test.fail();
  const asked = page.waitForRequest((request) => request.url().endsWith("/v1/health"));
  await page.evaluate(() => {
    const image = new Image();
    image.src = "/v1/health";
    document.body.append(image);
  });
  await asked;
});

test("fails a request to the compatible API's path that is not the client's fetch: an image of /3", async ({ page }) => {
  test.fail();
  const asked = page.waitForRequest((request) => request.url().endsWith("/3/companyinformation"));
  await page.evaluate(() => {
    const image = new Image();
    image.src = "/3/companyinformation";
    document.body.append(image);
  });
  await asked;
});

test("fails a request to the authorization step of the compatible API that is not the client's fetch: an image of /oauth-v1", async ({ page }) => {
  test.fail();
  const asked = page.waitForRequest((request) => request.url().endsWith("/oauth-v1/auth"));
  await page.evaluate(() => {
    const image = new Image();
    image.src = "/oauth-v1/auth";
    document.body.append(image);
  });
  await asked;
});

test("fails a WebSocket to the server's path on the site's own origin", async ({ page }) => {
  test.fail();
  // A made-up page of the site's origin, which Playwright answers itself, opens the socket, as a page of the app might.
  await page.route("**/probe-socket", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: '<script>new WebSocket(location.origin.replace(/^http/, "ws") + "/v1/session");</script>' }),
  );
  const opened = page.waitForEvent("websocket");
  await page.goto("/probe-socket");
  await opened;
});

test("fails a request that a window opened by the page makes: /v1 in a popup", async ({ page }) => {
  test.fail();
  const popup = page.waitForEvent("popup");
  await page.evaluate(() => {
    window.open("/v1/session");
  });
  await (await popup).waitForLoadState();
});

// A made-up page of the site's origin, which Playwright answers itself for
// every window of the context, makes the fault in a window that the page
// opens. It asks for no path of the server, so only the watch of each new
// window can see it.

test("fails an error of the page in a window that the page opens", async ({ page, context }) => {
  test.fail();
  await context.route("**/probe-popup-error", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: '<script>throw new Error("A made-up error of the probe.");</script>' }),
  );
  const thrown = context.waitForEvent("weberror");
  await page.evaluate(() => {
    window.open("/probe-popup-error");
  });
  await thrown;
});

test("fails a WebSocket in a window that the page opens", async ({ page, context }) => {
  test.fail();
  await context.route("**/probe-popup-socket", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: '<script>new WebSocket(location.origin.replace(/^http/, "ws") + "/v1/session");</script>' }),
  );
  const opened = new Promise<void>((resolve) => {
    context.on("page", (popup) => {
      popup.on("websocket", () => {
        resolve();
      });
    });
  });
  await page.evaluate(() => {
    window.open("/probe-popup-socket");
  });
  await opened;
});

test("fails a request to another origin", async ({ page }) => {
  test.fail();
  await page.route("https://other.example/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p></p>" }));
  await page.goto("https://other.example/probe");
});

test("fails a style that the CSP refuses", async ({ page }) => {
  test.fail();
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "*{}";
    document.head.append(style);
  });
  await page.waitForFunction(() => (window.nortfoxCspViolations ?? []).length > 0);
});

test("fails a console message about the CSP, with no violation that the page records", async ({ page }) => {
  test.fail();
  // A made-up page of the site's origin, which Playwright answers itself, sets frame-ancestors in a <meta>.
  // The browser ignores it and says so on the console: only the console rule sees that, since no policy is
  // broken and the init script records nothing.
  await page.route("**/probe-console", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: `<meta http-equiv="Content-Security-Policy" content="frame-ancestors 'none'"><main></main>` }),
  );
  const told = page.waitForEvent("console", (message) => /content security policy/i.test(message.text()));
  await page.goto("/probe-console");
  await told;
  expect(await page.evaluate(() => window.nortfoxCspViolations ?? [])).toEqual([]);
});

test("fails an error of the page", async ({ page }) => {
  test.fail();
  const failed = page.waitForEvent("pageerror");
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("A made-up error of the probe.");
    }, 0);
  });
  await failed;
});
