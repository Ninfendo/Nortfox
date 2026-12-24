// SPDX-License-Identifier: AGPL-3.0-only

// A sign-in app whose BankID provider is the real one, the relying party
// provider, against a stand-in of BankID's relying party API that runs in
// the test's process (slice 2f, part 4). Part 4's tests of the texts in the
// BankID app, of the owner's decided points and of the secrets sign in and
// verify through it, as an install with BankID set up does. It records what
// each start gave, for the scans, since the stand-in keeps no list of the
// tokens it gave, and each address that it made BankID see on a device: one
// of 198.51.100.101 to 198.51.100.200, which no start address of the helpers
// is (someStartAddress gives 192.0.2.x). Test support only: no file that
// the build ships imports it.

import type { AppOptions } from "../src/app.ts";
import type { Database } from "../src/db/database.ts";
import type { BankIdProvider, BankIdStarted } from "../src/modules/auth/bankid/provider.ts";
import { relyingParty } from "../src/modules/auth/bankid/relying-party.ts";
import { collectLogin, collectVerification, confirmLogin, sessionCookieOf, startVerification, startedLogin, type BankIdOrderAnswer } from "./bankid.ts";
import { standIn, type StandIn, type StandInOptions } from "./bankid-stand-in.ts";
import type { SecretsInClear } from "./secrets.ts";
import { SECOND, jsonOf, signInApp, type Browser, type SignInApp, type TestClock, type TestIdentity } from "./sign-in.ts";

/**
 * How long a test waits before a collect that must ask BankID: BankID's two
 * seconds between two asks of one order (issue section 4), which the pace
 * keeps from the start's answer. Each helper below asks BankID about its
 * order once, and the stand-in has completed it by then, so the answer's
 * write ends the claim's lease (orders.ts, BANKID_ASK_LEASE_MS) and no later
 * ask waits for it. A helper's start in a browser or session with an earlier
 * pending order cancels that order at BankID first; the new order's two
 * seconds still count from its own start's answer.
 */
const BANKID_ASK_WAIT_MS = 2 * SECOND;

/** The app, its stand-in, and what the stand-in gave. */
export interface StandInApp {
  readonly server: SignInApp;
  readonly stand: StandIn;
  /** The relying party provider against the stand-in, unguarded, as the app takes it. */
  readonly provider: BankIdProvider;
  /** What each start through the stand-in gave, in their order. */
  readonly started: BankIdStarted[];
  /** Every address that a signature made BankID see on a device. */
  readonly deviceAddresses: string[];
  /** BankID's reference of the last order started. */
  lastOrderRef(): string;
  /** A new address for BankID to see on a device, which no start address of the helpers is. */
  nextDeviceAddress(): string;
  /** What the scans read of the stand-in: its tokens and secrets, and the device addresses. */
  secrets(): SecretsInClear;
  close(): Promise<void>;
}

/** A sign-in app over `database` with the relying party provider against a new stand-in. */
export async function standInApp(
  database: Database,
  options: { readonly clock?: TestClock; readonly options?: Partial<AppOptions>; readonly stand?: StandInOptions } = {},
): Promise<StandInApp> {
  const stand = await standIn(options.stand);
  const provider = relyingParty(stand.endpoint, stand.credentials);
  const started: BankIdStarted[] = [];
  const deviceAddresses: string[] = [];
  const recording: BankIdProvider = {
    start: async (order) => {
      const answer = await provider.start(order);
      started.push(answer);
      return answer;
    },
    collect: (orderRef) => provider.collect(orderRef),
    cancel: (orderRef) => provider.cancel(orderRef),
  };
  const server = signInApp(database, { ...(options.clock === undefined ? {} : { clock: options.clock }), options: { ...options.options, bankId: recording } });
  let devices = 0;
  return {
    server,
    stand,
    provider,
    started,
    deviceAddresses,
    lastOrderRef: () => {
      const last = started.at(-1);
      if (last === undefined) {
        throw new Error("No order was started through the stand-in.");
      }
      return last.orderRef;
    },
    nextDeviceAddress: () => {
      devices = (devices % 100) + 1;
      const address = `198.51.100.${String(100 + devices)}`;
      deviceAddresses.push(address);
      return address;
    },
    secrets: () => ({
      autoStartTokens: started.map((each) => each.autoStartToken),
      qrStartTokens: started.map((each) => each.qrStartToken),
      qrStartSecrets: started.map((each) => each.qrStartSecret),
      deviceAddresses: [...deviceAddresses],
    }),
    close: () => stand.close(),
  };
}

/**
 * Signs `person` in with BankID through the stand-in, as the web app does: a
 * start for another device, the person's signature in the BankID app, a
 * collect, and the password step when the person's BankID is not on yet.
 * Gives the session.
 */
export async function standInSignIn(target: StandInApp, person: TestIdentity, browser: Browser = {}): Promise<string> {
  if (person.personalIdentityNumber === undefined) {
    throw new Error("A BankID sign-in needs a person with a personnummer.");
  }
  const order = await startedLogin(target.server, {}, browser);
  target.stand.complete(target.lastOrderRef(), person.personalIdentityNumber, target.nextDeviceAddress());
  target.server.clock.advance(BANKID_ASK_WAIT_MS);
  const collected = await collectLogin(target.server, order.orderId, order.login, browser);
  const text = await collected.clone().text();
  if (collected.status === 200 && (JSON.parse(text) as { status?: unknown }).status === "password-step") {
    const confirmed = await confirmLogin(target.server, order.orderId, person.password, order.login, browser);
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

/**
 * A BankID verification of `operation` and `change` for the person of
 * `session`, a session from a BankID login: started through the stand-in,
 * signed by `number`, and collected as the web app does. Gives the order's
 * id and what the collect answered.
 */
export async function standInVerifiedOrder(
  target: StandInApp,
  session: string,
  number: string,
  operation: string,
  change: Readonly<Record<string, unknown>>,
): Promise<{ readonly orderId: string; readonly collected: Readonly<Record<string, unknown>> }> {
  const started = await jsonOf<BankIdOrderAnswer>(await startVerification(target.server, session, operation, change), 201);
  target.stand.complete(target.lastOrderRef(), number, target.nextDeviceAddress());
  target.server.clock.advance(BANKID_ASK_WAIT_MS);
  return { orderId: started.orderId, collected: await jsonOf(await collectVerification(target.server, session, started.orderId)) };
}

/** The body of the last start that reached the stand-in, with its text for the BankID app decoded. */
export function lastAuthOf(stand: StandIn): Readonly<Record<string, unknown>> {
  const found = stand.requests.filter((request) => request.path.endsWith("/auth")).at(-1)?.body;
  if (typeof found !== "object" || found === null) {
    throw new Error("No start reached the stand-in.");
  }
  return found as Readonly<Record<string, unknown>>;
}
