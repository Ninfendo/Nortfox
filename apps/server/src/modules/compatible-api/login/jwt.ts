// SPDX-License-Identifier: AGPL-3.0-only

// The access token of the compatible API (slice 2e; decision 8; plan D18):
// a JWT with the established token's header and claims, so a program that
// takes the company's number from its token does so here too. This module is
// the one place that knows its shape: the header's three names, the nineteen
// claims in their order, and the signature.
//
// The server never reads a token back. It keeps the SHA-256 of the whole
// token, as of every other token of its own, and looks it up on each request
// (auth/compatible-token.ts), so a token that it could have signed and never
// gave, and one whose claims were changed, name no actor. The signature is
// for a program that wants one to be there: RS256, RSASSA-PKCS1-v1_5 with
// SHA-256, by a key of 2048 bits that the process makes at its start and
// keeps in memory alone (server-options.ts). The key is not published, and a
// restart's new key ends no token.
//
// Nine of the claims have values that are not known, and are empty here: an
// empty text says nothing untrue. A program that reads one of them gets
// nothing from NortFox.

import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { drawAlphanumeric } from "../../../auth/client-credentials.ts";
import { LIFETIMES } from "../../oauth/protocol.ts";

/** The size of the key, in bits. */
const KEY_BITS = 2048;

/** The letters and digits of a key's id. */
const KEY_ID_LENGTH = 43;

/** The random bytes of a token's own id. */
const TOKEN_ID_BYTES = 32;

/** The key that signs the access tokens of one process, and the id that their header names it by. */
export interface SigningKey {
  readonly kid: string;
  readonly privateKey: KeyObject;
}

/** What an access token says of its grant: whom it acts for, in which company, through which client, with which scopes, and when it was issued. */
export interface AccessTokenFacts {
  /** The user number of the person, or of the service account (userId). */
  readonly userNumber: number;
  /** The company's databaseNumber (tenantId). */
  readonly databaseNumber: number;
  readonly clientId: string;
  /** The names of the scopes, in the consent's order. */
  readonly scopes: readonly string[];
  readonly at: Date;
}

/** Three parts of base64url with a point between them, the first a JSON object that begins with a name, as a JWT's header does. */
const FORM = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Whether a text has the form of an access token of the compatible API. */
export function isAccessTokenForm(text: string): boolean {
  return FORM.test(text);
}

/** A new key with its id. Making one takes a good part of a second. */
export function newSigningKey(): SigningKey {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: KEY_BITS });
  return { kid: drawAlphanumeric(KEY_ID_LENGTH), privateKey };
}

/** The key of an app, made when its first token is signed unless the app was given one. */
export function signingKeyOf(given: SigningKey | undefined): () => SigningKey {
  let key = given;
  return () => {
    key ??= newSigningKey();
    return key;
  };
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/** A new access token of `facts`, signed with `key`. It ends an hour after they were issued. */
export function signAccessToken(key: SigningKey, facts: AccessTokenFacts): string {
  const iat = Math.floor(facts.at.getTime() / 1000);
  const header = { typ: "JWT", alg: "RS256", kid: key.kid };
  const claims = {
    userId: facts.userNumber,
    tenantId: facts.databaseNumber,
    rightsAsJson: "",
    rights: "",
    appsServerHost: "",
    excludedScopes: [],
    roles: [],
    clientId: facts.clientId,
    scopes: facts.scopes,
    authsource: "",
    id: "",
    jti: randomBytes(TOKEN_ID_BYTES).toString("base64url"),
    iss: "",
    aud: "",
    sub: "",
    exp: iat + LIFETIMES.accessTokenSeconds,
    iat,
    token_type: "",
    scope: facts.scopes.join(" "),
  };
  const input = `${base64url(header)}.${base64url(claims)}`;
  return `${input}.${sign("sha256", Buffer.from(input, "ascii"), key.privateKey).toString("base64url")}`;
}
