// SPDX-License-Identifier: AGPL-3.0-only

// The options that the server's start gives the app (main.ts), from the
// server's settings and its database. The resolver reads an API token or the
// browser's session cookie on /v1, an MCP client's token on /mcp, and a
// compatible client's on /3 (auth/resolver.ts). A list's cursors are signed
// with a key made at start, so a cursor lasts as long as the process. So is
// the key that signs the compatible API's access tokens
// (modules/compatible-api/login/jwt.ts), but the server looks a token up and
// never checks its signature, so a token outlives the key. The install's
// public origin is the one browser origin that /v1 and /mcp allow. The
// passwords are hashed at the production cost (auth/password.ts), which this
// module's test pins: a change here that lowers it fails there. Every error
// goes to the safe report (api/report.ts). The install's mail goes through
// its SMTP server, when it has one set up (mail/smtp.ts), its BankID
// sign-ins through its BankID provider, when its settings set one up
// (config.ts), and its OIDC sign-ins through the providers of its providers
// file, with openid-client's own fetch and https alone
// (modules/auth/oidc.ts).

import { randomBytes } from "node:crypto";
import { reportSafely } from "./api/report.ts";
import type { AppOptions } from "./app.ts";
import { PasswordHasher } from "./auth/password.ts";
import { credentialResolver } from "./auth/resolver.ts";
import type { ServerConfig } from "./config.ts";
import type { Database } from "./db/database.ts";
import { smtpMailer } from "./mail/smtp.ts";
import { OidcProviders } from "./modules/auth/oidc.ts";
import { newSigningKey } from "./modules/compatible-api/login/jwt.ts";
import { readServerVersion } from "./version.ts";

/** The server's clock: the system's. */
export function systemClock(): Date {
  return new Date();
}

/** The options of the app that the server serves. */
export function serverAppOptions(config: ServerConfig, database: Database): AppOptions {
  return {
    version: readServerVersion(),
    resolve: credentialResolver({ database, now: systemClock }),
    database,
    cursorKey: randomBytes(32),
    accessTokenKey: newSigningKey(),
    installKey: config.installKey,
    allowedOrigins: [config.publicOrigin],
    publicOrigin: config.publicOrigin,
    trustProxy: config.trustProxy,
    passwordHasher: new PasswordHasher(),
    now: systemClock,
    report: reportSafely,
    ...(config.smtp === undefined ? {} : { mail: { mailer: smtpMailer(config.smtp), publicOrigin: config.publicOrigin } }),
    ...(config.bankId === undefined ? {} : { bankId: config.bankId }),
    oidc: new OidcProviders(config.oidc),
    brandLogos: config.brandLogos,
    operatorLinks: config.operatorLinks,
  };
}
