// SPDX-License-Identifier: AGPL-3.0-only

// The suite's own pace (pace.ts), in Node. The server lets an address make
// 20 of the requests that run before sign-in at once, and one more each
// second (choice 23), and answers the next 429. The specs of the consent
// page, the invitation pages and the reset pages make many of them, so
// their helpers wait for room. Here a made-up server with the same limit
// answers the helpers, on a clock that the test moves: helpers that run as
// fast as they can never meet a 429, and each counts every request that it
// makes. The people, the addresses and the tokens are made up.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openProgramRequest } from "./compatible.ts";
import { joinWithNewIdentity, ownerClient } from "./invite.ts";
import { startAuthorization } from "./mcp.ts";
import { AT_ONCE, counted, roomFor } from "./pace.ts";
import type { Someone, World } from "./people.ts";

const ORIGIN = "https://nortfox.example.org";
/** The server's limit for each address (apps/server/src/api/rate-limit.ts). */
const LIMIT = { capacity: 20, refillPerSecond: 1 };

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, ...init });

/** A made-up server behind `fetch`: it answers the helpers, and takes a request of each path but /mcp from one bucket, as the server does before sign-in. */
function server(answers: Readonly<Record<string, (url: URL, headers: Headers) => Response>>) {
  const seen = { limited: 0, refused: 0 };
  let bucket = { requests: LIMIT.capacity, at: Date.now() };
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const { pathname } = url;
    if (pathname !== "/mcp") {
      const held = Math.min(LIMIT.capacity, bucket.requests + ((Date.now() - bucket.at) / 1000) * LIMIT.refillPerSecond);
      seen.limited += 1;
      if (held < 1) {
        seen.refused += 1;
        bucket = { requests: held, at: Date.now() };
        return Promise.resolve(json({ type: "about:blank", title: "Made-up title.", status: 429, code: "too-many-requests" }, { status: 429, headers: { "content-type": "application/problem+json", "retry-after": "1" } }));
      }
      bucket = { requests: held - 1, at: Date.now() };
    }
    const answer = answers[pathname];
    return Promise.resolve(answer === undefined ? new Response(null, { status: 404 }) : answer(url, new Headers(init?.headers)));
  });
  return seen;
}

/** Runs the work to its end, while the clock moves on in small steps. */
async function run<T>(work: Promise<T>): Promise<T> {
  const state = { done: false };
  const ended = work.finally(() => {
    state.done = true;
  });
  ended.catch(() => undefined);
  for (let turn = 0; !state.done && turn < 10_000; turn += 1) {
    await vi.advanceTimersByTimeAsync(10);
  }
  return ended;
}

let folder = "";
/** When the next test starts: an hour after the one before it, so the pace's own bucket is full again. */
let starts = Date.parse("2026-12-24T10:00:00Z");

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "nortfox-pace-"));
  vi.stubEnv("NORTFOX_COMPOSE_ORIGIN", ORIGIN);
  vi.stubEnv("NORTFOX_E2E_PERSON", join(folder, "person.json"));
  starts += 3_600_000;
  vi.useFakeTimers({ now: starts });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

const accepted = () => json({ user: { id: "5d7f9b1c-3e5a-4c7e-9f1b-2d4f6a8c0e2b" }, totpEnrolment: { otpauthUri: "otpauth://totp/NortFox:siv.holm%40example.org?secret=JBSWY3DPEHPK3PXP&issuer=NortFox" } });
const join30 = async () => {
  for (let index = 0; index < 30; index += 1) {
    await joinWithNewIdentity(`${ORIGIN}/invitations/nfi_made-up`, "Siv Holm", "siv.holm@example.org", "sivs lösenord i webbsviten");
  }
};

/** Writes the world's file with the owner alone, which is all that ownerClient reads. */
function saveOwner(owner: Partial<Someone>): void {
  const person = { name: "Elin Sten", email: "elin.sten@example.org", password: "elins lösenord i webbsviten", totpSecret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", totpStepUsed: 0 };
  writeFileSync(join(folder, "person.json"), JSON.stringify(person));
  writeFileSync(join(folder, "world.json"), JSON.stringify({ owner: { ...person, ...owner } } satisfies Partial<World>));
}

describe("the suite's pace", () => {
  it("keeps thirty invitations accepted as fast as they can be under the server's limit", async () => {
    const seen = server({ "/v1/invitations/nfi_made-up/accept": accepted });
    await run(join30());
    expect(seen).toEqual({ limited: 30, refused: 0 });
  });

  it("lets a few requests go at once, and leaves room for the requests of the specs that count none", async () => {
    const start = Date.now();
    await run(roomFor(AT_ONCE));
    expect(Date.now() - start).toBeLessThan(100);
    expect(AT_ONCE).toBeLessThanOrEqual(LIMIT.capacity - 6);
    await run(roomFor(3));
    expect(Date.now() - start).toBeGreaterThanOrEqual(3000);
    expect(Date.now() - start).toBeLessThan(3200);
  });

  it("refuses to wait for more room than there ever is", async () => {
    await expect(roomFor(AT_ONCE + 1)).rejects.toThrow("at most");
  });
});

describe("the helpers count each request that the server limits", () => {
  it.each([
    ["with the device cookie: the password", { device: "nfd_made-up" }, 1],
    ["with no device cookie: the password and the TOTP code", {}, 2],
  ])("ownerClient %s", async (_case, owner, requests) => {
    saveOwner(owner);
    const seen = server({
      "/v1/auth/password": () => json("device" in owner ? { outcome: "signed-in" } : { outcome: "totp-required", challenge: "nfc_made-up" }),
      "/v1/auth/totp": () => json({ outcome: "signed-in" }),
    });
    const before = counted();
    await run(ownerClient());
    expect([seen.limited, counted() - before]).toEqual([requests, requests]);
  });

  it("joinWithNewIdentity: the acceptance", async () => {
    const seen = server({ "/v1/invitations/nfi_made-up/accept": accepted });
    const before = counted();
    await run(joinWithNewIdentity(`${ORIGIN}/invitations/nfi_made-up`, "Siv Holm", "siv.holm@example.org", "sivs lösenord i webbsviten"));
    expect([seen.limited, counted() - before]).toEqual([1, 1]);
  });

  it("startAuthorization and finish: the MCP client's metadata documents, its registration, the authorization endpoint and the token", async () => {
    let state = "";
    const seen = server({
      // A call with a token gets a failure of the server's: the made-up server has no MCP behind its login.
      "/mcp": (_url, headers) => new Response(null, headers.has("authorization") ? { status: 500 } : { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"` } }),
      "/.well-known/oauth-protected-resource/mcp": () => json({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] }),
      "/.well-known/oauth-authorization-server": () =>
        json({
          issuer: ORIGIN,
          authorization_endpoint: `${ORIGIN}/oauth/authorize`,
          token_endpoint: `${ORIGIN}/oauth/token`,
          registration_endpoint: `${ORIGIN}/oauth/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
          authorization_response_iss_parameter_supported: true,
        }),
      "/oauth/register": () => json({ client_id: "made-up-client", client_name: "Testklienten", redirect_uris: ["http://127.0.0.1:33419/callback"], token_endpoint_auth_method: "none" }, { status: 201 }),
      "/oauth/authorize": ({ searchParams }) => {
        state = searchParams.get("state") ?? "";
        return new Response(null, { status: 303, headers: { location: "/oauth/authorize?request=nfq_made-up", "set-cookie": "__Host-nortfox-login=nfl_made-up; Path=/; Secure; HttpOnly" } });
      },
      "/oauth/token": () => json({ access_token: "nfa_made-up", token_type: "Bearer", expires_in: 3600, refresh_token: "nfr_made-up" }),
    });
    const before = counted();
    const flow = await run(startAuthorization("Testklienten"));
    expect([seen.limited, counted() - before]).toEqual([4, 4]);
    const back = new URL(`http://127.0.0.1:33419/callback?code=made-up&iss=${encodeURIComponent(ORIGIN)}&state=${state}`);
    // The client's own call then fails; every request that the limit counts came before it.
    await expect(run(flow.finish(back))).rejects.toThrow();
    expect([seen.limited, counted() - before]).toEqual([7, 7]);
  });

  it("openProgramRequest: the compatible API's authorization step", async () => {
    const seen = server({
      "/oauth-v1/auth": () => new Response(null, { status: 303, headers: { location: "/oauth/authorize?request=nfw_made-up", "set-cookie": "__Host-nortfox-login=nfl_made-up; Path=/; Secure; HttpOnly" } }),
    });
    const before = counted();
    expect(await run(openProgramRequest("nfg_madeUp01", "made-up-state"))).toMatchObject({ address: "/oauth/authorize?request=nfw_made-up", requestId: "nfw_made-up" });
    expect([seen.limited, counted() - before]).toEqual([1, 1]);
  });
});
