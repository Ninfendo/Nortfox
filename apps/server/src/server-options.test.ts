// SPDX-License-Identifier: AGPL-3.0-only

// The options that the server's start gives the app (main.ts). The passwords
// are hashed at the production cost, so a change of the start that lowers it
// fails here. The install's public origin is the one browser origin that
// /v1 and /mcp allow, the install's mail goes through its SMTP server only
// when it has one set up, and the app builds from the options.

import { describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, untouchedDatabase } from "../test/api.ts";
import { createApp } from "./app.ts";
import { PRODUCTION_PASSWORD_COST } from "./auth/password.ts";
import type { ServerConfig } from "./config.ts";
import { smtpSettingsOf } from "./mail/smtp.ts";
import { serverAppOptions } from "./server-options.ts";

const CONFIG: ServerConfig = { publicOrigin: "https://nortfox.example", installKey: TEST_INSTALL_KEY, smtp: undefined, trustProxy: true };

describe("the options the server gives the app", () => {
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

  it("build the app, with the registry and the server's own handlers", () => {
    const app = createApp(serverAppOptions(CONFIG, untouchedDatabase()));
    expect(app.registry.length).toBeGreaterThan(0);
  });
});
