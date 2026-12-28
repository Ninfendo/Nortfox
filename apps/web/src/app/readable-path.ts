// SPDX-License-Identifier: AGPL-3.0-only

// A pathname that React Router can decode. Its routes match an address by the
// decoded pathname, so /%6Cogin is the login page. But they write a pathname
// that does not decode to the console, whole, in production too, and an
// address may hold a token. So what goes to its routes, by useRoutes
// (router.tsx) or matchRoutes (bankid/nonce-return.tsx), is what this module
// gives. An escape that does not decode is %FF, which is no UTF-8, or a lone %.

/** The pathname as it is when each of its escapes decodes, and else with each % escaped, so it decodes to the pathname as the address holds it. */
export function readablePath(pathname: string): string {
  try {
    decodeURIComponent(pathname);
    return pathname;
  } catch {
    return pathname.replace(/%/gu, "%25");
  }
}
