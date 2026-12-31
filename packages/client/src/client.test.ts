// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createClient, type FetchFunction } from "./index.ts";
import { createSend, type OperationCall } from "./runtime.ts";

function answering(status: number, body: unknown): { fetch: FetchFunction; calls: [string, RequestInit][] } {
  const calls: [string, RequestInit][] = [];
  const fetch: FetchFunction = (input, init) => {
    calls.push([input, init]);
    return Promise.resolve(Response.json(body, { status }));
  };
  return { fetch, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createClient", () => {
  it("calls GET /v1/health and gives back the health", async () => {
    const server = answering(200, { status: "ok", version: "1.0.0" });
    const client = createClient({ baseUrl: "https://books.example.com/", fetch: server.fetch });

    await expect(client.getHealth()).resolves.toEqual({ status: "ok", version: "1.0.0" });
    expect(server.calls).toEqual([
      [
        "https://books.example.com/v1/health",
        { method: "GET", headers: { accept: "application/json" } },
      ],
    ]);
  });

  it("passes the signal on", async () => {
    const server = answering(200, { status: "ok", version: "1.0.0" });
    const client = createClient({ baseUrl: "", fetch: server.fetch });
    const controller = new AbortController();

    await client.getHealth({ signal: controller.signal });
    expect(server.calls[0]?.[0]).toBe("/v1/health");
    expect(server.calls[0]?.[1].signal).toBe(controller.signal);
  });

  it("asks fetch to keep a call that a page sends as it goes, and only then", async () => {
    const server = answering(200, { status: "ok", version: "1.0.0" });
    const client = createClient({ baseUrl: "", fetch: server.fetch });

    await client.getHealth({ keepalive: true });
    await client.getHealth({});
    expect(server.calls.map(([, init]) => init)).toEqual([
      { method: "GET", headers: { accept: "application/json" }, keepalive: true },
      { method: "GET", headers: { accept: "application/json" } },
    ]);
  });

  it("throws an ApiError with the status when the server refuses", async () => {
    const client = createClient({ baseUrl: "", fetch: answering(503, {}).fetch });
    const call = client.getHealth();

    await expect(call).rejects.toBeInstanceOf(ApiError);
    await expect(call).rejects.toMatchObject({
      name: "ApiError",
      status: 503,
      message: "GET /v1/health answered 503.",
    });
  });

  it("calls GET /v1/company and gives back the company", async () => {
    const company = {
      id: "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a",
      name: "Testbolaget Alfa AB",
      organizationNumber: "556000-0167",
      databaseNumber: 7,
    };
    const server = answering(200, company);
    const client = createClient({ baseUrl: "https://books.example.com", fetch: server.fetch });

    await expect(client.getCompany()).resolves.toEqual(company);
    expect(server.calls[0]?.[0]).toBe("https://books.example.com/v1/company");
  });

  it("gives the problem details of a refusal on the ApiError", async () => {
    const problem = {
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      detail: "The actor lacks the permission company:read, which this operation needs.",
      code: "permission-missing",
      permission: "company:read",
    };
    for (const contentType of ["application/problem+json", "application/problem+json; charset=utf-8", "Application/Problem+JSON"]) {
      const fetch: FetchFunction = () =>
        Promise.resolve(new Response(JSON.stringify(problem), { status: 403, headers: { "content-type": contentType } }));
      const call = createClient({ baseUrl: "", fetch }).getCompany();

      await expect(call).rejects.toBeInstanceOf(ApiError);
      await expect(call).rejects.toMatchObject({
        status: 403,
        problem,
        message: "GET /v1/company answered 403 permission-missing.",
      });
    }
  });

  it("gives no problem details for an answer that holds none", async () => {
    const answers: [string, string][] = [
      ["application/json", JSON.stringify({ code: "x", status: 500 })],
      ["application/problem+json", "not json"],
      ["application/problem+json", "[]"],
      ["application/problem+json", "null"],
      ["application/problem+json", JSON.stringify({ status: 500 })],
      ["application/problem+jsonx", JSON.stringify({ code: "x", status: 500 })],
      ["", JSON.stringify({ code: "x", status: 500 })],
    ];
    for (const [contentType, body] of answers) {
      const headers: Record<string, string> = contentType === "" ? {} : { "content-type": contentType };
      const fetch: FetchFunction = () => Promise.resolve(new Response(new TextEncoder().encode(body), { status: 500, headers }));
      const call = createClient({ baseUrl: "", fetch }).getCompany();

      await expect(call, `${contentType} ${body}`).rejects.toMatchObject({ status: 500, problem: undefined, message: "GET /v1/company answered 500." });
    }
  });

  it("gives the seconds of a refusal's Retry-After on the ApiError, with problem details and without them", async () => {
    const problem = { type: "about:blank", title: "Too Many Requests", status: 429, detail: "Made up.", code: "too-many-requests" };
    const answers: [string, string][] = [
      ["application/problem+json", JSON.stringify(problem)],
      ["text/html", "<p>Too many</p>"],
    ];
    for (const [contentType, body] of answers) {
      for (const [header, seconds] of [
        ["7", 7],
        ["0", 0],
        ["120", 120],
      ] as const) {
        const fetch: FetchFunction = () => Promise.resolve(new Response(body, { status: 429, headers: { "content-type": contentType, "retry-after": header } }));
        await expect(createClient({ baseUrl: "", fetch }).getCompany(), `${contentType} ${header}`).rejects.toMatchObject({ status: 429, retryAfterSeconds: seconds });
      }
    }
  });

  it("gives no seconds for a refusal with no Retry-After, or with one that is not a whole number of seconds, such as an HTTP date", async () => {
    const problem = { type: "about:blank", title: "Service Unavailable", status: 503, detail: "Made up.", code: "server-busy" };
    for (const body of [JSON.stringify(problem), "not json"]) {
      for (const header of [undefined, "", "1.5", "-1", "+5", "5s", "5, 5", "0x10", "1e3", "Wed, 15 Mar 2090 10:00:00 GMT"]) {
        const headers: Record<string, string> = { "content-type": "application/problem+json", ...(header === undefined ? {} : { "retry-after": header }) };
        const fetch: FetchFunction = () => Promise.resolve(new Response(body, { status: 503, headers }));
        const refused: unknown = await createClient({ baseUrl: "", fetch })
          .getCompany()
          .catch((error: unknown) => error);
        expect(refused, String(header)).toBeInstanceOf(ApiError);
        expect((refused as ApiError).retryAfterSeconds, String(header)).toBeUndefined();
      }
    }
  });

  it("sends each operation of the browser's sign-in and of the person as its operation takes it", async () => {
    const user = { id: "8a9b0c1d-2e3f-4a5b-8c7d-6e5f4a3b2c1d", name: "Alva Berg", email: "alva.berg@example.com", language: "sv" };
    const answers: Response[] = [
      Response.json({ user, totpEnrolment: { otpauthUri: "otpauth://totp/NortFox:alva.berg%40example.com?secret=AAAA" } }, { status: 201 }),
      Response.json({ outcome: "totp-required", challenge: "the-challenge" }),
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
      Response.json({ user }),
      Response.json({ user, twoStep: "new_device_90_days" }),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.completeSetup({ token: "the-setup-token", firstName: "Alva", lastName: "Berg", email: "alva.berg@example.com", password: "tolv-tecken!" })).resolves.toMatchObject({ user });
    await expect(client.loginWithPassword({ identifier: "alva.berg@example.com", password: "tolv-tecken!" })).resolves.toEqual({ outcome: "totp-required", challenge: "the-challenge" });
    await expect(client.verifyTotp({ challenge: "the-challenge", code: "123456" })).resolves.toBeUndefined();
    await expect(client.logout({ idempotencyKey: "logout-1" })).resolves.toBeUndefined();
    await expect(client.getSession()).resolves.toEqual({ user });
    await expect(client.getMe()).resolves.toEqual({ user, twoStep: "new_device_90_days" });
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      ["https://nortfox.example/v1/setup/the-setup-token", { method: "POST", headers: json, body: '{"firstName":"Alva","lastName":"Berg","email":"alva.berg@example.com","password":"tolv-tecken!"}' }],
      ["https://nortfox.example/v1/auth/password", { method: "POST", headers: json, body: '{"identifier":"alva.berg@example.com","password":"tolv-tecken!"}' }],
      ["https://nortfox.example/v1/auth/totp", { method: "POST", headers: json, body: '{"challenge":"the-challenge","code":"123456"}' }],
      ["https://nortfox.example/v1/auth/logout", { method: "POST", headers: { accept: "application/json", "idempotency-key": "logout-1" } }],
      ["https://nortfox.example/v1/session", { method: "GET", headers: { accept: "application/json" } }],
      ["https://nortfox.example/v1/me", { method: "GET", headers: { accept: "application/json" } }],
    ]);
  });

  it("sends each operation of the companies and the person's own memberships as its operation takes it", async () => {
    const company = { id: "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", name: "Testbolaget Alfa AB", organizationNumber: "556000-0167", databaseNumber: 7 };
    const user = { id: "8a9b0c1d-2e3f-4a5b-8c7d-6e5f4a3b2c1d", name: "Alva Berg", email: "alva.berg@example.com", language: "sv" };
    const membership = { companyId: company.id, userId: user.id, status: "active", adminLevel: "owner", idleTimeout: 30 };
    const answers: Response[] = [
      Response.json(company, { status: 201 }),
      Response.json({ items: [{ company, adminLevel: "owner" }], total: 1 }),
      Response.json({ companies: [{ company }] }),
      Response.json({ user, company }),
      Response.json(membership),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.createCompany({ name: company.name, organizationNumber: company.organizationNumber }, { idempotencyKey: "make-1" })).resolves.toEqual(company);
    await expect(client.listCompanies({ query: "alfa", limit: 10 })).resolves.toEqual({ items: [{ company, adminLevel: "owner" }], total: 1 });
    await expect(client.listRecentCompanies()).resolves.toEqual({ companies: [{ company }] });
    await expect(client.selectCompany({ companyId: company.id }, { idempotencyKey: "choose-1" })).resolves.toEqual({ user, company });
    await expect(client.updateMyMembership({ companyId: company.id, workPhone: null, idleTimeout: 30 }, { idempotencyKey: "change-1" })).resolves.toEqual(membership);
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      ["https://nortfox.example/v1/companies", { method: "POST", headers: { ...json, "idempotency-key": "make-1" }, body: '{"name":"Testbolaget Alfa AB","organizationNumber":"556000-0167"}' }],
      ["https://nortfox.example/v1/companies?query=alfa&limit=10", { method: "GET", headers: { accept: "application/json" } }],
      ["https://nortfox.example/v1/me/companies/recent", { method: "GET", headers: { accept: "application/json" } }],
      ["https://nortfox.example/v1/session/company", { method: "POST", headers: { ...json, "idempotency-key": "choose-1" }, body: `{"companyId":"${company.id}"}` }],
      [`https://nortfox.example/v1/me/companies/${company.id}`, { method: "PATCH", headers: { ...json, "idempotency-key": "change-1" }, body: '{"workPhone":null,"idleTimeout":30}' }],
    ]);
  });

  it("sends each operation of the company's details, the catalogue, the users and their programs as its operation takes it", async () => {
    const company = { id: "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", name: "Testbolaget Alfa AB", organizationNumber: "556000-0167", databaseNumber: 7, city: "Lund" };
    const member = { id: "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", companyId: company.id, status: "active", idleTimeout: 120, roles: [], programs: [], programsAdministered: [] };
    const grant = { program: "read", permissions: ["vouchers.view"], full: false, grantedAt: "2090-03-15T10:00:00.000Z" };
    const catalogue = { roles: [], programs: [], groups: [], permissions: [] };
    const target = "3d4e5f6a-7b8c-4d9e-8f1a-2b3c4d5e6f7a";
    const answers: Response[] = [
      Response.json(company),
      Response.json(catalogue),
      Response.json({ items: [member], total: 1 }),
      Response.json(member),
      Response.json(member),
      Response.json(member),
      new Response(null, { status: 204 }),
      Response.json(grant),
      new Response(null, { status: 204 }),
      Response.json(grant),
      Response.json({ permissions: ["reports.vat"], programs: [grant] }),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.updateCompany({ city: "Lund", phone: null }, { idempotencyKey: "company-1" })).resolves.toEqual(company);
    await expect(client.listPermissions()).resolves.toEqual(catalogue);
    await expect(client.listUsers({ limit: 5 })).resolves.toEqual({ items: [member], total: 1 });
    await expect(client.getUser({ memberId: member.id })).resolves.toEqual(member);
    await expect(client.updateUser({ memberId: member.id, adminLevel: "admin", programsAdministered: [{ program: "read" }] }, { idempotencyKey: "user-1" })).resolves.toEqual(member);
    // null makes the member no longer a system administrator.
    await expect(client.updateUser({ memberId: member.id, adminLevel: null }, { idempotencyKey: "user-2" })).resolves.toEqual(member);
    await expect(client.removeUser({ memberId: member.id }, { idempotencyKey: "remove-1" })).resolves.toBeUndefined();
    await expect(client.assignProgram({ memberId: member.id, program: "read", permissions: ["vouchers.view"] }, { idempotencyKey: "grant-1" })).resolves.toEqual(grant);
    await expect(client.removeProgram({ memberId: member.id, program: "read" }, { idempotencyKey: "take-1" })).resolves.toBeUndefined();
    await expect(client.moveProgram({ memberId: member.id, program: "read", targetMemberId: target }, { idempotencyKey: "move-1" })).resolves.toEqual(grant);
    await expect(client.updateUserRights({ memberId: member.id, permissions: ["reports.vat"] }, { idempotencyKey: "rights-1" })).resolves.toEqual({
      permissions: ["reports.vat"],
      programs: [grant],
    });
    const json = { accept: "application/json", "content-type": "application/json" };
    const read = { method: "GET", headers: { accept: "application/json" } };
    const users = `https://nortfox.example/v1/users/${member.id}`;
    expect(calls).toEqual([
      ["https://nortfox.example/v1/company", { method: "PATCH", headers: { ...json, "idempotency-key": "company-1" }, body: '{"city":"Lund","phone":null}' }],
      ["https://nortfox.example/v1/permissions", read],
      ["https://nortfox.example/v1/users?limit=5", read],
      [users, read],
      [users, { method: "PATCH", headers: { ...json, "idempotency-key": "user-1" }, body: '{"adminLevel":"admin","programsAdministered":[{"program":"read"}]}' }],
      [users, { method: "PATCH", headers: { ...json, "idempotency-key": "user-2" }, body: '{"adminLevel":null}' }],
      [users, { method: "DELETE", headers: { accept: "application/json", "idempotency-key": "remove-1" } }],
      [`${users}/programs/read`, { method: "PUT", headers: { ...json, "idempotency-key": "grant-1" }, body: '{"permissions":["vouchers.view"]}' }],
      [`${users}/programs/read`, { method: "DELETE", headers: { accept: "application/json", "idempotency-key": "take-1" } }],
      [`${users}/programs/read/move`, { method: "POST", headers: { ...json, "idempotency-key": "move-1" }, body: `{"targetMemberId":"${target}"}` }],
      [`${users}/rights`, { method: "PUT", headers: { ...json, "idempotency-key": "rights-1" }, body: '{"permissions":["reports.vat"]}' }],
    ]);
  });

  it("sends each operation of the invitations as its operation takes it", async () => {
    const member = { id: "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", companyId: "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", status: "invited", idleTimeout: 120, roles: [], programs: [], programsAdministered: [] };
    const invitation = { name: "Karin Lund", email: "karin.lund@example.com", expiresAt: "2090-03-29T10:00:00.000Z", companyName: "Testbolaget Alfa AB", inviterName: "Alva Berg" };
    const accepted = { user: { id: "4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b", name: "Karin Lund", email: "karin.lund@example.com", language: "sv" }, membership: { ...member, status: "active" } };
    const token = "the-invitation-token";
    const answers: Response[] = [
      Response.json(member, { status: 201 }),
      new Response(null, { status: 204 }),
      Response.json(member),
      Response.json(invitation),
      Response.json(accepted),
      new Response(null, { status: 204 }),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.inviteUser({ firstName: "Karin", lastName: "Lund", email: "karin.lund@example.com" }, { idempotencyKey: "invite-1" })).resolves.toEqual(member);
    await expect(client.resendInvitation({ memberId: member.id }, { idempotencyKey: "resend-1" })).resolves.toBeUndefined();
    await expect(client.disconnectUserIdentity({ memberId: member.id }, { idempotencyKey: "disconnect-1" })).resolves.toEqual(member);
    await expect(client.getInvitation({ token })).resolves.toEqual(invitation);
    await expect(client.acceptInvitation({ token, newIdentity: { firstName: "Karin", lastName: "Lund", password: "karins-lösenord" } })).resolves.toEqual(accepted);
    await expect(client.leaveCompany({ companyId: member.companyId }, { idempotencyKey: "leave-1" })).resolves.toBeUndefined();
    const json = { accept: "application/json", "content-type": "application/json" };
    const users = `https://nortfox.example/v1/users/${member.id}`;
    expect(calls).toEqual([
      ["https://nortfox.example/v1/users", { method: "POST", headers: { ...json, "idempotency-key": "invite-1" }, body: '{"firstName":"Karin","lastName":"Lund","email":"karin.lund@example.com"}' }],
      [`${users}/invitation`, { method: "POST", headers: { accept: "application/json", "idempotency-key": "resend-1" } }],
      [`${users}/disconnect`, { method: "POST", headers: { accept: "application/json", "idempotency-key": "disconnect-1" } }],
      [`https://nortfox.example/v1/invitations/${token}`, { method: "GET", headers: { accept: "application/json" } }],
      [`https://nortfox.example/v1/invitations/${token}/accept`, { method: "POST", headers: json, body: '{"newIdentity":{"firstName":"Karin","lastName":"Lund","password":"karins-lösenord"}}' }],
      [`https://nortfox.example/v1/me/companies/${member.companyId}/leave`, { method: "POST", headers: { accept: "application/json", "idempotency-key": "leave-1" } }],
    ]);
  });

  it("sends each operation of the API tokens as its operation takes it", async () => {
    const listed = { id: "5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c", name: "Bokföringsexport", scopes: ["bookkeeping"], userId: "4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b", createdAt: "2090-03-15T10:00:00.000Z" };
    const made = { ...listed, token: "the-api-token" };
    const answers: Response[] = [Response.json(made, { status: 201 }), Response.json({ items: [listed], total: 1 }), new Response(null, { status: 204 })];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.createApiToken({ name: "Bokföringsexport", scopes: ["bookkeeping"] }, { idempotencyKey: "make-1" })).resolves.toEqual(made);
    await expect(client.listApiTokens({ limit: 10 })).resolves.toEqual({ items: [listed], total: 1 });
    await expect(client.revokeApiToken({ tokenId: listed.id }, { idempotencyKey: "revoke-1" })).resolves.toBeUndefined();
    expect(calls).toEqual([
      [
        "https://nortfox.example/v1/api-tokens",
        { method: "POST", headers: { accept: "application/json", "content-type": "application/json", "idempotency-key": "make-1" }, body: '{"name":"Bokföringsexport","scopes":["bookkeeping"]}' },
      ],
      ["https://nortfox.example/v1/api-tokens?limit=10", { method: "GET", headers: { accept: "application/json" } }],
      [`https://nortfox.example/v1/api-tokens/${listed.id}`, { method: "DELETE", headers: { accept: "application/json", "idempotency-key": "revoke-1" } }],
    ]);
  });

  it.each([
    ["an MCP client's login", `nfq_${"A".repeat(43)}`, { kind: "mcp", clientName: "Kodassistenten" }],
    ["a compatible client's login", `nfw_${"A".repeat(43)}`, { kind: "compatible", clientName: "Orderprogrammet" }],
  ])("sends each operation of the person's step of %s and of the consents as its operation takes it", async (_login, request, asked) => {
    const read = { ...asked, redirectHost: "127.0.0.1", scopes: ["profile"], serviceAccount: false, companies: [] };
    const back = { redirectTo: "http://127.0.0.1:33418/callback?error=access_denied&iss=https%3A%2F%2Fnortfox.example" };
    const consent = {
      id: "5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c",
      kind: "mcp",
      client: { clientId: `nfk_${"B".repeat(22)}`, clientName: "Kodassistenten" },
      scopes: ["profile"],
      userId: "4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b",
      approvedAt: "2090-03-15T10:00:00.000Z",
    };
    const answers: Response[] = [Response.json(read), Response.json(back), Response.json(back), Response.json({ items: [consent], total: 1 }), new Response(null, { status: 204 })];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    const company = "3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a";
    await expect(client.getAuthorizationRequest({ requestId: request })).resolves.toEqual(read);
    await expect(client.approveAuthorizationRequest({ requestId: request, companyId: company, scopes: ["profile"] }, { idempotencyKey: "approve-1" })).resolves.toEqual(back);
    await expect(client.denyAuthorizationRequest({ requestId: request }, { idempotencyKey: "deny-1" })).resolves.toEqual(back);
    await expect(client.listConsents()).resolves.toEqual({ items: [consent], total: 1 });
    await expect(client.revokeConsent({ consentId: consent.id }, { idempotencyKey: "revoke-1" })).resolves.toBeUndefined();
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      [`https://nortfox.example/v1/oauth/requests/${request}`, { method: "GET", headers: { accept: "application/json" } }],
      [
        `https://nortfox.example/v1/oauth/requests/${request}/approve`,
        { method: "POST", headers: { ...json, "idempotency-key": "approve-1" }, body: `{"companyId":"${company}","scopes":["profile"]}` },
      ],
      [`https://nortfox.example/v1/oauth/requests/${request}/deny`, { method: "POST", headers: { accept: "application/json", "idempotency-key": "deny-1" } }],
      ["https://nortfox.example/v1/consents", { method: "GET", headers: { accept: "application/json" } }],
      [`https://nortfox.example/v1/consents/${consent.id}`, { method: "DELETE", headers: { accept: "application/json", "idempotency-key": "revoke-1" } }],
    ]);
  });

  it("sends each operation of the compatible API's clients as its operation takes it", async () => {
    const client = {
      clientId: "nfg_Ab3dE5gH",
      name: "Lönesystemet",
      redirectUri: "https://program.example.com/callback",
      scopes: ["bookkeeping", "salary"],
      pkceRequired: true,
      serviceAccountsAllowed: false,
      createdAt: "2090-03-15T10:00:00.000Z",
    };
    const made = { ...client, clientSecret: "the-client-secret" };
    const changed = { ...client, name: "Personalsystemet" };
    const answers: Response[] = [
      Response.json(made, { status: 201 }),
      Response.json({ items: [client], total: 1 }),
      Response.json(client),
      Response.json(changed),
      Response.json(made),
      new Response(null, { status: 204 }),
    ];
    const calls: [string, RequestInit][] = [];
    const api = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    const { clientId } = client;
    await expect(
      api.createClient(
        { name: "Lönesystemet", redirectUri: client.redirectUri, scopes: ["bookkeeping", "salary"], pkceRequired: true, serviceAccountsAllowed: false },
        { idempotencyKey: "register-1" },
      ),
    ).resolves.toEqual(made);
    await expect(api.listClients({ limit: 10 })).resolves.toEqual({ items: [client], total: 1 });
    await expect(api.getClient({ clientId })).resolves.toEqual(client);
    await expect(api.updateClient({ clientId, name: "Personalsystemet" }, { idempotencyKey: "change-1" })).resolves.toEqual(changed);
    await expect(api.rotateClientSecret({ clientId }, { idempotencyKey: "renew-1" })).resolves.toEqual(made);
    await expect(api.deleteClient({ clientId }, { idempotencyKey: "delete-1" })).resolves.toBeUndefined();
    const json = { accept: "application/json", "content-type": "application/json" };
    const one = `https://nortfox.example/v1/clients/${clientId}`;
    expect(calls).toEqual([
      [
        "https://nortfox.example/v1/clients",
        {
          method: "POST",
          headers: { ...json, "idempotency-key": "register-1" },
          body: '{"name":"Lönesystemet","redirectUri":"https://program.example.com/callback","scopes":["bookkeeping","salary"],"pkceRequired":true,"serviceAccountsAllowed":false}',
        },
      ],
      ["https://nortfox.example/v1/clients?limit=10", { method: "GET", headers: { accept: "application/json" } }],
      [one, { method: "GET", headers: { accept: "application/json" } }],
      [one, { method: "PATCH", headers: { ...json, "idempotency-key": "change-1" }, body: '{"name":"Personalsystemet"}' }],
      [`${one}/secret`, { method: "POST", headers: { accept: "application/json", "idempotency-key": "renew-1" } }],
      [one, { method: "DELETE", headers: { accept: "application/json", "idempotency-key": "delete-1" } }],
    ]);
  });

  it("sends each change of the person's own login data as its operation takes it", async () => {
    const profile = {
      user: { id: "4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b", name: "Alva Berg", email: "alva.berg@example.com", language: "sv" },
      twoStep: "new_device_90_days",
      emailChange: { email: "alva.ny@example.com", expiresAt: "2090-03-15T10:20:00.000Z" },
    } as const;
    const enrolment = { otpauthUri: "otpauth://totp/NortFox:alva.berg%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=NortFox" };
    const none = (): Response => new Response(null, { status: 204 });
    const answers: Response[] = [Response.json(profile), Response.json(profile), Response.json(profile), none(), Response.json(enrolment, { status: 201 }), none(), none()];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    const password = { password: "mitt-lösenord-här" };
    await expect(client.updateMe({ email: "alva.ny@example.com", verification: password }, { idempotencyKey: "me-1" })).resolves.toEqual(profile);
    await expect(client.confirmPersonalEmail({ code: "042917" }, { idempotencyKey: "me-2" })).resolves.toEqual(profile);
    await expect(client.addPersonalIdentityNumber({ personalIdentityNumber: "19900101-2385", password: "mitt-lösenord-här" }, { idempotencyKey: "me-3" })).resolves.toEqual(profile);
    await expect(client.changePassword({ oldPassword: "mitt-lösenord-här", newPassword: "ett-nytt-lösenord" }, { idempotencyKey: "me-4" })).resolves.toBeUndefined();
    await expect(client.enrolTotp({ verification: password }, { idempotencyKey: "me-5" })).resolves.toEqual(enrolment);
    await expect(client.confirmTotp({ code: "042917" }, { idempotencyKey: "me-6" })).resolves.toBeUndefined();
    await expect(client.updateTwoStep({ twoStep: "every_login", verification: password }, { idempotencyKey: "me-7" })).resolves.toBeUndefined();
    const sent = (key: string) => ({ accept: "application/json", "content-type": "application/json", "idempotency-key": key });
    expect(calls).toEqual([
      ["https://nortfox.example/v1/me", { method: "PATCH", headers: sent("me-1"), body: '{"email":"alva.ny@example.com","verification":{"password":"mitt-lösenord-här"}}' }],
      ["https://nortfox.example/v1/me/email/confirm", { method: "POST", headers: sent("me-2"), body: '{"code":"042917"}' }],
      [
        "https://nortfox.example/v1/me/personal-identity-number",
        { method: "POST", headers: sent("me-3"), body: '{"personalIdentityNumber":"19900101-2385","password":"mitt-lösenord-här"}' },
      ],
      ["https://nortfox.example/v1/me/password", { method: "POST", headers: sent("me-4"), body: '{"oldPassword":"mitt-lösenord-här","newPassword":"ett-nytt-lösenord"}' }],
      ["https://nortfox.example/v1/me/totp", { method: "POST", headers: sent("me-5"), body: '{"verification":{"password":"mitt-lösenord-här"}}' }],
      ["https://nortfox.example/v1/me/totp/confirm", { method: "POST", headers: sent("me-6"), body: '{"code":"042917"}' }],
      ["https://nortfox.example/v1/me/two-step", { method: "PUT", headers: sent("me-7"), body: '{"twoStep":"every_login","verification":{"password":"mitt-lösenord-här"}}' }],
    ]);
  });

  it("sends a recovery code's operations and a password reset as their operations take them", async () => {
    const shown = { code: "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ" };
    const answers: Response[] = [Response.json(shown, { status: 201 }), new Response(null, { status: 204 }), new Response(null, { status: 202 }), new Response(null, { status: 204 })];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    const token = `nfp_${"P".repeat(43)}`;
    await expect(client.createRecoveryCode({ verification: { password: "mitt-lösenord-här" } }, { idempotencyKey: "code-1" })).resolves.toEqual(shown);
    await expect(client.useRecoveryCode({ identifier: "alva.berg@example.com", recoveryCode: shown.code, mobile: "070-174 06 07" })).resolves.toBeUndefined();
    await expect(client.requestPasswordReset({ email: "alva.berg@example.com" })).resolves.toBeUndefined();
    await expect(client.resetPassword({ token, newPassword: "ett-nytt-lösenord" })).resolves.toBeUndefined();
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      ["https://nortfox.example/v1/me/recovery-code", { method: "POST", headers: { ...json, "idempotency-key": "code-1" }, body: '{"verification":{"password":"mitt-lösenord-här"}}' }],
      [
        "https://nortfox.example/v1/auth/recovery",
        { method: "POST", headers: json, body: `{"identifier":"alva.berg@example.com","recoveryCode":"${shown.code}","mobile":"070-174 06 07"}` },
      ],
      ["https://nortfox.example/v1/auth/password/forgot", { method: "POST", headers: json, body: '{"email":"alva.berg@example.com"}' }],
      ["https://nortfox.example/v1/auth/password/reset", { method: "POST", headers: json, body: `{"token":"${token}","newPassword":"ett-nytt-lösenord"}` }],
    ]);
  });

  it("sends each operation of BankID as its operation takes it: the sign-in's with no key, the verification's start with one and its collect and cancel with none, each start with its kind, each collect with a body, and each cancel with none", async () => {
    const orderId = `nfb_${"B".repeat(43)}`;
    const nonce = `nfn_${"N".repeat(43)}`;
    const order = { orderId, kind: "other-device", qrData: "bankid.made-up.0.00" } as const;
    const thisDevice = { orderId, kind: "this-device", autoStartToken: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" } as const;
    const answers: Response[] = [
      Response.json(order),
      Response.json({ status: "password-step" }),
      new Response(null, { status: 204 }),
      Response.json(thisDevice, { status: 201 }),
      Response.json({ status: "complete" }),
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    const requestId = `nfq_${"Q".repeat(43)}`;
    await expect(client.startBankIdLogin({ authorizationRequestId: requestId, kind: "other-device" })).resolves.toEqual(order);
    await expect(client.collectBankIdLogin({ orderId })).resolves.toEqual({ status: "password-step" });
    await expect(client.confirmBankIdLogin({ orderId, password: "mitt-lösenord-här" })).resolves.toBeUndefined();
    await expect(
      client.startBankIdVerification({ operation: "deleteMe", change: { confirmation: true }, kind: "this-device", returnPath: "/me?flik=bankid" }, { idempotencyKey: "bankid-1" }),
    ).resolves.toEqual(thisDevice);
    // The verification's collect takes no idempotency key (slice 2f, the keyless mark).
    await expect(client.collectBankIdVerification({ orderId, nonce })).resolves.toEqual({ status: "complete" });
    // The two cancels take no body, and no key (slice 2f).
    await expect(client.cancelBankIdLogin({ orderId })).resolves.toBeUndefined();
    await expect(client.cancelBankIdVerification({ orderId })).resolves.toBeUndefined();
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      ["https://nortfox.example/v1/auth/bankid", { method: "POST", headers: json, body: `{"authorizationRequestId":"${requestId}","kind":"other-device"}` }],
      [`https://nortfox.example/v1/auth/bankid/${orderId}/collect`, { method: "POST", headers: json, body: "{}" }],
      [`https://nortfox.example/v1/auth/bankid/${orderId}/confirm`, { method: "POST", headers: json, body: '{"password":"mitt-lösenord-här"}' }],
      [
        "https://nortfox.example/v1/me/verifications/bankid",
        {
          method: "POST",
          headers: { ...json, "idempotency-key": "bankid-1" },
          body: '{"operation":"deleteMe","change":{"confirmation":true},"kind":"this-device","returnPath":"/me?flik=bankid"}',
        },
      ],
      [
        `https://nortfox.example/v1/me/verifications/bankid/${orderId}/collect`,
        { method: "POST", headers: json, body: `{"nonce":"${nonce}"}` },
      ],
      [`https://nortfox.example/v1/auth/bankid/${orderId}/cancel`, { method: "POST", headers: { accept: "application/json" } }],
      [`https://nortfox.example/v1/me/verifications/bankid/${orderId}/cancel`, { method: "POST", headers: { accept: "application/json" } }],
    ]);
  });

  it("sends each operation of OIDC as its operation takes it: the sign-in's as a GET that does not follow its 303, the link's with a key", async () => {
    const provider = "google";
    const state = `nff_${"F".repeat(43)}`;
    const requestId = `nfw_${"Q".repeat(43)}`;
    const authorize = "https://idp.example.com/authorize?client_id=made-up";
    const back = "https://nortfox.example/";
    const answers: Response[] = [
      new Response(JSON.stringify({ location: authorize }), { status: 303, headers: { location: authorize, "content-type": "application/json" } }),
      new Response(JSON.stringify({ location: back }), { status: 303, headers: { location: back, "content-type": "application/json" } }),
      Response.json({ location: authorize }, { status: 201 }),
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.startOidcLogin({ provider, authorizationRequestId: requestId })).resolves.toEqual({ location: authorize });
    await expect(client.completeOidcLogin({ provider, code: "made-up-code", state, iss: "https://idp.example.com" })).resolves.toEqual({ location: back });
    await expect(client.startOidcLink({ provider }, { idempotencyKey: "oidc-1" })).resolves.toEqual({ location: authorize });
    await expect(client.linkOidc({ provider, code: "made-up-code", state, verification: { password: "mitt-lösenord-här" } }, { idempotencyKey: "oidc-2" })).resolves.toBeUndefined();
    await expect(client.unlinkOidc({ provider, verification: { password: "mitt-lösenord-här" } }, { idempotencyKey: "oidc-3" })).resolves.toBeUndefined();
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      [`https://nortfox.example/v1/auth/oidc/google/start?authorizationRequestId=${requestId}`, { method: "GET", headers: { accept: "application/json" }, redirect: "manual" }],
      [
        `https://nortfox.example/v1/auth/oidc/google/callback?code=made-up-code&state=${state}&iss=https%3A%2F%2Fidp.example.com`,
        { method: "GET", headers: { accept: "application/json" }, redirect: "manual" },
      ],
      ["https://nortfox.example/v1/me/oidc/google/start", { method: "POST", headers: { accept: "application/json", "idempotency-key": "oidc-1" } }],
      [
        "https://nortfox.example/v1/me/oidc/google",
        { method: "POST", headers: { ...json, "idempotency-key": "oidc-2" }, body: `{"code":"made-up-code","state":"${state}","verification":{"password":"mitt-lösenord-här"}}` },
      ],
      ["https://nortfox.example/v1/me/oidc/google", { method: "DELETE", headers: { ...json, "idempotency-key": "oidc-3" }, body: '{"verification":{"password":"mitt-lösenord-här"}}' }],
    ]);
  });

  it("reads Kontoaktivitet, and sends a deletion of the identity with its confirmation, as their operations take them", async () => {
    const activity = {
      events: [{ kind: "company-left", at: "2090-03-15T10:00:00.000Z", details: { companyId: "0b7c9d2e-4f61-4a8b-9c3d-2e1f0a9b8c7d", name: "Testbolaget Alfa AB" } }],
    };
    const answers: Response[] = [Response.json(activity), Response.json(activity), new Response(null, { status: 204 })];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.listMyActivity()).resolves.toEqual(activity);
    // The list that the page Kontoaktivitet asks for.
    await expect(client.listMyActivity({ list: "short" })).resolves.toEqual(activity);
    await expect(client.deleteMe({ confirmation: true, verification: { password: "mitt-lösenord-här" } }, { idempotencyKey: "delete-1" })).resolves.toBeUndefined();
    expect(calls).toEqual([
      ["https://nortfox.example/v1/me/activity", { method: "GET", headers: { accept: "application/json" } }],
      ["https://nortfox.example/v1/me/activity?list=short", { method: "GET", headers: { accept: "application/json" } }],
      [
        "https://nortfox.example/v1/me",
        {
          method: "DELETE",
          headers: { accept: "application/json", "content-type": "application/json", "idempotency-key": "delete-1" },
          body: '{"confirmation":true,"verification":{"password":"mitt-lösenord-här"}}',
        },
      ],
    ]);
  });

  it("reads, saves and resets the appearance, reads its catalogue and the sign-in methods, as their operations take them", async () => {
    const values = {
      style: "nova",
      base: "neutral",
      accent: "blue",
      chart: "blue",
      mode: "dark",
      radius: "default",
      menu: "default",
      menuAccent: "subtle",
      body: "inter",
      heading: "inherit",
      density: "compact",
      rowTint: "action",
      numberFormat: "comma-point",
      singleKeyShortcuts: false,
    } as const;
    const methods = { bankId: false, oidcProviders: [{ id: "google", name: "Google", kind: "google" }] };
    const answers: Response[] = [
      Response.json({ source: "company", values }),
      Response.json({ source: "own", values }),
      new Response(null, { status: 204 }),
      Response.json({ style: [], locks: [] }),
      Response.json(methods),
    ];
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answers.shift() ?? Response.json({}));
      },
    });
    await expect(client.getMyAppearance()).resolves.toEqual({ source: "company", values });
    await expect(client.updateMyAppearance(values, { idempotencyKey: "look-1" })).resolves.toEqual({ source: "own", values });
    await expect(client.resetMyAppearance({ idempotencyKey: "look-2" })).resolves.toBeUndefined();
    await expect(client.getAppearanceCatalogue()).resolves.toEqual({ style: [], locks: [] });
    await expect(client.getLoginMethods()).resolves.toEqual(methods);
    expect(calls).toEqual([
      ["https://nortfox.example/v1/me/appearance", { method: "GET", headers: { accept: "application/json" } }],
      [
        "https://nortfox.example/v1/me/appearance",
        { method: "PUT", headers: { accept: "application/json", "content-type": "application/json", "idempotency-key": "look-1" }, body: JSON.stringify(values) },
      ],
      ["https://nortfox.example/v1/me/appearance", { method: "DELETE", headers: { accept: "application/json", "idempotency-key": "look-2" } }],
      ["https://nortfox.example/v1/appearance/catalogue", { method: "GET", headers: { accept: "application/json" } }],
      ["https://nortfox.example/v1/auth/methods", { method: "GET", headers: { accept: "application/json" } }],
    ]);
  });

  it("reads the addresses of the operator's privacy notice and terms, and an empty answer where none is set", async () => {
    const links = { privacyNotice: "https://operator.example/integritet", terms: "https://operator.example/villkor" };
    for (const answer of [links, {}]) {
      const server = answering(200, answer);
      const client = createClient({ baseUrl: "https://nortfox.example", fetch: server.fetch });
      await expect(client.getOperatorLinks()).resolves.toEqual(answer);
      expect(server.calls).toEqual([["https://nortfox.example/v1/operator-links", { method: "GET", headers: { accept: "application/json" } }]]);
    }
  });

  it("sends an API token as a bearer token with every call, when the options give one", async () => {
    const calls: [string, RequestInit][] = [];
    const client = createClient({
      baseUrl: "https://nortfox.example",
      token: "the-api-token",
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(Response.json({ items: [], total: 0 }));
      },
    });
    await client.listApiTokens();
    await client.getHealth();
    expect(calls.map(([, init]) => init.headers)).toEqual([
      { accept: "application/json", authorization: "Bearer the-api-token" },
      { accept: "application/json", authorization: "Bearer the-api-token" },
    ]);
  });

  it("uses the global fetch when none is given", async () => {
    const server = answering(200, { status: "ok", version: "2.0.0" });
    vi.stubGlobal("fetch", server.fetch);
    const client = createClient({ baseUrl: "http://localhost:4100" });

    await expect(client.getHealth()).resolves.toEqual({ status: "ok", version: "2.0.0" });
    expect(server.calls[0]?.[0]).toBe("http://localhost:4100/v1/health");
  });
});

describe("a call of each shape", () => {
  /** A fetch that answers each call with `answer`, and records what it was asked. */
  function recording(answer: () => Response): { fetch: FetchFunction; calls: [string, RequestInit][] } {
    const calls: [string, RequestInit][] = [];
    return {
      calls,
      fetch: (input, init) => {
        calls.push([input, init]);
        return Promise.resolve(answer());
      },
    };
  }

  it.each(["POST", "PUT", "PATCH", "DELETE"] as const)("sends %s", async (method) => {
    const server = recording(() => Response.json({ done: true }));
    const send = createSend({ baseUrl: "https://books.example.com", fetch: server.fetch });
    await expect(send({ method, path: "/v1/things" }, undefined, undefined)).resolves.toEqual({ done: true });
    expect(server.calls).toEqual([["https://books.example.com/v1/things", { method, headers: { accept: "application/json" } }]]);
  });

  it("puts the path parameters in the path, encoded, the query in the URL, the rest of the input in a JSON body, and the key in its header", async () => {
    const server = recording(() => Response.json({ id: "x" }, { status: 201 }));
    const send = createSend({ baseUrl: "https://books.example.com", fetch: server.fetch });
    const call: OperationCall = { method: "PATCH", path: "/v1/things/{thingId}/parts/{partId}", params: ["thingId", "partId"], query: ["view", "limit", "from"], body: true, key: true };
    const input = { thingId: "a/b c", partId: "ö", view: "long", limit: 5, from: undefined, name: "Kassa", note: undefined };
    await expect(send(call, input, { idempotencyKey: "k-1" })).resolves.toEqual({ id: "x" });
    expect(server.calls).toEqual([
      [
        "https://books.example.com/v1/things/a%2Fb%20c/parts/%C3%B6?view=long&limit=5",
        { method: "PATCH", headers: { accept: "application/json", "content-type": "application/json", "idempotency-key": "k-1" }, body: '{"name":"Kassa"}' },
      ],
    ]);
  });

  it("sends an empty body for a write whose input holds only its parameters, and no key when the call takes none", async () => {
    const server = recording(() => Response.json({}));
    const send = createSend({ baseUrl: "", fetch: server.fetch });
    await send({ method: "POST", path: "/v1/sign-ins", body: true }, {}, { idempotencyKey: "ignored" });
    expect(server.calls[0]?.[1]).toEqual({ method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: "{}" });
  });

  it("leaves out the query when none of its fields is given, and sends no body for a call that takes none", async () => {
    const server = recording(() => Response.json({}));
    const send = createSend({ baseUrl: "", fetch: server.fetch });
    await send({ method: "GET", path: "/v1/things", query: ["view"] }, { view: undefined }, undefined);
    expect(server.calls[0]).toEqual(["/v1/things", { method: "GET", headers: { accept: "application/json" } }]);
  });

  it("gives nothing for an answer without a body, 202 or 204, and reads no body", async () => {
    for (const status of [202, 204]) {
      const server = recording(() => new Response(null, { status }));
      const send = createSend({ baseUrl: "", fetch: server.fetch });
      await expect(send({ method: "POST", path: "/v1/letters", answer: "none" }, undefined, undefined)).resolves.toBeUndefined();
    }
  });

  it("asks fetch not to follow a 303, and gives its location", async () => {
    const server = recording(() => new Response(JSON.stringify({ location: "https://idp.example.com/authorize" }), { status: 303, headers: { location: "https://idp.example.com/authorize", "content-type": "application/json" } }));
    const send = createSend({ baseUrl: "", fetch: server.fetch });
    await expect(send({ method: "GET", path: "/v1/starts", answer: "redirect" }, undefined, undefined)).resolves.toEqual({ location: "https://idp.example.com/authorize" });
    expect(server.calls[0]?.[1]).toEqual({ method: "GET", headers: { accept: "application/json" }, redirect: "manual" });
  });

  it("throws an ApiError for a redirect that answers anything but 303, with its problem details when it has them", async () => {
    const problem = { type: "about:blank", title: "Bad Request", status: 400, detail: "x", code: "invalid-request" };
    const answers = [
      () => Response.json({ location: "x" }),
      () => new Response(JSON.stringify(problem), { status: 400, headers: { "content-type": "application/problem+json" } }),
    ];
    for (const answer of answers) {
      const send = createSend({ baseUrl: "", fetch: recording(answer).fetch });
      await expect(send({ method: "GET", path: "/v1/starts", answer: "redirect" }, undefined, undefined)).rejects.toBeInstanceOf(ApiError);
    }
    const send = createSend({ baseUrl: "", fetch: recording(answers[0] ?? (() => Response.json({}))).fetch });
    await expect(send({ method: "GET", path: "/v1/starts", answer: "redirect" }, undefined, undefined)).rejects.toMatchObject({ status: 200, message: "GET /v1/starts answered 200." });
  });
});
