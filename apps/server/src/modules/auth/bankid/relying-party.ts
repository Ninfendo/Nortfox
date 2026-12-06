// SPDX-License-Identifier: AGPL-3.0-only

// The BankID provider for BankID's relying party API version 6.0 (issue
// section 1; plan F3 to F8 and 2.2 to 2.4): /auth, /collect and /cancel,
// each a POST of JSON over HTTP/1.1 and TLS 1.2 or 1.3, with mutual TLS. It
// uses node:https with an agent of its own, and adds no dependency.
//
// Trust. The base URL and the root follow from the environment alone
// (ENVIRONMENTS); no setting sets either. The secure context is made once,
// from the install's PKCS#12, its passphrase and the environment's root
// alone as ca, so Node's default store, NODE_EXTRA_CA_CERTS and the system's
// store are never read. Node also trusts every CA certificate inside the
// PKCS#12, and a file from BankID Keygen carries its issuing chain. So the
// handshake pins the root too: after Node has verified the chain and the
// host name, the chain must reach the root that was given, by its SHA-256.
// The chain that Node gives the check is not the one it verified: Node links
// the certificates that the server sent by their names and key ids alone,
// and checks no signature. So the pin checks each link itself: the issuer
// is a CA, it issued the certificate by name, and its key signed it.
// Certificate verification is never turned off.
//
// The wire. Each call sends Content-Type application/json with no charset,
// which BankID refuses, and Content-Length. Each has its own time-out of 10
// seconds, from its start to the answer's end. An answer over 64 KiB is not
// read. Connections are kept, at most 16 at once, so most calls pay no
// handshake. A start sends endUserIp; for a verification the personnummer
// as 12 digits under requirement.personalNumber; for an order on this device
// the returnUrl; and the text for the BankID app as base64 of UTF-8, with
// userVisibleDataFormat plaintext. Nothing else: no web, app, returnRisk or
// userNonVisibleData (issue answer 10).
//
// The answers. The provider reads only the fields it needs and ignores the
// rest, as BankID asks: of a start its four tokens, of a collect its status
// and hint code, and of a complete order the personnummer, given back as
// YYYYMMDD-NNNN, and the address that BankID saw on the device. It reads no
// name, hardware id, issue date, risk, signature or OCSP response (issue
// answer 9). A needed field that is missing or malformed makes the answer
// unreadable.
//
// The errors (RelyingPartyError). An answer other than 200 is BankID's
// error: its code is the body's errorCode when that is letters and digits,
// 1 to 64; else the code that BankID's Errors page pairs with the status
// (401 and 403 unauthorized, 404 notFound, 405 methodNotAllowed, 415
// unsupportedMediaType), and unknown-code for any other status. BankID's
// details is never read. A failure before an answer is one of four fixed
// kinds of the transport: tls, timeout, connection, or unreadable-answer for
// a 200 that is not in BankID's form. A TLS failure is an error code of
// Node's TLS, of OpenSSL, or of a certificate's verification (TLS_CODE), or
// the pin's refusal. A client certificate that BankID refuses comes under
// TLS 1.2 as an alert within the handshake. Node gives an alert that comes
// while the request still writes as EPROTO, not as an ERR_SSL_ code, so
// EPROTO counts as tls; so do an alert and bytes that are not TLS in answer
// to the ClientHello. Under TLS 1.3 the alert comes after the handshake, so
// Node gives an ERR_SSL_ alert code or, by timing, a reset: a reset before
// any answer, on a connection whose handshake finished for this request,
// counts as tls too. Any other reset is a connection failure: one before the
// handshake ended, one after the answer started, and one on a kept
// connection.

import { X509Certificate } from "node:crypto";
import { Agent, request } from "node:https";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { checkServerIdentity, createSecureContext, type DetailedPeerCertificate, type PeerCertificate, type SecureContext, type TLSSocket } from "node:tls";
import { RelyingPartyError, type BankIdCollected, type BankIdProvider, type BankIdStart, type BankIdStarted } from "./provider.ts";
import { PRODUCTION_ROOT, TEST_ROOT, type PinnedRoot } from "./roots.ts";

/** Each request's own time-out, from its start to the answer's end (provisional; the comment of issue #153, item 2). */
export const REQUEST_TIMEOUT_MS = 10_000;

/** The most of an answer's body that the provider reads. */
export const MAX_ANSWER_BYTES = 64 * 1024;

/** The longest text for the BankID app that /auth takes, as base64 (BankID's OpenAPI file 6.1.11). */
const MAX_USER_VISIBLE_DATA = 1500;

/** The most connections to BankID at once. */
const MAX_SOCKETS = 16;

/** BankID's two environments: the base URL of each, and the root that issued its server certificate. */
export const ENVIRONMENTS: Readonly<Record<"production" | "test", { readonly baseUrl: string; readonly root: PinnedRoot }>> = {
  production: { baseUrl: "https://appapi2.bankid.com/rp/v6.0/", root: PRODUCTION_ROOT },
  test: { baseUrl: "https://appapi2.test.bankid.com/rp/v6.0/", root: TEST_ROOT },
};

export type BankIdEnvironment = keyof typeof ENVIRONMENTS;

/** Where a provider calls: the base URL under which /auth, /collect and /cancel answer. */
export interface RelyingPartyEndpoint {
  readonly baseUrl: string;
}

/**
 * The provider's side of the mutual TLS: the secure context, which holds the
 * install's certificate, its key and the one root it trusts, and the check
 * of the handshake, which pins that root. The passphrase lives only in the
 * secure context.
 */
export interface BankIdCredentials {
  readonly secureContext: SecureContext;
  readonly checkServerIdentity: (hostname: string, certificate: PeerCertificate) => Error | undefined;
}

/** The pin's refusal: the server's chain ends at another root than the one given. */
class RootNotPinned extends Error {
  constructor() {
    super("The BankID server's certificate chain does not end at the root of the environment.");
    this.name = "RootNotPinned";
  }
}

/**
 * Whether a certificate's chain, as Node gives it, reaches the root whose
 * SHA-256 is `pin`, each link issued by a CA whose key signed it. A chain
 * that ends before the root, at another root, or at a link that fails, does
 * not.
 */
function reachesPin(certificate: PeerCertificate, pin: string): boolean {
  const seen = new Set<PeerCertificate>();
  let link = certificate;
  while (link.fingerprint256 !== pin) {
    seen.add(link);
    const issuer = (link as Partial<DetailedPeerCertificate>).issuerCertificate;
    if (issuer === undefined || seen.has(issuer)) {
      return false;
    }
    const issued = new X509Certificate(link.raw);
    const parent = new X509Certificate(issuer.raw);
    if (!parent.ca || !issued.checkIssued(parent) || !issued.verify(parent.publicKey)) {
      return false;
    }
    link = issuer;
  }
  return true;
}

/** The credentials of an install's PKCS#12 and its passphrase, trusting `root` alone, a PEM. */
export function bankIdCredentials(pfx: Buffer, passphrase: string, root: string): BankIdCredentials {
  const secureContext = createSecureContext({ pfx, passphrase, ca: [root], minVersion: "TLSv1.2", maxVersion: "TLSv1.3" });
  const pin = new X509Certificate(root).fingerprint256;
  return {
    secureContext,
    // Node calls it only once the chain has verified against the context's own store, which holds the PKCS#12's CA certificates too.
    checkServerIdentity: (hostname, certificate) => checkServerIdentity(hostname, certificate) ?? (reachesPin(certificate, pin) ? undefined : new RootNotPinned()),
  };
}

/** The call's own time-out, as the error that ends it. */
class TimedOut extends Error {
  constructor() {
    super("The call to BankID took longer than its time-out.");
    this.name = "TimedOut";
  }
}

/**
 * The error codes of a TLS failure: Node's own (ERR_TLS_), OpenSSL's
 * (ERR_SSL_), EPROTO, which Node gives for OpenSSL's failure on the write
 * path, and every code that Node gives a certificate's failed verification,
 * of which UNSPECIFIED stands for one that Node has no name for.
 */
const TLS_CODE =
  /^(?:ERR_TLS_|ERR_SSL_|CERT_|CRL_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|ERROR_IN_|(?:EPROTO|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH_EXCEEDED|HOSTNAME_MISMATCH|OUT_OF_MEM|UNSPECIFIED)$)/;

/** The fixed kind of a failure before an answer. */
function transportKind(error: unknown, answered: boolean, handshaken: boolean): "tls" | "timeout" | "connection" {
  if (error instanceof TimedOut) {
    return "timeout";
  }
  const code = (error as { readonly code?: unknown }).code;
  if (error instanceof RootNotPinned || (typeof code === "string" && TLS_CODE.test(code))) {
    return "tls";
  }
  // Under TLS 1.3 a client certificate that BankID refuses can come as a reset after this request's handshake.
  return code === "ECONNRESET" && !answered && handshaken ? "tls" : "connection";
}

/** The code of BankID's Errors page that each status stands for, when the body gives no readable errorCode. */
const STATUS_CODES: ReadonlyMap<number, string> = new Map([
  [401, "unauthorized"],
  [403, "unauthorized"],
  [404, "notFound"],
  [405, "methodNotAllowed"],
  [415, "unsupportedMediaType"],
]);

/** A body's JSON, or undefined when there is none, it is too long, or it does not parse. */
function jsonOf(text: string | undefined): unknown {
  if (text === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** A value's field, when the value is a JSON object. */
function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>)[name] : undefined;
}

/** BankID's error code of an answer other than 200: its errorCode, or the status's. */
function errorCodeOf(status: number, text: string | undefined): string {
  const code = field(jsonOf(text), "errorCode");
  if (typeof code === "string" && /^[A-Za-z0-9]{1,64}$/.test(code)) {
    return code;
  }
  return STATUS_CODES.get(status) ?? "unknown-code";
}

/** A token of a start's answer: printable ASCII with no space, within the order table's forms. */
function token(value: unknown, min: number, max: number): string | undefined {
  return typeof value === "string" && value.length >= min && value.length <= max && /^[\x21-\x7e]+$/.test(value) ? value : undefined;
}

/** What a 200 of a start gives, or undefined when it is not in BankID's form. */
function startedOf(body: unknown): BankIdStarted | undefined {
  const orderRef = token(field(body, "orderRef"), 1, 255);
  const autoStartToken = token(field(body, "autoStartToken"), 1, 255);
  const qrStartToken = token(field(body, "qrStartToken"), 1, 255);
  const qrStartSecret = token(field(body, "qrStartSecret"), 16, 256);
  if (orderRef === undefined || autoStartToken === undefined || qrStartToken === undefined || qrStartSecret === undefined) {
    return undefined;
  }
  return { orderRef, autoStartToken, qrStartToken, qrStartSecret };
}

/** What a 200 of a collect gives, or undefined when it is not in BankID's form. */
function collectedOf(body: unknown): BankIdCollected | undefined {
  const status = field(body, "status");
  if (status === "pending" || status === "failed") {
    const hintCode = field(body, "hintCode");
    return typeof hintCode === "string" ? { status, hintCode } : undefined;
  }
  if (status !== "complete") {
    return undefined;
  }
  const completion = field(body, "completionData");
  const personalNumber = field(field(completion, "user"), "personalNumber");
  const ipAddress = field(field(completion, "device"), "ipAddress");
  if (typeof personalNumber !== "string" || !/^[0-9]{12}$/.test(personalNumber) || typeof ipAddress !== "string" || isIP(ipAddress) === 0) {
    return undefined;
  }
  return { status, personalIdentityNumber: `${personalNumber.slice(0, 8)}-${personalNumber.slice(8)}`, deviceIpAddress: ipAddress };
}

/** The body of /auth for an order: what F6 lists, and nothing else. */
function authBody(order: BankIdStart): Readonly<Record<string, unknown>> {
  const { endUserIp, returnUrl, personalIdentityNumber, userVisibleData } = order;
  if (personalIdentityNumber !== undefined && !/^[0-9]{8}-[0-9]{4}$/.test(personalIdentityNumber)) {
    throw new Error("A BankID order's personnummer must be in NortFox's form, twelve digits with a hyphen.");
  }
  const text = userVisibleData === undefined ? undefined : Buffer.from(userVisibleData, "utf8").toString("base64");
  if (text !== undefined && text.length > MAX_USER_VISIBLE_DATA) {
    throw new Error("A BankID order's text for the app is over BankID's 1,500 characters of base64.");
  }
  return {
    endUserIp,
    ...(returnUrl === undefined ? {} : { returnUrl }),
    ...(personalIdentityNumber === undefined ? {} : { requirement: { personalNumber: personalIdentityNumber.replace("-", "") } }),
    ...(text === undefined ? {} : { userVisibleData: text, userVisibleDataFormat: "plaintext" }),
  };
}

/** An answer: its status, and its body as text, or undefined when it was over the limit. */
interface Exchanged {
  readonly status: number;
  readonly text: string | undefined;
}

/** Posts `body` to `url` on `agent`, and gives the answer, or throws a fixed kind of the transport. */
function exchange(agent: Agent, url: URL, body: unknown, timeoutMs: number): Promise<Exchanged> {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    let settled = false;
    let answered = false;
    const settle = (outcome: () => void): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        outcome();
      }
    };
    const outgoing = request(
      url,
      { method: "POST", agent, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } },
      (incoming: IncomingMessage) => {
        answered = true;
        // A response of node:http always has its status.
        const status = Number(incoming.statusCode);
        const chunks: Buffer[] = [];
        let size = 0;
        incoming.on("data", (chunk: Buffer) => {
          size += chunk.length;
          chunks.push(chunk);
          if (size > MAX_ANSWER_BYTES) {
            settle(() => {
              resolve({ status, text: undefined });
            });
            outgoing.destroy();
          }
        });
        incoming.on("end", () => {
          settle(() => {
            resolve({ status, text: Buffer.concat(chunks).toString("utf8") });
          });
        });
        incoming.on("error", fail);
      },
    );
    // Whether a handshake finished for this request. A kept connection finished its own before, so it is authorized already, and no listener waits on it.
    let handshaken = false;
    outgoing.once("socket", (socket: TLSSocket) => {
      if (!socket.authorized) {
        socket.once("secureConnect", () => {
          handshaken = true;
        });
      }
    });
    function fail(error: unknown): void {
      const kind = transportKind(error, answered, handshaken);
      settle(() => {
        reject(new RelyingPartyError(kind, undefined, "transport"));
      });
    }
    const timer = setTimeout(() => {
      fail(new TimedOut());
      outgoing.destroy();
    }, timeoutMs);
    outgoing.on("error", fail);
    outgoing.end(payload);
  });
}

/** The provider of `endpoint`, over mutual TLS with `credentials`. */
export function relyingParty(endpoint: RelyingPartyEndpoint, credentials: BankIdCredentials, options: { readonly timeoutMs?: number } = {}): BankIdProvider {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const agent = new Agent({
    keepAlive: true,
    maxSockets: MAX_SOCKETS,
    scheduling: "lifo",
    secureContext: credentials.secureContext,
    checkServerIdentity: credentials.checkServerIdentity,
    ALPNProtocols: ["http/1.1"],
    rejectUnauthorized: true,
  });
  /** The JSON of a 200 answer, or BankID's error. */
  const call = async (path: "auth" | "collect" | "cancel", body: unknown): Promise<Exchanged> => {
    const answer = await exchange(agent, new URL(path, endpoint.baseUrl), body, timeoutMs);
    if (answer.status !== 200) {
      throw new RelyingPartyError(errorCodeOf(answer.status, answer.text), answer.status);
    }
    return answer;
  };
  /** The parsed 200 of a call, or an unreadable answer. */
  const read = async <T>(path: "auth" | "collect", body: unknown, parse: (json: unknown) => T | undefined): Promise<T> => {
    const answer = await call(path, body);
    const parsed = parse(jsonOf(answer.text));
    if (parsed === undefined) {
      throw new RelyingPartyError("unreadable-answer", answer.status, "transport");
    }
    return parsed;
  };
  return {
    start: async (order) => read("auth", authBody(order), startedOf),
    collect: (orderRef) => read("collect", { orderRef }, collectedOf),
    cancel: async (orderRef) => {
      // Any 200 counts, whatever its body.
      await call("cancel", { orderRef });
    },
  };
}

/** The provider of BankID's `environment`, with the install's PKCS#12 and its passphrase, trusting that environment's root alone. */
export function relyingPartyProvider(environment: BankIdEnvironment, pfx: Buffer, passphrase: string): BankIdProvider {
  const { baseUrl, root } = ENVIRONMENTS[environment];
  return relyingParty({ baseUrl }, bankIdCredentials(pfx, passphrase, root.pem));
}
