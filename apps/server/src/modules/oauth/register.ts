// SPDX-License-Identifier: AGPL-3.0-only

// POST /v1/oauth/register: an MCP client registers itself (RFC 7591; issue
// 12, open point 8). Anyone may register one, and each person still
// approves it at the authorization step. NortFox registers public clients
// only: PKCE binds each code to the client that asked for it, so no client
// holds a secret. The body is the client's metadata as JSON:
//
// - redirect_uris, required: 1 to 5 URIs, each https, or http to the host's
//   own loopback address (RFC 8252), with no fragment
//   (protocol.ts, isRedirectUri). Otherwise invalid_redirect_uri.
// - client_name, required: 1 to 100 characters on one line, which the
//   person sees at the authorization step.
// - grant_types: authorization_code, with refresh_token or without it. RFC
//   7591's default is authorization_code alone, which gives no refresh
//   token.
// - response_types: code, which is also the default.
// - token_endpoint_auth_method: none, which is also NortFox's default in
//   place of RFC 7591's client_secret_basic.
//
// Anything else wrong is invalid_client_metadata. Metadata that NortFox does
// not use, such as scope or client_uri, is ignored, as RFC 7591 asks. The
// answer is 201 with the client id, when it was issued, and the metadata as
// registered. A client that has no consent is purged 24 hours after it
// registered when it has opened no authorization request, and 30 days
// after its last request otherwise: a client keeps its registration, and
// its person may come back later (modules/auth/purge.ts).

import { NOT_IN_A_NAME } from "@nortfox/contract";
import { commit, type Database } from "../../db/database.ts";
import { isRedirectUri, json, newClientId, oauthError, type OAuthAnswer } from "./protocol.ts";

/** What the registration endpoint needs: the database and the server's clock. */
export interface RegisterDeps {
  readonly database: Database;
  readonly now: () => Date;
}

/** The grant types a client may register, in the order the database keeps them. */
const GRANT_TYPES = ["authorization_code", "refresh_token"] as const;

/** The most redirect URIs a client registers. */
const MOST_REDIRECT_URIS = 5;

/** The longest client name, in characters. */
const NAME_MAX = 100;

/** A client's metadata as NortFox registers it. */
interface ClientMetadata {
  readonly redirectUris: readonly string[];
  readonly clientName: string;
  readonly grantTypes: readonly string[];
}

type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly answer: OAuthAnswer };

function invalid(description: string): Read<never> {
  return { ok: false, answer: oauthError("invalid_client_metadata", description) };
}

/** A list of texts, or undefined when the value is none. */
function texts(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items: readonly unknown[] = value;
  const strings = items.filter((item): item is string => typeof item === "string");
  return strings.length === items.length ? strings : undefined;
}

function redirectUrisOf(value: unknown): Read<readonly string[]> {
  const uris = texts(value);
  if (uris === undefined || uris.length === 0 || uris.length > MOST_REDIRECT_URIS || !uris.every(isRedirectUri)) {
    return {
      ok: false,
      answer: oauthError(
        "invalid_redirect_uri",
        "redirect_uris must list 1 to 5 URIs, each https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters.",
      ),
    };
  }
  return { ok: true, value: uris };
}

function clientNameOf(value: unknown): Read<string> {
  if (typeof value !== "string" || !value.isWellFormed() || NOT_IN_A_NAME.test(value) || value.length === 0 || Array.from(value).length > NAME_MAX) {
    return invalid("client_name is required: 1 to 100 characters on one line, which the person sees when they approve the client.");
  }
  return { ok: true, value };
}

function grantTypesOf(value: unknown): Read<readonly string[]> {
  if (value === undefined) {
    return { ok: true, value: ["authorization_code"] };
  }
  const given = texts(value);
  const known: ReadonlySet<string> = new Set(GRANT_TYPES);
  if (given?.includes("authorization_code") !== true || !given.every((grant) => known.has(grant))) {
    return invalid("grant_types must be authorization_code, alone or with refresh_token.");
  }
  return { ok: true, value: GRANT_TYPES.filter((grant) => given.includes(grant)) };
}

function responseTypesOf(value: unknown): Read<undefined> {
  const given = value === undefined ? ["code"] : texts(value);
  if (given === undefined || given.length === 0 || !given.every((type) => type === "code")) {
    return invalid("response_types must be code.");
  }
  return { ok: true, value: undefined };
}

function authMethodOf(value: unknown): Read<undefined> {
  if (value !== undefined && value !== "none") {
    return invalid("NortFox registers public clients only: token_endpoint_auth_method must be none, and the client gets no secret.");
  }
  return { ok: true, value: undefined };
}

/** The metadata of a registration's body, or the answer that refuses it. */
export function clientMetadataOf(body: unknown): Read<ClientMetadata> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return invalid("The body must be a JSON object of client metadata (RFC 7591).");
  }
  const given = body as Readonly<Record<string, unknown>>;
  const redirectUris = redirectUrisOf(given["redirect_uris"]);
  if (!redirectUris.ok) {
    return redirectUris;
  }
  const clientName = clientNameOf(given["client_name"]);
  if (!clientName.ok) {
    return clientName;
  }
  const grantTypes = grantTypesOf(given["grant_types"]);
  if (!grantTypes.ok) {
    return grantTypes;
  }
  const responseTypes = responseTypesOf(given["response_types"]);
  if (!responseTypes.ok) {
    return responseTypes;
  }
  const authMethod = authMethodOf(given["token_endpoint_auth_method"]);
  if (!authMethod.ok) {
    return authMethod;
  }
  return { ok: true, value: { redirectUris: redirectUris.value, clientName: clientName.value, grantTypes: grantTypes.value } };
}

/** The answer to a body that is not JSON. */
export function notClientMetadata(): OAuthAnswer {
  return oauthError("invalid_client_metadata", "The body must be a JSON object of client metadata (RFC 7591), sent as application/json in UTF-8.");
}

/** Registers a client from its metadata, at the server's time, and answers its client id and the metadata as registered. */
export async function registerClient(deps: RegisterDeps, body: unknown): Promise<OAuthAnswer> {
  const metadata = clientMetadataOf(body);
  if (!metadata.ok) {
    return metadata.answer;
  }
  const { redirectUris, clientName, grantTypes } = metadata.value;
  const clientId = newClientId();
  const at = deps.now();
  await deps.database.write({ channel: "rest" }, async (tx) => {
    await tx.query("SELECT access.register_oauth_client($1, $2, $3, $4, $5)", [clientId, clientName, redirectUris, grantTypes, at]);
    return commit(undefined);
  });
  return json(201, {
    client_id: clientId,
    client_id_issued_at: Math.floor(at.getTime() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grantTypes,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
}
