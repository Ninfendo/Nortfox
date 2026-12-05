// SPDX-License-Identifier: AGPL-3.0-only

// The consents (issue 12, OAuth for MCP clients 3 and 7; slice 2e, Clients).
// A consent is what a person approved for one client in one company: the
// scopes, who approved them and when. An MCP client's consent, kind mcp,
// and a compatible client's for a person, kind user, act as that person,
// an integration, in that company, within those scopes. A compatible
// client's for a service account, kind serviceAccount, acts as the client
// itself. A member sees and revokes the consents they gave; a system
// administrator sees and revokes every consent of the company. A revoked
// consent stops every token it gave from the next request on. A consent of
// a deleted client is listed no more.

import { z } from "zod";
import { NoBody, defineListOperation, defineOperation } from "../operation.ts";
import { CONSENT_SCOPES } from "../scopes.ts";

/** The kinds of consent: an MCP client's, and a compatible client's for a person or for a service account. */
export const CONSENT_KINDS = ["mcp", "user", "serviceAccount"] as const;

/** The client of a consent: its public id and its name, and nothing else of it. */
export const ConsentClient = z
  .strictObject({
    clientId: z.string().meta({
      description: "The client's id. It is public: an MCP client's, nfk_ and 22 characters, which it registered itself with, or a compatible client's, nfg_ and 8 letters and digits.",
    }),
    clientName: z.string().meta({ description: "The client's name: an MCP client's as it registered itself, a compatible client's as its system administrator gave it." }),
  })
  .meta({
    id: "ConsentClient",
    description:
      "The client of a consent: an MCP client, a program that logs in to /mcp through NortFox's OAuth 2.1 server, or a client of the compatible API, which any company may have registered.",
  });

export type ConsentClient = z.infer<typeof ConsentClient>;

/** A scope that a consent holds, by its name. */
export const ConsentScopeKey = z.enum(CONSENT_SCOPES).meta({
  id: "ConsentScope",
  description: "A scope that a consent holds: one of an MCP client's scopes, or of a compatible client's. A name is case-sensitive.",
});

/** A consent as the lists give it. */
export const Consent = z
  .strictObject({
    id: z.uuid().meta({ description: "The consent's id, which revokeConsent takes." }),
    kind: z.enum(CONSENT_KINDS).meta({
      description:
        "mcp for an MCP client's consent; user for a compatible client's that acts as the person who gave it; serviceAccount for a compatible client's service account in the company, which acts as the client itself.",
    }),
    client: ConsentClient,
    scopes: z.array(ConsentScopeKey).meta({
      description: "The scopes approved, each once: an MCP client's in the order of the list of scopes, a compatible client's in the order the client asked for them.",
    }),
    userId: z.uuid().meta({ description: "The person who approved them: the one the client's tokens act as, for the kinds mcp and user, or the one who activated the service account." }),
    approvedAt: z.iso.datetime().meta({ description: "When the person approved them." }),
  })
  .meta({ id: "Consent", description: "A consent: the scopes a person approved for one client in one company, who approved them and when, and its kind." });

export type Consent = z.infer<typeof Consent>;

export const listConsents = defineListOperation({
  id: "listConsents",
  method: "get",
  path: "/v1/consents",
  tags: ["tokens"],
  summary: "List the consents",
  description:
    "Lists the live consents of the company, of MCP clients and of compatible clients, service accounts included, in the order they were given: the actor's own, or every one of the company for a system administrator. " +
    "A revoked consent, and one of a deleted client, is not listed.",
  item: Consent,
  permission: "consents:own",
  scope: "tokens",
  tool: "Lists the live consents of MCP clients and compatible clients in the company you work in: your own, or every one for a system administrator.",
});

export const revokeConsent = defineOperation({
  id: "revokeConsent",
  method: "delete",
  path: "/v1/consents/{consentId}",
  tags: ["tokens"],
  summary: "Revoke a consent",
  description:
    "Revokes a live consent of the company: the actor's own, or any of the company's for a system administrator. Every token it gave is refused from the next request on. " +
    "Any other id, also one of a revoked consent, of a deleted client's or of another's for a member, gets 422 consent-not-found.",
  params: z.strictObject({ consentId: z.uuid().meta({ description: "The consent's id." }) }),
  output: NoBody,
  status: 204,
  permission: "consents:own",
  scope: "tokens",
  tool: "Revokes a consent of an MCP client or a compatible client in the company you work in: your own, or any for a system administrator.",
  writes: true,
});
