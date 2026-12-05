// SPDX-License-Identifier: AGPL-3.0-only

// The clients of the compatible API (slice 2e, Clients; decision 8). A
// system administrator, a member with clients:admin, registers a client in
// the company: a program that logs in to the compatible API with its client
// id and its secret. It has a name, one redirect URI, the scopes it may ask
// for, whether it requires PKCE, and whether it allows service accounts. Any
// company on the install may then activate it.
//
// Registering a client and giving it a new secret need a browser session, as
// making an API token does (decision 3: no operation that a token may call
// answers with a credential), and a session from a BankID login does
// neither (the owner's choice N of 2026-12-01). The answer shows the secret
// once, and the server keeps only its hash. Through the API and MCP, the
// system administrator lists, reads, changes and deletes the company's
// clients. A client of another company, a deleted one and an id that names
// none get the same 422 client-not-found.

import { z } from "zod";
import { secret } from "../fields.ts";
import { NoBody, defineListOperation, defineOperation } from "../operation.ts";
import { CLIENT_SCOPES } from "../scopes.ts";
import { noNul, singleLine, wellFormed } from "../text.ts";

/** A client's id: nfg_ and 8 letters and digits, 12 characters in all, the established length (the owner's choice B of 2026-12-03). It is public. */
export const CLIENT_ID = /^nfg_[A-Za-z0-9]{8}$/;

/** A client's secret: nfx_ and 28 letters and digits, 32 characters in all, the established length (the owner's choice B of 2026-12-03). */
export const CLIENT_SECRET = /^nfx_[A-Za-z0-9]{28}$/;

/**
 * A redirect URI that a client may register, in the form that the database
 * takes (access.oauth_redirect_uris_form): https to a host or an address, or
 * http to a loopback host, with a port, a path and a query, and no user, no
 * fragment, no space and nothing outside visible ASCII.
 */
const REDIRECT_URI =
  /^(?:https:\/\/(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])|http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost))(?::[0-9]{1,5})?(?:[/?][\x21\x24-\x7e]*)?$/;

/** The longest redirect URI. */
const REDIRECT_URI_MAX = 2000;

/** Whether a text is a redirect URI that a client may register: in the database's form, and a URL as WHATWG parses one. */
function isRedirectUri(text: string): boolean {
  return text.length <= REDIRECT_URI_MAX && REDIRECT_URI.test(text) && URL.canParse(text);
}

/** A client's id, as a path takes it. */
const ClientIdParam = z.string().regex(CLIENT_ID).meta({ description: "The client's id, nfg_ and 8 letters and digits." });

/** A scope that a client may register, by its name. */
export const ClientScope = z.enum(CLIENT_SCOPES).meta({
  id: "ClientScope",
  description:
    "A scope that a client of the compatible API may register and ask for: a scope name of the established API. A name for a module that NortFox does not have yet grants nothing. A name is case-sensitive.",
});

/** The facts of a client that its system administrator gives and changes. */
const CLIENT_FIELDS = {
  name: z.string().min(1).max(100).check(noNul(), wellFormed(), singleLine()).meta({ description: "The client's name, on one line, which the people who activate it see." }),
  redirectUri: z
    .string()
    .check(z.refine(isRedirectUri))
    .meta({
      description:
        "The one redirect URI: https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters. The authorization step sends the browser only here.",
    }),
  scopes: z
    .array(ClientScope)
    .min(1)
    .max(CLIENT_SCOPES.length)
    .meta({ description: "The scopes the client may ask for, one or more, each by its exact name. Each is kept once, in the order of the list of client scopes." }),
  pkceRequired: z.boolean().meta({ description: "Whether the client must send a PKCE challenge at the authorization step." }),
  serviceAccountsAllowed: z.boolean().meta({ description: "Whether a company may activate the client as a service account, which acts as the client itself and as no person." }),
};

/** A client as the API gives it: never its secret. */
export const Client = z
  .strictObject({
    clientId: z.string().regex(CLIENT_ID).meta({ description: "The client's id, nfg_ and 8 letters and digits, which NortFox gave it. It is public, and never changes." }),
    name: CLIENT_FIELDS.name,
    redirectUri: CLIENT_FIELDS.redirectUri,
    scopes: z.array(ClientScope).meta({ description: "The scopes the client may ask for, each once, in the order of the list of client scopes." }),
    pkceRequired: CLIENT_FIELDS.pkceRequired,
    serviceAccountsAllowed: CLIENT_FIELDS.serviceAccountsAllowed,
    createdAt: z.iso.datetime().meta({ description: "When the client was registered." }),
  })
  .meta({
    id: "Client",
    description: "A client of the compatible API, registered in the company: a program that logs in with its client id and its secret. No answer but two gives the secret.",
  });

export type Client = z.infer<typeof Client>;

/** A client with its secret, shown once. */
export const NewClient = Client.extend({
  clientSecret: secret(
    z
      .string()
      .regex(CLIENT_SECRET)
      .meta({
        description:
          "The client's secret, nfx_ and 28 letters and digits: the program sends it with its client id in HTTP Basic. It is shown once, in this answer, and the server keeps only its hash.",
      }),
  ),
}).meta({ id: "NewClient", description: "A client with its secret, which only the answers of createClient and rotateClientSecret give." });

export type NewClient = z.infer<typeof NewClient>;

/** The path of one client. */
const ClientPath = z.strictObject({ clientId: ClientIdParam });

/** What a client of another company, a deleted one and an id that names none get. */
const NOT_FOUND = "A client of another company, a deleted client and an id that names none get the same 422 client-not-found.";

/** What a session from a BankID login and a token get from the two acts that answer with a secret. */
const SESSION_ONLY =
  "It needs a browser session, so a token never gets a client's secret: a token is refused it with 403 session-required. A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes.";

export const createClient = defineOperation({
  id: "createClient",
  method: "post",
  path: "/v1/clients",
  tags: ["clients"],
  summary: "Register a client",
  description:
    "Registers a client of the compatible API in the company the session works in, with its name, its redirect URI, its scopes and its two settings. NortFox gives it its client id and its secret. " +
    "The answer shows the secret once; the server keeps only its hash, and a repeat with the key gets 409 answer-shown-once, with the client and no secret. " +
    SESSION_ONLY,
  body: z.strictObject(CLIENT_FIELDS),
  output: NewClient,
  status: 201,
  permission: "clients:admin",
  session: "only",
  tool: "Registers a client of the compatible API. It needs a browser session, so this tool refuses a call that comes with a token.",
  writes: true,
});

export const listClients = defineListOperation({
  id: "listClients",
  method: "get",
  path: "/v1/clients",
  tags: ["clients"],
  summary: "List the clients",
  description: "Lists the company's clients of the compatible API, in the order they were registered, without their secrets. A deleted client is not listed.",
  item: Client,
  permission: "clients:admin",
  scope: "integrations",
  tool: "Lists the clients of the compatible API that the company you work in registered, without their secrets.",
});

export const getClient = defineOperation({
  id: "getClient",
  method: "get",
  path: "/v1/clients/{clientId}",
  tags: ["clients"],
  summary: "Read a client",
  description: `Reads one of the company's clients of the compatible API, without its secret. ${NOT_FOUND}`,
  params: ClientPath,
  output: Client,
  permission: "clients:admin",
  scope: "integrations",
  tool: "Gives one client of the compatible API of the company you work in, by its client id, without its secret.",
  writes: false,
});

export const updateClient = defineOperation({
  id: "updateClient",
  method: "patch",
  path: "/v1/clients/{clientId}",
  tags: ["clients"],
  summary: "Change a client",
  description:
    "Changes one of the company's clients of the compatible API: any of its name, its redirect URI, its scopes and its two settings. A field left out stays. " +
    "Every consent and service account of the client keeps what it was given: a program gets new scopes with a new activation. " +
    NOT_FOUND,
  params: ClientPath,
  body: z.strictObject({
    name: CLIENT_FIELDS.name.optional(),
    redirectUri: CLIENT_FIELDS.redirectUri.optional(),
    scopes: CLIENT_FIELDS.scopes.optional(),
    pkceRequired: CLIENT_FIELDS.pkceRequired.optional(),
    serviceAccountsAllowed: CLIENT_FIELDS.serviceAccountsAllowed.optional(),
  }),
  output: Client,
  permission: "clients:admin",
  scope: "integrations",
  tool: "Changes a client of the compatible API of the company you work in: its name, redirect URI, scopes or settings.",
  writes: true,
});

export const rotateClientSecret = defineOperation({
  id: "rotateClientSecret",
  method: "post",
  path: "/v1/clients/{clientId}/secret",
  tags: ["clients"],
  summary: "Give a client a new secret",
  description:
    "Gives one of the company's clients of the compatible API a new secret. The old one is refused from then on. " +
    "The answer shows the new secret once; the server keeps only its hash, and a repeat with the key gets 409 answer-shown-once, with the client and no secret. " +
    `${NOT_FOUND} ${SESSION_ONLY}`,
  params: ClientPath,
  output: NewClient,
  permission: "clients:admin",
  session: "only",
  tool: "Gives a client of the compatible API a new secret. It needs a browser session, so this tool refuses a call that comes with a token.",
  writes: true,
});

export const deleteClient = defineOperation({
  id: "deleteClient",
  method: "delete",
  path: "/v1/clients/{clientId}",
  tags: ["clients"],
  summary: "Delete a client",
  description:
    "Deletes one of the company's clients of the compatible API. Every token it gave is refused from the next request on, in every company that activated it, " +
    "and those companies' lists of consents show its consents no more. The company's behandlingshistorik records the deletion. " +
    NOT_FOUND,
  params: ClientPath,
  output: NoBody,
  status: 204,
  permission: "clients:admin",
  scope: "integrations",
  tool: "Deletes a client of the compatible API of the company you work in. Every token it gave stops, in every company.",
  writes: true,
});
