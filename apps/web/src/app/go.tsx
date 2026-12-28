// SPDX-License-Identifier: AGPL-3.0-only

// The one module that moves the app between its own pages (plan 2.12), with
// React Router's navigate and <Navigate>, and no other module does
// (eslint.config.js). React Router pushes any path of the site, a path of
// the server too, and a reload, a form with no action or a link would then
// send the browser there. So each way here takes only a path of the app, as
// the browser's own URL parser reads it (parseUrl, which every browser of the
// build's target has), and throws on any other: a path of the server, also
// through a dot segment, an encoded dot, a backslash or a tab, another
// site's address, a relative path, and a value that is not a string, such
// as navigate(0)'s number, which reloads. React Router changes a path
// before the browser reads it: it collapses two slashes or backslashes, and
// resolves only a written dot segment, so its written .. takes away an
// encoded dot, or a segment with a backslash or a tab, which the URL parser
// has read as a dot or two segments. So a path here is also in its plain
// form, which React Router hands to the browser as it is, and the parser
// must still read it as a path of this site. A link's to is a path of the
// app as it stands, in that form too, or what appPath gives. No error names
// the path, which may hold a token.

import { useCallback } from "react";
import { Navigate, useNavigate } from "react-router";
import { parseUrl } from "../url.ts";

/** A path of the server, as Caddy passes it on (deploy/caddy/Caddyfile), and all of /oauth-v1. scripts/guards/eslint-rules.test.ts holds it to the deploy guard's SERVER_PATHS. */
export const SERVER_PATH = /^\/(v1|mcp|openapi\.json|\.well-known|3|oauth-v1)(\/|$)/u;

/** A pathname in its plain form: a slash, and segments between single slashes, with no backslash or control character. */
const PLAIN_PATHNAME = /^\/$|^(?:\/[^/\\\p{Cc}]+)+\/?$/u;

/** A dot segment, written or encoded, which the browser's URL parser resolves. */
const DOT_SEGMENT = /\/(?:\.|%2e){1,2}(?:\/|$)/iu;

/** Whether the path's pathname, up to a query or a hash, is in its plain form with no dot segment, so React Router hands the path to the browser as it is. */
function isPlain(path: string): boolean {
  const pathname = path.replace(/[?#].*$/su, "");
  return PLAIN_PATHNAME.test(pathname) && !DOT_SEGMENT.test(pathname);
}

/**
 * Whether a value is a path of the app: in its plain form (isPlain), and the
 * browser reads it as a path of this site that is not the server's. A page
 * that goes to an address that it did not make, such as the one that the
 * browser opened it at, asks here first.
 */
export function isAppPath(path: unknown): path is string {
  const url = typeof path === "string" && isPlain(path) ? parseUrl(path, location.origin) : null;
  return url?.origin === location.origin && !SERVER_PATH.test(url.pathname);
}

/** The path, when it is a path of the app (isAppPath). Throws on any other. */
export function appPath(path: string): string {
  if (!isAppPath(path)) {
    throw new Error("The app moves only to a path of its own.");
  }
  return path;
}

/** How the app moves: with replace, the new page takes the current one's place in the history. */
export interface GoOptions {
  readonly replace?: boolean;
}

/** Moves the app to another of its pages, as React Router's navigate does, to a path of the app only (appPath). */
export function useGo(): (path: string, options?: GoOptions) => void {
  const navigate = useNavigate();
  return useCallback(
    (path: string, options: GoOptions = {}) => {
      void navigate(appPath(path), { replace: options.replace === true });
    },
    [navigate],
  );
}

/** Moves the app to another of its pages as it renders, as React Router's <Navigate> does, to a path of the app only (appPath). */
export function GoTo({ to, replace = false }: { readonly to: string; readonly replace?: boolean }) {
  return <Navigate to={appPath(to)} replace={replace} />;
}
