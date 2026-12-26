// SPDX-License-Identifier: AGPL-3.0-only

// An authorization request that a spec opens for the consent page, for an
// MCP client (mcp.ts) and for a client of the compatible API
// (compatible.ts). The fixture fails a document navigation to a path of the
// server that is no operation, and neither authorization endpoint is one,
// so the endpoint is asked outside the page: a Jar asks it, as the person's
// browser would, and keeps the 303's Location, the consent page's address,
// and its login cookie, which the spec puts into the browser context. The
// server limits the endpoint's requests, so a caller first waits for its
// room (pace.ts).

import { expect, type BrowserContext } from "@playwright/test";
import { Jar, origin } from "./stack.ts";

/** The login cookie of an authorization request (slice 2c). */
const LOGIN_COOKIE = "__Host-nortfox-login";

/** An open authorization request, as the browser gets it. */
export interface OpenedRequest {
  /** The consent page's address of the request, with its query. */
  readonly address: string;
  readonly requestId: string;
  /** Puts the request's login cookie into the browser context, as the endpoint's 303 would have set it. */
  readonly giveTo: (context: BrowserContext) => Promise<void>;
}

/** Asks an authorization endpoint for `address`, in a browser of its own: the request that it opened. */
export async function openRequest(address: string): Promise<OpenedRequest> {
  const jar = new Jar();
  const opened = await jar.fetch(address, { method: "GET" });
  expect(opened.status, "the authorization endpoint's answer").toBe(303);
  const location = new URL(opened.headers.get("location") ?? "", origin());
  const loginCookie = jar.cookies.get(LOGIN_COOKIE);
  if (loginCookie === undefined) {
    throw new Error("The authorization endpoint set no login cookie.");
  }
  return {
    address: `${location.pathname}${location.search}`,
    requestId: location.searchParams.get("request") ?? "",
    giveTo: async (context) => {
      await context.addCookies([{ name: LOGIN_COOKIE, value: loginCookie, url: origin(), secure: true, httpOnly: true, sameSite: "Lax" }]);
    },
  };
}
