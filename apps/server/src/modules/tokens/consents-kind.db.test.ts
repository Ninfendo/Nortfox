// SPDX-License-Identifier: AGPL-3.0-only

// The consents of both kinds of client (slice 2e, Clients; plan 2.12, D33,
// D55; P12's half; L15's half). listConsents gives a company's live
// consents of MCP clients, kind mcp, and of compatible clients, kind user
// for a person's and serviceAccount for a service account's, each with its
// client's id and name. A member lists and revokes the consents they gave;
// a system administrator every one of the company. A consent in company B
// may name a client that company A registered: B lists it with the
// client's name and learns nothing more of it, and A lists none of B's
// consents. Once A deletes the client, B lists its consents no more and
// cannot revoke them (the owner's choice A of 2026-12-01). The compatible
// consents are given at the database, as the app will give them at the
// person's step (slice 2e, part 4a). The people, the companies and the
// programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { addCompatibleConsent, addServiceAccount, makeClient, type MadeClient } from "../../../test/clients.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { approveThroughStep, expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { apiCompany, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../test/users.ts";

/** A consent as listConsents gives it. */
interface ListedConsent {
  readonly id: string;
  readonly kind: string;
  readonly client: { readonly clientId: string; readonly clientName: string };
  readonly scopes: readonly string[];
  readonly userId: string;
  readonly approvedAt: string;
}

const CONSENT_NOT_FOUND: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Företaget har inget giltigt medgivande med det id som consentId anger och som aktören får återkalla.",
  code: "consent-not-found",
  pointer: "/consentId",
};

describe("the consents of MCP clients and compatible clients", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** Alfa registers the compatible client; Beta activates it. */
  let alfa: ApiCompany;
  let beta: ApiCompany;
  /** A member of Beta who is no system administrator, and the member's session there. */
  let member: TestMember;
  let memberSession: string;
  let alfasClient: MadeClient;
  let alfasClientRow: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    member = await newMember(server, { app, owner }, beta);
    memberSession = await sessionIn(server, member.person, beta.id);
    alfasClient = await makeClient(server, alfa.session, { name: "Lönesystemet", scopes: ["salary", "bookkeeping", "profile"] });
    alfasClientRow = await rowIdOf(alfasClient.clientId);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A client's row id, by its client id. */
  async function rowIdOf(clientId: string): Promise<string> {
    const found = await superuser.query<{ id: string }>("SELECT id FROM access.compatible_clients WHERE client_id = $1", [clientId]);
    return found.rows[0]?.id ?? "";
  }

  /** The consents that `session` lists, in the order they were given. */
  async function listedBy(session: string): Promise<ListedConsent[]> {
    return (await jsonOf<{ items: ListedConsent[] }>(await getAs(server, session, "/v1/consents?limit=500"))).items;
  }

  it("lists a company's consents of both kinds of client, each with its kind and its client, the own ones to a member and every one to a system administrator", async () => {
    const mcp = await approveThroughStep(server, beta.session, beta.id);
    const personal = await addCompatibleConsent(app, beta.id, member.id, { actor: member.person.id, kind: "user" }, { clientRowId: alfasClientRow, scopes: ["salary", "bookkeeping"] });
    const account = await addServiceAccount(owner, beta.id, alfasClientRow);
    const service = await addCompatibleConsent(app, beta.id, beta.membership, beta.asOwner, {
      clientRowId: alfasClientRow,
      kind: "serviceAccount",
      serviceAccountId: account.id,
      scopes: ["profile"],
    });
    const all = await listedBy(beta.session);
    expect(all.map((consent) => [consent.kind, consent.client.clientName])).toEqual([
      ["mcp", expect.any(String) as unknown],
      ["user", "Lönesystemet"],
      ["serviceAccount", "Lönesystemet"],
    ]);
    expect(all[0]?.client.clientId).toBe(mcp.clientId);
    expect(all[1]).toEqual({
      id: personal.id,
      kind: "user",
      client: { clientId: alfasClient.clientId, clientName: "Lönesystemet" },
      // In the order the client asked for them.
      scopes: ["salary", "bookkeeping"],
      userId: member.person.id,
      approvedAt: new Date(personal.approved_at).toISOString(),
    });
    expect(all[2]).toMatchObject({ id: service.id, kind: "serviceAccount", scopes: ["profile"], userId: beta.creator.id });
    // A member lists the consents they gave.
    expect((await listedBy(memberSession)).map((consent) => consent.id)).toEqual([personal.id]);
    // Through a token with the scope tokens, too.
    const { tokens } = await mcpLogin(server, beta.session, beta.id, ["tokens"]);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    try {
      const listed = await callTool(client, "listConsents", { limit: 500 });
      expect((listed.structured as { items: ListedConsent[] }).items.map((consent) => consent.kind)).toEqual(["mcp", "user", "serviceAccount", "mcp"]);
    } finally {
      await client.close();
    }
  });

  it("gives Beta of Alfa's client only its id and its name, and Alfa none of Beta's consents", async () => {
    const listed = await listedBy(beta.session);
    const text = JSON.stringify(listed);
    expect(text).toContain(alfasClient.clientId);
    expect(text).not.toContain("program.example.com");
    expect(text).not.toContain(alfa.id);
    expect(listed.filter((consent) => consent.kind !== "mcp").every((consent) => Object.keys(consent.client).join() === "clientId,clientName")).toBe(true);
    const alfas = await listedBy(alfa.session);
    expect(alfas.filter((consent) => consent.client.clientId === alfasClient.clientId)).toEqual([]);
    for (const consent of listed) {
      expect(await jsonOf(await writeAs(server, alfa.session, "DELETE", `/v1/consents/${consent.id}`, undefined), 422), consent.kind).toEqual(CONSENT_NOT_FOUND);
    }
  });

  it("lets a member revoke the consents they gave and no other, and a system administrator any of the company's", async () => {
    const client = await makeClient(server, alfa.session, { name: "Kassasystemet" });
    const row = await rowIdOf(client.clientId);
    const members = await addCompatibleConsent(app, beta.id, member.id, { actor: member.person.id, kind: "user" }, { clientRowId: row });
    const owners = await addCompatibleConsent(app, beta.id, beta.membership, beta.asOwner, { clientRowId: row });
    expect(await jsonOf(await writeAs(server, memberSession, "DELETE", `/v1/consents/${owners.id}`, undefined), 422)).toEqual(CONSENT_NOT_FOUND);
    expect((await writeAs(server, memberSession, "DELETE", `/v1/consents/${members.id}`, undefined)).status).toBe(204);
    expect(await jsonOf(await writeAs(server, memberSession, "DELETE", `/v1/consents/${members.id}`, undefined), 422)).toEqual(CONSENT_NOT_FOUND);
    expect((await listedBy(beta.session)).map((consent) => consent.id)).not.toContain(members.id);
    expect((await writeAs(server, beta.session, "DELETE", `/v1/consents/${owners.id}`, undefined)).status).toBe(204);
    const revoked = await superuser.query("SELECT id, revoked_by FROM access.compatible_consents WHERE id = ANY ($1) ORDER BY approved_at", [[members.id, owners.id]]);
    expect(revoked.rows).toEqual([
      { id: members.id, revoked_by: member.person.id },
      { id: owners.id, revoked_by: beta.creator.id },
    ]);
  });

  it("lists a deleted client's consents no more, and refuses their revocation, while the consents stay as they were (Q6's A)", async () => {
    const client = await makeClient(server, alfa.session, { name: "Bokslutsprogrammet" });
    const row = await rowIdOf(client.clientId);
    const consent = await addCompatibleConsent(app, beta.id, member.id, { actor: member.person.id, kind: "user" }, { clientRowId: row });
    expect((await listedBy(beta.session)).map((each) => each.id)).toContain(consent.id);
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${client.clientId}`, undefined)).status).toBe(204);
    expect((await listedBy(beta.session)).map((each) => each.id)).not.toContain(consent.id);
    expect((await listedBy(memberSession)).map((each) => each.id)).not.toContain(consent.id);
    expect(await jsonOf(await writeAs(server, beta.session, "DELETE", `/v1/consents/${consent.id}`, undefined), 422)).toEqual(CONSENT_NOT_FOUND);
    const kept = await superuser.query("SELECT revoked_at FROM access.compatible_consents WHERE id = $1", [consent.id]);
    expect(kept.rows).toEqual([{ revoked_at: null }]);
  });

  it("pages both kinds together, by when each was given", async () => {
    const fresh = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB");
    const client = await makeClient(server, alfa.session, { name: "Fakturaprogrammet" });
    const row = await rowIdOf(client.clientId);
    await approveThroughStep(server, fresh.session, fresh.id);
    const compatible = await addCompatibleConsent(app, fresh.id, fresh.membership, fresh.asOwner, { clientRowId: row });
    await approveThroughStep(server, fresh.session, fresh.id);
    const first = await jsonOf<{ items: ListedConsent[]; total: number; nextCursor?: string }>(await getAs(server, fresh.session, "/v1/consents?limit=2"));
    expect(first.total).toBe(3);
    expect(first.items.map((consent) => consent.kind)).toEqual(["mcp", "user"]);
    expect(first.items[1]?.id).toBe(compatible.id);
    const second = await jsonOf<{ items: ListedConsent[]; nextCursor?: string }>(
      await getAs(server, fresh.session, `/v1/consents?limit=2&cursor=${encodeURIComponent(String(first.nextCursor))}`),
    );
    expect(second.items.map((consent) => consent.kind)).toEqual(["mcp"]);
    expect(second.nextCursor).toBeUndefined();
  });

  it("leaves no token or secret in an answer but the one that gives it, none in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
