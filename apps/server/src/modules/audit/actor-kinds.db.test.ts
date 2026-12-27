// SPDX-License-Identifier: AGPL-3.0-only

// F8 (issue 12, "Who acts" 1; decision 2): each request runs as the kind of
// actor that decision 2 sets. A session runs as its user, and a request
// with an API token, from an MCP client or from a compatible client as an
// integration, which the period lock's row of integrations, "Externt via
// integration", locks. So a date locked for integrations refuses a booking
// through the token and through each client, and lets one through the
// session of the same person. A service account of a compatible client is an
// integration too, and the same row locks it; but the behandlingshistorik
// names the account through its client, and no person (issue #14, A request
// through the compatible API). No request runs as the internal system user.
// The booking is a test-only write that needs Bokför, served on /3 too. The
// people and the company are made up.

import { defineOperation } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ALL_PERMISSIONS, TEST_REGISTRY, appPool, callTool, mcpClient, testHandlers, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { logInProgram, logInServiceAccount, makeProgram } from "../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { addBooksYear, setLock } from "../../../test/ledger.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../test/users.ts";
import { handleData, ok } from "../../api/operation.ts";
import { compatibleRoute } from "../compatible-api/route.ts";

/** What the test-only booking answers: the voucher, and the kind of actor that the database recorded as its creator. */
const Booked = z.strictObject({
  id: z.uuid().meta({ description: "The voucher's id." }),
  createdByKind: z.string().meta({ description: "The kind of actor the database recorded as the voucher's creator." }),
});

/** A booking of one voucher on 15 March 2090 in series A, which needs Bokför. Only these tests serve it. */
const testBookAsMember = defineOperation({
  id: "testBookAsMember",
  method: "post",
  path: "/v1/test-member-vouchers",
  tags: ["test"],
  summary: "Book a voucher",
  description: "Books a voucher of 125 kronor on 2090-03-15 in series A, debit 6110 and credit 1930, and needs vouchers.book. Only the tests serve it.",
  output: Booked,
  status: 201,
  permission: "vouchers.book",
  scope: "bookkeeping",
  tool: "Books a voucher in the company you work in. Only the tests serve it.",
  writes: true,
});

const testBookAsMemberHandler = handleData(testBookAsMember, async ({ context: { company }, tx }) => {
  const found = await tx.query<{ id: string; created_by_kind: string }>(
    `INSERT INTO ledger.vouchers (company_id, fiscal_year_id, series_code, description, transaction_date, reference_type)
     SELECT $1, id, 'A', 'Kontorsmaterial', DATE '2090-03-15', 'MANUAL' FROM ledger.fiscal_years RETURNING id, created_by_kind`,
    [company.companyId],
  );
  const [voucher] = found.rows;
  if (voucher === undefined) {
    throw new Error("The company has no fiscal year to book in.");
  }
  await tx.query("INSERT INTO ledger.voucher_rows (company_id, voucher_id, account_number, debit) VALUES ($1, $2, 6110, 12500)", [company.companyId, voucher.id]);
  await tx.query("INSERT INTO ledger.voucher_rows (company_id, voucher_id, account_number, credit) VALUES ($1, $2, 1930, 12500)", [company.companyId, voucher.id]);
  return ok({ id: voucher.id, createdByKind: voucher.created_by_kind });
});

/** The same booking on /3, for a compatible client. The code of a locked period's answer is these tests' own. */
const testBookAsMemberRoute = compatibleRoute({
  method: "POST",
  path: "/3/testmembervouchers",
  operation: testBookAsMember,
  refusals: { "period-locked-manual": { code: 1, status: 400, shape: "lower", message: "Perioden \u00e4r l\u00e5st." } },
  query: { names: [], others: "refuse" },
  input: () => ({ query: {}, body: undefined }),
  output: (voucher) => ({ TestVoucher: { CreatedByKind: voucher.createdByKind } }),
});

describe("the kind of actor of each request", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;
  let bookkeeper: TestMember;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, {
      clock: testClock(new Date()),
      options: {
        registry: [...TEST_REGISTRY, testBookAsMember],
        handlers: [...testHandlers(), testBookAsMemberHandler],
        permissions: [...ALL_PERMISSIONS, "vouchers.book"],
        compatibleRoutes: [testBookAsMemberRoute],
      },
    });
    company = await apiCompany(server, { app, owner });
    await addBooksYear(app, company.id, "2090-01-01", "2090-12-31", company.asOwner);
    bookkeeper = await newMember(server, { app, owner }, company);
    await jsonOf(await calls.assignProgram(server, company.session, bookkeeper.id, "bookkeeping", { full: true }));
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("a session runs as its user, an API token, an MCP client and a compatible client as an integration, and the period lock's integrations row applies only to the last three", async () => {
    const session = await sessionIn(server, bookkeeper.person, company.id);
    const program = await makeProgram(server, company.session, { scopes: ["bookkeeping"] });
    const compatible = await logInProgram(server, program, { session, id: company.id }, { scope: "bookkeeping" });
    const [programRow] = (await superuser.query<{ id: string }>("SELECT id FROM access.compatible_clients WHERE client_id = $1", [program.clientId])).rows;
    const bookOn3 = (): Promise<Response> => asToken(server, compatible.access_token, "POST", "/3/testmembervouchers");
    const { token, id } = await makeApiToken(server, session, { scopes: ["bookkeeping"] });
    const login = await mcpLogin(server, session, company.id, ["bookkeeping"]);
    const [client] = (await superuser.query<{ id: string }>("SELECT id FROM access.oauth_clients WHERE client_id = $1", [login.clientId])).rows;
    const mcp = await mcpClient(server.app, { token: login.tokens.access_token });
    try {
      expect(await jsonOf(await writeAs(server, session, "POST", "/v1/test-member-vouchers", undefined), 201)).toMatchObject({ createdByKind: "user" });
      expect(await jsonOf(await asToken(server, token, "POST", "/v1/test-member-vouchers"), 201)).toMatchObject({ createdByKind: "integration" });
      expect(await callTool(mcp, "testBookAsMember", { idempotencyKey: "book-through-mcp" })).toMatchObject({ isError: false, structured: { createdByKind: "integration" } });
      const booked = await bookOn3();
      expect({ status: booked.status, text: await booked.text() }).toEqual({ status: 201, text: '{"TestVoucher":{"CreatedByKind":"integration"}}' });
      // Externt via integration, locked through March.
      await setLock(app, company.id, "integration", "2090-03-31", { who: company.asOwner });
      expect(await jsonOf<ProblemBody>(await asToken(server, token, "POST", "/v1/test-member-vouchers"), 422)).toMatchObject({ code: "period-locked-manual" });
      expect(await callTool(mcp, "testBookAsMember", { idempotencyKey: "book-locked-through-mcp" })).toMatchObject({
        isError: true,
        structured: { status: 422, code: "period-locked-manual" },
      });
      const locked = await bookOn3();
      expect({ status: locked.status, text: await locked.text() }).toEqual({
        status: 400,
        text: '{"ErrorInformation":{"error":1,"message":"Perioden \\u00e4r l\\u00e5st.","code":1}}',
      });
      expect(await jsonOf(await writeAs(server, session, "POST", "/v1/test-member-vouchers", undefined), 201)).toMatchObject({ createdByKind: "user" });
    } finally {
      await mcp.close();
    }
    // The behandlingshistorik names the person each time: as a user, and as an integration through the token or the client.
    const kinds = await superuser.query<{ actor_id: string; actor_kind: string; via_kind: string | null; via_id: string | null; channel: string }>(
      "SELECT DISTINCT actor_id, actor_kind, via_kind, via_id, channel FROM audit.history WHERE company_id = $1 AND table_name = 'ledger.vouchers' ORDER BY actor_kind, via_kind",
      [company.id],
    );
    expect(kinds.rows).toEqual([
      { actor_id: bookkeeper.person.id, actor_kind: "integration", via_kind: "api-token", via_id: id, channel: "rest" },
      { actor_id: bookkeeper.person.id, actor_kind: "integration", via_kind: "compatible-client", via_id: programRow?.id, channel: "compatible" },
      { actor_id: bookkeeper.person.id, actor_kind: "integration", via_kind: "mcp-client", via_id: client?.id, channel: "mcp" },
      { actor_id: bookkeeper.person.id, actor_kind: "user", via_kind: null, via_id: null, channel: "rest" },
    ]);
  });

  it("a service account books as itself, an integration through its client, with no person beside it, until the integrations' row locks the date", async () => {
    // Another company, whose books no other test locks.
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    await addBooksYear(app, beta.id, "2090-01-01", "2090-12-31", beta.asOwner);
    const program = await makeProgram(server, beta.session, { scopes: ["bookkeeping"] });
    const approver = { company: beta.id, membership: beta.membership, who: beta.asOwner };
    const account = await logInServiceAccount(server, { app, superuser }, program, approver, ["bookkeeping"]);
    const book = async (): Promise<{ status: number; text: string }> => {
      const answer = await asToken(server, account.tokens.access_token, "POST", "/3/testmembervouchers");
      return { status: answer.status, text: await answer.text() };
    };
    expect(await book()).toEqual({ status: 201, text: '{"TestVoucher":{"CreatedByKind":"integration"}}' });
    await setLock(app, beta.id, "integration", "2090-03-31", { who: beta.asOwner });
    expect(await book()).toEqual({ status: 400, text: '{"ErrorInformation":{"error":1,"message":"Perioden \\u00e4r l\\u00e5st.","code":1}}' });
    const [client] = (await superuser.query<{ id: string }>("SELECT id FROM access.compatible_clients WHERE client_id = $1", [program.clientId])).rows;
    // Every row of the one booking: the voucher and its two rows, and nothing of the refused one.
    const rows = await superuser.query(
      `SELECT table_name, count(*)::integer AS rows, actor_id, actor_kind, via_kind, via_id, channel FROM audit.history
       WHERE company_id = $1 AND table_name IN ('ledger.vouchers', 'ledger.voucher_rows') GROUP BY table_name, actor_id, actor_kind, via_kind, via_id, channel ORDER BY table_name`,
      [beta.id],
    );
    const by = { actor_id: account.id, actor_kind: "integration", via_kind: "service-account", via_id: client?.id, channel: "compatible" };
    expect(rows.rows).toEqual([
      { table_name: "ledger.voucher_rows", rows: 2, ...by },
      { table_name: "ledger.vouchers", rows: 1, ...by },
    ]);
  });

  it("no request runs as the internal system user", async () => {
    const system = await superuser.query("SELECT table_name FROM audit.history WHERE actor_kind = 'system'");
    expect(system.rows).toEqual([]);
    const written = await superuser.query<{ kinds: string[] }>("SELECT pg_catalog.array_agg(DISTINCT actor_kind ORDER BY actor_kind) AS kinds FROM audit.history");
    expect(written.rows).toEqual([{ kinds: ["integration", "user"] }]);
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
