// SPDX-License-Identifier: AGPL-3.0-only

// The fixture's probes (issue #13, G1; issue #260): each test makes one
// fault that the fixture must find, so the test fails, and Playwright
// expects it to (test.fail). A page with no fault passes, and so does the
// one navigation that the fixture lets through, to an operation that
// answers 303. The other origin is made up, and Playwright answers it
// itself, so no request leaves the machine.

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { roomFor } from "./support/pace.ts";

const { t } = translator("sv", sv);

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("main")).toBeVisible();
});

test("passes a page with no fault, whose client asks the server", async ({ page }) => {
  const asked = page.waitForRequest((request) => new URL(request.url()).pathname === "/v1/auth/methods" && request.resourceType() === "fetch");
  await page.reload();
  await asked;
  await page.waitForLoadState("networkidle");
});

test("passes a navigation to an operation that answers 303: a refused OIDC sign-in's start lands on the login page with its code", async ({ page }) => {
  // The start is a sign-in's request, which the server limits.
  await roomFor(1);
  const start = page.waitForRequest((request) => request.isNavigationRequest() && new URL(request.url()).pathname === "/v1/auth/oidc/made-up/start");
  // As the app goes there (apps/web/src/api/navigate.ts).
  await page.evaluate(() => {
    location.assign("/v1/auth/oidc/made-up/start");
  });
  expect((await (await start).response())?.status()).toBe(303);
  await expect(page).toHaveURL(/\/login\?error=oidc-not-configured$/);
  await expect(page.getByText(t("oidc-login-refusal.oidc-not-configured"))).toBeVisible();
});

test("fails a form that posts to the path of an operation that answers 303 to a GET, since only the operation's own method is let through", async ({ page }) => {
  test.fail();
  // The server may count it as a sign-in's request.
  await roomFor(1);
  const posted = page.waitForRequest((request) => request.isNavigationRequest() && request.method() === "POST" && new URL(request.url()).pathname === "/v1/auth/oidc/made-up/start");
  await page.evaluate(() => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/v1/auth/oidc/made-up/start";
    document.body.append(form);
    form.submit();
  });
  await (await posted).response();
});

test("passes a download of a file that the page made itself", async ({ page }) => {
  const download = page.waitForEvent("download");
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["made up"]));
    link.download = "made-up.txt";
    document.body.append(link);
    link.click();
  });
  expect(new URL((await download).url()).protocol).toBe("blob:");
});

// The browser tells of a download by a link as a download alone, with no
// request, and names only the address that it ended at.

test("fails a download from the server's path", async ({ page }) => {
  test.fail();
  const download = page.waitForEvent("download");
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/v1/health";
    link.download = "";
    document.body.append(link);
    link.click();
  });
  expect(new URL((await download).url()).pathname).toBe("/v1/health");
});

test("fails a download that the server's path sends on to a page of the app", async ({ page }) => {
  test.fail();
  // The start is a sign-in's request, which the server limits.
  await roomFor(1);
  const download = page.waitForEvent("download");
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/v1/auth/oidc/made-up/start";
    link.download = "";
    document.body.append(link);
    link.click();
  });
  expect(new URL((await download).url()).pathname).toBe("/login");
});

test("fails a fetch of the server's path that is not the client's: one written by hand, with the client's own headers", async ({ page }) => {
  test.fail();
  const asked = page.waitForRequest((request) => request.url().endsWith("/v1/health"));
  await page.evaluate(async () => {
    await fetch("/v1/health", { method: "GET", headers: { accept: "application/json" } });
  });
  expect((await asked).resourceType()).toBe("fetch");
});

test("fails a fetch of the server's path that is written by hand in the app's own file, beside the client", async ({ page }) => {
  test.fail();
  await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: `${await answer.text()}\nfetch("/v1/health", { method: "GET", headers: { accept: "application/json" } });` });
  });
  const asked = page.waitForRequest((request) => request.url().endsWith("/v1/health"));
  await page.reload();
  expect((await asked).resourceType()).toBe("fetch");
});

// A document of about:blank or of srcdoc takes its base for an address from
// the page that opened it. The code catches every error, as the app's may, so
// only the request itself can fail these.
const OTHER_DOCUMENTS: readonly (readonly [name: string, fetchThere: () => Promise<void>])[] = [
  [
    "a frame of about:blank",
    async () => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      try {
        await frame.contentWindow?.fetch("/v1/health");
      } catch {
        // The probe looks at the request alone.
      }
    },
  ],
  [
    "a frame of srcdoc",
    async () => {
      const frame = document.createElement("iframe");
      frame.srcdoc = "<p>Made up</p>";
      const loaded = new Promise((resolve) => {
        frame.addEventListener("load", resolve);
      });
      document.body.append(frame);
      await loaded;
      try {
        await frame.contentWindow?.fetch("/v1/health");
      } catch {
        // The probe looks at the request alone.
      }
    },
  ],
  [
    "a window of about:blank",
    async () => {
      try {
        await window.open("about:blank")?.fetch("/v1/health");
      } catch {
        // The probe looks at the request alone.
      }
    },
  ],
];

for (const [name, fetchThere] of OTHER_DOCUMENTS) {
  test(`fails a fetch of the server's path that is written by hand through ${name}`, async ({ page, context }) => {
    test.fail();
    const asked = context.waitForEvent("request", (request) => request.url().endsWith("/v1/health"));
    await page.evaluate(fetchThere);
    expect((await asked).resourceType()).toBe("fetch");
  });
}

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
