// SPDX-License-Identifier: AGPL-3.0-only

// PL3 (slice 2f, part 2b; issue section 2 item 8): a BankID order carries
// the person's own address, as BankID asks, also with Caddy in front. Both
// starts of both kinds send BankID the client address that 2c reads
// (api/rate-limit.ts, clientAddress): with trust proxy on, the last hop of
// X-Forwarded-For, which Caddy adds; with it off, the socket's; and an
// IPv4-mapped address as plain IPv4. The compose test's proof that the
// server reads Caddy's own hop covers the rest (deploy/compose-test). An
// order for this device keeps the address it started from, sealed, in the
// form that the device address check reads: an IPv4-mapped address as IPv4,
// and IPv6 in its full form without a socket's zone, which would not fit the
// sealed column. Every address is made up: of the documentation ranges, and
// a private one for Caddy's own.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, type AppPool } from "../../../test/api.ts";
import { bankIdSignIn, freeNumber, turnOnBankId } from "../../../test/bankid.ts";
import { standIn, type StandIn } from "../../../test/bankid-stand-in.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { addSignInIdentity, cookieHeader, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, type SignInApp, type TestIdentity } from "../../../test/sign-in.ts";
import { open } from "../../auth/secret-box.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { relyingParty } from "./bankid/relying-party.ts";

/** The install's origin in the tests (test/api.ts). */
const ORIGIN = "https://nortfox.example";

/** Caddy's own address in the compose stack's network, as the server's socket sees it: made up. */
const CADDY = "172.18.0.5";

/** X-Forwarded-For as Caddy passes it on: a hop that the client claims, then the one Caddy saw. */
const CHAIN = "198.51.100.1, 203.0.113.7";

/** The two starts, each as the web app sends it, of the kind \`kind\`, from the socket \`socket\`, with \`headers\`. */
type Start = (target: SignInApp, kind: string, socket: string, headers: Readonly<Record<string, string>>) => Promise<Response>;

describe("the address that a BankID order starts from", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  let superuser: Client;
  let pool: AppPool;
  let stand: StandIn;
  /** The apps behind Caddy, with trust proxy on, and direct, with it off: each with the fake provider, and with the relying party provider against the stand-in. */
  let proxiedFake: SignInApp;
  let proxiedStand: SignInApp;
  let directFake: SignInApp;
  let directStand: SignInApp;
  /** A session from a BankID login, which a verification needs. */
  let session: string;
  let person: TestIdentity;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 6);
    stand = await standIn();
    const clock = testClock();
    const provider = relyingParty(stand.endpoint, stand.credentials);
    proxiedFake = signInApp(pool.database, { clock, options: { trustProxy: true } });
    proxiedStand = signInApp(pool.database, { clock, options: { trustProxy: true, bankId: provider } });
    directFake = signInApp(pool.database, { clock });
    directStand = signInApp(pool.database, { clock, options: { bankId: provider } });
    const number = await freeNumber(owner);
    person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    await turnOnBankId(owner, person.id);
    session = await bankIdSignIn(directFake, directFake.bankId, { ...person, personalIdentityNumber: number });
  });

  afterAll(async () => {
    await deleteIdentity(app, person.id);
    await stand.close();
    await pool.pool.end();
    await db.close();
  });

  const startLogin: Start = (target, kind, socket, headers) =>
    target.send(
      "/v1/auth/bankid",
      { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify({ kind }) },
      { incoming: { socket: { remoteAddress: socket } } },
    );

  const startVerification: Start = (target, kind, socket, headers) =>
    target.send(
      "/v1/me/verifications/bankid",
      {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": crypto.randomUUID(), ...cookieHeader({ session }), ...headers },
        body: JSON.stringify({ operation: "updateMe", change: { firstName: "Alva", lastName: "Adress" }, kind }),
      },
      { incoming: { socket: { remoteAddress: socket } } },
    );

  const STARTS: readonly (readonly [string, Start])[] = [
    ["startBankIdLogin", startLogin],
    ["startBankIdVerification", startVerification],
  ];

  const KINDS = ["other-device", "this-device"] as const;

  /** The address that the last start sent the provider of \`target\`: the fake's record, or the stand-in's. */
  function lastSent(target: SignInApp, viaStand: boolean): unknown {
    if (viaStand) {
      return (stand.requests.filter((request) => request.path.endsWith("/auth")).at(-1)?.body as { endUserIp?: unknown } | undefined)?.endUserIp;
    }
    return target.bankId.starts.at(-1)?.endUserIp;
  }

  /** The start address that the order of a start's answer keeps, opened with the install key; null for an order that keeps none. */
  async function keptAddress(answer: Response): Promise<string | null> {
    const { orderId } = await jsonOf<{ orderId: string }>(answer, answer.status);
    const row = (await superuser.query<{ order_ref: string; start_address: Buffer | null }>("SELECT order_ref, start_address FROM access.bankid_orders WHERE token_hash = $1", [tokenHash(orderId)]))
      .rows[0];
    if (row === undefined) {
      throw new Error("The start kept no order.");
    }
    return row.start_address === null ? null : (open(TEST_INSTALL_KEY, "provider-secret v1", row.start_address, ["bankid-start-address", row.order_ref])?.toString("utf8") ?? "unopened");
  }

  /** The status a start answers: 200 for a sign-in, 201 for a verification. */
  function started(name: string): number {
    return name === "startBankIdLogin" ? 200 : 201;
  }

  it("with trust proxy on and the chain 198.51.100.1, 203.0.113.7, both starts of both kinds send 203.0.113.7, to the fake and to the stand-in", async () => {
    for (const [name, start] of STARTS) {
      for (const kind of KINDS) {
        for (const [target, viaStand] of [
          [proxiedFake, false],
          [proxiedStand, true],
        ] as const) {
          const answer = await start(target, kind, CADDY, { "x-forwarded-for": CHAIN });
          expect(answer.status, `${name} ${kind}`).toBe(started(name));
          expect(lastSent(target, viaStand), `${name} ${kind}`).toBe("203.0.113.7");
          expect(await keptAddress(answer)).toBe(kind === "this-device" ? "203.0.113.7" : null);
        }
      }
    }
  });

  it("with trust proxy off, both starts of both kinds send the socket's address, whatever X-Forwarded-For says", async () => {
    for (const [name, start] of STARTS) {
      for (const kind of KINDS) {
        for (const [target, viaStand] of [
          [directFake, false],
          [directStand, true],
        ] as const) {
          const answer = await start(target, kind, "198.51.100.44", { "x-forwarded-for": CHAIN });
          expect(answer.status, `${name} ${kind}`).toBe(started(name));
          expect(lastSent(target, viaStand), `${name} ${kind}`).toBe("198.51.100.44");
          expect(await keptAddress(answer)).toBe(kind === "this-device" ? "198.51.100.44" : null);
        }
      }
    }
  });

  it("an IPv4-mapped address goes as IPv4, from the socket and from the last hop", async () => {
    for (const [name, start] of STARTS) {
      for (const kind of KINDS) {
        const direct = await start(directStand, kind, "::ffff:198.51.100.23", {});
        expect(lastSent(directStand, true), `${name} ${kind}`).toBe("198.51.100.23");
        expect(await keptAddress(direct)).toBe(kind === "this-device" ? "198.51.100.23" : null);
        const proxied = await start(proxiedFake, kind, CADDY, { "x-forwarded-for": "198.51.100.1, ::ffff:203.0.113.8" });
        expect(lastSent(proxiedFake, false), `${name} ${kind}`).toBe("203.0.113.8");
        expect(await keptAddress(proxied)).toBe(kind === "this-device" ? "203.0.113.8" : null);
      }
    }
  });

  // The zone names the server's own interface, and is no part of the person's address (slice 2f, part 3b): BankID gets the address without it.
  it("keeps an IPv6 start address in its full form, without a socket's zone, which fits the sealed column, and sends BankID the address without the zone", async () => {
    for (const [name, start] of STARTS) {
      const zoned = await start(directFake, "this-device", "fe80::abcd:1234:5678:9abc%a-rather-long-zone-name-of-a-socket", {});
      expect(zoned.status, name).toBe(started(name));
      expect(lastSent(directFake, false), name).toBe("fe80::abcd:1234:5678:9abc");
      expect(await keptAddress(zoned)).toBe("fe80:0000:0000:0000:abcd:1234:5678:9abc");
      const other = await start(directStand, "other-device", "fe80::17%eth0", {});
      expect(other.status, name).toBe(started(name));
      expect(lastSent(directStand, true), name).toBe("fe80::17");
      const plain = await start(directFake, "this-device", "2001:db8::17", {});
      expect(await keptAddress(plain)).toBe("2001:0db8:0000:0000:0000:0000:0000:0017");
    }
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: [person.password] });
  });
});
