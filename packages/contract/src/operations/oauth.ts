// SPDX-License-Identifier: AGPL-3.0-only

// The person's step of the MCP login (issue 12, OAuth for MCP clients 3).
// An MCP client sends its person's browser to the authorization endpoint,
// /v1/oauth/authorize, which keeps the request for 10 minutes, binds it to a
// login cookie of that browser, and sends the browser to the web app's page
// /oauth/authorize?request=<id>. There the person signs in with a login
// method of the slice and the same second step as any sign-in, and then
// reads the request, approves it in one of their companies with some or all
// of the scopes asked, or denies it. Each of the three works only in the
// browser that started the request, which holds its login cookie, and a
// request is approved or denied once. Each answer of the two that end the
// request is the redirect back to the client, which names the issuer (RFC
// 9207): with the code and the state for an approval, and with
// access_denied and the state for a denial. They serve the browser's
// session, so their MCP tools refuse every call: an MCP client can never
// approve its own consent.

import { z } from "zod";
import { secret } from "../fields.ts";
import { defineOperation } from "../operation.ts";
import { SCOPES } from "../scopes.ts";
import { token } from "./auth.ts";
import { CompanySummary } from "./companies.ts";
import { ScopeKey } from "./tokens.ts";

/** An authorization request as the person's step shows it. */
export const AuthorizationRequest = z
  .strictObject({
    clientName: z.string().meta({ description: "The MCP client's name, as it registered itself." }),
    redirectHost: z.string().meta({ description: "The host of the redirect URI that the browser goes back to, without its port: where the code goes." }),
    scopes: z.array(ScopeKey).meta({ description: "The scopes the client asks for, each once, in the order of the list of scopes: every scope when it named none." }),
    companies: z.array(CompanySummary).meta({ description: "The companies where the person is an active member, by name: the approval takes one of them." }),
  })
  .meta({
    id: "AuthorizationRequest",
    description: "An MCP client's authorization request, as the person's step shows it: the client, where the browser goes back to, the scopes asked, and the companies to choose from.",
  });

export type AuthorizationRequest = z.infer<typeof AuthorizationRequest>;

/** Where the browser goes back to the client: a redirect that ends the request. */
export const AuthorizationRedirect = z
  .strictObject({
    redirectTo: secret(
      z.string().meta({
        description:
          "The client's redirect URI with the answer's parameters after its own query: code, state when the request gave one, and iss, the issuer; or error=access_denied, state and iss. " +
          "Send the browser there. It is shown once: the code works once, for 10 minutes, and the state is the client's own value, which binds the answer to its request.",
      }),
    ),
  })
  .meta({ id: "AuthorizationRedirect", description: "Where the browser goes back to the MCP client, with the answer to its authorization request." });

export type AuthorizationRedirect = z.infer<typeof AuthorizationRedirect>;

/** The request's id, as a path names it. */
const RequestPath = z.strictObject({
  requestId: token("q", "The authorization request's id, nfq_ and 43 characters, from the query of the web app's page /oauth/authorize."),
});

/** The step's one refusal of a request that does not work. */
const REQUEST_INVALID =
  "A request that is unknown, approved or denied already, past its 10 minutes, or started in another browser, whose login cookie this request does not carry, gets one answer, 422 authorization-request-invalid.";

export const getAuthorizationRequest = defineOperation({
  id: "getAuthorizationRequest",
  method: "get",
  path: "/v1/oauth/requests/{requestId}",
  tags: ["oauth"],
  summary: "Read an authorization request",
  description:
    "Gives an MCP client's authorization request, in the browser that started it: the client's name, the host of its redirect URI, the scopes it asks for, " +
    `and the companies where the signed-in person is an active member. ${REQUEST_INVALID}`,
  params: RequestPath,
  output: AuthorizationRequest,
  permission: "signed-in",
  session: "flow",
  company: "none",
  tool: "Reads an MCP client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: false,
});

export const approveAuthorizationRequest = defineOperation({
  id: "approveAuthorizationRequest",
  method: "post",
  path: "/v1/oauth/requests/{requestId}/approve",
  tags: ["oauth"],
  summary: "Approve an authorization request",
  description:
    "Approves an MCP client's authorization request, in the browser that started it, once: the signed-in person gives the client a consent in the company that companyId names, " +
    "where the person must be an active member, with the scopes given, which must be among those asked. The person's live consent for the same client and company is revoked, " +
    "so its tokens are refused from the next request. The company's behandlingshistorik gets the consent and the sign-in, with the client's name as the application. " +
    "The answer is the redirect back to the client with the code, which works once for 10 minutes, and is shown once. " +
    "Any other company, also one that does not exist, gets 422 company-not-available, and a scope that the request does not ask for 422 scope-not-requested. " +
    "A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes. " +
    REQUEST_INVALID,
  params: RequestPath,
  body: z.strictObject({
    companyId: z.uuid().meta({ description: "The id of the company the client works in: one where the person is an active member." }),
    scopes: z
      .array(ScopeKey)
      .min(1)
      .max(SCOPES.length)
      .meta({ description: "The scopes the person approves, one or more of those the request asks for. Each is kept once, in the order of the list of scopes." }),
  }),
  output: AuthorizationRedirect,
  permission: "signed-in",
  session: "flow",
  company: { input: "companyId" },
  tool: "Approves an MCP client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client can never approve its own consent.",
  writes: true,
});

export const denyAuthorizationRequest = defineOperation({
  id: "denyAuthorizationRequest",
  method: "post",
  path: "/v1/oauth/requests/{requestId}/deny",
  tags: ["oauth"],
  summary: "Deny an authorization request",
  description:
    "Denies an MCP client's authorization request, in the browser that started it, once. The answer is the redirect back to the client with error=access_denied, " +
    `which is shown once, since it holds the client's state. ${REQUEST_INVALID}`,
  params: RequestPath,
  output: AuthorizationRedirect,
  permission: "signed-in",
  session: "flow",
  company: "none",
  tool: "Denies an MCP client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});
