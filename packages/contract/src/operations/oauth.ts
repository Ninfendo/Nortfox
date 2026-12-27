// SPDX-License-Identifier: AGPL-3.0-only

// The person's step of an authorization request (issue 12, OAuth for MCP
// clients 3; slice 2e, part 4a, for the clients of the compatible API). A
// client sends its person's browser to its authorization endpoint,
// /v1/oauth/authorize for an MCP client and /oauth-v1/auth for a compatible
// one, which keeps the request for 10 minutes, binds it to a login cookie of
// that browser, and sends the browser to the web app's page
// /oauth/authorize?request=<id>. There the person signs in with a login
// method of the slice and the same second step as any sign-in, and then
// reads the request, approves it in one of their companies, or denies it: an
// MCP client's with some or all of the scopes asked, and a compatible
// client's with the scopes as asked. A compatible client may ask for its
// service account in the company instead of the person's own login: then only
// a system administrator of that company may approve. Each of the three works
// only in the browser that started the request, which holds its login cookie,
// and a request is approved or denied once. Each answer of the two that end the
// request is the redirect back to the client: with the code and the state
// for an approval, and with access_denied and the state for a denial. An MCP
// client's names the issuer too (RFC 9207), and a compatible client's names
// nothing that the established API does not. They serve the browser's
// session, so their MCP tools refuse every call: an MCP client can never
// approve its own consent, or another client's.

import { z } from "zod";
import { secret } from "../fields.ts";
import { defineOperation } from "../operation.ts";
import { CONSENT_SCOPES } from "../scopes.ts";
import { authorizationRequestId } from "./auth.ts";
import { CompanySummary } from "./companies.ts";
import { ConsentScopeKey } from "./consents.ts";

/** An authorization request as the person's step shows it. */
export const AuthorizationRequest = z
  .strictObject({
    kind: z.enum(["mcp", "compatible"]).meta({ description: "mcp for an MCP client's request, and compatible for one of a client of the compatible API." }),
    clientName: z.string().meta({ description: "The client's name: an MCP client's as it registered itself, and a compatible client's as its company registered it." }),
    redirectHost: z.string().meta({ description: "The host of the redirect URI that the browser goes back to, without its port: where the code goes." }),
    scopes: z.array(ConsentScopeKey).meta({
      description:
        "The scopes the client asks for, each once: an MCP client's in the order of the list of scopes, every scope when it named none; a compatible client's in the order it asked for them.",
    }),
    serviceAccount: z.boolean().meta({
      description: "Whether a compatible client asks for its service account in the company, which acts as the client itself, and not for a consent that acts as the person. False for an MCP client.",
    }),
    companies: z.array(CompanySummary).meta({ description: "The companies where the person is an active member, by name: the approval takes one of them." }),
  })
  .meta({
    id: "AuthorizationRequest",
    description: "A client's authorization request, as the person's step shows it: the client, where the browser goes back to, the scopes asked, and the companies to choose from.",
  });

export type AuthorizationRequest = z.infer<typeof AuthorizationRequest>;

/** Where the browser goes back to the client: a redirect that ends the request. */
export const AuthorizationRedirect = z
  .strictObject({
    redirectTo: secret(
      z.string().meta({
        description:
          "The client's redirect URI with the answer's parameters after its own query: code, and state when the request gave one; or error=access_denied and state. " +
          "An MCP client's names iss, the issuer, too, and a compatible client's gives error_description when NortFox refused what the person approved. " +
          "Send the browser there. It is shown once: the code works once, for 10 minutes, and the state is the client's own value, which binds the answer to its request.",
      }),
    ),
  })
  .meta({ id: "AuthorizationRedirect", description: "Where the browser goes back to the client, with the answer to its authorization request." });

export type AuthorizationRedirect = z.infer<typeof AuthorizationRedirect>;

/** The request's id, as a path names it. */
const RequestPath = z.strictObject({
  requestId: authorizationRequestId(
    "The authorization request's id, from the query of the web app's page /oauth/authorize: nfq_ and 43 characters for an MCP client's request, and nfw_ and 43 for a compatible client's.",
  ),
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
    "Gives the authorization request of an MCP client or a compatible client, in the browser that started it: the client's name, the host of its redirect URI, the scopes it asks for, " +
    `and the companies where the signed-in person is an active member. ${REQUEST_INVALID}`,
  params: RequestPath,
  output: AuthorizationRequest,
  permission: "signed-in",
  session: "flow",
  company: "none",
  tool: "Reads a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: false,
});

export const approveAuthorizationRequest = defineOperation({
  id: "approveAuthorizationRequest",
  method: "post",
  path: "/v1/oauth/requests/{requestId}/approve",
  tags: ["oauth"],
  summary: "Approve an authorization request",
  description:
    "Approves a client's authorization request, in the browser that started it, once: the signed-in person gives the client a consent in the company that companyId names, " +
    "where the person must be an active member. An MCP client's gets the scopes given, which must be among those asked, or 422 scope-not-requested; " +
    "a compatible client's gets the scopes as asked, so every one of them must be given, and no other, or 422 scopes-as-asked. " +
    "The person's live consent for the same client and company is revoked: an MCP client's tokens are then refused from the next request. " +
    "A compatible client's request for its service account (serviceAccount in getAuthorizationRequest) gives the account's consent in place of the person's, and makes the account the first time. " +
    "Only a system administrator of the company, who holds clients:admin, may approve one: for anyone else the redirect holds error=access_denied and error_description=Missing system administrator, " +
    "nothing is made, and the request is used. " +
    "The company's behandlingshistorik gets the consent and the sign-in, with the client's name as the application. " +
    "The answer is the redirect back to the client with the code, which works once for 10 minutes, and is shown once. " +
    "A compatible client that asks, for the person's own login, for a scope whose operations the person may call none of in the company gets no consent and no code: " +
    "the redirect holds error=access_denied and error_description=Not licensed for requested scope, and the request is used. " +
    "Any other company, also one that does not exist, gets 422 company-not-available. " +
    "A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes. " +
    REQUEST_INVALID,
  params: RequestPath,
  body: z.strictObject({
    companyId: z.uuid().meta({ description: "The id of the company the client works in: one where the person is an active member." }),
    scopes: z
      .array(ConsentScopeKey)
      .min(1)
      .max(CONSENT_SCOPES.length)
      .meta({
        description:
          "The scopes the person approves. For an MCP client: one or more of those the request asks for, each kept once, in the order of the list of scopes. " +
          "For a compatible client: exactly those it asks for, each once, in any order; the consent keeps the order it asked in.",
      }),
  }),
  output: AuthorizationRedirect,
  permission: "signed-in",
  session: "flow",
  company: { input: "companyId" },
  tool: "Approves a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client can never approve its own consent.",
  writes: true,
});

export const denyAuthorizationRequest = defineOperation({
  id: "denyAuthorizationRequest",
  method: "post",
  path: "/v1/oauth/requests/{requestId}/deny",
  tags: ["oauth"],
  summary: "Deny an authorization request",
  description:
    "Denies the authorization request of an MCP client or a compatible client, in the browser that started it, once. The answer is the redirect back to the client with error=access_denied, " +
    `which is shown once, since it holds the client's state. ${REQUEST_INVALID}`,
  params: RequestPath,
  output: AuthorizationRedirect,
  permission: "signed-in",
  session: "flow",
  company: "none",
  tool: "Denies a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});
