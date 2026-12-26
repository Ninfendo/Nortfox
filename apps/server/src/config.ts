// SPDX-License-Identifier: AGPL-3.0-only

// The server's own settings, which main.ts reads before it starts
// (deploy/README.md). The database's are in db/connect.ts. Each one missing
// or wrong stops the start, with a message that says what to set. No message
// holds the secret.
//
// - NORTFOX_PUBLIC_ORIGIN: the origin people open NortFox at, such as
//   https://nortfox.example. It is the one origin that /v1 and /mcp allow
//   (auth/origin.ts). NortFox's cookies are Secure, which a browser keeps
//   only over https, or over http on the host's own loopback address. So the
//   origin is https, or http on localhost, 127.0.0.1 or [::1] while
//   developing.
// - NORTFOX_SECRET_KEY_FILE: the file of the install secret
//   (auth/install-key.ts). Its first line is the key id, a whole number from
//   1 to 255 written without a leading zero, and its second line is the
//   secret: at least 32 random bytes, as an even number of hexadecimal
//   digits. Nothing else is in the file but a line end after the secret.
// - NORTFOX_OLD_SECRET_KEY_FILES: after a change of install secret, the
//   files of the install's old keys, with a comma between two, each with its
//   key id and its secret on two lines as the install secret's file has
//   them. The install secret carries each by its key id, so a value sealed
//   under an old key still opens, until the rekey command has moved every
//   value off it (rekey.ts). Unset or empty, there is none. An old key file
//   of the install secret's own key id, or two of one key id, stop the start.
// - NORTFOX_SMTP_URL, NORTFOX_SMTP_PASSWORD_FILE and NORTFOX_MAIL_FROM: the
//   install's mail (mail/smtp.ts). With none of them set, the install has no
//   mailer, and the operations that send a mail refuse.
// - NORTFOX_TRUST_PROXY: 1 when a proxy that adds X-Forwarded-For, such as
//   the stack's Caddy, stands in front of the server, so the server reads a
//   request's address from the proxy's hop of that header
//   (api/rate-limit.ts); 0 or unset when none does. A client that reaches
//   the server itself could write that header as it likes.
// - NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE,
//   NORTFOX_BANKID_PASSPHRASE_FILE and NORTFOX_TEST_INSTALL: the install's
//   BankID provider over BankID's relying party API, and the mark of a test
//   install (modules/auth/bankid/settings.ts). With none of the three BankID
//   settings the install has none, and the BankID operations refuse with
//   bankid-not-configured. The test environment starts only on a test
//   install. The certificate file is read as bytes. NORTFOX_BANKID_PROVIDER
//   is gone: any value stops the start. No setting selects the fake provider
//   or the stand-in of the tests (in apps/server/test), which no file of the
//   build imports, and no setting sets BankID's address or its root.
// - NORTFOX_OIDC_PROVIDERS_FILE: the install's OIDC providers
//   (modules/auth/oidc.ts), a JSON list. With it unset the install has none,
//   and the OIDC operations refuse with oidc-not-configured. An entry whose
//   id is google, microsoft or apple is a preset, whose name and issuer
//   NortFox knows: {id, clientId, clientSecretFile} for google, the same and
//   tenants, a list of at least one tenant id, for microsoft, and {id,
//   clientId, keyFile, keyId, teamId} for apple, whose keyFile is the .p8
//   file of the key that signs its client secret. Any other entry is a
//   provider of the install's own: {id, name, issuer, clientId,
//   clientSecretFile}, with an issuer over https. A preset takes no issuer
//   and no name. An id is lower-case letters and digits in words joined by
//   hyphens, at most 64 characters, and each id comes once. A secret file
//   holds the secret on its one line.
// - NORTFOX_BRAND_LOGOS_DIR: the folder of the install's brand logo files
//   (modules/auth/brand-logos.ts): bankid.svg, google.svg, microsoft.svg and
//   apple.svg, each optional. The server checks each file at start. With it
//   unset the install has none, and each brand's button is NortFox's own.
// - NORTFOX_PRIVACY_NOTICE_URL and NORTFOX_TERMS_URL: the addresses of the
//   operator's privacy notice and terms (modules/status/operator-links.ts),
//   each optional and each alone, whole and over https. With one unset, its
//   link shows nowhere.

import { createPrivateKey, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { OIDC_PROVIDER_ID, type BrandLogo, type OperatorLinks } from "@nortfox/contract";
import { INSTALL_SECRET_MIN_BYTES, InstallKey } from "./auth/install-key.ts";
import { isOrigin } from "./auth/origin.ts";
import type { Environment } from "./db/connect.ts";
import { smtpSettingsOf, type SmtpSettings } from "./mail/smtp.ts";
import type { BankIdProvider } from "./modules/auth/bankid/provider.ts";
import { bankIdProviderOf } from "./modules/auth/bankid/settings.ts";
import { brandLogosOf, type LogoFolder } from "./modules/auth/brand-logos.ts";
import type { OidcProviderEntry } from "./modules/auth/oidc.ts";
import { operatorLinksOf } from "./modules/status/operator-links.ts";

export interface ServerConfig {
  /** The origin people open NortFox at: the one browser origin that /v1 and /mcp allow. */
  readonly publicOrigin: string;
  /** The install secret, with the old keys of its old key files. */
  readonly installKey: InstallKey;
  /** The install's SMTP settings, or undefined when it has no mail set up. */
  readonly smtp: SmtpSettings | undefined;
  /** Whether a proxy that adds X-Forwarded-For stands in front of the server. */
  readonly trustProxy: boolean;
  /** The install's BankID provider, from its BankID settings: none without them. */
  readonly bankId: BankIdProvider | undefined;
  /** The end of the install's BankID certificate, read at start, for the log's warning before it and after it: none without a provider. */
  readonly bankIdCertificateEnd: Date | undefined;
  /** The install's OIDC providers, from its providers file: none without one. */
  readonly oidc: readonly OidcProviderEntry[];
  /** The brands whose logo file the install serves, each checked: none without a logo folder. */
  readonly brandLogos: readonly BrandLogo[];
  /** The addresses of the operator's privacy notice and terms, each absent while it is unset. */
  readonly operatorLinks: OperatorLinks;
}

/** Whether a proxy stands in front of the server, from NORTFOX_TRUST_PROXY: 1 when one does, 0 or unset when none does. Throws on any other value. */
export function trustProxyOf(env: Environment): boolean {
  const value = env["NORTFOX_TRUST_PROXY"];
  if (value === undefined || value === "" || value === "0") {
    return false;
  }
  if (value !== "1") {
    throw new Error(
      `NORTFOX_TRUST_PROXY must be 1 when a proxy that adds X-Forwarded-For, such as the stack's Caddy, stands in front of the server, and 0 or unset when none does; "${value}" is neither.`,
    );
  }
  return true;
}

/** The hosts that a browser treats as this machine, where http keeps a Secure cookie. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The install's public origin, from NORTFOX_PUBLIC_ORIGIN. Throws when it is missing or wrong. */
export function publicOriginOf(env: Environment): string {
  const origin = env["NORTFOX_PUBLIC_ORIGIN"];
  if (origin === undefined || origin === "") {
    throw new Error("NORTFOX_PUBLIC_ORIGIN is not set. Set it to the origin people open NortFox at, such as https://nortfox.example.");
  }
  const url = isOrigin(origin) ? new URL(origin) : undefined;
  if (url === undefined || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new Error(`NORTFOX_PUBLIC_ORIGIN must be an origin as a browser sends it, such as https://nortfox.example, with no path; "${origin}" is not.`);
  }
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `NORTFOX_PUBLIC_ORIGIN must use https, since a browser keeps NortFox's Secure cookies only over https; "${origin}" does not. ` +
        "Only localhost, 127.0.0.1 and [::1] may use http, while developing.",
    );
  }
  return origin;
}

/** A key id: 1 to 255, with no leading zero. */
const KEY_ID = /^(?:[1-9][0-9]{0,2})$/;

/** The secret: an even number of hexadecimal digits, at least two for each of its bytes. */
const SECRET = new RegExp(`^(?:[0-9A-Fa-f]{2}){${String(INSTALL_SECRET_MIN_BYTES)},}$`);

/** A key file as it holds the key: its key id and its secret. */
interface KeyFile {
  readonly path: string;
  readonly keyId: number;
  readonly secret: Buffer;
}

/** Reads the key file at `path`, which a message names as `what`: the install secret's file, or an old key file. */
function readKeyFile(path: string, what: "install secret's file" | "old key file", readFile: (path: string) => string): KeyFile {
  let text: string;
  try {
    text = readFile(path);
  } catch {
    throw new Error(`The ${what} ${path} cannot be read.`);
  }
  // split always gives a first line, which may be empty.
  const [keyId, secret = "", ...more] = text.replace(/\r?\n$/, "").split(/\r?\n/) as [string, ...string[]];
  if (!KEY_ID.test(keyId) || Number(keyId) > 255) {
    throw new Error(`The first line of the ${what} ${path} must be its key id, a whole number from 1 to 255.`);
  }
  if (more.length > 0) {
    throw new Error(`The ${what} ${path} must hold two lines: the key id, and the secret.`);
  }
  if (!SECRET.test(secret)) {
    throw new Error(
      `The second line of the ${what} ${path} must be the secret: ` +
        `at least ${String(INSTALL_SECRET_MIN_BYTES)} random bytes as ${String(2 * INSTALL_SECRET_MIN_BYTES)} or more hexadecimal digits, an even number of them.`,
    );
  }
  return { path, keyId: Number(keyId), secret: Buffer.from(secret, "hex") };
}

/** The old key files that NORTFOX_OLD_SECRET_KEY_FILES lists, with a comma between two: none while it is unset or empty. */
function oldKeyFilesOf(env: Environment, readFile: (path: string) => string): KeyFile[] {
  const list = env["NORTFOX_OLD_SECRET_KEY_FILES"];
  if (list === undefined || list === "") {
    return [];
  }
  const paths = list.split(",").map((path) => path.trim());
  if (paths.includes("")) {
    throw new Error(
      "NORTFOX_OLD_SECRET_KEY_FILES lists an empty file name. List the old key files with a comma between two, such as /run/secrets/old-install-key-1,/run/secrets/old-install-key-2.",
    );
  }
  return paths.map((path) => readKeyFile(path, "old key file", readFile));
}

/**
 * The install secret, from the file that NORTFOX_SECRET_KEY_FILE names, with
 * the old keys of the files that NORTFOX_OLD_SECRET_KEY_FILES lists. The
 * server and the rekey command read it so. Throws on a file that is missing
 * or wrong, on an old key file of the install secret's own key id, and on
 * two old key files of one key id.
 */
export function installKeyOf(env: Environment, readFile: (path: string) => string): InstallKey {
  const keyFile = env["NORTFOX_SECRET_KEY_FILE"];
  if (keyFile === undefined || keyFile === "") {
    throw new Error("NORTFOX_SECRET_KEY_FILE is not set. Set it to the file of the install secret, as deploy/README.md says.");
  }
  const current = readKeyFile(keyFile, "install secret's file", readFile);
  const old = oldKeyFilesOf(env, readFile);
  for (const [index, file] of old.entries()) {
    if (file.keyId === current.keyId) {
      throw new Error(
        `The old key file ${file.path} has key id ${String(file.keyId)}, the install secret's own. An old key file holds a key that the install used before, under a key id of its own.`,
      );
    }
    const twin = old.slice(0, index).find((other) => other.keyId === file.keyId);
    if (twin !== undefined) {
      throw new Error(`The old key files ${twin.path} and ${file.path} both have key id ${String(file.keyId)}. Each old key has a key id of its own.`);
    }
  }
  return new InstallKey(
    current.keyId,
    current.secret,
    old.map((file) => new InstallKey(file.keyId, file.secret)),
  );
}

/**
 * The server's settings from the environment. Throws on any that is missing
 * or wrong. Files are read as text, but the BankID certificate, a PKCS#12
 * file, as bytes.
 */
export function serverConfig(
  env: Environment,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
  logoFolder?: LogoFolder,
  readBytes: (path: string) => Buffer = (path) => readFileSync(path),
): ServerConfig {
  const publicOrigin = publicOriginOf(env);
  const installKey = installKeyOf(env, readFile);
  const smtp = smtpSettingsOf(env, readFile);
  const trustProxy = trustProxyOf(env);
  const bankId = bankIdProviderOf(env, readFile, readBytes);
  return {
    publicOrigin,
    installKey,
    smtp,
    trustProxy,
    bankId: bankId?.provider,
    bankIdCertificateEnd: bankId?.certificateEndsAt,
    oidc: oidcProvidersOf(env, readFile),
    brandLogos: brandLogosOf(env, logoFolder),
    operatorLinks: operatorLinksOf(env),
  };
}

/** The fields of each kind of entry of the providers file, in the order the messages name them. */
export const ENTRY_FIELDS = {
  google: ["id", "clientId", "clientSecretFile"],
  microsoft: ["id", "clientId", "clientSecretFile", "tenants"],
  apple: ["id", "clientId", "keyFile", "keyId", "teamId"],
  oidc: ["id", "name", "issuer", "clientId", "clientSecretFile"],
} as const;

/** A tenant id: a uuid, in any letter case. */
const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id that Apple gives a key or a team: ten capital letters and digits. */
const APPLE_ID = /^[A-Z0-9]{10}$/;

/** What an entry of the providers file is, as a message names it. */
function entryName(index: number, id: unknown): string {
  return typeof id === "string" && OIDC_PROVIDER_ID.test(id) ? `the OIDC provider ${id}` : `entry ${String(index + 1)} of the OIDC providers file`;
}

/** A text field of an entry: a text of 1 to `max` characters on one line. */
function textField(entry: Readonly<Record<string, unknown>>, field: string, name: string, max: number): string {
  const value = entry[field];
  if (typeof value !== "string" || value === "" || value.length > max || /\p{Cc}/u.test(value)) {
    throw new Error(`${name} needs ${field}: a text of 1 to ${String(max)} characters on one line.`);
  }
  return value;
}

/** Reads a file of the providers file by its field, `what` naming it in a message that never holds what the file holds. */
function readNamedFile(entry: Readonly<Record<string, unknown>>, field: string, name: string, readFile: (path: string) => string): string {
  const path = textField(entry, field, name, 4096);
  try {
    return readFile(path);
  } catch {
    throw new Error(`${name}: its ${field} ${path} cannot be read.`);
  }
}

/** The client secret of an entry, from its file: the secret on its one line, with or without a line end after it. */
function clientSecretOf(entry: Readonly<Record<string, unknown>>, name: string, readFile: (path: string) => string): string {
  const secret = readNamedFile(entry, "clientSecretFile", name, readFile).replace(/\r?\n$/, "");
  if (secret === "" || /[\r\n]/.test(secret)) {
    throw new Error(`${name}: its clientSecretFile must hold the client secret on its one line.`);
  }
  return secret;
}

/** Apple's key, from the .p8 file: an EC private key on P-256 in PEM. */
function appleKeyOf(entry: Readonly<Record<string, unknown>>, name: string, readFile: (path: string) => string): KeyObject {
  const text = readNamedFile(entry, "keyFile", name, readFile);
  let key: KeyObject;
  try {
    key = createPrivateKey(text);
  } catch {
    throw new Error(`${name}: its keyFile must be the .p8 file that Apple gives, a private key in PEM.`);
  }
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error(`${name}: its keyFile must hold an EC key on P-256, as Apple's .p8 file does.`);
  }
  return key;
}

/** An issuer of a provider of the install's own: an https URL with no query and no fragment. */
function issuerOf(entry: Readonly<Record<string, unknown>>, name: string): string {
  const issuer = textField(entry, "issuer", name, 2048);
  const url = URL.canParse(issuer) ? new URL(issuer) : undefined;
  if (url?.protocol !== "https:" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    throw new Error(`${name} needs an issuer over https, with no query and no fragment, such as https://login.example.`);
  }
  return issuer;
}

/** One entry of the providers file. */
function oidcEntryOf(raw: unknown, index: number, readFile: (path: string) => string): OidcProviderEntry {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`Entry ${String(index + 1)} of the OIDC providers file is not an object.`);
  }
  const entry = raw as Readonly<Record<string, unknown>>;
  const name = entryName(index, entry["id"]);
  const id = entry["id"];
  if (typeof id !== "string" || id.length > 64 || !OIDC_PROVIDER_ID.test(id)) {
    throw new Error(`${name} needs an id: lower-case letters and digits in words joined by hyphens, at most 64 characters, such as google or login-example.`);
  }
  const kind = id === "google" || id === "microsoft" || id === "apple" ? id : "oidc";
  const allowed: readonly string[] = ENTRY_FIELDS[kind];
  const unknown = Object.keys(entry).filter((field) => !allowed.includes(field));
  if (unknown.length > 0) {
    const preset = kind === "oidc" ? "" : ` A preset takes no issuer and no name: NortFox knows them.`;
    throw new Error(`${name} takes ${allowed.join(", ")}, and not ${unknown.join(", ")}.${preset}`);
  }
  const clientId = textField(entry, "clientId", name, 1024);
  switch (kind) {
    case "google":
      return { kind, clientId, clientSecret: clientSecretOf(entry, name, readFile) };
    case "microsoft": {
      const tenants = entry["tenants"];
      if (!Array.isArray(tenants) || tenants.length === 0 || !tenants.every((tenant) => typeof tenant === "string" && TENANT_ID.test(tenant))) {
        throw new Error(`${name} needs tenants: a list of at least one tenant id, each a uuid, whose accounts may sign in.`);
      }
      return { kind, clientId, clientSecret: clientSecretOf(entry, name, readFile), tenants: (tenants as string[]).map((tenant) => tenant.toLowerCase()) };
    }
    case "apple": {
      const keyId = textField(entry, "keyId", name, 64);
      const teamId = textField(entry, "teamId", name, 64);
      if (!APPLE_ID.test(keyId) || !APPLE_ID.test(teamId)) {
        throw new Error(`${name} needs keyId and teamId as Apple gives them: ten capital letters and digits each.`);
      }
      return { kind, clientId, key: appleKeyOf(entry, name, readFile), keyId, teamId };
    }
    case "oidc":
      return { kind, id, name: textField(entry, "name", name, 100), issuer: issuerOf(entry, name), clientId, clientSecret: clientSecretOf(entry, name, readFile) };
  }
}

/** The install's OIDC providers, from the file that NORTFOX_OIDC_PROVIDERS_FILE names: none while it is unset. Throws on a file that cannot be read or is wrong. */
export function oidcProvidersOf(env: Environment, readFile: (path: string) => string): OidcProviderEntry[] {
  const path = env["NORTFOX_OIDC_PROVIDERS_FILE"];
  if (path === undefined || path === "") {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFile(path)) as unknown;
  } catch {
    throw new Error(`The OIDC providers file ${path} cannot be read as JSON.`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`The OIDC providers file ${path} must hold a JSON list of providers.`);
  }
  const entries = parsed.map((raw, index) => oidcEntryOf(raw, index, readFile));
  const ids = entries.map((entry) => (entry.kind === "oidc" ? entry.id : entry.kind));
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  if (twice !== undefined) {
    throw new Error(`The OIDC providers file ${path} names the provider ${twice} twice.`);
  }
  return entries;
}
