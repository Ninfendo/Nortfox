// SPDX-License-Identifier: AGPL-3.0-only

// getOperatorLinks (issue 245): the addresses of the operator's privacy
// notice and terms, each only when the install has set it. Anyone gets them,
// with no credential and with the cookie of a session that has ended, and
// the database is asked nothing: the login page and the invitation page call
// it before sign-in. Its MCP tool gives the same answer. The settings
// themselves have their tests in config.test.ts.

import type { OperatorLinks } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { MCP_ERAS, buildTestApp, callTool, mcpClient, principalOf, testResolver, untouchedDatabase } from "../../../test/api.ts";
import { newToken } from "../../auth/tokens.ts";
import { credentialResolver } from "../../auth/resolver.ts";

const PRIVACY_NOTICE = "https://operator.example/integritet";
const TERMS = "https://operator.example/villkor";

/** The answers: neither address, each alone, and both. */
const ANSWERS: readonly (readonly [string, OperatorLinks])[] = [
  ["neither", {}],
  ["the privacy notice alone", { privacyNotice: PRIVACY_NOTICE }],
  ["the terms alone", { terms: TERMS }],
  ["both", { privacyNotice: PRIVACY_NOTICE, terms: TERMS }],
];

/** GET /v1/operator-links on an install with these links, whose resolver is the server's own, over a database that must not be asked. */
async function linksOf(operatorLinks: OperatorLinks | undefined, headers: Readonly<Record<string, string>> = {}): Promise<{ readonly status: number; readonly body: unknown; readonly asked: readonly string[] }> {
  const database = untouchedDatabase();
  const resolve = credentialResolver({ database, now: () => new Date("2090-03-15T10:00:00.000Z") });
  const app = buildTestApp({ database, resolve, ...(operatorLinks === undefined ? {} : { operatorLinks }) });
  const response = await app.hono.request("/v1/operator-links", { headers });
  return { status: response.status, body: await response.json(), asked: database.asked };
}

describe("getOperatorLinks", () => {
  it.each(ANSWERS)("gives %s with no credential, and asks the database nothing", async (_what, operatorLinks) => {
    expect(await linksOf(operatorLinks)).toEqual({ status: 200, body: operatorLinks, asked: [] });
  });

  it("gives neither on an install that says nothing of them", async () => {
    expect(await linksOf(undefined)).toEqual({ status: 200, body: {}, asked: [] });
  });

  it("answers the cookie of a session that has ended, and one of no session's form, as it answers no credential", async () => {
    const links = { privacyNotice: PRIVACY_NOTICE, terms: TERMS };
    for (const cookie of [`__Host-nortfox-session=${newToken("session")}`, "__Host-nortfox-session=ended"]) {
      expect(await linksOf(links, { cookie }), cookie).toEqual({ status: 200, body: links, asked: [] });
    }
  });

  it.each(MCP_ERAS)("gives the same answer as an MCP tool to a token with no scope and no permission (%s)", async (era) => {
    for (const [, operatorLinks] of ANSWERS) {
      const database = untouchedDatabase();
      const nobody = await principalOf("0c5a1f0e-3b7d-4a3e-9d1c-5f0a2b7c9d11", { permissions: [] });
      const app = buildTestApp({ database, resolve: testResolver({ nobody }), operatorLinks });
      const client = await mcpClient(app, { era, token: "nobody" });
      expect(await callTool(client, "getOperatorLinks")).toEqual({ isError: false, structured: operatorLinks });
      expect(database.asked).toEqual([]);
      await client.close();
    }
  });
});
