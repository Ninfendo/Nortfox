// SPDX-License-Identifier: AGPL-3.0-only

// The stack's API from outside the browser (plan 2.18): the generated
// client, through Caddy, with a fetch that keeps the cookies that the
// install sets, sends them back, and sends the install's origin with every
// request that is not a GET, as a browser does. The suite makes its
// companies and invites its people with it, and reads an answer that the
// page does not show. And the mail sink's web API, which the compose test
// gives this machine (deploy/compose-test/compose.yaml, D40): the link that
// an invitation's mail holds, the code of a new personal e-mail address, and
// the mail's text.

import { createClient, type FetchFunction, type Operations } from "@nortfox/client";

/** A setting that the compose test gives the suite (deploy/compose-test/run.sh). */
export function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set. The compose test sets it: pnpm compose:test runs the browser suite.`);
  }
  return value;
}

/** The install's origin, Caddy's HTTPS port. */
export const origin = (): string => setting("NORTFOX_COMPOSE_ORIGIN");

/** The session cookie and the device cookie (slice 2c). */
export const SESSION_COOKIE = "__Host-nortfox-session";
export const DEVICE_COOKIE = "__Host-nortfox-device";

/** A browser of the install outside Playwright: its cookies, and the client that sends them. */
export class Jar {
  readonly cookies = new Map<string, string>();

  constructor(cookies: Readonly<Record<string, string>> = {}) {
    for (const [name, value] of Object.entries(cookies)) {
      this.cookies.set(name, value);
    }
  }

  readonly fetch: FetchFunction = async (input, init) => {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set("cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    if (init.method !== undefined && init.method !== "GET" && init.method !== "HEAD") {
      headers.set("origin", origin());
    }
    const answer = await fetch(input, { ...init, headers, redirect: "manual" });
    for (const line of answer.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1).trim();
      if (value === "" || /;\s*max-age=0(?:;|$)/i.test(line)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
    return answer;
  };

  /** The client of this browser. */
  client(): Operations {
    return createClient({ baseUrl: origin(), fetch: this.fetch });
  }
}

/** One mail of the sink, as its search gives it. */
interface SinkMessage {
  readonly ID: string;
}

/** The pages of the install that a mail links to. */
type MailedPage = "/invitations/" | "/password-reset/";

/**
 * The link of a page of the install that the latest mail to `address`
 * holds, such as an invitation's: it waits for the mail, up to 30 seconds.
 */
export async function mailedLink(address: string, page: MailedPage): Promise<string> {
  return (await mailWithLink(address, page)).link;
}

/** The latest mail to `address` that holds such a link: the link, and the mail's text, whose lines end with one line feed. */
export async function mailWithLink(address: string, page: MailedPage): Promise<{ readonly link: string; readonly text: string }> {
  const wanted = new RegExp(`${origin().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${page}[A-Za-z0-9_-]+`);
  const { found, text } = await mailWith(address, wanted, `a link to ${page}`);
  return { link: found, text };
}

/** The code that the latest mail to `address` holds, a new personal e-mail address (issue #148): the six digits on a line of their own. It waits as mailedLink does. */
export async function mailedCode(address: string): Promise<string> {
  return (await mailWith(address, /^\d{6}$/mu, "a code of six digits")).found;
}

/** The latest mail to `address`, once it holds what is `wanted`, up to 30 seconds: what it holds, and its text. `what` names it when no such mail comes. */
async function mailWith(address: string, wanted: RegExp, what: string): Promise<{ readonly found: string; readonly text: string }> {
  const sink = setting("NORTFOX_E2E_MAIL");
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const search = await fetch(`${sink}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
    const { messages } = (await search.json()) as { readonly messages?: readonly SinkMessage[] };
    const latest = messages?.[0];
    if (latest !== undefined) {
      const message = (await (await fetch(`${sink}/api/v1/message/${encodeURIComponent(latest.ID)}`)).json()) as { readonly Text?: string };
      const text = (message.Text ?? "").replaceAll("\r\n", "\n");
      const found = wanted.exec(text)?.[0];
      if (found !== undefined) {
        return { found, text };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No mail to ${address} with ${what} came to the mail sink within 30 seconds.`);
}
