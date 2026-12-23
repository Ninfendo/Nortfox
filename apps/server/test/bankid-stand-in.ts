// SPDX-License-Identifier: AGPL-3.0-only

// The stand-in for BankID's relying party API (plan F10 and 2.5), as BankID's
// own pages describe version 6.0: an HTTPS server on 127.0.0.1, at a free
// port, in the test's process. It asks for a client certificate of its own
// client root and refuses a connection without one. It serves /auth,
// /collect and /cancel under /rp/v6.0/, and refuses what BankID refuses:
// another path (404 notFound), another method (405 methodNotAllowed), a
// content type with a charset or of another kind (415 unsupportedMediaType),
// and a body that is not JSON in BankID's form, with an unknown field or a
// field of the wrong form (400 invalidParameters). It answers a start with
// four new tokens, UUIDs as BankID's are, and a collect by the order's
// state. As BankID's Collect and Errors pages say, an order that it has
// answered failed or complete cannot be collected again: 400
// invalidParameters. A cancel fails a pending order with userCancel.
//
// A test drives it as it drives the fake provider: complete, fail and hint
// an order by its reference, and answerNext, hangNext, closeNext, stallNext,
// breakNext and holdNext for the next request, whatever it is. It can show
// another server certificate than its own, and add an unknown field to each
// of its answers, as BankID may add one later (StandInOptions). It records each
// request: the connection, the HTTP version, the method, the path, the
// content type, the client certificate's subject and the parsed body, with
// userVisibleData decoded.
// It is test support only. No file that the build ships imports it, and no
// setting of an install points at it. Every value it gives is made up.

import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { TLSSocket } from "node:tls";
import { bankIdCredentials, type BankIdCredentials } from "../src/modules/auth/bankid/relying-party.ts";
import { testCertificates, type Pkcs12 } from "./bankid-certificates.ts";

/** A request as the stand-in recorded it. */
export interface StandInRequest {
  /** The connection it came on, counted from 1 by the stand-in. */
  readonly connection: number;
  readonly httpVersion: string;
  readonly method: string;
  readonly path: string;
  readonly contentType: string | undefined;
  /** The subject of the client's certificate, as node:crypto writes it. */
  readonly clientSubject: string;
  /** The parsed body, with userVisibleData decoded; the text itself when it is no JSON. */
  readonly body: unknown;
}

/** What BankID's collect gives in completionData: every field of its Collect page, all made up. */
export interface CompletionData {
  readonly user: { readonly personalNumber: string; readonly name: string; readonly givenName: string; readonly surname: string };
  readonly device: { readonly ipAddress: string; readonly uhi: string };
  readonly stepUp: { readonly mrtd: boolean };
  readonly bankIdIssueDate: string;
  readonly signature: string;
  readonly ocspResponse: string;
}

/** An order of the stand-in: what its start sent, where it stands, and whether a collect has answered its end. */
export interface StandInOrder {
  readonly start: Readonly<Record<string, unknown>>;
  state:
    | { readonly status: "pending"; readonly hintCode: string }
    | { readonly status: "failed"; readonly hintCode: string }
    | { readonly status: "complete"; readonly completionData: CompletionData };
  /** Whether a collect has answered the order failed or complete: BankID answers no further collect of it. */
  ended: boolean;
}

export interface StandInOptions {
  /**
   * The server certificate it shows: its own, of the server root (the
   * default); the one for 127.0.0.1 that the client root issued (S2); that
   * one with a forged intermediate and the server root, a chain whose names
   * reach the server root though no signature of the server root's is in it;
   * or one of the server root for client authentication alone.
   */
  readonly serverCertificate?: "own" | "issued-by-client-root" | "forged-chain" | "wrong-purpose";
  /** Adds an unknown field to each answer of a start and a collect, and to the completion data and its user and device, as BankID may add one later. */
  readonly unknownFields?: boolean;
}

/** An answer that the stand-in holds: it settles once the request has come, and the answer goes once the test releases it. */
export interface HeldAnswer {
  readonly reached: Promise<void>;
  release(): void;
}

export interface StandIn {
  /** Where the stand-in answers: its base URL, as an environment of the provider has one. */
  readonly endpoint: { readonly baseUrl: string };
  /** The PEM of the server root: the root that a provider of the stand-in trusts, and that issued its own server certificate. */
  readonly serverRoot: string;
  /** The client's PKCS#12, which the stand-in takes, and its passphrase. */
  readonly client: Pkcs12;
  /** The credentials of the client's PKCS#12 that trust the server root alone, as a provider of the stand-in takes them. */
  readonly credentials: BankIdCredentials;
  /** Every request, in the order they came. */
  readonly requests: StandInRequest[];
  /** Every order, by its reference. */
  readonly orders: Map<string, StandInOrder>;
  /** The person with `personalIdentityNumber` signs the order on a device that BankID saw at `deviceIpAddress`. */
  complete(orderRef: string, personalIdentityNumber: string, deviceIpAddress: string): void;
  /** The order fails, with `hintCode`. */
  fail(orderRef: string, hintCode?: string): void;
  /** The hint code that a pending order answers with. */
  hint(orderRef: string, hintCode: string): void;
  /** The next request, whatever it is, gets `status` and `body`: JSON of a value, or a text as it is. */
  answerNext(status: number, body: unknown): void;
  /** The next request gets no answer until the stand-in closes. */
  hangNext(): void;
  /** The next request's connection is closed with no answer. */
  closeNext(): void;
  /** The next request gets the status 200 and the start of a body, and then nothing until the stand-in closes. The promise settles once those are sent. */
  stallNext(): Promise<void>;
  /** The next request gets the status 200 and the start of a body, and then its connection is closed. */
  breakNext(): void;
  /**
   * The next request gets the answer that the stand-in makes when it comes,
   * as BankID's state then is, or `answer` when the test gives one, but only
   * once the test releases it: as a slow answer of BankID's.
   */
  holdNext(answer?: { readonly status: number; readonly body: unknown }): HeldAnswer;
  /** Stops the server and closes every connection. */
  close(): Promise<void>;
}

/** The path under which the stand-in serves, as BankID's base URL ends. */
const BASE_PATH = "/rp/v6.0/";

/** The fields that BankID's /auth takes (its OpenAPI file 6.1.11, auth_request). */
const AUTH_FIELDS: ReadonlySet<string> = new Set(["endUserIp", "requirement", "userVisibleData", "userVisibleDataFormat", "userNonVisibleData", "returnUrl", "returnRisk", "web", "app"]);

/** The fields of an /auth requirement. */
const REQUIREMENT_FIELDS: ReadonlySet<string> = new Set(["cardReader", "certificatePolicies", "mrtd", "personalNumber", "pinCode", "stepUp"]);

/** A whole base64 text. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** What the next request gets, when a test has said. */
type Next =
  | { readonly kind: "answer"; readonly status: number; readonly body: unknown }
  | { readonly kind: "hang" }
  | { readonly kind: "close" }
  | { readonly kind: "stall"; readonly sent: () => void }
  | { readonly kind: "break" }
  | { readonly kind: "hold"; readonly reached: () => void; readonly released: Promise<void>; readonly answer: { readonly status: number; readonly body: unknown } | undefined };

/** The unknown field that the stand-in adds with the option unknownFields: a made-up name, as a field that BankID may add later. */
const UNKNOWN_FIELD = "futureField";

/** A refusal in BankID's error form. */
class Refusal extends Error {
  readonly status: number;
  readonly errorCode: string;
  readonly details: string;

  constructor(status: number, errorCode: string, details: string) {
    super(`${String(status)} ${errorCode}`);
    this.status = status;
    this.errorCode = errorCode;
    this.details = details;
  }
}

const invalid = (details: string): Refusal => new Refusal(400, "invalidParameters", details);

/** Whether `value` is a plain JSON object. */
function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A base64 field of at most `max` characters, or a refusal. */
function checkBase64(body: Readonly<Record<string, unknown>>, field: string, max: number): void {
  const value = body[field];
  if (value !== undefined && (typeof value !== "string" || value.length > max || !BASE64.test(value))) {
    throw invalid(`Invalid ${field}`);
  }
}

/** Checks an /auth body against BankID's form. */
function checkAuth(body: unknown): asserts body is Readonly<Record<string, unknown>> {
  if (!isObject(body)) {
    throw invalid("Invalid body");
  }
  const unknown = Object.keys(body).find((field) => !AUTH_FIELDS.has(field));
  if (unknown !== undefined) {
    throw invalid(`Unknown field ${unknown}`);
  }
  if (typeof body["endUserIp"] !== "string" || isIP(body["endUserIp"]) === 0) {
    throw invalid("Invalid endUserIp");
  }
  const { requirement, userVisibleDataFormat, returnUrl } = body;
  if (requirement !== undefined) {
    if (!isObject(requirement) || Object.keys(requirement).some((field) => !REQUIREMENT_FIELDS.has(field))) {
      throw invalid("Invalid requirement");
    }
    const personalNumber = requirement["personalNumber"];
    if (personalNumber !== undefined && (typeof personalNumber !== "string" || !/^[0-9]{12}$/.test(personalNumber))) {
      throw invalid("Invalid requirement.personalNumber");
    }
  }
  checkBase64(body, "userVisibleData", 1500);
  checkBase64(body, "userNonVisibleData", 1500);
  if (userVisibleDataFormat !== undefined && userVisibleDataFormat !== "plaintext" && userVisibleDataFormat !== "simpleMarkdownV1") {
    throw invalid("Invalid userVisibleDataFormat");
  }
  if (returnUrl !== undefined && (typeof returnUrl !== "string" || returnUrl.length > 512 || !returnUrl.startsWith("https://"))) {
    throw invalid("Invalid returnUrl");
  }
}

/** The order reference of a /collect or /cancel body, which holds it alone. */
function orderRefOf(body: unknown): string {
  if (!isObject(body) || Object.keys(body).join() !== "orderRef" || typeof body["orderRef"] !== "string") {
    throw invalid("Invalid orderRef");
  }
  return body["orderRef"];
}

/** A body as the stand-in records it: userVisibleData decoded. */
function recorded(body: unknown): unknown {
  if (isObject(body) && typeof body["userVisibleData"] === "string") {
    return { ...body, userVisibleData: Buffer.from(body["userVisibleData"], "base64").toString("utf8") };
  }
  return body;
}

/** Answers JSON, or a text as it is. */
function answer(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
}

/** Starts a stand-in on 127.0.0.1 at a free port. */
export async function standIn(options: StandInOptions = {}): Promise<StandIn> {
  const certificates = testCertificates();
  const served = {
    own: () => certificates.server(),
    "issued-by-client-root": () => certificates.serverByClientRoot(),
    "forged-chain": () => certificates.serverWithForgedChain(),
    "wrong-purpose": () => certificates.serverOfWrongPurpose(),
  }[options.serverCertificate ?? "own"]();
  const requests: StandInRequest[] = [];
  const orders = new Map<string, StandInOrder>();
  const connections = new WeakMap<object, number>();
  const hanging: ServerResponse[] = [];
  let connectionCount = 0;
  let next: Next | undefined;

  /** An answer's object, with the unknown field when the stand-in is made to add one. */
  const withUnknown = <T extends object>(value: T): T => (options.unknownFields === true ? { ...value, [UNKNOWN_FIELD]: randomUUID() } : value);

  const orderOf = (orderRef: string): StandInOrder => {
    const order = orders.get(orderRef);
    if (order === undefined) {
      throw new Error(`The stand-in has no order ${orderRef}.`);
    }
    return order;
  };

  /** The answer of a request that passed the path, the method and the content type. */
  const serve = (endpoint: string, body: unknown): unknown => {
    switch (endpoint) {
      case "auth": {
        checkAuth(body);
        const started = { orderRef: randomUUID(), autoStartToken: randomUUID(), qrStartToken: randomUUID(), qrStartSecret: randomUUID() };
        orders.set(started.orderRef, { start: body, state: { status: "pending", hintCode: "outstandingTransaction" }, ended: false });
        return withUnknown(started);
      }
      case "collect": {
        const orderRef = orderRefOf(body);
        const order = orders.get(orderRef);
        if (order === undefined || order.ended) {
          throw invalid("No such order");
        }
        const { state } = order;
        order.ended = state.status !== "pending";
        if (state.status !== "complete") {
          return withUnknown({ orderRef, status: state.status, hintCode: state.hintCode });
        }
        const { user, device, ...rest } = state.completionData;
        return withUnknown({ orderRef, status: "complete", completionData: withUnknown({ ...rest, user: withUnknown(user), device: withUnknown(device) }) });
      }
      default: {
        const orderRef = orderRefOf(body);
        const order = orders.get(orderRef);
        if (order?.state.status !== "pending") {
          throw invalid("No such order");
        }
        order.state = { status: "failed", hintCode: "userCancel" };
        return {};
      }
    }
  };

  const handle = (request: IncomingMessage, response: ServerResponse, text: string): void => {
    const contentType = request.headers["content-type"];
    let body: unknown = text;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      // A body that is no JSON is recorded as its text.
    }
    const { socket } = request;
    requests.push({
      connection: connections.get(socket) ?? 0,
      httpVersion: request.httpVersion,
      method: request.method ?? "",
      path: request.url ?? "",
      contentType,
      clientSubject: socket instanceof TLSSocket ? (socket.getPeerX509Certificate()?.subject ?? "") : "",
      body: recorded(body),
    });
    const told = next;
    next = undefined;
    if (told?.kind === "hang") {
      hanging.push(response);
      return;
    }
    if (told?.kind === "close") {
      socket.destroy();
      return;
    }
    if (told?.kind === "stall" || told?.kind === "break") {
      response.writeHead(200, { "content-type": "application/json" });
      if (told.kind === "stall") {
        hanging.push(response);
      }
      response.write('{"orderRef":"', () => {
        if (told.kind === "stall") {
          told.sent();
        } else {
          socket.destroy();
        }
      });
      return;
    }
    if (told?.kind === "answer") {
      answer(response, told.status, told.body);
      return;
    }
    // A held answer is made now, as BankID's state is when the request comes, and goes once the test releases it.
    const send = (status: number, value: unknown): void => {
      if (told?.kind !== "hold") {
        answer(response, status, value);
        return;
      }
      hanging.push(response);
      told.reached();
      const given = told.answer;
      void told.released.then(() => {
        answer(response, given?.status ?? status, given === undefined ? value : given.body);
      });
    };
    try {
      const path = request.url ?? "";
      const endpoint = path.startsWith(BASE_PATH) ? path.slice(BASE_PATH.length) : "";
      if (!["auth", "collect", "cancel"].includes(endpoint)) {
        throw new Refusal(404, "notFound", "An erroneous URL path was used.");
      }
      if (request.method !== "POST") {
        throw new Refusal(405, "methodNotAllowed", "");
      }
      if (contentType?.toLowerCase() !== "application/json") {
        throw new Refusal(415, "unsupportedMediaType", "Only application/json, with no parameter, is taken.");
      }
      if (body === text) {
        throw invalid("The body is no JSON.");
      }
      send(200, serve(endpoint, body));
    } catch (error) {
      if (!(error instanceof Refusal)) {
        throw error;
      }
      send(error.status, { errorCode: error.errorCode, details: error.details });
    }
  };

  const server: Server = createServer(
    {
      key: served.key,
      cert: served.cert,
      ca: [certificates.clientRoot().cert],
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
    },
    (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        handle(request, response, Buffer.concat(chunks).toString("utf8"));
      });
    },
  );
  // A kept connection outlives every pause of a test, so no test meets a connection that the stand-in closed while idle.
  server.keepAliveTimeout = 10 * 60 * 1000;
  server.on("secureConnection", (socket) => {
    connectionCount += 1;
    connections.set(socket, connectionCount);
  });
  // A client whose certificate the stand-in refuses fails its handshake: that is the point, not the stand-in's error.
  server.on("tlsClientError", () => undefined);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  return {
    endpoint: { baseUrl: `https://127.0.0.1:${String(port)}${BASE_PATH}` },
    serverRoot: certificates.serverRoot().cert,
    client: certificates.client(),
    credentials: bankIdCredentials(certificates.client().pfx, certificates.client().passphrase, certificates.serverRoot().cert),
    requests,
    orders,
    complete(orderRef, personalIdentityNumber, deviceIpAddress) {
      orderOf(orderRef).state = {
        status: "complete",
        completionData: {
          user: { personalNumber: personalIdentityNumber.replace("-", ""), name: "Saga Provperson", givenName: "Saga", surname: "Provperson" },
          device: { ipAddress: deviceIpAddress, uhi: randomBytes(18).toString("base64") },
          stepUp: { mrtd: false },
          bankIdIssueDate: "2025-03-14Z",
          signature: Buffer.from(`<Signature>${randomUUID()}</Signature>`, "utf8").toString("base64"),
          ocspResponse: randomBytes(48).toString("base64"),
        },
      };
    },
    fail(orderRef, hintCode = "userCancel") {
      orderOf(orderRef).state = { status: "failed", hintCode };
    },
    hint(orderRef, hintCode) {
      const order = orderOf(orderRef);
      if (order.state.status === "pending") {
        order.state = { status: "pending", hintCode };
      }
    },
    answerNext(status, body) {
      next = { kind: "answer", status, body };
    },
    hangNext() {
      next = { kind: "hang" };
    },
    closeNext() {
      next = { kind: "close" };
    },
    stallNext() {
      return new Promise<void>((resolve) => {
        next = { kind: "stall", sent: resolve };
      });
    },
    breakNext() {
      next = { kind: "break" };
    },
    holdNext(given) {
      let reached = (): void => undefined;
      let release = (): void => undefined;
      const came = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      next = { kind: "hold", reached, released, answer: given };
      return { reached: came, release };
    },
    async close() {
      for (const response of hanging.splice(0)) {
        response.destroy();
      }
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      });
    },
  };
}
