// SPDX-License-Identifier: AGPL-3.0-only

// A client of the compatible API in the browser suite (slice 2e; issue
// #14). The owner registers it through the generated client, in a company of
// the world, and the spec opens its request at the established path,
// /oauth-v1/auth, through Caddy (authorization.ts). Its redirect goes to
// this machine, where nothing listens: the spec answers it itself. The
// program then redeems its code at the token step and reads the company on
// /3, as such a program does. Neither counts in the limit of an address
// (pace.ts). Everything is made up.

import { randomUUID } from "node:crypto";
import type { Company, NewClient, Operations } from "@nortfox/client";
import type { Page } from "@playwright/test";
import { openRequest, type OpenedRequest } from "./authorization.ts";
import { roomFor } from "./pace.ts";
import { origin } from "./stack.ts";

/** Where the program says the browser comes back: this machine, where a spec answers it. */
export const PROGRAM_ORIGIN = "http://127.0.0.1:33420";
const REDIRECT_URI = `${PROGRAM_ORIGIN}/callback`;

/** The scopes that a spec's program registers, and asks for in this order, which is not the order of the list of scopes. */
export const ASKED = ["bookkeeping", "companyinformation"] as const;

/** Registers a program as a client in `company`, which the owner's session then works in. */
export async function registerProgram(owner: Operations, company: Company, name: string): Promise<NewClient> {
  await owner.selectCompany({ companyId: company.id }, { idempotencyKey: randomUUID() });
  return owner.createClient({ name, redirectUri: REDIRECT_URI, scopes: [...ASKED], pkceRequired: false, serviceAccountsAllowed: false }, { idempotencyKey: randomUUID() });
}

/** Opens the program's request at the authorization step, with ASKED's scopes and `state`. */
export async function openProgramRequest(clientId: string, state: string): Promise<OpenedRequest> {
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT_URI, scope: ASKED.join(" "), state, access_type: "offline", response_type: "code" });
  await roomFor(1);
  return openRequest(`${origin()}/oauth-v1/auth?${query.toString()}`);
}

/** The program's exchange of its code at the token step, with its secret in HTTP Basic, and the answer: its status, its content type and its body. */
export async function redeem(program: Pick<NewClient, "clientId" | "clientSecret">, code: string): Promise<{ readonly status: number; readonly type: string | null; readonly body: Readonly<Record<string, unknown>> }> {
  const answer = await fetch(`${origin()}/oauth-v1/token`, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${program.clientId}:${program.clientSecret}`, "utf8").toString("base64")}` },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI }),
  });
  return { status: answer.status, type: answer.headers.get("content-type"), body: (await answer.json()) as Readonly<Record<string, unknown>> };
}

/** The name and the number of the company that an access token reads at /3/companyinformation. */
export async function companyRead(accessToken: string): Promise<{ readonly name: unknown; readonly databaseNumber: unknown }> {
  const answer = await fetch(`${origin()}/3/companyinformation`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (answer.status !== 200) {
    throw new Error(`/3/companyinformation answered ${String(answer.status)} ${await answer.text()}.`);
  }
  const { CompanyInformation } = (await answer.json()) as { readonly CompanyInformation: { readonly CompanyName: unknown; readonly DatabaseNumber: unknown } };
  return { name: CompanyInformation.CompanyName, databaseNumber: CompanyInformation.DatabaseNumber };
}

/** Answers the program's redirect, where nothing listens, and gives the address that the browser went to. */
export async function answerTheProgram(page: Page): Promise<() => URL> {
  let back: URL | undefined;
  await page.context().route(`${PROGRAM_ORIGIN}/**`, async (route) => {
    back = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="sv"><title>Testprogrammet</title><link rel="icon" href="data:,"><p>Klar</p></html>' });
  });
  return () => {
    if (back === undefined) {
      throw new Error("The browser did not go back to the program.");
    }
    return back;
  };
}
