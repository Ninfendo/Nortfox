// SPDX-License-Identifier: AGPL-3.0-only

// The install's BankID settings (issue section 1, items 2 to 7; plan F13 to
// F15, F43 and 2.7), which the server reads at start (config.ts):
//
// - NORTFOX_BANKID_ENVIRONMENT: test or production, the BankID environment
//   that the install's certificate belongs to. Its base URL and its trusted
//   root follow from it alone (relying-party.ts): no setting sets either.
// - NORTFOX_BANKID_CERTIFICATE_FILE: the install's relying party
//   certificate, a PKCS#12 file with its key, which the install gets through
//   its own BankID agreement and makes with BankID Keygen. It is read as
//   bytes.
// - NORTFOX_BANKID_PASSPHRASE_FILE: the file of the certificate's
//   passphrase, on its one line.
// - NORTFOX_TEST_INSTALL: 1 on a test install, which holds no real person's
//   data; 0 or unset on any other.
//
// With none of the three BankID settings the install has no provider, and
// every BankID operation refuses with bankid-not-configured. The server
// stops at start, with a message that names the setting, and for a file its
// path, and never the passphrase or what a file holds, in this order:
// NORTFOX_BANKID_PROVIDER set to anything, since it is gone; a test-install
// mark other than 1, 0 or unset; one or two of the three BankID settings
// without the rest; an environment that is neither test nor production; the
// test environment on an install that is not marked as a test install, since
// the test environment issues a test BankID for any personnummer; a
// passphrase file that cannot be read, is empty or holds more than one line;
// a certificate file that cannot be read, or that the secure context
// refuses: no PKCS#12, a passphrase that does not open it, no key, no
// certificate, or the legacy algorithms that the OpenSSL 3 of Node does not
// open, with a hint to export it again. An expired certificate does not
// stop the start, so the password sign-ins still work; each BankID call
// then fails.
//
// The passphrase and the certificate's bytes live only in the secure
// contexts: nothing here keeps them. The provider that relyingPartyProvider
// gives is unguarded, and app.ts guards it once, as it guards every
// provider. It keeps relying-party.ts's time-out of a call,
// REQUEST_TIMEOUT_MS, which the lease of a collect's ask counts on
// (orders.ts, BANKID_ASK_LEASE_MS): no setting changes it. The leaf's end
// date is read once, at start, from a secure context of the PKCS#12 through
// a TLS socket with no connection. Within the
// 30 days before that end, and after it, the server logs a warning at start
// and once a day (the owner's answer 12, and his yes of 2026-12-06 to the
// warning after the end): startCertificateWatch, whose daily timer keeps no
// process alive and stops when the server closes (main.ts).

import { Socket } from "node:net";
import { createSecureContext, TLSSocket, type SecureContext } from "node:tls";
import type { Environment } from "../../../db/connect.ts";
import type { BankIdProvider } from "./provider.ts";
import { relyingPartyProvider, type BankIdEnvironment } from "./relying-party.ts";

/** The three settings of an install's BankID, in the order the messages name them. */
export const BANKID_SETTINGS = ["NORTFOX_BANKID_ENVIRONMENT", "NORTFOX_BANKID_CERTIFICATE_FILE", "NORTFOX_BANKID_PASSPHRASE_FILE"] as const;

/** How many days before the certificate's end the warning starts. */
export const CERTIFICATE_WARNING_DAYS = 30;

/** How often the warning comes again: once a day. */
const WARNING_EVERY_MS = 24 * 60 * 60 * 1000;

/** The install's BankID: its provider, the environment, and the end of its certificate. */
export interface BankIdSetup {
  readonly provider: BankIdProvider;
  readonly environment: BankIdEnvironment;
  /** The end of the install's certificate, read once at start. */
  readonly certificateEndsAt: Date;
}

/** A setting's value, with an empty one as unset, as Compose gives a variable of ${NAME:-}. */
function valueOf(env: Environment, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

/** "a", "a and b", "a, b and c". */
function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.slice(-1).join("")}`;
}

/** Whether the install is a test install, from NORTFOX_TEST_INSTALL: 1, or 0 and unset. Throws on any other value. */
export function testInstallOf(env: Environment): boolean {
  const value = valueOf(env, "NORTFOX_TEST_INSTALL");
  if (value !== undefined && value !== "0" && value !== "1") {
    throw new Error(`NORTFOX_TEST_INSTALL must be 1 on a test install, and 0 or unset on any other; "${value}" is neither.`);
  }
  return value === "1";
}

/** The passphrase, from its file: one line, with or without a line end after it. */
function passphraseOf(path: string, readText: (path: string) => string): string {
  let text: string;
  try {
    text = readText(path);
  } catch {
    throw new Error(`NORTFOX_BANKID_PASSPHRASE_FILE: the file ${path} cannot be read.`);
  }
  const passphrase = text.replace(/\r?\n$/, "");
  if (passphrase === "") {
    throw new Error(`NORTFOX_BANKID_PASSPHRASE_FILE: the file ${path} is empty. It holds the passphrase of the BankID certificate on its one line.`);
  }
  if (/[\r\n]/.test(passphrase)) {
    throw new Error(`NORTFOX_BANKID_PASSPHRASE_FILE: the file ${path} must hold the passphrase of the BankID certificate on its one line.`);
  }
  return passphrase;
}

/**
 * What is wrong with the certificate file, by the error of the secure
 * context: the passphrase, the legacy algorithms, the key or the
 * certificate, and anything else that Node's OpenSSL does not read as a
 * PKCS#12. The message names the file's path, and holds nothing of OpenSSL's
 * own text: OpenSSL's error is its cause, which the failed start's report
 * shows, and which holds no passphrase.
 */
function certificateRefusal(path: string, error: unknown): string {
  const { code, message } = error as { readonly code?: unknown; readonly message?: unknown };
  const what = `NORTFOX_BANKID_CERTIFICATE_FILE: the file ${path}`;
  if (message === "mac verify failure") {
    return `${what} does not open with the passphrase in NORTFOX_BANKID_PASSPHRASE_FILE.`;
  }
  if (code === "ERR_CRYPTO_UNSUPPORTED_OPERATION") {
    return `${what} uses old algorithms, which the OpenSSL 3 of this server's Node does not open. Export it again with modern ones, AES-256 and SHA-256, as deploy/README.md says.`;
  }
  if (message === "Unable to load private key from PFX data") {
    return `${what} holds no private key. Export the BankID certificate again with its key.`;
  }
  if (message === "Unable to load certificate from PFX data") {
    return `${what} holds a key and no certificate. Export the BankID certificate again with its key.`;
  }
  return `${what} is not a PKCS#12 file. It must hold the install's BankID certificate with its key, as BankID Keygen exports it (.p12 or .pfx).`;
}

/**
 * The end of the leaf certificate of a secure context, read through a TLS
 * socket over a socket that never connects. A secure context of a PKCS#12
 * always holds its certificate, since Node refuses a PKCS#12 with none; one
 * that holds none throws.
 */
export function leafEndOf(context: SecureContext): Date {
  const socket = new TLSSocket(new Socket(), { secureContext: context });
  try {
    const leaf = socket.getX509Certificate();
    if (leaf === undefined) {
      throw new Error("The secure context holds no certificate.");
    }
    return leaf.validToDate;
  } finally {
    socket.destroy();
  }
}

/** The certificate's end, from the file's bytes and the passphrase; throws the certificate's refusal when the secure context refuses them. */
function certificateEndOf(path: string, pfx: Buffer, passphrase: string): Date {
  let context: SecureContext;
  try {
    context = createSecureContext({ pfx, passphrase, minVersion: "TLSv1.2", maxVersion: "TLSv1.3" });
  } catch (error) {
    throw new Error(certificateRefusal(path, error), { cause: error });
  }
  return leafEndOf(context);
}

/**
 * The install's BankID, from its settings: none with none of the three
 * BankID settings. Throws, in the order of the header, on a setting that is
 * wrong. The certificate file is read as bytes and the passphrase's as text,
 * each once.
 */
export function bankIdProviderOf(env: Environment, readText: (path: string) => string, readBytes: (path: string) => Buffer): BankIdSetup | undefined {
  if (valueOf(env, "NORTFOX_BANKID_PROVIDER") !== undefined) {
    throw new Error(
      `NORTFOX_BANKID_PROVIDER is gone. An install sets up BankID with ${listed(BANKID_SETTINGS)}, and marks a test install with NORTFOX_TEST_INSTALL (deploy/README.md). Unset NORTFOX_BANKID_PROVIDER.`,
    );
  }
  const testInstall = testInstallOf(env);
  const missing = BANKID_SETTINGS.filter((name) => valueOf(env, name) === undefined);
  if (missing.length === BANKID_SETTINGS.length) {
    return undefined;
  }
  if (missing.length > 0) {
    throw new Error(`BankID needs all three of ${listed(BANKID_SETTINGS)}, or none of them. ${listed(missing)} ${missing.length === 1 ? "is" : "are"} not set.`);
  }
  const [environment, certificateFile, passphraseFile] = BANKID_SETTINGS.map((name) => env[name]) as [string, string, string];
  if (environment !== "test" && environment !== "production") {
    throw new Error(`NORTFOX_BANKID_ENVIRONMENT must be test or production; "${environment}" is neither.`);
  }
  if (environment === "test" && !testInstall) {
    throw new Error(
      "NORTFOX_BANKID_ENVIRONMENT is test, and this install is not marked as a test install. The test environment issues a test BankID for any personnummer, " +
        "so it runs only on an install marked as a test install with NORTFOX_TEST_INSTALL=1. An install with real people uses production.",
    );
  }
  const passphrase = passphraseOf(passphraseFile, readText);
  let pfx: Buffer;
  try {
    pfx = readBytes(certificateFile);
  } catch {
    throw new Error(`NORTFOX_BANKID_CERTIFICATE_FILE: the file ${certificateFile} cannot be read.`);
  }
  const certificateEndsAt = certificateEndOf(certificateFile, pfx, passphrase);
  return { provider: relyingPartyProvider(environment, pfx, passphrase), environment, certificateEndsAt };
}

/** The date of the certificate's end, as the log gives it: YYYY-MM-DD, in UTC. */
function dateOf(endsAt: Date): string {
  return endsAt.toISOString().slice(0, 10);
}

/** The log's line about a certificate that ends at `endsAt`, at `at`: within the 30 days before the end, or after it; else none. */
export function certificateNotice(endsAt: Date, at: Date): string | undefined {
  if (at.getTime() > endsAt.getTime()) {
    return `The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ended on ${dateOf(endsAt)}. Every BankID call fails until it is replaced.`;
  }
  if (endsAt.getTime() - at.getTime() <= CERTIFICATE_WARNING_DAYS * WARNING_EVERY_MS) {
    return `The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ends on ${dateOf(endsAt)}. Replace it before then (deploy/README.md).`;
  }
  return undefined;
}

/** What the watch of the certificate's end needs: the end, the server's clock, and where its lines go. */
export interface CertificateWatchOptions {
  readonly endsAt: Date;
  readonly now: () => Date;
  readonly log: (line: string) => void;
}

/** The watch of the certificate's end, which the server's close stops. */
export interface CertificateWatch {
  stop(): void;
}

/** Logs the certificate's notice now, when it has one, and again once a day, on a timer that keeps no process alive. */
export function startCertificateWatch(options: CertificateWatchOptions): CertificateWatch {
  const check = (): void => {
    const notice = certificateNotice(options.endsAt, options.now());
    if (notice !== undefined) {
      options.log(notice);
    }
  };
  check();
  const timer = setInterval(check, WARNING_EVERY_MS);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
