// SPDX-License-Identifier: AGPL-3.0-only

// The one module that moves the app between its own pages (plan 2.12), with
// React Router's navigate and <Navigate>, and no other module does
// (eslint.config.js). React Router pushes any path of the site, a path of
// the server too, and a reload, a form with no action or a link would then
// send the browser there. So each way here takes only a path of the app, as
// the browser's own URL parser reads it, and throws on any other: a path of
// the server, also through a dot segment, an encoded dot, a backslash or a
// tab, another site's address, a relative path, and a value that is not a
// string, such as navigate(0)'s number, which reloads. A link's to is a path
// of the app as it stands, or what appPath gives. No error names the path,
// which may hold a token.

import { useCallback } from "react";
import { Navigate, useNavigate } from "react-router";

/** A path of the server, as Caddy passes it on (deploy/caddy/Caddyfile). scripts/guards/eslint-rules.test.ts holds it to the deploy guard's SERVER_PATHS. */
export const SERVER_PATH = /^\/(v1|mcp|openapi\.json|\.well-known|3)(\/|$)/u;

/**
 * The path, when it is a path of the app: one slash and then no slash or
 * backslash, and the browser reads it as a path of this site that is not
 * the server's. Throws on any other.
 */
export function appPath(path: string): string {
  const given: unknown = path;
  const url = typeof given === "string" && /^\/(?![/\\])/u.test(given) ? URL.parse(given, location.origin) : null;
  if (url?.origin !== location.origin || SERVER_PATH.test(url.pathname)) {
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
