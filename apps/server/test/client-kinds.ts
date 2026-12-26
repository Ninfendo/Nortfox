// SPDX-License-Identifier: AGPL-3.0-only

// The two kinds of client whose person signs in at the consent page (slice
// 2e, part 4a): an MCP client, which registers itself, and a client of the
// compatible API, which a company registered. A sign-in at either's
// authorization step does the same, so its tests run once for each kind: how
// a client of the kind is registered, how its request is opened in a browser,
// and what tells its request, its code and its sign-ins from the other's.

import type { Client } from "pg";
import { PROGRAM_REDIRECT_URI, addCompatibleClient } from "./clients.ts";
import { openStep } from "./compatible-login.ts";
import { aCompany } from "./memberships.ts";
import { REDIRECT_URI, authorizeOverHttp, registerOverHttp, someVerifier, type OpenedOverHttp } from "./oauth.ts";
import type { SignInApp } from "./sign-in.ts";

/** A kind of client, as the tests of a sign-in at its authorization step use it. */
export interface ClientKind {
  /** The kind, as a test's name says it. */
  readonly named: string;
  /** The application that a sign-in names. */
  readonly application: "mcp-client" | "compatible-client";
  /** The table of the kind's authorization requests. */
  readonly requests: "access.oauth_requests" | "access.compatible_requests";
  /** The column in which a sign-in keeps the row id of the request it serves. */
  readonly column: "oauth_request_id" | "compatible_request_id";
  /** Where the browser goes back to the client. */
  readonly redirectUri: string;
  /** The code that an approval gives the client. */
  readonly code: RegExp;
  /** Registers a client with `name`, and gives its public id. */
  readonly register: (server: SignInApp, app: Client, name?: string) => Promise<string>;
  /** Opens a request of `clientId`, in a browser of its own, that asks for the scope profile, and that an approval of profile alone answers. */
  readonly open: (server: SignInApp, clientId: string) => Promise<OpenedOverHttp>;
}

/** Each kind of client. */
export const CLIENT_KINDS: readonly ClientKind[] = [
  {
    named: "an MCP client",
    application: "mcp-client",
    requests: "access.oauth_requests",
    column: "oauth_request_id",
    redirectUri: REDIRECT_URI,
    code: /^nfa_[A-Za-z0-9_-]{43}$/,
    register: (server, _app, name = "Testklienten") => registerOverHttp(server, { client_name: name }),
    open: (server, clientId) => authorizeOverHttp(server, clientId, someVerifier()),
  },
  {
    named: "a compatible client",
    application: "compatible-client",
    requests: "access.compatible_requests",
    column: "compatible_request_id",
    redirectUri: PROGRAM_REDIRECT_URI,
    code: /^nfe_[0-9a-f]{36}$/,
    register: async (_server, app, name = "Testprogrammet") => {
      const maker = await aCompany(app, "Programbolaget Delta AB");
      const { row } = await addCompatibleClient(app, maker.id, maker.asOwner, { name, scopes: ["companyinformation", "profile"] });
      return row.client_id;
    },
    open: (server, clientId) => openStep(server, clientId, { scope: "profile" }),
  },
];
