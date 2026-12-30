// SPDX-License-Identifier: AGPL-3.0-only

// The one module that sends the browser away from the app (plan 2.12), in
// three ways, and no other module navigates (eslint.config.js):
//
// - goToServer: to an operation of the server that answers 303, such as an
//   OIDC sign-in's start. A browser cannot read such an answer through
//   fetch, so it goes there itself, and the server sends it on. The path
//   comes from the client's list of redirects, never from an answer, and
//   the path's parameters and the query are encoded. This module is in the
//   web app's first file, which has no room for the whole operation map.
// - leaveFor: back to an MCP client or a client of the compatible API, at
//   the address that the server gave once. Only https, or http to this
//   machine, as the registration of each kind takes. Only the consent page
//   uses it (apps/web/src/oauth/).
// - leaveForProvider: to the provider whose account the person links, at the
//   address of startOidcLink's answer, and only https (issue #148). Only
//   apps/web/src/me/security/start-link.ts uses it, so no other part of
//   Hantera NortFox ID can send the browser to an address.

import { REDIRECTS, type RedirectId } from "@nortfox/client/redirects";
import { parseUrl } from "../url.ts";

/** Where the browser goes: the page's own location. A test replaces `to`, so its page stays. */
export const leaving: { to: (address: string) => void } = {
  to: location.assign.bind(location),
};

/** The address of an operation that answers 303, with its path's parameters and its query, encoded. */
export function serverAddress(operationId: RedirectId, params: Readonly<Record<string, string>>, query: Readonly<Record<string, string | undefined>> = {}): string {
  if (!Object.hasOwn(REDIRECTS, operationId)) {
    throw new Error(`${operationId} does not answer 303: the browser goes only to an operation that answers with a redirect.`);
  }
  const template = REDIRECTS[operationId];
  const names = [...template.matchAll(/\{([^}]+)\}/g)].map((match) => String(match[1]));
  for (const name of Object.keys(params).filter((given) => !names.includes(given))) {
    throw new Error(`${operationId} has no path parameter ${name}.`);
  }
  const path = template.replace(/\{([^}]+)\}/g, (_whole, name: string) => {
    const value = params[name];
    if (value === undefined) {
      throw new Error(`${operationId} needs the path parameter ${name}.`);
    }
    return encodeURIComponent(value);
  });
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) {
      search.append(name, value);
    }
  }
  const text = search.toString();
  return text === "" ? path : `${path}?${text}`;
}

/** Sends the browser to an operation of the server that answers 303. */
export function goToServer(operationId: RedirectId, params: Readonly<Record<string, string>>, query: Readonly<Record<string, string | undefined>> = {}): void {
  leaving.to(serverAddress(operationId, params, query));
}

/** The hosts that are this machine, where http is allowed. */
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** The address, when the browser may leave for it: https, or http to this machine. Throws on any other. */
export function leaveAddress(address: string): string {
  const url = parseUrl(address);
  if (url !== null && (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname)))) {
    return address;
  }
  throw new Error("The browser leaves only for an https address, or for http to this machine.");
}

/** Sends the browser back to the client whose request the person answered, at an address that leaveAddress takes. */
export function leaveFor(address: string): void {
  leaving.to(leaveAddress(address));
}

/** Sends the browser to a provider, at the address of startOidcLink's answer. Throws on any but https, and on one with a user in it. */
export function leaveForProvider(address: string): void {
  const url = parseUrl(address);
  if (url?.protocol !== "https:" || url.username !== "" || url.password !== "") {
    throw new Error("The browser leaves for a provider only at an https address with no user in it.");
  }
  leaving.to(address);
}
