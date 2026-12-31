// SPDX-License-Identifier: AGPL-3.0-only

// The fake BankID provider of the tests (plan 2.16; slice 2f, plan F9), and
// the steps of a BankID sign-in and verification as the web app sends them.
// The fake keeps its orders in memory, by their order reference, and never
// reaches a BankID service: an order stays pending until the test calls
// complete, with the personnummer that signs and the address that BankID saw
// on the device, or fail, with a hint code. As BankID does, it answers no
// further collect of an order that it answered failed or complete, but with
// invalidParameters (400). A test names an order by its
// reference, by a start's answer (the qrStartToken in its qrData, else its
// autoStartToken), or not at all, for the last start. The fake keeps what
// each start asked, the kind, the return URL and the text for the BankID app
// among it, and every QR start secret it gave, for the scans. It is test
// support only: no file that the build ships imports it, and no setting of an
// install selects it (config.test.ts), since a shipped fake would let anyone
// sign in as anyone. Every value is made up, and a personnummer comes only
// from the fixture guard's list.
//
// A start through these helpers that names no address gets a made-up one, a
// new one of 192.0.2.0/24 at each start, through the socket's binding: a
// start with no address is refused before the provider (slice 2f), and one
// address for every start would empty its bucket of the address limit, which
// never refills on the tests' frozen clock. A start names its kind, an order
// for another device unless the test names one, since both starts need it;
// and a collect sends a body, {} or the nonce, as the web app does (slice 2f).
// A collect asks the provider only two seconds after the order last asked it,
// and the start counts as the first ask (slice 2f, part 3a): so a helper that
// expects the provider's answer moves the test clock on by that pace first.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { RelyingPartyError, type BankIdCollected, type BankIdProvider, type BankIdStart, type BankIdStarted } from "../src/modules/auth/bankid/provider.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "./identities.ts";
import { TEST_ORIGIN, cookieHeader, jsonOf, postAsBrowser, sendAsBrowser, setCookiesOf, writeAs, type Browser, type SignInApp, type TestIdentity } from "./sign-in.ts";

/** The test personnummer and the test coordination number of the fixture guard's list, which an identity of a BankID test takes. */
export const BANKID_NUMBERS: readonly string[] = [...PERSONAL_IDENTITY_NUMBERS, "20260161-2381"];

/** The address that BankID saw on the device, as the fake gives it when a test names none: made up, and no helper's start address. */
export const FAKE_DEVICE_ADDRESS = "198.51.100.254";

/** An order as a test names it: by its order reference, by a start's answer, or, with none, the last start. */
export type FakeOrderKey = string | { readonly qrData?: string | undefined; readonly autoStartToken?: string | undefined } | undefined;

/** An order of the fake: what its start asked, what it gave, and where it stands. */
export interface FakeOrder {
  readonly start: BankIdStart;
  readonly started: BankIdStarted;
  state:
    | { readonly status: "pending" }
    | { readonly status: "failed"; readonly hintCode: string }
    | { readonly status: "complete"; readonly personalIdentityNumber: string; readonly deviceIpAddress: string };
  /** The hint code a pending order answers with. */
  hintCode: string;
  cancelled: boolean;
  /** Whether a collect has answered the order failed or complete: BankID answers no further collect of it. */
  ended: boolean;
}

export class FakeBankId implements BankIdProvider {
  /** Every order, by its order reference, in the order they started. */
  readonly orders = new Map<string, FakeOrder>();
  /** How many collects the fake answered. */
  collects = 0;
  #failNext: Error | undefined;

  /** What each start asked, in order: the text for the BankID app among it. */
  get starts(): BankIdStart[] {
    return [...this.orders.values()].map((order) => order.start);
  }

  /** Every QR start secret the fake gave, for the scans: no answer, report or row may hold one in clear. */
  get qrStartSecrets(): string[] {
    return [...this.orders.values()].map((order) => order.started.qrStartSecret);
  }

  /** Every auto-start token the fake gave, for the scans: only the start's answer holds one, and no row. */
  get autoStartTokens(): string[] {
    return [...this.orders.values()].map((order) => order.started.autoStartToken);
  }

  /** Every QR start token the fake gave, for the scans: only the QR data of a start's or a pending collect's answer holds one, and the order's own row. */
  get qrStartTokens(): string[] {
    return [...this.orders.values()].map((order) => order.started.qrStartToken);
  }

  /** Every address that the fake said BankID saw on a device, for the scans: the server compares it once, in memory, and no row, answer or report holds it. */
  get deviceAddresses(): string[] {
    return [...this.orders.values()].flatMap((order) => (order.state.status === "complete" ? [order.state.deviceIpAddress] : []));
  }

  #throwIfFailing(): void {
    const failure = this.#failNext;
    if (failure !== undefined) {
      this.#failNext = undefined;
      throw failure;
    }
  }

  /** The answer of `work`, or its throw as a rejection, as a provider over the network gives one. */
  #answer<T>(work: () => T): Promise<T> {
    try {
      this.#throwIfFailing();
      return Promise.resolve(work());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  start(order: BankIdStart): Promise<BankIdStarted> {
    return this.#answer(() => {
      const started: BankIdStarted = { orderRef: randomUUID(), autoStartToken: randomUUID(), qrStartToken: randomUUID(), qrStartSecret: randomUUID() };
      this.orders.set(started.orderRef, { start: { ...order }, started, state: { status: "pending" }, hintCode: "outstandingTransaction", cancelled: false, ended: false });
      return started;
    });
  }

  collect(orderRef: string): Promise<BankIdCollected> {
    return this.#answer((): BankIdCollected => {
      this.collects += 1;
      const order = this.#order(orderRef);
      // As BankID's Collect and Errors pages say: an order that a collect answered failed or complete cannot be collected again.
      if (order.ended) {
        throw new RelyingPartyError("invalidParameters", 400);
      }
      const { state } = order;
      switch (state.status) {
        case "pending":
          return { status: "pending", hintCode: order.hintCode };
        case "failed":
          order.ended = true;
          return { status: "failed", hintCode: state.hintCode };
        case "complete":
          order.ended = true;
          return { status: "complete", personalIdentityNumber: state.personalIdentityNumber, deviceIpAddress: state.deviceIpAddress };
      }
    });
  }

  cancel(orderRef: string): Promise<void> {
    return this.#answer(() => {
      const order = this.#order(orderRef);
      order.cancelled = true;
      if (order.state.status === "pending") {
        order.state = { status: "failed", hintCode: "userCancel" };
      }
    });
  }

  #order(orderRef: string): FakeOrder {
    const order = this.orders.get(orderRef);
    if (order === undefined) {
      throw new Error(`The fake BankID provider has no order ${orderRef}.`);
    }
    return order;
  }

  /**
   * The order that `order` names: the one of that order reference; the one
   * whose start gave the qrStartToken in an answer's qrData, or else the
   * answer's autoStartToken; or, with none named, the last start.
   */
  orderOf(order?: FakeOrderKey): FakeOrder {
    const all = [...this.orders.values()];
    let found: FakeOrder | undefined;
    if (typeof order === "string") {
      found = this.orders.get(order);
    } else if (order === undefined) {
      found = all.at(-1);
    } else if (order.qrData !== undefined) {
      // QR data is bankid, the qrStartToken, the seconds and the code, joined by dots.
      const qrStartToken = order.qrData.split(".")[1];
      found = all.find((each) => each.started.qrStartToken === qrStartToken);
    } else {
      found = all.find((each) => each.started.autoStartToken === order.autoStartToken);
    }
    if (found === undefined) {
      throw new Error("The fake BankID provider has no order of that reference or answer.");
    }
    return found;
  }

  /** The person with `personalIdentityNumber` signs the order in the BankID app, on a device that BankID saw at `deviceIpAddress`. */
  complete(order: FakeOrderKey, personalIdentityNumber: string, deviceIpAddress = FAKE_DEVICE_ADDRESS): void {
    this.orderOf(order).state = { status: "complete", personalIdentityNumber, deviceIpAddress };
  }

  /** The order fails, with `hintCode`, such as userCancel or expiredTransaction. */
  fail(order: FakeOrderKey, hintCode = "userCancel"): void {
    this.orderOf(order).state = { status: "failed", hintCode };
  }

  /** The hint code that a pending order answers with, such as userSign once the person opened the app. */
  hint(order: FakeOrderKey, hintCode: string): void {
    this.orderOf(order).hintCode = hintCode;
  }

  /** Makes the provider's next call throw `error`, as a BankID service that fails does. */
  failNext(error: Error): void {
    this.#failNext = error;
  }

  /** Makes the provider's next call fail as BankID's error `code` with `status`, as the relying party provider throws it. */
  errNext(code: string, status: number): void {
    this.#failNext = new RelyingPartyError(code, status);
  }
}

/** How long an order waits after it last asked the provider before a collect asks again, as access.claim_bankid_collect holds it: BankID's two seconds. */
export const BANKID_PACE_MS = 2000;

/** The last of the made-up start addresses. */
let startAddresses = 0;

/** A made-up address of 192.0.2.0/24 for a start that names none: a new one at each call, from 192.0.2.1 to 192.0.2.254, and round again. */
export function someStartAddress(): string {
  startAddresses = (startAddresses % 254) + 1;
  return `192.0.2.${String(startAddresses)}`;
}

/** The answer of a start, by the order's kind: NortFox's order id, and the QR data for the BankID app on another device, or the auto-start token for the app on this device. */
export type BankIdOrderAnswer =
  | { readonly orderId: string; readonly kind: "other-device"; readonly qrData: string; readonly autoStartToken?: undefined }
  | { readonly orderId: string; readonly kind: "this-device"; readonly autoStartToken: string; readonly qrData?: undefined };

/** A started login order: the answer, and the login cookie that binds it to the browser. */
export type StartedLogin = BankIdOrderAnswer & { readonly login: string };

/** The nonce in the fragment of a return URL that a start sent BankID, #nonce=<nonce>, or a throw when it holds none. */
export function nonceIn(returnUrl: unknown): string {
  const nonce = typeof returnUrl === "string" && URL.canParse(returnUrl) ? /^#nonce=(nfn_[A-Za-z0-9_-]{43})$/.exec(new URL(returnUrl).hash)?.[1] : undefined;
  if (nonce === undefined) {
    throw new Error("The start sent BankID no return URL with a nonce.");
  }
  return nonce;
}

/** The nonce of an order of the fake for this device, from the return URL its start sent. */
export function nonceOf(fake: FakeBankId, order?: FakeOrderKey): string {
  return nonceIn(fake.orderOf(order).start.returnUrl);
}

/** The login cookie that an answer sets, or a throw when it sets none. */
export function loginCookieOf(response: Response): string {
  const login = setCookiesOf(response)["__Host-nortfox-login"]?.value;
  if (login === undefined) {
    throw new Error("The answer set no login cookie.");
  }
  return login;
}

/** startBankIdLogin, as the web app sends it, with the browser's cookies, from the browser's address or a made-up one: an order for another device unless the body names a kind. */
export function startLogin(server: SignInApp, body: Readonly<Record<string, unknown>> = {}, browser: Browser = {}): Promise<Response> {
  return postAsBrowser(server, "/v1/auth/bankid", { kind: "other-device", ...body }, { ...browser, ipAddress: browser.ipAddress ?? someStartAddress() });
}

/** The browser of a login order's next step, whose login cookie the step names: with its device cookie, when it holds one. */
export type OrderBrowser = Omit<Browser, "cookies"> & { readonly device?: string | undefined };

/** The browser as it sends an order's step: its login cookie and its device cookie, those of them that it holds. */
function atStep({ device, ...browser }: OrderBrowser, login: string | undefined): Browser {
  return { ...browser, cookies: { ...(login === undefined ? {} : { login }), ...(device === undefined ? {} : { device }) } };
}

/** collectBankIdLogin, as the web app polls it, with the browser's login cookie, and the body {}, or the nonce once the test gives one. */
export function collectLogin(
  server: SignInApp,
  orderId: string,
  login: string | undefined,
  browser: OrderBrowser = {},
  body: Readonly<Record<string, unknown>> = {},
): Promise<Response> {
  return postAsBrowser(server, `/v1/auth/bankid/${orderId}/collect`, body, atStep(browser, login));
}

/** cancelBankIdLogin, the person's Avbryt, with the browser's login cookie: no body (slice 2f). */
export function cancelLogin(server: SignInApp, orderId: string, login: string | undefined, browser: Omit<Browser, "cookies"> = {}): Promise<Response> {
  return sendAsBrowser(server, "POST", `/v1/auth/bankid/${orderId}/cancel`, { ...browser, cookies: login === undefined ? {} : { login } });
}

/** cancelBankIdVerification, the person's Avbryt, with the browser's session: no body, and no idempotency key unless the test gives one, which the server ignores (slice 2f). */
export function cancelVerification(server: SignInApp, session: string, orderId: string, key?: string): Promise<Response> {
  return server.send(`/v1/me/verifications/bankid/${orderId}/cancel`, {
    method: "POST",
    headers: { origin: TEST_ORIGIN, ...(key === undefined ? {} : { "idempotency-key": key }), ...cookieHeader({ session }) },
  });
}

/** confirmBankIdLogin, the first BankID login's password step, with the browser's login cookie. */
export function confirmLogin(server: SignInApp, orderId: string, password: string, login: string | undefined, browser: OrderBrowser = {}): Promise<Response> {
  return postAsBrowser(server, `/v1/auth/bankid/${orderId}/confirm`, { password }, atStep(browser, login));
}

/** Starts a login order, as a browser with `browser`'s cookies does, and gives its answer and the login cookie it set. */
export async function startedLogin(server: SignInApp, body: Readonly<Record<string, unknown>> = {}, browser: Browser = {}): Promise<StartedLogin> {
  const answer = await startLogin(server, body, browser);
  const login = loginCookieOf(answer);
  return { ...(await jsonOf<BankIdOrderAnswer>(answer)), login };
}

/** The session cookie that an answer sets, or a throw when it sets none. */
export function sessionCookieOf(response: Response): string {
  const session = setCookiesOf(response)["__Host-nortfox-session"]?.value;
  if (session === undefined) {
    throw new Error(`The answer ${String(response.status)} set no session cookie.`);
  }
  return session;
}

/**
 * Signs `person` in with BankID through `fake`, as the web app does: a start,
 * the person's signature in the BankID app, a collect once the pace lets it
 * ask, and the password step when the person's BankID is not on yet. Gives
 * the session.
 */
export async function bankIdSignIn(server: SignInApp, fake: FakeBankId, person: TestIdentity, browser: Browser = {}): Promise<string> {
  if (person.personalIdentityNumber === undefined) {
    throw new Error("A BankID sign-in needs a person with a personnummer.");
  }
  const order = await startedLogin(server, {}, browser);
  fake.complete(order, person.personalIdentityNumber);
  server.clock.advance(BANKID_PACE_MS);
  const step: OrderBrowser = { ...browser, device: browser.cookies?.device };
  const collected = await collectLogin(server, order.orderId, order.login, step);
  const text = await collected.clone().text();
  if (collected.status === 200 && (JSON.parse(text) as { status?: unknown }).status === "password-step") {
    const confirmed = await confirmLogin(server, order.orderId, person.password, order.login, step);
    if (confirmed.status !== 204) {
      throw new Error(`The password step answered ${String(confirmed.status)}: ${await confirmed.text()}`);
    }
    return sessionCookieOf(confirmed);
  }
  if (collected.status !== 200) {
    throw new Error(`The collect answered ${String(collected.status)}: ${text}`);
  }
  return sessionCookieOf(collected);
}

/** A personnummer of the fixture guard's list that no active identity of the database has, or none when an identity holds each. */
export async function someFreeNumber(owner: Client): Promise<string | undefined> {
  const taken = await owner.query<{ number: string }>("SELECT personal_identity_number AS number FROM access.identities WHERE personal_identity_number = ANY ($1)", [
    BANKID_NUMBERS,
  ]);
  const held = new Set(taken.rows.map((row) => row.number));
  return BANKID_NUMBERS.find((number) => !held.has(number));
}

/** A personnummer of the fixture guard's list that no active identity of the database has, for a new identity: a test frees one by deleting the identity that holds it. */
export async function freeNumber(owner: Client): Promise<string> {
  const free = await someFreeNumber(owner);
  if (free === undefined) {
    throw new Error("Every personnummer of the fixture guard's list is taken in this database: delete an identity that holds one first.");
  }
  return free;
}

/** Turns BankID on for an identity with a personnummer, as its first BankID login's password step does, as the owner. */
export async function turnOnBankId(owner: Client, person: string, at = new Date()): Promise<void> {
  const changed = await owner.query("UPDATE access.identities SET bankid_enabled_at = $2 WHERE id = $1 AND bankid_enabled_at IS NULL", [person, at]);
  if (changed.rowCount !== 1) {
    throw new Error("BankID was not turned on: the identity has it on already, or has no personnummer.");
  }
}

/** Gives an identity that has none a personnummer that no active identity has, as the owner, and gives the number. */
export async function giveNumber(owner: Client, person: string): Promise<string> {
  const number = await freeNumber(owner);
  await owner.query("UPDATE access.identities SET personal_identity_number = $2 WHERE id = $1 AND personal_identity_number IS NULL", [person, number]);
  const found = await owner.query<{ number: string }>("SELECT personal_identity_number AS number FROM access.identities WHERE id = $1", [person]);
  const given = found.rows[0]?.number;
  if (given === undefined) {
    throw new Error("The identity does not exist.");
  }
  return given;
}

/**
 * startBankIdVerification, as the web app sends it with the browser's
 * session: the operation and the change it is for, from `ipAddress` or a
 * made-up address, and an order for another device unless `fields` names a
 * kind.
 */
export function startVerification(
  server: SignInApp,
  session: string,
  operation: string,
  change: Readonly<Record<string, unknown>>,
  key?: string,
  ipAddress: string = someStartAddress(),
  fields: Readonly<Record<string, unknown>> = {},
): Promise<Response> {
  return writeAs(
    server,
    session,
    "POST",
    "/v1/me/verifications/bankid",
    { operation, change, kind: "other-device", ...fields },
    { ipAddress, ...(key === undefined ? {} : { key }) },
  );
}

/**
 * collectBankIdVerification, as the web app polls it with the browser's
 * session, with the body {}, or the nonce once the test gives one. It takes
 * no idempotency key (slice 2f, the keyless mark), so none goes unless the
 * test gives one, which the server ignores.
 */
export function collectVerification(server: SignInApp, session: string, orderId: string, key?: string, body: Readonly<Record<string, unknown>> = {}): Promise<Response> {
  return writeAs(server, session, "POST", `/v1/me/verifications/bankid/${orderId}/collect`, body, { key: key ?? null });
}

/**
 * A BankID verification of `operation` and `change` for the person of
 * `session`, a session from a BankID login: started, signed by `number` in
 * the fake's BankID app, and collected as the web app does, once the pace
 * lets the collect ask. Gives the order's id and what the collect answered.
 */
export async function verifiedOrder(
  server: SignInApp,
  fake: FakeBankId,
  session: string,
  number: string,
  operation: string,
  change: Readonly<Record<string, unknown>>,
): Promise<{ readonly orderId: string; readonly collected: Readonly<Record<string, unknown>> }> {
  const started = await jsonOf<BankIdOrderAnswer>(await startVerification(server, session, operation, change), 201);
  fake.complete(started, number);
  server.clock.advance(BANKID_PACE_MS);
  return { orderId: started.orderId, collected: await jsonOf(await collectVerification(server, session, started.orderId)) };
}
