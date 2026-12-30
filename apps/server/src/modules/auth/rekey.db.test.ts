// SPDX-License-Identifier: AGPL-3.0-only

// The rekey command (plan 2.5; part 7, step 4), on PostgreSQL as
// nortfox_owner, the role the migrate step connects as: since migration 0014
// the app runs none of its functions (issue 116), and the command refuses to
// run as any other role. After a change of install secret, the server starts with the
// new key and the old keys' files (NORTFOX_OLD_SECRET_KEY_FILES), so every
// value sealed under an old key still opens. The command then moves every
// sealed secret to the current key: the TOTP secrets, the pending TOTP
// secrets of enrolTotp, the BankID orders' QR start secrets and the start
// addresses of the orders for this device (slice 2f, part 2a), and the OIDC
// requests' code verifiers and sealed authorization request ids. Every code
// still checks after it, with the new key alone. A recovery code and an
// e-mail code are kept only as an HMAC, which the command cannot make again
// without the code: those rows keep their key id, and still check while the
// old key's file is given. The command says, for each old key id, how many
// rows still need it, and once none does it retires that key id's check
// value, so a start needs its file no more; it says to keep a copy as long
// as a backup from before the retirement is kept, since a restore to such a
// backup needs it (issue 112). A second run changes nothing.
//
// The attempt counters need no old key: their subjects are made under the
// current key. So after a change the password's counts by identifier start
// again under the identity's own cap of 100 an hour, and the recovery
// counter starts again with nothing over it. A request's fingerprint keeps
// no key id, so a retry of a write made before the change is another
// request. The people, the accounts and the secrets are made up.

import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool, type Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, problemIn, type AppPool } from "../../../test/api.ts";
import { collectLogin, freeNumber, startedLogin } from "../../../test/bankid.ts";
import { urlOf } from "../../../test/cluster.ts";
import { INSUFFICIENT_PRIVILEGE, backendPid, expectError, expectRefusal, freshDatabase, untilWaitingForLock, type TestDatabase } from "../../../test/database.ts";
import { addIdentity } from "../../../test/identities.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { backAt, callbackOidc, linkAccount, startLink, startOidc } from "../../../test/oidc.ts";
import { enrolNewTotp, makeRecoveryCode, profile, signedOut, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  SECOND,
  TEST_ORIGIN,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  jsonOf,
  passwordStep,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
  type TestClock,
} from "../../../test/sign-in.ts";
import { InstallKey, checkInstallKey } from "../../auth/install-key.ts";
import { open, seal } from "../../auth/secret-box.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { totpCode } from "../../auth/totp.ts";
import { connectionConfig } from "../../db/connect.ts";
import { databaseOver, type Database } from "../../db/database.ts";
import { rekey, rekeyReport, type RekeyOutcome } from "../../rekey.ts";
import { startAddressContext } from "./bankid/orders.ts";
import { qrData } from "./bankid/provider.ts";
import { formSubject } from "./identifier.ts";
import { sealForRequest } from "./oidc-login.ts";

/** The new install secret's own bytes, made up. */
const NEW_SECRET = Buffer.from("the new made-up install secret of the rekey test, which no install holds", "utf8");

/** The install secret after the change: key id 10, with the old key's file, the test install key of key id 9. */
const ROTATED = new InstallKey(10, NEW_SECRET, [TEST_INSTALL_KEY]);

/** Key id 10 once the old key's file has gone. */
const NEW_ALONE = new InstallKey(10, NEW_SECRET);

/** A sealed value as the database keeps it, with what it is sealed for. */
interface SealedRow {
  readonly kind: string;
  readonly row_id: string;
  readonly identity_id: string | null;
  readonly order_ref: string | null;
  readonly state_hash: Buffer | null;
  readonly sealed: Buffer;
}

/** Every sealed value of the five kinds, read past row level security, in a fixed order. */
async function sealedRows(superuser: Client): Promise<SealedRow[]> {
  const found = await superuser.query<SealedRow>(
    `SELECT 'totp-secret' AS kind, t.id AS row_id, t.identity_id, NULL AS order_ref, NULL::bytea AS state_hash, t.secret AS sealed FROM access.totp_secrets AS t
     UNION ALL SELECT 'bankid-qr-start-secret', o.id, o.identity_id, o.order_ref, NULL, o.qr_start_secret FROM access.bankid_orders AS o
     UNION ALL SELECT 'bankid-start-address', o.id, o.identity_id, o.order_ref, NULL, o.start_address FROM access.bankid_orders AS o WHERE o.start_address IS NOT NULL
     UNION ALL SELECT 'oidc-code-verifier', o.id, o.identity_id, NULL, o.state_hash, o.code_verifier FROM access.oidc_requests AS o
     UNION ALL SELECT 'oidc-authorization-request', o.id, o.identity_id, NULL, o.state_hash, o.oauth_request_token FROM access.oidc_requests AS o WHERE o.oauth_request_token IS NOT NULL
     ORDER BY kind, row_id`,
  );
  return found.rows;
}

/** What a sealed value holds, opened with `key` as the server opens it, or undefined when it does not open. */
function opened(key: InstallKey, row: SealedRow): string | undefined {
  const value = (() => {
    switch (row.kind) {
      case "totp-secret":
        return open(key, "totp-secret v1", row.sealed, [row.identity_id ?? "", row.row_id]);
      case "bankid-qr-start-secret":
        return open(key, "provider-secret v1", row.sealed, ["bankid-qr", row.order_ref ?? ""]);
      case "bankid-start-address":
        return open(key, "provider-secret v1", row.sealed, ["bankid-start-address", row.order_ref ?? ""]);
      case "oidc-code-verifier":
        return open(key, "provider-secret v1", row.sealed, ["oidc-request", row.state_hash?.toString("hex") ?? "", "verifier"]);
      default:
        return open(key, "provider-secret v1", row.sealed, ["oidc-request", row.state_hash?.toString("hex") ?? "", "authorization-request"]);
    }
  })();
  return value?.toString("hex");
}

/** The rows that hold a key id, sealed or as an HMAC, and the check values, as text: what a run of the command may change. */
async function keyedRows(superuser: Client): Promise<string> {
  const found = await superuser.query<{ rows: string }>(
    `SELECT pg_catalog.jsonb_build_array(
       (SELECT pg_catalog.jsonb_agg(k ORDER BY k.key_id) FROM access.install_keys AS k),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.totp_secrets AS t),
       (SELECT pg_catalog.jsonb_agg(o ORDER BY o.id) FROM access.bankid_orders AS o),
       (SELECT pg_catalog.jsonb_agg(o ORDER BY o.id) FROM access.oidc_requests AS o),
       (SELECT pg_catalog.jsonb_agg(r ORDER BY r.id) FROM access.recovery_codes AS r),
       (SELECT pg_catalog.jsonb_agg(c ORDER BY c.id) FROM access.email_changes AS c)
     )::text AS rows`,
  );
  return found.rows[0]?.rows ?? "";
}

/** The check values' key ids, and whether each is retired. */
async function installKeys(superuser: Client): Promise<[number, boolean][]> {
  const found = await superuser.query<{ key_id: number; retired: boolean }>("SELECT key_id, retired_at IS NOT NULL AS retired FROM access.install_keys ORDER BY key_id");
  return found.rows.map((row) => [row.key_id, row.retired]);
}

/** The message of a promise that failed, or a text that says it did not. */
async function failureOf(work: Promise<unknown>): Promise<string> {
  return work.then(
    () => "It did not fail.",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

/** An install of its own for a describe: the database, its pool as the app, a pool as the owner for the command, the owner and the superuser. */
interface Install {
  db: TestDatabase;
  pool: AppPool;
  owners: AppPool;
  owner: Client;
  app: Client;
  superuser: Client;
  clock: TestClock;
}

/** A pool of the owner's connections, as rekey-main.ts connects with the migrate step's settings. */
function ownerPool(db: TestDatabase): AppPool {
  const pool = new Pool({ ...connectionConfig(urlOf("nortfox_owner", db.name)), max: 2 });
  const errors: Error[] = [];
  return { pool, database: databaseOver(pool, (error) => errors.push(error)), errors };
}

/** A new install whose first start stored the check value of the test install key, key id 9. */
async function newInstall(): Promise<Install> {
  const db = await freshDatabase();
  const pool = appPool(db, 6);
  await checkInstallKey(pool.database, TEST_INSTALL_KEY);
  // The database stamps some rows with its own clock, so the servers' clock starts at the same time.
  return {
    db,
    pool,
    owners: ownerPool(db),
    owner: await db.connect("owner"),
    app: await db.connect("app"),
    superuser: await db.admin(),
    clock: testClock(new Date()),
  };
}

async function closeInstall(install: Install | undefined): Promise<void> {
  await install?.pool.pool.end();
  await install?.owners.pool.end();
  await install?.db.close();
}

/** Runs the command as rekey-main.ts does, on `database`, the owner's pool, with the server's clock. */
function run(database: Database, key: InstallKey, clock: TestClock): Promise<RekeyOutcome> {
  return rekey(database, key, clock.now);
}

describe("the rekey command", () => {
  describe("moves every sealed secret", () => {
    let install: Install;
    let idp: TestIdentityProvider;

    beforeAll(async () => {
      install = await newInstall();
      idp = await TestIdentityProvider.start(TEST_ORIGIN);
    });

    afterAll(async () => {
      await idp.close();
      await closeInstall(install);
    });

    it("moves every sealed secret to the current key, and every code still checks after it, with the new key alone", async () => {
      const { pool, owners, owner, app, superuser, clock } = install;
      const before = signInApp(pool.database, { clock, options: { oidc: idp.providers() } });
      const after = signInApp(pool.database, { clock, options: { installKey: NEW_ALONE, bankId: before.bankId, oidc: idp.providers() } });

      // A person with an active TOTP secret, and one with a pending secret of enrolTotp.
      const anna = await addSignInIdentity(owner);
      const bo = await addSignInIdentity(owner);
      clock.advance(MINUTE);
      const boSession = (await signIn(before, bo)).session;
      const pending = await enrolNewTotp(before, boSession, bo.password);
      // A pending BankID login order, and an order for this device with its start address, sealed as the server seals it.
      const order = await startedLogin(before);
      const thisDeviceRef = randomUUID();
      await app.query("SELECT access.open_bankid_login($1, $2, NULL, 'this-device', $3, $4, $5, $6, $7, $8, $9)", [
        tokenHash(newToken("bankidOrder")),
        tokenHash(newToken("login")),
        randomBytes(32),
        seal(TEST_INSTALL_KEY, "provider-secret v1", Buffer.from("203.0.113.7", "utf8"), startAddressContext(thisDeviceRef)),
        thisDeviceRef,
        randomUUID(),
        seal(TEST_INSTALL_KEY, "provider-secret v1", Buffer.from(randomUUID(), "utf8"), ["bankid-qr", thisDeviceRef]),
        clock.now(),
        new Date(clock.now().getTime() + 10 * MINUTE),
      ]);
      // An OIDC sign-in of a linked account that waits at the provider's answer, and a link that waits for its provider.
      const cecilia = await addSignInIdentity(owner);
      clock.advance(MINUTE);
      const ceciliaSession = (await signIn(before, cecilia)).session;
      const account = idp.addAccount("test-idp", { id: `account-${randomUUID()}`, email: "cecilia.konto@example.org" }).id;
      await linkAccount(before, idp, ceciliaSession, "test-idp", account, cecilia.password);
      const started = await startOidc(before, "test-idp");
      const back = await backAt(before, await idp.browse(started.location, account));
      expect((await startLink(before, ceciliaSession, "plain-idp")).status).toBe(201);
      // An OIDC sign-in that serves an authorization request, with its nfq_ id sealed as the server seals it.
      const authorizationRequest = newToken("oauthRequest");
      const stateHash = tokenHash(newToken("oidcState"));
      await app.query("SELECT access.open_oidc_login($1, $2, $3, 'test-idp', $4, $5, $6, $7, $8)", [
        stateHash,
        randomBytes(32).toString("base64url"),
        sealForRequest(TEST_INSTALL_KEY, stateHash, "verifier", randomBytes(32).toString("base64url")),
        tokenHash(newToken("login")),
        randomUUID(),
        sealForRequest(TEST_INSTALL_KEY, stateHash, "authorization-request", authorizationRequest),
        clock.now(),
        new Date(clock.now().getTime() + 10 * MINUTE),
      ]);
      // And one that serves a compatible client's request, whose nfw_ id stands sealed in the same column (slice 2e, part 4a).
      const compatibleRequest = newToken("compatibleRequest");
      const compatibleState = tokenHash(newToken("oidcState"));
      await app.query("SELECT access.open_oidc_login($1, $2, $3, 'test-idp', $4, NULL, $5, $6, $7, $8)", [
        compatibleState,
        randomBytes(32).toString("base64url"),
        sealForRequest(TEST_INSTALL_KEY, compatibleState, "verifier", randomBytes(32).toString("base64url")),
        tokenHash(newToken("login")),
        sealForRequest(TEST_INSTALL_KEY, compatibleState, "authorization-request", compatibleRequest),
        clock.now(),
        new Date(clock.now().getTime() + 10 * MINUTE),
        randomUUID(),
      ]);

      const rows = await sealedRows(superuser);
      expect(new Set(rows.map((row) => row.kind))).toEqual(
        new Set(["totp-secret", "bankid-qr-start-secret", "bankid-start-address", "oidc-code-verifier", "oidc-authorization-request"]),
      );
      expect(rows.filter((row) => row.kind === "bankid-start-address").map((row) => Buffer.from(opened(TEST_INSTALL_KEY, row) ?? "", "hex").toString("utf8"))).toEqual([
        "203.0.113.7",
      ]);
      expect(rows.filter((row) => row.kind === "totp-secret")).toHaveLength(4);
      expect(new Set(rows.map((row) => row.sealed[1]))).toEqual(new Set([9]));
      const values = rows.map((row) => opened(TEST_INSTALL_KEY, row));
      expect(values.every((value) => value !== undefined)).toBe(true);

      const outcome = await run(owners.database, ROTATED, clock);
      expect(outcome).toEqual({ keyId: 10, moved: rows.length, unmoved: [], oldKeys: [{ keyId: 9, retired: false, recoveryCodes: 0, emailChanges: 0, sealed: 0, retiredNow: true }] });
      expect(rekeyReport(outcome)).toEqual([
        `Moved ${String(rows.length)} sealed values to key id 10.`,
        "Key id 9: no row needs it any more, so its check value is retired. Take its file out of NORTFOX_OLD_SECRET_KEY_FILES, and keep a copy off the host as long as a backup from before this retirement is kept: a restore to such a backup needs it.",
      ]);

      // Every value is sealed under key id 10 now, in its own row, and holds what it held.
      const moved = await sealedRows(superuser);
      expect(moved.map((row) => [row.kind, row.row_id])).toEqual(rows.map((row) => [row.kind, row.row_id]));
      expect(new Set(moved.map((row) => row.sealed[1]))).toEqual(new Set([10]));
      expect(moved.map((row) => opened(NEW_ALONE, row))).toEqual(values);
      expect(moved.filter((row) => row.kind === "oidc-authorization-request").map((row) => Buffer.from(opened(NEW_ALONE, row) ?? "", "hex").toString("utf8")).sort()).toEqual(
        [authorizationRequest, compatibleRequest].sort(),
      );
      expect(moved.map((row) => opened(TEST_INSTALL_KEY, row))).toEqual(moved.map(() => undefined));
      expect(await installKeys(superuser)).toEqual([
        [9, true],
        [10, false],
      ]);
      await checkInstallKey(pool.database, NEW_ALONE);

      // Every code still checks, with the new key alone: the TOTP step, the pending secret's confirmation, the order's QR data and the provider's answer.
      clock.advance(MINUTE);
      expect((await signIn(after, anna)).session).toEqual(expect.any(String));
      expect((await profile.confirmTotp(after, boSession, totpCode(pending, clock.now()))).status).toBe(204);
      const startedAt = (await superuser.query<{ started_at: Date }>("SELECT started_at FROM access.bankid_orders WHERE kind = 'other-device'")).rows[0]?.started_at ?? new Date(0);
      const fakeOrder = before.bankId.orderOf(order);
      expect(await jsonOf(await collectLogin(after, order.orderId, order.login))).toEqual({
        status: "pending",
        hintCode: "outstandingTransaction",
        qrData: qrData(fakeOrder.started.qrStartToken, fakeOrder.started.qrStartSecret, (clock.now().getTime() - startedAt.getTime()) / SECOND),
      });
      const answer = await callbackOidc(after, "test-idp", back.search, started.login);
      expect(answer.status).toBe(303);
      expect(setCookiesOf(answer)["__Host-nortfox-session"]?.value).toEqual(expect.any(String));
      expect(after.reports).toEqual([]);
    });

    it("leaves no secret in clear in the database", async () => {
      await expectNoSecretsAtRestFromSignInApps(install.db);
    });
  });

  describe("keeps the HMAC rows and retires a key id once no row needs it", () => {
    let install: Install;

    beforeAll(async () => {
      install = await newInstall();
    });

    afterAll(async () => {
      await closeInstall(install);
    });

    it("keeps the key id of a recovery code and of an e-mail change, which still check while the old key's file is given, says how many rows need it, and retires it once none does; a second run changes nothing", async () => {
      const { pool, owners, owner, superuser, clock } = install;
      const before = signInApp(pool.database, { clock });
      const rotated = signInApp(pool.database, { clock, options: { installKey: ROTATED } });
      const signedIn = async (server: SignInApp) => {
        const person = await addSignInIdentity(owner);
        clock.advance(MINUTE);
        return { person, session: (await signIn(server, person)).session };
      };

      // A recovery code, a change of e-mail address that ends before the run, and one that waits for its code: each under key id 9.
      const ella = await signedIn(before);
      const recoveryCode = await makeRecoveryCode(before, ella.session, ella.person.password);
      const ended = await signedIn(before);
      expect((await profile.updateMe(before, ended.session, { email: "fredrik.slut@example.com", ...verification(ended.person.password) })).status).toBe(200);
      clock.advance(15 * MINUTE);
      const gun = await signedIn(before);
      expect((await profile.updateMe(before, gun.session, { email: "gun.ny@example.com", ...verification(gun.person.password) })).status).toBe(200);
      const emailCode = before.mail.emailCodeTo("gun.ny@example.com");
      clock.advance(5 * MINUTE);
      const hmacKeys = async () =>
        (
          await superuser.query<{ key_id: number }>(
            "SELECT key_id FROM access.recovery_codes UNION ALL SELECT key_id FROM access.email_changes ORDER BY key_id",
          )
        ).rows.map((row) => row.key_id);
      expect(await hmacKeys()).toEqual([9, 9, 9]);
      const sealedBefore = (await sealedRows(superuser)).length;

      const first = await run(owners.database, ROTATED, clock);
      expect(first).toEqual({ keyId: 10, moved: sealedBefore, unmoved: [], oldKeys: [{ keyId: 9, retired: false, recoveryCodes: 1, emailChanges: 1, sealed: 0, retiredNow: false }] });
      expect(rekeyReport(first)).toEqual([
        `Moved ${String(sealedBefore)} sealed values to key id 10.`,
        "Key id 9: 2 rows still need it: 1 recovery code and 1 e-mail change. A recovery code or an e-mail code is kept as an HMAC, which only its code makes again. " +
          "Keep the file of key id 9 until they are used or have ended, and run the command again.",
      ]);
      // The HMAC rows keep their key id, and the check value of key id 9 stays.
      expect(await hmacKeys()).toEqual([9, 9, 9]);
      expect(await installKeys(superuser)).toEqual([
        [9, false],
        [10, false],
      ]);
      expect(await failureOf(checkInstallKey(pool.database, NEW_ALONE))).toContain("no key is given for key id 9");

      // While the old key's file is given, the codes still check.
      expect((await profile.confirmPersonalEmail(rotated, gun.session, emailCode)).status).toBe(200);
      expect((await signedOut.useRecoveryCode(rotated, { identifier: ella.person.email, recoveryCode, mobile: "070-174 06 24" })).status).toBe(204);

      const second = await run(owners.database, ROTATED, clock);
      expect(second).toEqual({ keyId: 10, moved: 0, unmoved: [], oldKeys: [{ keyId: 9, retired: false, recoveryCodes: 0, emailChanges: 0, sealed: 0, retiredNow: true }] });
      expect(rekeyReport(second)).toEqual([
        "No sealed value was under an old key.",
        "Key id 9: no row needs it any more, so its check value is retired. Take its file out of NORTFOX_OLD_SECRET_KEY_FILES, and keep a copy off the host as long as a backup from before this retirement is kept: a restore to such a backup needs it.",
      ]);
      expect(await installKeys(superuser)).toEqual([
        [9, true],
        [10, false],
      ]);
      await checkInstallKey(pool.database, NEW_ALONE);

      // A run after the retirement changes nothing, with the old key's file or without it.
      const kept = await keyedRows(superuser);
      for (const key of [ROTATED, NEW_ALONE]) {
        const again = await run(owners.database, key, clock);
        expect(again).toEqual({ keyId: 10, moved: 0, unmoved: [], oldKeys: [{ keyId: 9, retired: true, recoveryCodes: 0, emailChanges: 0, sealed: 0, retiredNow: false }] });
        expect(rekeyReport(again)).toEqual([
          "No sealed value was under an old key.",
          "Key id 9: retired before. A start needs no file for it, but keep a copy off the host as long as a backup from before its retirement is kept: a restore to such a backup needs it.",
        ]);
        expect(await keyedRows(superuser)).toBe(kept);
      }
    });

    it("says that an install with one key id has no old key", async () => {
      const { owners, clock } = install;
      const fresh = await newInstall();
      try {
        const outcome = await run(fresh.owners.database, TEST_INSTALL_KEY, fresh.clock);
        expect(outcome).toEqual({ keyId: 9, moved: 0, unmoved: [], oldKeys: [] });
        expect(rekeyReport(outcome)).toEqual(["No sealed value was under an old key.", "The install has no old key id."]);
      } finally {
        await closeInstall(fresh);
      }
      // The command runs the key check first: a key that the install does not know stops it, and it changes nothing.
      const kept = await keyedRows(install.superuser);
      expect(await failureOf(run(owners.database, new InstallKey(11, NEW_SECRET), clock))).toContain("no key is given for key id 10");
      expect(await keyedRows(install.superuser)).toBe(kept);
    });

    it("leaves no secret in clear in the database", async () => {
      await expectNoSecretsAtRestFromSignInApps(install.db);
    });
  });

  // Part 6 leaves a person's recovery code in its row when they add a
  // personnummer, and from then on no function uses, replaces or ends it:
  // the code only works for an identity with no personnummer, and a number
  // is never taken away. So it needs no key, and keeps no key id.
  describe("keeps no key id for a recovery code that no one can use", () => {
    let install: Install;

    beforeAll(async () => {
      install = await newInstall();
    });

    afterAll(async () => {
      await closeInstall(install);
    });

    it("retires the old key id of a recovery code made before its person added a personnummer", async () => {
      const { pool, owners, owner, superuser, clock } = install;
      const server = signInApp(pool.database, { clock });
      const person = await addSignInIdentity(owner);
      clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      const recoveryCode = await makeRecoveryCode(server, session, person.password);
      const added = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: await freeNumber(owner), password: person.password });
      expect(added.status, await added.clone().text()).toBe(200);
      // The code stays in its row under key id 9, and no use of it works, nor a new code.
      expect((await superuser.query("SELECT key_id FROM access.recovery_codes WHERE identity_id = $1 AND used_at IS NULL", [person.id])).rows).toEqual([{ key_id: 9 }]);
      expect((await problemIn(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode, mobile: "070-174 06 26" }))).code).toBe("recovery-failed");
      const sealedBefore = (await sealedRows(superuser)).length;

      const outcome = await run(owners.database, ROTATED, clock);
      expect(outcome).toEqual({ keyId: 10, moved: sealedBefore, unmoved: [], oldKeys: [{ keyId: 9, retired: false, recoveryCodes: 0, emailChanges: 0, sealed: 0, retiredNow: true }] });
      expect(await installKeys(superuser)).toEqual([
        [9, true],
        [10, false],
      ]);
      await checkInstallKey(pool.database, NEW_ALONE);
    });

    it("leaves no secret in clear in the database", async () => {
      await expectNoSecretsAtRestFromSignInApps(install.db);
    });
  });

  describe("leaves what no key given opens", () => {
    let install: Install;

    beforeAll(async () => {
      install = await newInstall();
    });

    afterAll(async () => {
      await closeInstall(install);
    });

    it("leaves a value that no key given opens as it is, says so, and keeps the key id that it names", async () => {
      const { owners, owner, superuser, clock } = install;
      const person = await addIdentity(owner);
      const other = await addIdentity(owner);
      // Two sealed under key id 9 for other rows, so they do not open; and one under key id 11, which no key file gives.
      const broken = [0, 1].map(() => seal(TEST_INSTALL_KEY, "totp-secret v1", randomBytes(20), [person, randomUUID()]));
      const stray = seal(new InstallKey(11, Buffer.alloc(32, 11)), "totp-secret v1", randomBytes(20), [other, randomUUID()]);
      await owner.query(
        `INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at)
         VALUES ($1, $2, $3, 'pending', pg_catalog.now()), ($4, $2, $5, 'active', pg_catalog.now()), ($6, $7, $8, 'pending', pg_catalog.now())`,
        [randomUUID(), person, broken[0], randomUUID(), broken[1], randomUUID(), other, stray],
      );
      const outcome = await run(owners.database, ROTATED, clock);
      expect(outcome).toEqual({
        keyId: 10,
        moved: 0,
        unmoved: [
          { kind: "totp-secret", keyId: 9 },
          { kind: "totp-secret", keyId: 9 },
          { kind: "totp-secret", keyId: 11 },
        ],
        oldKeys: [{ keyId: 9, retired: false, recoveryCodes: 0, emailChanges: 0, sealed: 2, retiredNow: false }],
      });
      expect(rekeyReport(outcome)).toEqual([
        "Moved no sealed value to key id 10.",
        "2 sealed values under key id 9 do not open with the keys given, and stay as they are.",
        "1 sealed value under key id 11 does not open with the keys given, and stays as it is.",
        "Key id 9: 2 rows still need it: 2 sealed values. Keep the file of key id 9, and run the command again.",
      ]);
      expect((await sealedRows(superuser)).map((row) => row.sealed)).toEqual(expect.arrayContaining([...broken, stray]));
      expect(await installKeys(superuser)).toEqual([
        [9, false],
        [10, false],
      ]);
    });
  });

  describe("the counters and the fingerprints after a change of install secret", () => {
    let install: Install;
    let before: SignInApp;
    let rotated: SignInApp;

    beforeAll(async () => {
      install = await newInstall();
      before = signInApp(install.pool.database, { clock: install.clock });
      rotated = signInApp(install.pool.database, { clock: install.clock, options: { installKey: ROTATED } });
      await checkInstallKey(install.pool.database, ROTATED);
    });

    afterAll(async () => {
      await closeInstall(install);
    });

    /** Puts a counter at 99 failures of a window that began 20 minutes before now, as only a burst of parallel attempts could. */
    async function ninetyNine(subject: string, kind: "password" | "recovery", identity: string | null): Promise<void> {
      const at = install.clock.now().getTime();
      await install.owner.query(
        "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, identity_id) VALUES ($1, $2, $3, 99, $4, $5)",
        [subject, kind, new Date(at - 20 * MINUTE), new Date(at - 2 * MINUTE), identity],
      );
    }

    async function failuresOf(subject: string, kind: string): Promise<number[]> {
      return (await install.superuser.query<{ failures: number }>("SELECT failures FROM access.attempt_counters WHERE subject = $1 AND kind = $2", [subject, kind])).rows.map(
        (row) => row.failures,
      );
    }

    it("starts the password's count by identifier again under the new key, under the identity's own cap of 100 an hour", async () => {
      const person = await addSignInIdentity(install.owner);
      await ninetyNine(formSubject(TEST_INSTALL_KEY, person.email), "password", person.id);
      await ninetyNine(person.id, "password", null);
      // The 100th failure locks the address's counter under key id 9 and the identity's own.
      expect((await problemIn(await passwordStep(before, person.email, "fel-lösenord-hundra"))).code).toBe("sign-in-failed");
      install.clock.advance(MINUTE);
      expect((await passwordStep(before, person.email, person.password)).status).toBe(429);
      // Under key id 10 the address's count starts again, so nothing waits; the identity's cap still holds, so even the right password fails.
      const capped = await passwordStep(rotated, person.email, person.password);
      expect(capped.status).toBe(422);
      expect((await problemIn(capped)).code).toBe("sign-in-failed");
      expect(await failuresOf(formSubject(ROTATED, person.email), "password")).toEqual([1]);
      expect((await failuresOf(person.id, "password"))[0]).toBeGreaterThanOrEqual(100);
      // Once the identity's hour has passed, the right password signs in.
      install.clock.advance(40 * MINUTE);
      expect((await passwordStep(rotated, person.email, person.password)).status).toBe(200);
    });

    it("starts the recovery counter again under the new key, with nothing over it", async () => {
      const person = await addSignInIdentity(install.owner);
      install.clock.advance(MINUTE);
      const session = (await signIn(before, person)).session;
      const code = await makeRecoveryCode(before, session, person.password);
      await ninetyNine(formSubject(TEST_INSTALL_KEY, person.email), "recovery", person.id);
      const wrong = `${code.startsWith("A") ? "B" : "A"}${code.slice(1)}`;
      expect((await problemIn(await signedOut.useRecoveryCode(before, { identifier: person.email, recoveryCode: wrong, mobile: "070-174 06 25" }))).code).toBe("recovery-failed");
      install.clock.advance(MINUTE);
      expect((await signedOut.useRecoveryCode(before, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 25" })).status).toBe(429);
      // Under key id 10 the address's counter starts again, and no cap of the identity's stands over it: the right code, made under key id 9, works.
      expect((await signedOut.useRecoveryCode(rotated, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 25" })).status).toBe(204);
      expect(await failuresOf(formSubject(TEST_INSTALL_KEY, person.email), "recovery")).toEqual([100]);
    });

    it("takes a retry of a write made before the change as another request: 422 idempotency-key-reused", async () => {
      const person = await addSignInIdentity(install.owner);
      install.clock.advance(MINUTE);
      const session = (await signIn(before, person)).session;
      const key = randomUUID();
      const first = await jsonOf(await profile.updateMe(before, session, { language: "en" }, key));
      expect((await problemIn(await profile.updateMe(rotated, session, { language: "en" }, key))).code).toBe("idempotency-key-reused");
      // The server of the old key still finds the stored answer.
      expect(await jsonOf(await profile.updateMe(before, session, { language: "en" }, key))).toEqual(first);
    });

    it("leaves no secret in clear in the database", async () => {
      await expectNoSecretsAtRestFromSignInApps(install.db);
    });
  });

  describe("the database's part", () => {
    let install: Install;

    beforeAll(async () => {
      install = await newInstall();
      await checkInstallKey(install.pool.database, ROTATED);
    });

    afterAll(async () => {
      await closeInstall(install);
    });

    /** access.retire_install_key, as the rekey command calls it: as the owner. */
    async function retire(keyId: number, current: number, at: Date = install.clock.now()): Promise<boolean> {
      const found = await install.owner.query<{ retired: boolean }>("SELECT access.retire_install_key($1, $2, $3) AS retired", [keyId, current, at]);
      return found.rows[0]?.retired ?? false;
    }

    /** access.move_sealed_value, as the rekey command calls it: as the owner. */
    async function move(kind: string, row: string, sealed: Buffer, moved: Buffer): Promise<boolean> {
      const found = await install.owner.query<{ moved: boolean }>("SELECT access.move_sealed_value($1, $2, $3, $4) AS moved", [kind, row, sealed, moved]);
      return found.rows[0]?.moved ?? false;
    }

    // Decision 9: a lookup function of a secret table gives the one row its caller needs, and the app no more. The rekey command's
    // listing gives the sealed values of every person, and its move writes one of any person's. So since migration 0014 they are the
    // owner's alone, as the command's count of the rows that need each key and its retirement are (issue 116), and no text names an
    // exception for them.
    it("leaves the app none of the command's functions, and decision 9 and db/README.md name no exception for them", async () => {
      const { app } = install;
      for (const call of [
        "SELECT * FROM access.sealed_values_to_move(0)",
        `SELECT access.move_sealed_value('totp-secret', '${randomUUID()}', '\\x0100', '\\x0101')`,
        "SELECT * FROM access.install_key_needs(pg_catalog.now())",
        "SELECT access.retire_install_key(9, 10, pg_catalog.now())",
      ]) {
        await expectError(app.query(call), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
      }
      const decision = readFileSync(new URL("../../../../../docs/decisions/0009-company-isolation-and-database-roles.md", import.meta.url), "utf8").split(/\r?\n/);
      const readme = readFileSync(new URL("../../../../../db/README.md", import.meta.url), "utf8").split(/\r?\n/);
      const places = [decision.find((line) => line.startsWith("- A secret install-wide table")), readme.find((line) => line.startsWith("**The lookup functions.**"))];
      for (const place of places) {
        expect(place).toContain("`access.sealed_values_to_move`");
        expect(place).toContain("`access.move_sealed_value`");
        expect(place).not.toMatch(/exception/);
      }
    });

    // An operator who reads what the owner role and its password are for learns there that a change of install secret needs them, and a
    // load of a chart template (load-account-chart.ts).
    it("names the rekey command and the load of a chart template wherever a text lists what the owner role and its password are for", () => {
      const lines = (path: string) => readFileSync(new URL(`../../../../../${path}`, import.meta.url), "utf8").split(/\r?\n/);
      const compose = lines("deploy/compose.yaml");
      const secret = compose.indexOf("  owner-password:");
      const roles = lines("db/roles.sql");
      const ownerRole = roles.slice(
        roles.findIndex((line) => line.startsWith("-- nortfox_owner ")),
        roles.findIndex((line) => line.startsWith("-- nortfox_app ")),
      );
      const places = [
        ownerRole.map((line) => line.replace(/^--\s*/, "")).join(" "),
        lines("db/README.md").find((line) => line.startsWith("| `nortfox_owner` |")),
        lines("db/README.md").find((line) => line.includes("The owner's password is for")),
        lines("deploy/README.md").find((line) => line.startsWith("| `owner-password` |")),
        compose.slice(secret - 2, secret).join(" "),
        lines("docs/decisions/0009-company-isolation-and-database-roles.md").find((line) => line.startsWith("  - **owner**")),
      ];
      for (const place of places) {
        expect(place).toMatch(/the migrat(e step|ions)/);
        expect(place).toContain("the rekey command");
        expect(place).toContain("loads a chart template");
      }
    });

    // An install of its own, whose first start stored key id 9 alone: the key check of key id 10 would store that key id's check
    // value, and the app may still call access.install_key. So a run that reached the key check before its role check would write.
    it("runs as the owner alone: as the app it stops before it reads or writes anything, and names the role it needs", async () => {
      const db = await freshDatabase();
      const pool = appPool(db, 1);
      try {
        await checkInstallKey(pool.database, TEST_INSTALL_KEY);
        const superuser = await db.admin();
        const kept = await keyedRows(superuser);
        expect(await installKeys(superuser)).toEqual([[9, false]]);
        expect(await failureOf(run(pool.database, ROTATED, install.clock))).toBe(
          "The rekey command runs as nortfox_owner, the role that the migrate step connects as, not as nortfox_app. " +
            "Give it the migrate step's NORTFOX_DATABASE_URL and NORTFOX_DATABASE_PASSWORD_FILE (deploy/README.md).",
        );
        expect(await installKeys(superuser)).toEqual([[9, false]]);
        expect(await keyedRows(superuser)).toBe(kept);
      } finally {
        await pool.pool.end();
        await db.close();
      }
    });

    it("leaves the app no write of access.install_keys", async () => {
      const { app } = install;
      for (const statement of [
        "UPDATE access.install_keys SET retired_at = pg_catalog.now() WHERE key_id = 9",
        "UPDATE access.install_keys SET check_value = '\\x00' WHERE key_id = 9",
        "DELETE FROM access.install_keys WHERE key_id = 9",
        "INSERT INTO access.install_keys (key_id, check_value) VALUES (12, '\\x00')",
      ]) {
        await expect(app.query(statement)).rejects.toThrow(/permission denied/);
      }
    });

    it("refuses every change of a check value but its retirement by the rekey command's function, for the owner too", async () => {
      const { owner } = install;
      const table = { table: "access.install_keys" };
      await expectRefusal(owner.query("UPDATE access.install_keys SET retired_at = pg_catalog.now() WHERE key_id = 9"), "append_only", { ...table, operation: "UPDATE" });
      await expectRefusal(owner.query("DO $$ BEGIN UPDATE access.install_keys SET retired_at = pg_catalog.now() WHERE key_id = 9; END $$"), "append_only", { ...table, operation: "UPDATE" });
      await owner.query(
        "CREATE FUNCTION access.probe_retire() RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE access.install_keys SET retired_at = pg_catalog.now() WHERE key_id = 9; END $$",
      );
      try {
        await expectRefusal(owner.query("SELECT access.probe_retire()"), "append_only", { ...table, operation: "UPDATE" });
      } finally {
        await owner.query("DROP FUNCTION access.probe_retire()");
      }
      await expectRefusal(owner.query("UPDATE access.install_keys SET check_value = '\\x00' WHERE key_id = 9"), "append_only", { ...table, operation: "UPDATE" });
      await expectRefusal(owner.query("DELETE FROM access.install_keys WHERE key_id = 9"), "append_only", { ...table, operation: "DELETE" });
      await expectRefusal(owner.query("INSERT INTO access.install_keys (key_id, check_value, retired_at) VALUES (12, '\\x00', pg_catalog.now())"), "immutable_field", {
        field: "retired_at",
        operation: "create",
      });

      // The function retires key id 9 once, and nothing changes the retirement after.
      expect(await retire(9, 10)).toBe(true);
      expect(await installKeys(install.superuser)).toEqual([
        [9, true],
        [10, false],
      ]);
      expect(await retire(9, 10)).toBe(false);
      await expectRefusal(owner.query("UPDATE access.install_keys SET retired_at = NULL WHERE key_id = 9"), "append_only", { ...table, operation: "UPDATE" });
      await expectRefusal(owner.query("UPDATE access.install_keys SET retired_at = retired_at + interval '1 second' WHERE key_id = 9"), "append_only", { ...table, operation: "UPDATE" });
      await expectRefusal(owner.query("DELETE FROM access.install_keys WHERE key_id = 9"), "append_only", { ...table, operation: "DELETE" });
    });

    it("retires only a key id that is not the current one, has a check value that is not retired, and that no row needs", async () => {
      const { owner, superuser, clock } = install;
      // A third key id, 11, after 10: key id 10 is an old one now.
      const third = new InstallKey(11, Buffer.from("a third made-up install secret of the rekey test, which no install holds", "utf8"), [new InstallKey(10, NEW_SECRET)]);
      await checkInstallKey(install.pool.database, third);
      const kept = async () => installKeys(superuser);
      const before = await kept();
      expect(before).toEqual([
        [9, true],
        [10, false],
        [11, false],
      ]);
      expect(await retire(11, 11)).toBe(false);
      expect(await retire(10, 12)).toBe(false);
      expect(await retire(12, 11)).toBe(false);
      expect(await retire(9, 11)).toBe(false);
      expect(await kept()).toEqual(before);

      // Each row that needs key id 10 keeps it.
      const person = await addIdentity(owner);
      const at = clock.now();
      const sealedUnder10 = (length: number): Buffer => Buffer.concat([Buffer.from([1, 10]), randomBytes(length - 2)]);
      const nonce = randomBytes(32).toString("base64url");
      const underEleven = seal(third, "provider-secret v1", randomBytes(59), []);
      const ends = new Date(at.getTime() + 10 * MINUTE);
      /** Each row that needs key id 10: what makes it, as the owner, and what takes it away again. */
      const needs: [string, string, unknown[]][] = [
        [
          "a recovery code",
          "INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at) VALUES ($1, $2, 10, $3)",
          [person, randomBytes(32), at],
        ],
        [
          "an e-mail change that waits for its code",
          "INSERT INTO access.email_changes (identity_id, email, code_hmac, key_id, created_at, expires_at) VALUES ($1, 'hanna.ny@example.com', $2, 10, $3, $4)",
          [person, randomBytes(32), at, ends],
        ],
        ["a TOTP secret", "INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at) VALUES ($1, $2, $3, 'pending', $4)", [randomUUID(), person, sealedUnder10(50), at]],
        [
          "a BankID order's QR start secret",
          `INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, 'verification', $2, 'deleteMe', $1, $1, 'other-device', 'order-ref', 'qr-token', $3, $4, $4, $5)`,
          [randomBytes(32), person, sealedUnder10(70), at, ends],
        ],
        [
          "the start address of a BankID order for this device",
          `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, kind, nonce_hash, start_address, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, 'login', $1, 'this-device', $1, $2, 'order-ref', 'qr-token', $3, $4, $4, $5)`,
          [randomBytes(32), sealedUnder10(41), seal(third, "provider-secret v1", randomBytes(36), []), at, ends],
        ],
        [
          "an OIDC request's code verifier",
          `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, binding_hash, created_at, expires_at)
           VALUES ($1, $2, $3, 'test-idp', 'login', $1, $4, $5)`,
          [randomBytes(32), nonce, sealedUnder10(87), at, ends],
        ],
        [
          "an OIDC request's sealed authorization request id",
          `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, binding_hash, oauth_request_id, oauth_request_token, created_at, expires_at)
           VALUES ($1, $2, $3, 'test-idp', 'login', $1, $4, $5, $6, $7)`,
          [randomBytes(32), nonce, underEleven, randomUUID(), sealedUnder10(77), at, ends],
        ],
      ];
      const tables = ["access.recovery_codes", "access.email_changes", "access.totp_secrets", "access.bankid_orders", "access.oidc_requests"];
      for (const [name, insert, values] of needs) {
        await owner.query(insert, values);
        expect(await retire(10, 11), name).toBe(false);
        expect(await kept(), name).toEqual(before);
        for (const table of tables) {
          await owner.query(`DELETE FROM ${table}`);
        }
      }
      // A used recovery code and an e-mail change past its end need no key; nor does the recovery code of an identity that holds a
      // personnummer, which no function uses, replaces or ends (access.recovery_code_for), and which its person keeps once they add a number.
      await owner.query("INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at, used_at) VALUES ($1, $2, 10, $3, $3)", [person, randomBytes(32), at]);
      await owner.query(
        "INSERT INTO access.email_changes (identity_id, email, code_hmac, key_id, created_at, expires_at) VALUES ($1, 'hanna.ny@example.com', $2, 10, $3, $3)",
        [person, randomBytes(32), at],
      );
      const numbered = await addIdentity(owner, { personalIdentityNumber: await freeNumber(owner) });
      await owner.query("INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at) VALUES ($1, $2, 10, $3)", [numbered, randomBytes(32), at]);
      expect(await kept()).toEqual(before);
      expect(await retire(10, 11, at)).toBe(true);
      expect(await kept()).toEqual([
        [9, true],
        [10, true],
        [11, false],
      ]);
    });

    it("moves only a sealed value that is still the row's, to another key id whose check value is stored and not retired", async () => {
      const { owner, superuser } = install;
      const current = new InstallKey(11, Buffer.from("a third made-up install secret of the rekey test, which no install holds", "utf8"));
      const person = await addIdentity(owner);
      const row = randomUUID();
      const secret = randomBytes(20);
      const sealed = seal(NEW_ALONE, "totp-secret v1", secret, [person, row]);
      await owner.query("INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at) VALUES ($1, $2, $3, 'active', pg_catalog.now())", [row, person, sealed]);
      const stored = async () => (await superuser.query<{ secret: Buffer }>("SELECT secret FROM access.totp_secrets WHERE id = $1", [row])).rows[0]?.secret;
      const resealed = seal(current, "totp-secret v1", secret, [person, row]);
      const bad: [string, string, string, Buffer, Buffer][] = [
        ["an unknown kind", "totp", row, sealed, resealed],
        ["a row that is not there", "totp-secret", randomUUID(), sealed, resealed],
        ["a value that is no longer the row's", "totp-secret", row, seal(NEW_ALONE, "totp-secret v1", secret, [person, row]), resealed],
        ["a value of another length", "totp-secret", row, sealed, Buffer.concat([resealed, Buffer.from([0])])],
        ["another format version", "totp-secret", row, sealed, Buffer.concat([Buffer.from([2]), resealed.subarray(1)])],
        ["a key id with no check value", "totp-secret", row, sealed, seal(new InstallKey(12, Buffer.alloc(32, 12)), "totp-secret v1", secret, [person, row])],
        ["a retired key id", "totp-secret", row, sealed, seal(TEST_INSTALL_KEY, "totp-secret v1", secret, [person, row])],
        ["a value cut short", "totp-secret", row, sealed.subarray(0, 1), resealed.subarray(0, 1)],
      ];
      for (const [name, kind, id, from, to] of bad) {
        expect(await move(kind, id, from, to), name).toBe(false);
        expect(await stored(), name).toEqual(sealed);
      }
      // The same key id, for a value under key id 11, whose check value is stored and not retired: only that rule refuses it.
      const pending = randomUUID();
      const underEleven = seal(current, "totp-secret v1", secret, [person, pending]);
      await owner.query("INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at) VALUES ($1, $2, $3, 'pending', pg_catalog.now())", [pending, person, underEleven]);
      expect(await move("totp-secret", pending, underEleven, seal(current, "totp-secret v1", secret, [person, pending])), "the same key id").toBe(false);
      expect((await superuser.query<{ secret: Buffer }>("SELECT secret FROM access.totp_secrets WHERE id = $1", [pending])).rows).toEqual([{ secret: underEleven }]);
      expect(await move("totp-secret", row, sealed, resealed)).toBe(true);
      expect(await stored()).toEqual(resealed);
      expect(open(current, "totp-secret v1", resealed, [person, row])).toEqual(secret);

      // The other four kinds keep the same rule: a value that is no longer the row's stays as it is, and the row's own value moves.
      const { clock } = install;
      const qrSecret = Buffer.from(randomUUID(), "utf8");
      const qrContext = ["bankid-qr", "order-ref"];
      const qrSealed = seal(NEW_ALONE, "provider-secret v1", qrSecret, qrContext);
      const order = (
        await owner.query<{ id: string }>(
          `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, 'login', $1, 'other-device', 'order-ref', 'qr-token', $2, $3, $3, $3::timestamptz + interval '10 minutes') RETURNING id`,
          [randomBytes(32), qrSealed, clock.now()],
        )
      ).rows[0]?.id;
      const address = Buffer.from("2001:db8::7", "utf8");
      const addressContext = startAddressContext("address-ref");
      const addressSealed = seal(NEW_ALONE, "provider-secret v1", address, addressContext);
      const thisDevice = (
        await owner.query<{ id: string }>(
          `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, kind, nonce_hash, start_address, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, 'login', $1, 'this-device', $1, $2, 'address-ref', 'qr-token', $3, $4, $4, $4::timestamptz + interval '10 minutes') RETURNING id`,
          [randomBytes(32), addressSealed, seal(current, "provider-secret v1", qrSecret, ["bankid-qr", "address-ref"]), clock.now()],
        )
      ).rows[0]?.id;
      const stateHash = randomBytes(32);
      const verifier = randomBytes(32).toString("base64url");
      const authorizationRequest = newToken("oauthRequest");
      const verifierSealed = sealForRequest(NEW_ALONE, stateHash, "verifier", verifier);
      const requestSealed = sealForRequest(NEW_ALONE, stateHash, "authorization-request", authorizationRequest);
      const request = (
        await owner.query<{ id: string }>(
          `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, binding_hash, oauth_request_id, oauth_request_token, created_at, expires_at)
           VALUES ($1, $2, $3, 'test-idp', 'login', $1, $4, $5, $6, $6::timestamptz + interval '10 minutes') RETURNING id`,
          [stateHash, randomBytes(32).toString("base64url"), verifierSealed, randomUUID(), requestSealed, clock.now()],
        )
      ).rows[0]?.id;
      if (order === undefined || thisDevice === undefined || request === undefined) {
        throw new Error("The orders or the request were not made.");
      }
      const column = async (sql: string, id: string): Promise<Buffer | undefined> => (await superuser.query<{ value: Buffer }>(sql, [id])).rows[0]?.value;
      const others: [string, string, Buffer, Buffer, Buffer, () => Promise<Buffer | undefined>][] = [
        [
          "bankid-qr-start-secret",
          order,
          qrSealed,
          seal(NEW_ALONE, "provider-secret v1", qrSecret, qrContext),
          seal(current, "provider-secret v1", qrSecret, qrContext),
          () => column("SELECT qr_start_secret AS value FROM access.bankid_orders WHERE id = $1", order),
        ],
        [
          "bankid-start-address",
          thisDevice,
          addressSealed,
          seal(NEW_ALONE, "provider-secret v1", address, addressContext),
          seal(current, "provider-secret v1", address, addressContext),
          () => column("SELECT start_address AS value FROM access.bankid_orders WHERE id = $1", thisDevice),
        ],
        [
          "oidc-code-verifier",
          request,
          verifierSealed,
          sealForRequest(NEW_ALONE, stateHash, "verifier", verifier),
          sealForRequest(current, stateHash, "verifier", verifier),
          () => column("SELECT code_verifier AS value FROM access.oidc_requests WHERE id = $1", request),
        ],
        [
          "oidc-authorization-request",
          request,
          requestSealed,
          sealForRequest(NEW_ALONE, stateHash, "authorization-request", authorizationRequest),
          sealForRequest(current, stateHash, "authorization-request", authorizationRequest),
          () => column("SELECT oauth_request_token AS value FROM access.oidc_requests WHERE id = $1", request),
        ],
      ];
      for (const [kind, id, held, stale, moved, read] of others) {
        expect(stale.length, kind).toBe(held.length);
        expect(await move(kind, id, stale, moved), `${kind}: a value that is no longer the row's`).toBe(false);
        expect(await read(), kind).toEqual(held);
        expect(await move(kind, id, held, moved), kind).toBe(true);
        expect(await read(), kind).toEqual(moved);
      }
    });

    it("lets only the function change a BankID order's QR start secret, and nothing else of it", async () => {
      const { owner, superuser, clock } = install;
      const current = new InstallKey(11, Buffer.from("a third made-up install secret of the rekey test, which no install holds", "utf8"));
      const secret = Buffer.from(randomUUID(), "utf8");
      const sealed = seal(NEW_ALONE, "provider-secret v1", secret, ["bankid-qr", "order-ref"]);
      const found = await owner.query<{ id: string }>(
        `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
         VALUES ($1, 'login', $1, 'other-device', 'order-ref', 'qr-token', $2, $3, $3, $3::timestamptz + interval '10 minutes') RETURNING id`,
        [randomBytes(32), sealed, clock.now()],
      );
      const order = found.rows[0]?.id ?? "";
      const moved = seal(current, "provider-secret v1", secret, ["bankid-qr", "order-ref"]);
      await expectRefusal(owner.query("UPDATE access.bankid_orders SET qr_start_secret = $2 WHERE id = $1", [order, moved]), "immutable_field", {
        field: "qr_start_secret",
        operation: "update",
      });
      expect(await move("bankid-qr-start-secret", order, sealed, moved)).toBe(true);
      expect((await superuser.query<{ qr_start_secret: Buffer }>("SELECT qr_start_secret FROM access.bankid_orders WHERE id = $1", [order])).rows).toEqual([{ qr_start_secret: moved }]);
      await expectRefusal(owner.query("UPDATE access.bankid_orders SET qr_start_secret = $2 WHERE id = $1", [order, sealed]), "immutable_field", {
        field: "qr_start_secret",
        operation: "update",
      });
    });

    // Two runs of the command at once, with install secrets of two key ids
    // that are both stored, as a second server with another secret would
    // make them: the install keys' table lock orders a move and a retirement
    // of its key id, so no value is left under a retired key id. A
    // retirement waits for a move that has not committed, and then counts
    // the value it moved; a move waits for a retirement that has not
    // committed, and then finds its key id retired.
    it("orders a move and a retirement of its key id: each waits for the other's commit, and no value is left under a retired key id", async () => {
      const { owner, superuser, db, clock } = install;
      const eleven = new InstallKey(11, Buffer.from("a third made-up install secret of the rekey test, which no install holds", "utf8"));
      const twelve = new InstallKey(12, Buffer.from("a fourth made-up install secret of the rekey test, which no install holds", "utf8"), [eleven]);
      await checkInstallKey(install.pool.database, twelve);
      expect((await installKeys(superuser)).filter(([, retired]) => !retired).map(([keyId]) => keyId)).toEqual([11, 12]);
      const person = await addIdentity(owner);
      const secret = randomBytes(20);
      /** A pending TOTP secret under key id 11, and the same secret sealed under key id 12. */
      const underEleven = async (): Promise<{ row: string; sealed: Buffer; moved: Buffer }> => {
        const row = randomUUID();
        const sealed = seal(eleven, "totp-secret v1", secret, [person, row]);
        await owner.query("INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at) VALUES ($1, $2, $3, 'pending', pg_catalog.now())", [row, person, sealed]);
        return { row, sealed, moved: seal(twelve, "totp-secret v1", secret, [person, row]) };
      };
      const stored = async (row: string) => (await superuser.query<{ secret: Buffer }>("SELECT secret FROM access.totp_secrets WHERE id = $1", [row])).rows[0]?.secret;
      const mover = await db.connect("owner");
      const retirer = await db.connect("owner");
      try {
        const moverPid = await backendPid(mover);
        const retirerPid = await backendPid(retirer);
        // A move that has not committed: the retirement of its key id waits, and then counts the value it moved.
        const first = await underEleven();
        await mover.query("BEGIN");
        const moving = await mover.query<{ moved: boolean }>("SELECT access.move_sealed_value('totp-secret', $1, $2, $3) AS moved", [first.row, first.sealed, first.moved]);
        expect(moving.rows[0]?.moved).toBe(true);
        const retiring = retirer.query<{ retired: boolean }>("SELECT access.retire_install_key(12, 11, $1) AS retired", [clock.now()]);
        await untilWaitingForLock(owner, retirerPid);
        await mover.query("COMMIT");
        expect((await retiring).rows[0]?.retired).toBe(false);
        expect(await stored(first.row)).toEqual(first.moved);
        expect(await installKeys(superuser)).toEqual([
          [9, true],
          [10, true],
          [11, false],
          [12, false],
        ]);
        await owner.query("DELETE FROM access.totp_secrets WHERE id = $1", [first.row]);

        // A retirement that has not committed: a move to its key id waits, and then finds it retired.
        const second = await underEleven();
        await retirer.query("BEGIN");
        expect((await retirer.query<{ retired: boolean }>("SELECT access.retire_install_key(12, 11, $1) AS retired", [clock.now()])).rows[0]?.retired).toBe(true);
        const late = mover.query<{ moved: boolean }>("SELECT access.move_sealed_value('totp-secret', $1, $2, $3) AS moved", [second.row, second.sealed, second.moved]);
        await untilWaitingForLock(owner, moverPid);
        await retirer.query("COMMIT");
        expect((await late).rows[0]?.moved).toBe(false);
        expect(await stored(second.row)).toEqual(second.sealed);
        expect(await installKeys(superuser)).toEqual([
          [9, true],
          [10, true],
          [11, false],
          [12, true],
        ]);
      } finally {
        await mover.end();
        await retirer.end();
      }
    });
  });

  it("leaves no token, password or code in an answer, a report or a mail of any sign-in app of the file", () => {
    expectNoTokensFromSignInApps();
  });
});
