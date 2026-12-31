// SPDX-License-Identifier: AGPL-3.0-only

// I14 (issue 12, The login identity 11): Kontoaktivitet, the person's own
// events across companies. listMyActivity gives the 100 latest, the newest
// first, and only the person's own; it tells of the person's other
// companies, so a token is refused it with 403 session-required. It has two
// lists: the full one, of every kind, which a call that names none gets, and
// the short one, of the events that the page Kontoaktivitet lists (issue
// 247, points 24 to 29), each with its own 100 latest.
//
// The events of plan 2.10's list that earlier parts left to this one,
// decided together: an API token made or revoked, a consent given or
// revoked, an MCP token that its client revoked, and a company left. The
// database writes the first two for the token's and the consent's person,
// whoever acts: the person, a system administrator, or a removal. The
// client is named the typed way, as a sign-in's application is
// (applicationDetails): mcp-client, with its clientId and clientName beside
// it. A client of the compatible API is named the same way, as
// compatible-client, when a person lets it in, when that access is revoked
// by whoever ends it, and when a new activation takes the old one's place
// (slice 2e, plan D46). A client's revocation is the person's event whatever
// the membership's state. A deleted identity gets no event. A sign-in at a client's
// authorization step names the client the same way: mcp-client for an MCP
// client, and compatible-client for a client of the compatible API. The
// people, the companies and the clients are made up.

import { ACCOUNT_EVENT_KINDS } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { CLIENT_KINDS } from "../../../test/client-kinds.ts";
import { logInProgram, makeProgram } from "../../../test/compatible-login.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { DELETE_IDENTITY, addIdentity, asPerson } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps, logInThroughStep, mcpLogin, postForm } from "../../../test/oauth.ts";
import {
  MINUTE,
  addSignInIdentity,
  challengeOf,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  totpStep,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { applicationDetails } from "../audit/entries.ts";

/** One event of Kontoaktivitet as listMyActivity gives it. */
interface Event {
  readonly kind: string;
  readonly at: string;
  readonly details: Readonly<Record<string, unknown>>;
}

const SESSION_REQUIRED: ProblemBody = {
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "Åtgärden kräver en webbläsarsession, och begäran kom med en token. Logga in med en webbläsare för att anropa den.",
  code: "session-required",
};

describe("Kontoaktivitet", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** A company whose creator, its owner, is a system administrator. */
  let company: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** Kontoaktivitet as the person of `session` reads it with listMyActivity. */
  async function activityOf(session: string): Promise<readonly Event[]> {
    return (await jsonOf<{ events: Event[] }>(await getAs(server, session, "/v1/me/activity"))).events;
  }

  /** The events of `kind` in the Kontoaktivitet of `session`'s person, the oldest first. */
  async function eventsOf(session: string, kind: string): Promise<readonly Event["details"][]> {
    return (await activityOf(session))
      .filter((event) => event.kind === kind)
      .map((event) => event.details)
      .reverse();
  }

  /** The kinds of the events in the Kontoaktivitet of `person`, read past row level security. */
  async function kindsAtRest(person: string): Promise<string[]> {
    const found = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 ORDER BY at, id", [person]);
    return found.rows.map((row) => row.kind);
  }

  /** The consent that the MCP client `clientId` holds, by the client's public id. */
  async function consentOf(clientId: string): Promise<string> {
    const found = await superuser.query<{ id: string }>(
      "SELECT k.id FROM access.consents AS k JOIN access.oauth_clients AS c ON c.id = k.oauth_client_id WHERE c.client_id = $1 ORDER BY k.approved_at DESC LIMIT 1",
      [clientId],
    );
    const [row] = found.rows;
    if (row === undefined) {
      throw new Error("The client holds no consent.");
    }
    return row.id;
  }

  it("gives the 100 latest of 120 events, newest first, and only the person's own", async () => {
    const person = await addSignInIdentity(owner);
    const other = await addSignInIdentity(owner);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    server.clock.advance(MINUTE);
    const otherSession = (await signIn(server, other)).session;
    // Each person's events one after the other, in turns, so each has a time of its own.
    for (let n = 1; n <= 120; n += 1) {
      await asPerson(app, person.id, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'password-changed', $2)", [person.id, { ipAddress: `192.0.2.${String(n)}` }]));
      await asPerson(app, other.id, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'logout', '{}')", [other.id]));
    }
    const events = await activityOf(session);
    expect(events).toHaveLength(100);
    expect(events.map((event) => event.details["ipAddress"])).toEqual(Array.from({ length: 100 }, (_, index) => `192.0.2.${String(120 - index)}`));
    expect(events.every((event) => event.kind === "password-changed")).toBe(true);
    const times = events.map((event) => Date.parse(event.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    // The other person reads their own: their 120 logouts, of which the 100 latest, and none of the person's.
    const theirs = await activityOf(otherSession);
    expect(theirs).toHaveLength(100);
    expect(theirs.every((event) => event.kind === "logout")).toBe(true);
    // With fewer than 100, every event, its sign-in among them.
    const few = await addSignInIdentity(owner);
    server.clock.advance(MINUTE);
    const fewSession = (await signIn(server, few)).session;
    expect((await activityOf(fewSession)).map((event) => [event.kind, event.details["outcome"]])).toEqual([["sign-in", "succeeded"]]);
  });

  describe("the two lists", () => {
    /** An event as a test adds it and reads it back: its kind and its details. */
    type Added = readonly [kind: string, details: Readonly<Record<string, string>>];

    /**
     * Adds events to the person's Kontoaktivitet, each a millisecond after the
     * one before, from the person's latest. The database stamps an event with
     * its clock, which a computer may set back a little, and two events in a
     * row would then change places. So the trigger that stamps them is off here.
     */
    async function add(person: string, events: readonly Added[]): Promise<void> {
      await superuser.query("BEGIN");
      await superuser.query("SET LOCAL session_replication_role = replica");
      await superuser.query(
        `INSERT INTO access.account_events (identity_id, kind, details, at)
         SELECT $1, e.event ->> 0, e.event -> 1, (SELECT max(a.at) FROM access.account_events AS a WHERE a.identity_id = $1) + e.place * interval '1 millisecond'
         FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS e(event, place)`,
        [person, JSON.stringify(events)],
      );
      await superuser.query("COMMIT");
    }

    /** The events of the session's person in the list that the call asks for, the newest first, each as it was added. */
    async function listOf(session: string, query = ""): Promise<Added[]> {
      return (await jsonOf<{ events: { kind: string; details: Record<string, string> }[] }>(await getAs(server, session, `/v1/me/activity${query}`))).events.map(({ kind, details }) => [kind, details]);
    }

    /** A person who has signed in, with the session. The sign-in is on a new device, so it stands first in both lists. */
    async function signedIn(): Promise<{ readonly id: string; readonly session: string; readonly signIn: Added }> {
      const person = await addSignInIdentity(owner);
      server.clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      const events = await listOf(session);
      expect(events).toEqual([["sign-in", expect.objectContaining({ outcome: "succeeded", device: "new" })]]);
      return { id: person.id, session, signIn: events[0] ?? ["sign-in", {}] };
    }

    const FAILED = { outcome: "failed" };
    const SUCCEEDED = { outcome: "succeeded" };
    /** The events that the page has no line for: a logout, and a sign-in that neither failed nor says that its device was new, as each from before the devices. */
    const LEFT_OUT: readonly [Added, ...Added[]] = [
      ["logout", {}],
      ["sign-in", SUCCEEDED],
      ["sign-in", { ...SUCCEEDED, secondStep: "known-device" }],
      ["sign-in", {}],
    ];
    /** Each of them in turn. */
    const leftOut = (index: number): Added => LEFT_OUT[index % LEFT_OUT.length] ?? LEFT_OUT[0];
    /** Every other event: each kind, a failed sign-in, and one on a new device. */
    const LISTED: readonly Added[] = [
      ...ACCOUNT_EVENT_KINDS.filter((kind) => kind !== "sign-in" && kind !== "logout").map((kind): Added => [kind, {}]),
      ["sign-in", FAILED],
      ["sign-in", { ...SUCCEEDED, device: "new", browser: "chrome", platform: "windows" }],
    ];

    it("the short one leaves out a logout and a sign-in on a known device or on nobody knows which, and gives every other event, the newest first", async () => {
      const { id, session, signIn: own } = await signedIn();
      // After each listed event comes one that is left out.
      const all = LISTED.flatMap((event, index) => [event, leftOut(index)]);
      expect(all.length + 1).toBeLessThan(100);
      await add(id, all);
      expect(await listOf(session, "?list=short")).toEqual([own, ...LISTED].reverse());
      const full = [own, ...all].reverse();
      expect(await listOf(session, "?list=full")).toEqual(full);
      expect(await listOf(session)).toEqual(full);
    });

    it("the short one gives a listed event under more than 100 that are not, and the full one the 100 latest of any kind", async () => {
      const { id, session, signIn: own } = await signedIn();
      await add(id, [["password-changed", {}]]);
      const above = Array.from({ length: 120 }, (_, index) => leftOut(index));
      await add(id, above);
      expect(await listOf(session, "?list=short")).toEqual([["password-changed", {}], own]);
      const latest = above.slice(-100).reverse();
      expect(await listOf(session, "?list=full")).toEqual(latest);
      expect(await listOf(session)).toEqual(latest);
    });

    it("the short one gives the 100 latest of the listed ones, and never another person's", async () => {
      const { id, session } = await signedIn();
      const other = await signedIn();
      const added = Array.from({ length: 120 }, (_, index): Added => ["password-changed", { ipAddress: `192.0.2.${String(index + 1)}` }]);
      await add(id, added);
      await add(other.id, [["email-changed", {}]]);
      expect(await listOf(session, "?list=short")).toEqual(added.slice(-100).reverse());
      expect(await listOf(other.session, "?list=short")).toEqual([["email-changed", {}], other.signIn]);
    });

    it("another value gets 400 at /list, and names the two that there are", async () => {
      const { session } = await signedIn();
      for (const list of ["long", "", "Short"]) {
        const refused = await getAs(server, session, `/v1/me/activity?list=${list}`);
        expect(refused.status, list).toBe(400);
        expect((await problemIn(refused)).errors, list).toEqual([expect.objectContaining({ code: "invalid-value", pointer: "/list", data: expect.objectContaining({ allowed: ["short", "full"] }) as unknown })]);
      }
    });

    it("a token is refused the short one too, by REST and through its tool", async () => {
      const { token } = await makeApiToken(server, company.session);
      expect(await jsonOf(await asToken(server, token, "GET", "/v1/me/activity?list=short"), 403)).toEqual(SESSION_REQUIRED);
      const { tokens } = await mcpLogin(server, company.session, company.id);
      const client = await mcpClient(server.app, { token: tokens.access_token });
      expect(await callTool(client, "listMyActivity", { list: "short" })).toEqual({ isError: true, structured: SESSION_REQUIRED });
      await client.close();
    });
  });

  it("is refused a token, an API token by REST and an MCP token through its tool, with session-required", async () => {
    const { token } = await makeApiToken(server, company.session);
    expect(await jsonOf(await asToken(server, token, "GET", "/v1/me/activity"), 403)).toEqual(SESSION_REQUIRED);
    const { tokens } = await mcpLogin(server, company.session, company.id);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    expect(await callTool(client, "listMyActivity", {})).toEqual({ isError: true, structured: SESSION_REQUIRED });
    await client.close();
  });

  it("an API token made and revoked is in its person's Kontoaktivitet, whoever revokes it", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const made = await makeApiToken(server, session, { name: "Bokföringsexport", scopes: ["companyinformation", "tokens"] });
    const details = { companyId: company.id, tokenId: made.id, name: "Bokföringsexport", scopes: ["companyinformation", "tokens"] };
    expect(await eventsOf(session, "api-token-created")).toEqual([details]);
    // Revoked by the person's own token.
    expect((await asToken(server, made.token, "DELETE", `/v1/api-tokens/${made.id}`)).status).toBe(204);
    expect(await eventsOf(session, "api-token-revoked")).toEqual([details]);
    // Revoked by a system administrator: the event is the token's person's, and not the administrator's.
    const second = await makeApiToken(server, session, { name: "Bankimport", scopes: ["bookkeeping"] });
    const revokedBefore = (await kindsAtRest(company.creator.id)).filter((kind) => kind === "api-token-revoked").length;
    expect((await writeAs(server, company.session, "DELETE", `/v1/api-tokens/${second.id}`, undefined)).status).toBe(204);
    expect(await eventsOf(session, "api-token-revoked")).toEqual([details, { companyId: company.id, tokenId: second.id, name: "Bankimport", scopes: ["bookkeeping"] }]);
    expect((await kindsAtRest(company.creator.id)).filter((kind) => kind === "api-token-revoked")).toHaveLength(revokedBefore);
    // Revoked by a removal: the event is still the person's, though they no longer reach the company.
    const third = await makeApiToken(server, session, { name: "Lönefil", scopes: ["profile"] });
    expect((await calls.removeUser(server, company.session, member.id)).status).toBe(204);
    server.clock.advance(MINUTE);
    const later = (await signIn(server, member.person)).session;
    expect((await eventsOf(later, "api-token-revoked")).at(-1)).toEqual({ companyId: company.id, tokenId: third.id, name: "Lönefil", scopes: ["profile"] });
  });

  it.each(CLIENT_KINDS)("a sign-in at the authorization step of $named is in the person's Kontoaktivitet, with the client named the typed way", async ({ application, register, open }) => {
    const person = await addSignInIdentity(owner, { twoStep: "every_login" });
    const clientId = await register(server, app, "Orderprogrammet");
    const request = await open(server, clientId);
    const browser = { cookies: { login: request.binding } };
    server.clock.advance(MINUTE);
    expect((await passwordStep(server, person.email, "fel-lösenord-i-steget", browser, request.request)).status).toBe(422);
    const challenge = await challengeOf(await passwordStep(server, person.email, person.password, browser, request.request));
    const signedIn = await totpStep(server, challenge, codeOf(person, server.clock.now()), browser);
    expect(signedIn.status).toBe(204);
    await server.app.afterAnswer.idle();
    const session = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value ?? "";
    const client = { application, clientId, clientName: "Orderprogrammet" };
    expect(applicationDetails({ kind: application, clientId, clientName: "Orderprogrammet" })).toEqual(client);
    const events = await eventsOf(session, "sign-in");
    expect(events.map((details) => details["outcome"]).sort()).toEqual(["failed", "succeeded"]);
    for (const details of events) {
      expect(details).toMatchObject({ method: "password-email", ...client });
    }
  });

  it("a consent given and revoked is in its person's Kontoaktivitet, with the client named the typed way", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const login = await mcpLogin(server, session, company.id, ["companyinformation", "profile"]);
    const consentId = await consentOf(login.clientId);
    const details = {
      companyId: company.id,
      consentId,
      scopes: ["companyinformation", "profile"],
      ...applicationDetails({ kind: "mcp-client", clientId: login.clientId, clientName: "Testklienten" }),
    };
    expect(details).toMatchObject({ application: "mcp-client", clientId: login.clientId, clientName: "Testklienten" });
    expect(await eventsOf(session, "consent-given")).toEqual([details]);
    // Revoked by a system administrator: the event is the consent's person's, and not the administrator's.
    const revokedBefore = (await kindsAtRest(company.creator.id)).filter((kind) => kind === "consent-revoked").length;
    expect((await writeAs(server, company.session, "DELETE", `/v1/consents/${consentId}`, undefined)).status).toBe(204);
    expect(await eventsOf(session, "consent-revoked")).toEqual([details]);
    expect((await kindsAtRest(company.creator.id)).filter((kind) => kind === "consent-revoked")).toHaveLength(revokedBefore);
    // Another client's consent, revoked with its own tool, which needs the scope tokens.
    const again = await mcpLogin(server, session, company.id, ["profile", "tokens"]);
    const secondId = await consentOf(again.clientId);
    const client = await mcpClient(server.app, { token: again.tokens.access_token });
    expect(await callTool(client, "revokeConsent", { consentId: secondId, idempotencyKey: "revoke-my-own-consent" })).toEqual({ isError: false, structured: {} });
    await client.close();
    expect((await eventsOf(session, "consent-revoked")).at(-1)).toEqual({
      companyId: company.id,
      consentId: secondId,
      scopes: ["profile", "tokens"],
      ...applicationDetails({ kind: "mcp-client", clientId: again.clientId, clientName: "Testklienten" }),
    });
  });

  it("a consent that a new approval of the same client replaces is revoked in Kontoaktivitet, before the new one is given", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const first = await mcpLogin(server, session, company.id, ["companyinformation"]);
    const firstId = await consentOf(first.clientId);
    const replaced = await logInThroughStep(server, session, company.id, { clientId: first.clientId, scopes: ["profile"], extra: { scope: "profile" } });
    const replacingId = await consentOf(replaced.clientId);
    expect(replacingId).not.toBe(firstId);
    const kinds = (await activityOf(session))
      .filter((event) => event.details["clientId"] === first.clientId)
      .map((event) => [event.kind, event.details["consentId"]])
      .reverse();
    expect(kinds).toEqual([
      ["consent-given", firstId],
      ["consent-revoked", firstId],
      ["consent-given", replacingId],
    ]);
  });

  it("a compatible client's consent given, replaced and revoked is in its person's Kontoaktivitet, whoever ends it, with the client named the typed way", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const program = await makeProgram(server, company.session, { name: "Orderprogrammet" });
    const by = { session, id: company.id };
    /** Lets the program in with `scope`, and gives the details that each event of that consent holds. */
    const letIn = async (scope: string): Promise<Record<string, unknown>> => {
      await logInProgram(server, program, by, { scope });
      const { items } = await jsonOf<{ items: { id: string; client: { clientId: string } }[] }>(await getAs(server, session, "/v1/consents?limit=500"));
      return {
        companyId: company.id,
        consentId: items.find((item) => item.client.clientId === program.clientId)?.id,
        scopes: scope.split(" "),
        ...applicationDetails({ kind: "compatible-client", clientId: program.clientId, clientName: "Orderprogrammet" }),
      };
    };
    /** The events of the program in the Kontoaktivitet of `reader`'s person, the oldest first. */
    const eventsOfProgram = async (reader: string): Promise<(readonly [string, Event["details"]])[]> =>
      (await activityOf(reader))
        .filter((event) => event.details["clientId"] === program.clientId)
        .map((event) => [event.kind, event.details] as const)
        .reverse();
    const revokedBefore = (await kindsAtRest(company.creator.id)).filter((kind) => kind.startsWith("consent-")).length;

    const first = await letIn("companyinformation profile");
    expect(first).toMatchObject({ consentId: expect.any(String) as unknown, application: "compatible-client", clientId: program.clientId, clientName: "Orderprogrammet" });
    const expected: (readonly [string, Event["details"]])[] = [["consent-given", first]];
    expect(await eventsOfProgram(session)).toEqual(expected);
    // A new activation takes the old one's place: the old one is revoked before the new one is given.
    const second = await letIn("profile");
    expect(second["consentId"]).not.toBe(first["consentId"]);
    expected.push(["consent-revoked", first], ["consent-given", second]);
    expect(await eventsOfProgram(session)).toEqual(expected);
    // Revoked by a system administrator.
    expect((await writeAs(server, company.session, "DELETE", `/v1/consents/${String(second["consentId"])}`, undefined)).status).toBe(204);
    expected.push(["consent-revoked", second]);
    expect(await eventsOfProgram(session)).toEqual(expected);
    // Revoked by a removal: the event is still the person's, though they no longer reach the company.
    const third = await letIn("companyinformation");
    expect((await calls.removeUser(server, company.session, member.id)).status).toBe(204);
    expected.push(["consent-given", third], ["consent-revoked", third]);
    server.clock.advance(MINUTE);
    expect(await eventsOfProgram((await signIn(server, member.person)).session)).toEqual(expected);
    // None of them is the administrator's.
    expect((await kindsAtRest(company.creator.id)).filter((kind) => kind.startsWith("consent-"))).toHaveLength(revokedBefore);
  });

  it("an MCP access token and refresh token that the client revokes are each in the person's Kontoaktivitet, whatever the membership's state", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const login = await mcpLogin(server, session, company.id, ["profile"]);
    const consentId = await consentOf(login.clientId);
    const client = applicationDetails({ kind: "mcp-client", clientId: login.clientId, clientName: "Testklienten" });
    const revoke = (token: string, clientId = login.clientId, ipAddress?: string): Promise<Response> =>
      server.send(
        "/v1/oauth/revoke",
        { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, client_id: clientId }).toString() },
        ipAddress === undefined ? undefined : { incoming: { socket: { remoteAddress: ipAddress } } },
      );
    // Another client's revocation, an unknown token and a repeat write none.
    const other = await mcpLogin(server, session, company.id, ["profile"]);
    expect((await revoke(login.tokens.access_token, other.clientId)).status).toBe(200);
    expect((await revoke("nfo_okänd")).status).toBe(200);
    expect(await eventsOf(session, "mcp-token-revoked")).toEqual([]);
    expect((await revoke(login.tokens.access_token, login.clientId, "::ffff:192.0.2.61")).status).toBe(200);
    expect((await revoke(login.tokens.access_token)).status).toBe(200);
    expect(await eventsOf(session, "mcp-token-revoked")).toEqual([{ companyId: company.id, consentId, token: "access", ...client, ipAddress: "192.0.2.61" }]);
    // The member is deactivated: the company's entry is not written, and the person's event is.
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    expect((await postForm(server, "/v1/oauth/revoke", { token: login.tokens.refresh_token ?? "", client_id: login.clientId })).status).toBe(200);
    server.clock.advance(MINUTE);
    const later = (await signIn(server, member.person)).session;
    expect(await eventsOf(later, "mcp-token-revoked")).toEqual([
      { companyId: company.id, consentId, token: "access", ...client, ipAddress: "192.0.2.61" },
      { companyId: company.id, consentId, token: "refresh", ...client },
    ]);
    const entries = await superuser.query("SELECT 1 FROM access.events WHERE company_id = $1 AND heading = 'mcp-token-revoked' AND subject_id = $2", [company.id, member.person.id]);
    expect(entries.rowCount).toBe(1);
  });

  it("a company left is in the person's Kontoaktivitet, with the company's id and name", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    expect((await calls.leaveCompany(server, session, company.id)).status).toBe(204);
    // The leave ended the session that worked in the company: the person signs in again.
    server.clock.advance(MINUTE);
    const later = (await signIn(server, member.person)).session;
    expect(await eventsOf(later, "company-left")).toEqual([{ companyId: company.id, name: company.row.name }]);
    // A company made is there too, as createCompany writes it.
    const made = await jsonOf<{ id: string }>(await writeAs(server, later, "POST", "/v1/companies", { name: "Testbolaget Beta AB", organizationNumber: "599999-0129" }), 201);
    expect(await eventsOf(later, "company-created")).toEqual([{ companyId: made.id, name: "Testbolaget Beta AB" }]);
  });

  it("the database adds no event to the Kontoaktivitet of a deleted identity, whoever writes it", async () => {
    const person = await addIdentity(owner);
    await asPerson(app, person, () => app.query(DELETE_IDENTITY, [person]));
    await asPerson(app, person, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'logout', '{}')", [person]));
    await asPerson(app, person, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'refresh-token-reused', '{}')", [person]), "integration");
    await owner.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'logout', '{}')", [person]);
    expect(await kindsAtRest(person)).toEqual([]);
    // An active identity's event is added as before, and one of an identity that does not exist is still refused.
    const active = await addIdentity(owner);
    await asPerson(app, active, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'logout', '{}')", [active]));
    expect(await kindsAtRest(active)).toEqual(["logout"]);
    await expect(inTransaction(owner, { channel: "rest" }, () => owner.query("INSERT INTO access.account_events (identity_id, kind) VALUES (gen_random_uuid(), 'logout')"))).rejects.toMatchObject({
      code: "23503",
    });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
