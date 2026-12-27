// SPDX-License-Identifier: AGPL-3.0-only

import { fontLicences } from "@nortfox/ui/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

/**
 * The server's paths, which the dev server passes to the server on port 4100
 * as Caddy does (D36): the API under /v1, MCP, the API's description, the
 * OAuth discovery documents, the compatible API under /3 and the three
 * endpoints of its login, each with any query. Every other path gets the web
 * app. Vite reads a key that starts with ^ as a pattern of the request's path
 * and query. scripts/guards/deploy.test.ts holds it to the deploy guard's
 * SERVER_PATHS.
 */
const SERVER_PATH = String.raw`^(/v1|/v1/[^?]*|/mcp|/openapi\.json|/\.well-known/oauth-protected-resource|/\.well-known/oauth-protected-resource/[^?]*|/\.well-known/oauth-authorization-server|/\.well-known/oauth-authorization-server/[^?]*|/\.well-known/openid-configuration|/3|/3/[^?]*|/oauth-v1/auth|/oauth-v1/token|/oauth-v1/revoke)(\?.*)?$`;

export default defineConfig({
  // Each font ships with its licence, dist/licenses/fonts/<id>.txt (plan 2.14).
  plugins: [react(), tailwindcss(), fontLicences()],
  resolve: {
    // Read the workspace packages from their TypeScript source.
    conditions: ["@nortfox/source", ...defaultClientConditions],
  },
  build: {
    // The browsers that the web app supports (deploy/README.md, The
    // browsers): Vite lowers most syntax to them, but not a regular
    // expression's v flag. Lint refuses that flag, and keeps the code to the
    // built-ins of JavaScript and the URL API that they have (BROWSERS in
    // eslint.config.js, #169). It does not check the DOM's late APIs.
    target: ["chrome111", "edge111", "safari16.4", "firefox128"],
    // No file becomes a data: URL, which the CSP refuses (plan 2.14, D23).
    assetsInlineLimit: 0,
  },
  server: {
    proxy: { [SERVER_PATH]: "http://localhost:4100" },
  },
});
