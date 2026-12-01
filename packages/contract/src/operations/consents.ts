// SPDX-License-Identifier: AGPL-3.0-only

// The consents of the MCP login (issue 12, OAuth for MCP clients 3 and 7). A
// consent is what a person approved for one MCP client in one company: the
// scopes, who approved them and when. The client's tokens act as that
// person, an integration, in that company, within those scopes. A member
// sees and revokes the consents they gave; a system administrator sees and
// revokes every consent of the company. A revoked consent stops every token
// it gave from the next request on.

import { z } from "zod";
import { NoBody, defineListOperation, defineOperation } from "../operation.ts";
import { ScopeKey } from "./tokens.ts";

/** An MCP client, as a consent names it. */
export const OAuthClient = z
  .strictObject({
    clientId: z.string().meta({ description: "The client's id, nfk_ and 22 characters, which it registered itself with. It is public." }),
    clientName: z.string().meta({ description: "The client's name, as it registered itself." }),
  })
  .meta({ id: "OAuthClient", description: "An MCP client: a program that logs in to /mcp through NortFox's OAuth 2.1 server." });

export type OAuthClient = z.infer<typeof OAuthClient>;

/** A consent as the lists give it. */
export const Consent = z
  .strictObject({
    id: z.uuid().meta({ description: "The consent's id, which revokeConsent takes." }),
    client: OAuthClient,
    scopes: z.array(ScopeKey).meta({ description: "The scopes approved, each once, in the order of the list of scopes." }),
    userId: z.uuid().meta({ description: "The person who approved them, whom the client's tokens act as." }),
    approvedAt: z.iso.datetime().meta({ description: "When the person approved them." }),
  })
  .meta({ id: "Consent", description: "A consent: the scopes a person approved for one MCP client in one company, who approved them and when." });

export type Consent = z.infer<typeof Consent>;

export const listConsents = defineListOperation({
  id: "listConsents",
  method: "get",
  path: "/v1/consents",
  tags: ["tokens"],
  summary: "List the consents",
  description:
    "Lists the live consents of the company, in the order they were given: the actor's own, or every one of the company for a system administrator. A revoked consent is not listed.",
  item: Consent,
  permission: "consents:own",
  scope: "tokens",
  tool: "Lists the live consents of MCP clients in the company you work in: your own, or every one for a system administrator.",
});

export const revokeConsent = defineOperation({
  id: "revokeConsent",
  method: "delete",
  path: "/v1/consents/{consentId}",
  tags: ["tokens"],
  summary: "Revoke a consent",
  description:
    "Revokes a live consent of the company: the actor's own, or any of the company's for a system administrator. Every token it gave is refused from the next request on. " +
    "Any other id, also one of a revoked consent or of another's for a member, gets 422 consent-not-found.",
  params: z.strictObject({ consentId: z.uuid().meta({ description: "The consent's id." }) }),
  output: NoBody,
  status: 204,
  permission: "consents:own",
  scope: "tokens",
  tool: "Revokes a consent of an MCP client in the company you work in: your own, or any for a system administrator.",
  writes: true,
});
