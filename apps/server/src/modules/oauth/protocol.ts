// SPDX-License-Identifier: AGPL-3.0-only

// What the OAuth endpoints of the MCP login share (plan 2.12): their
// answers, how they read a request's parameters, the forms of a client id,
// a redirect URI, a scope list and a state, and the lifetimes of the login.
// The endpoints are HTTP's own, not operations of the registry, so each
// gives an answer that api/oauth.ts writes: JSON, a redirect, or 200 with
// no body. An error is RFC 6749's JSON, {error, error_description}, whose
// description never holds what the request sent.

import { randomBytes } from "node:crypto";
import { SCOPES, type Scope } from "@nortfox/contract";
import type { CookieEffect } from "../../auth/cookies.ts";

/** The lifetimes of the login, of an MCP client (issue 12, OAuth for MCP clients 4; open point 9) and of a compatible one (slice 2e). Use extends none of them. */
export const LIFETIMES = {
  /** An authorization request, which the person's browser takes through the authorization step: 10 minutes, once. */
  requestMinutes: 10,
  /** A code: 10 minutes, once. */
  codeMinutes: 10,
  /** An access token: one hour. */
  accessTokenSeconds: 3600,
  /** A refresh token: 45 days from its own issue, once. */
  refreshTokenDays: 45,
  /**
   * How long a compatible client's refresh token is taken again after its
   * first use: 60 seconds, NortFox's own default (slice 2e, D23), so a program
   * whose answer was lost can ask again. An MCP client's works once.
   */
  refreshReuseSeconds: 60,
} as const;

/** An answer of an OAuth endpoint, before api/oauth.ts adds what every one carries. */
export type OAuthAnswer =
  | { readonly kind: "json"; readonly status: 200 | 201 | 400; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: "redirect"; readonly location: string; readonly cookies: readonly CookieEffect[] }
  | { readonly kind: "empty" };

/** A JSON answer. */
export function json(status: 200 | 201, body: Readonly<Record<string, unknown>>): OAuthAnswer {
  return { kind: "json", status, body };
}

/** An error as RFC 6749 writes it (5.2), and RFC 7591 (3.2.2): 400, its code, and a description in plain words. */
export function oauthError(error: string, description: string): OAuthAnswer {
  return { kind: "json", status: 400, body: { error, error_description: description } };
}

/** A redirect of the browser, with 303, so it follows with a GET. */
export function redirect(location: string, cookies: readonly CookieEffect[] = []): OAuthAnswer {
  return { kind: "redirect", location, cookies };
}

/** 200 with no body: the revocation endpoint's one answer. */
export const EMPTY: OAuthAnswer = { kind: "empty" };

/**
 * A request's parameters as OAuth reads them (RFC 6749, 3.1): each name at
 * most once, and a parameter sent without a value as if it were not sent.
 */
export class Params {
  /** The first value of each name, and whether the name came again. */
  readonly #values = new Map<string, { readonly first: string; repeated: boolean }>();

  constructor(search: URLSearchParams) {
    for (const [name, value] of search) {
      const known = this.#values.get(name);
      if (known !== undefined) {
        known.repeated ||= value !== "";
      } else if (value !== "") {
        this.#values.set(name, { first: value, repeated: false });
      }
    }
  }

  /** The parameter's value, its first when it came more than once; undefined when it did not come. */
  get(name: string): string | undefined {
    return this.#values.get(name)?.first;
  }

  /** The first of `names` that came more than once. */
  repeated(names: readonly string[]): string | undefined {
    return names.find((name) => this.#values.get(name)?.repeated === true);
  }
}

/** A client id: nfk_ and 22 characters of base64url, from 16 random bytes. It is public, and no secret. */
const CLIENT_ID = /^nfk_[A-Za-z0-9_-]{22}$/;

/** A new client id. */
export function newClientId(): string {
  return `nfk_${randomBytes(16).toString("base64url")}`;
}

/** Whether a text is a client id in its form. */
export function isClientId(text: string): boolean {
  return CLIENT_ID.test(text);
}

/**
 * A redirect URI as the database takes it (access.oauth_redirect_uris_form):
 * https to a host or an address, or http to the host's own loopback address
 * (RFC 8252, 7.3; localhost too, which MCP clients use), with a port, a path
 * and a query, and no user, no fragment, no space and nothing outside
 * visible ASCII.
 */
const REDIRECT_URI =
  /^(?:https:\/\/(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])|http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost))(?::[0-9]{1,5})?(?:[/?][\x21\x24-\x7e]*)?$/;

/** The longest redirect URI. */
const REDIRECT_URI_MAX = 2000;

/** Whether a text is a redirect URI that a client may register: in the database's form, and a URL as WHATWG parses one, so its host and its port are real. */
export function isRedirectUri(text: string): boolean {
  return text.length <= REDIRECT_URI_MAX && REDIRECT_URI.test(text) && URL.canParse(text);
}

/** The scheme and host of a loopback redirect URI, and its port when it has one: http to 127.0.0.1, [::1] or localhost. */
const LOOPBACK = /^(http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost))(?::[0-9]{1,5})?(?=[/?]|$)/;

/** A loopback redirect URI without its port, or undefined for any other URI. */
function withoutLoopbackPort(uri: string): string | undefined {
  return LOOPBACK.test(uri) ? uri.replace(LOOPBACK, "$1") : undefined;
}

/**
 * Whether a request's redirect URI, `asked`, is the registered one: the
 * same, character for character, or for a loopback redirect URI the same
 * but for the port, which may be any or none (RFC 8252, 7.3; OAuth 2.1): a
 * native client listens on a port that its system gives it. The database's
 * access.oauth_redirect_uri_matches holds the same rule.
 */
export function redirectUriMatches(registered: string, asked: string): boolean {
  if (registered === asked) {
    return true;
  }
  const bare = withoutLoopbackPort(registered);
  return bare !== undefined && bare === withoutLoopbackPort(asked);
}

/** A redirect URI with a query added after its own, which stays as the client wrote it (RFC 6749, 3.1.2). A redirect URI holds no fragment. */
function withQuery(uri: string, added: string): string {
  const separator = !uri.includes("?") ? "?" : uri.endsWith("?") || uri.endsWith("&") ? "" : "&";
  return `${uri}${separator}${added}`;
}

/** A redirect URI with parameters added after its own query, as a form writes them. */
export function withParams(uri: string, params: Readonly<Record<string, string>>): string {
  return withQuery(uri, new URLSearchParams(params).toString());
}

/**
 * The same for a compatible client (slice 2e, D22): each value
 * percent-encoded as UTF-8, a space as %20 and not +, so a program that
 * decodes the percent signs alone reads its state byte for byte.
 */
export function withEncodedParams(uri: string, params: Readonly<Record<string, string>>): string {
  return withQuery(
    uri,
    Object.entries(params)
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join("&"),
  );
}

/**
 * The scopes of a scope parameter (RFC 6749, 3.3): names of SCOPES,
 * separated by spaces, in their exact letters. Each comes once, in SCOPES's
 * order. Undefined when a name is not one of SCOPES, or there is none.
 */
export function scopesOf(text: string): Scope[] | undefined {
  const names = text.split(" ").filter((name) => name !== "");
  const known: ReadonlySet<string> = new Set(SCOPES);
  if (names.length === 0 || names.some((name) => !known.has(name))) {
    return undefined;
  }
  return SCOPES.filter((scope) => names.includes(scope));
}

/** A state that the database keeps: 1 to 1000 visible ASCII characters or spaces. */
const STATE = /^[\x20-\x7e]{1,1000}$/;

/** Whether a text is a state that NortFox keeps for the client. */
export function isState(text: string): boolean {
  return STATE.test(text);
}
