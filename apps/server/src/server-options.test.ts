// SPDX-License-Identifier: AGPL-3.0-only

// The options that the server's start gives the app (main.ts). The resolver
// is the credential resolver over the server's database: a request with a
// credential goes to its lookup there, and one without names no actor. The
// passwords are hashed at the production cost, so a change of the start
// that lowers it fails here. The install's public origin is the one browser
// origin that /v1 and /mcp allow, the install's mail goes through its SMTP
// server only when it has one set up, and the app builds from the options.
// auth/api-token.test.ts and the database tests of the sessions and the
// tokens run the resolver itself.

import { describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, untouchedDatabase } from "../test/api.ts";
import { createApp } from "./app.ts";
import { PRODUCTION_PASSWORD_COST } from "./auth/password.ts";
import { newToken } from "./auth/tokens.ts";
import type { ServerConfig } from "./config.ts";
import type { Channel, Database, LookupQueryable, LookupWork } from "./db/database.ts";
import { smtpSettingsOf } from "./mail/smtp.ts";
import type { BankIdProvider } from "./modules/auth/bankid/provider.ts";
import { serverAppOptions } from "./server-options.ts";

const CONFIG: ServerConfig = {
  publicOrigin: "https://nortfox.example",
  installKey: TEST_INSTALL_KEY,
  smtp: undefined,
  trustProxy: true,
  bankId: undefined,
  bankIdCertificateEnd: undefined,
  oidc: [],
  brandLogos: [],
  operatorLinks: {},
};

/** A database whose every lookup finds nothing. It records each lookup's channel and the queries asked in it, and fails the test on anything else. */
function emptyLookups(): { readonly database: Database; readonly asked: readonly string[] } {
  const asked: string[] = [];
  const tx = {
    query: (text: string) => {
      asked.push(text);
      return Promise.resolve({ rows: [] });
    },
    actAs: () => Promise.reject(new Error("The lookup found nothing, so it acts as nobody.")),
    enter: () => Promise.reject(new Error("The lookup found nothing, so it enters no company.")),
  } as unknown as LookupQueryable;
  const database: Database = {
    ...untouchedDatabase(),
    lookup: async <T>(channel: Channel, work: LookupWork<T>): Promise<T> => {
      asked.push(`lookup on ${channel}`);
      return (await work(tx)).value;
    },
  };
  return { database, asked };
}

/** A request to the path with these headers. */
function requestTo(path: string, headers: Readonly<Record<string, string>>): Request {
  return new Request(`https://nortfox.example${path}`, { headers });
}

const SESSION_COOKIE = { cookie: `__Host-nortfox-session=${newToken("session")}` };
const API_TOKEN = { authorization: `Bearer ${newToken("apiToken")}` };
const MCP_TOKEN = { authorization: `Bearer ${newToken("mcpAccess")}` };

describe("the options the server gives the app", () => {
  it.each<[string, string, Channel, Readonly<Record<string, string>>, string]>([
    ["the browser's session cookie on /v1", "/v1/company", "rest", SESSION_COOKIE, "access.session_by_token("],
    ["an API token on /v1", "/v1/company", "rest", API_TOKEN, "access.api_token_by_token("],
    ["an MCP client's access token on /mcp", "/mcp", "mcp", MCP_TOKEN, "access.oauth_access_token_by_token("],
  ])("resolve %s through its lookup in the server's database", async (_what, path, surface, headers, lookupFunction) => {
    const { database, asked } = emptyLookups();
    expect(await serverAppOptions(CONFIG, database).resolve(requestTo(path, headers), surface)).toBeUndefined();
    expect(asked).toEqual([`lookup on ${surface}`, expect.stringContaining(lookupFunction)]);
  });

  it.each<[string, string, Channel, Readonly<Record<string, string>>]>([
    ["a request with no credential", "/v1/company", "rest", {}],
    ["the session cookie on /mcp", "/mcp", "mcp", SESSION_COOKIE],
    ["an API token on /mcp", "/mcp", "mcp", API_TOKEN],
    ["an MCP client's access token on /v1", "/v1/company", "rest", MCP_TOKEN],
  ])("name no actor for %s, and ask the database nothing", async (_what, path, surface, headers) => {
    const { database, asked } = emptyLookups();
    expect(await serverAppOptions(CONFIG, database).resolve(requestTo(path, headers), surface)).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it("hash the passwords at the production cost", () => {
    expect(serverAppOptions(CONFIG, untouchedDatabase()).passwordHasher?.cost).toEqual(PRODUCTION_PASSWORD_COST);
  });

  it("allow the public origin alone, and carry the install secret, the proxy setting and the database", () => {
    const database = untouchedDatabase();
    const options = serverAppOptions(CONFIG, database);
    expect(options.allowedOrigins).toEqual(["https://nortfox.example"]);
    expect(options.publicOrigin).toBe("https://nortfox.example");
    expect(options.installKey).toBe(TEST_INSTALL_KEY);
    expect(options.trustProxy).toBe(true);
    expect(options.database).toBe(database);
    expect(options.now?.()).toBeInstanceOf(Date);
    // A cursor key made at start, so a cursor lasts as long as the process.
    expect(options.cursorKey).toHaveLength(32);
    expect(serverAppOptions(CONFIG, database).cursorKey).not.toEqual(options.cursorKey);
  });

  it("set up the install's mail only when it has an SMTP server, with the links at the public origin", () => {
    expect(serverAppOptions(CONFIG, untouchedDatabase()).mail).toBeUndefined();
    const smtp = smtpSettingsOf({ NORTFOX_SMTP_URL: "smtp://mail.example.com:2525", NORTFOX_MAIL_FROM: "NortFox <nortfox@example.com>" }, () => "");
    const mail = serverAppOptions({ ...CONFIG, smtp }, untouchedDatabase()).mail;
    expect(mail?.publicOrigin).toBe("https://nortfox.example");
    expect(typeof mail?.mailer.send).toBe("function");
  });

  it("give the app the install's BankID provider only when it has one", () => {
    expect(serverAppOptions(CONFIG, untouchedDatabase())).not.toHaveProperty("bankId");
    const provider: BankIdProvider = {
      start: () => Promise.reject(new Error("No BankID service is asked in this test.")),
      collect: () => Promise.reject(new Error("No BankID service is asked in this test.")),
      cancel: () => Promise.reject(new Error("No BankID service is asked in this test.")),
    };
    expect(serverAppOptions({ ...CONFIG, bankId: provider }, untouchedDatabase()).bankId).toBe(provider);
  });

  it("give the app the brands whose logo file the install serves", () => {
    expect(serverAppOptions(CONFIG, untouchedDatabase()).brandLogos).toEqual([]);
    expect(serverAppOptions({ ...CONFIG, brandLogos: ["google", "apple"] }, untouchedDatabase()).brandLogos).toEqual(["google", "apple"]);
  });

  it("give the app the addresses of the operator's privacy notice and terms", () => {
    expect(serverAppOptions(CONFIG, untouchedDatabase()).operatorLinks).toEqual({});
    const operatorLinks = { privacyNotice: "https://operator.example/integritet", terms: "https://operator.example/villkor" };
    expect(serverAppOptions({ ...CONFIG, operatorLinks }, untouchedDatabase()).operatorLinks).toEqual(operatorLinks);
  });

  it("build the app, with the registry and the server's own handlers", () => {
    const app = createApp(serverAppOptions(CONFIG, untouchedDatabase()));
    expect(app.registry.length).toBeGreaterThan(0);
  });
});
