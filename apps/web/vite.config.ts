// SPDX-License-Identifier: AGPL-3.0-only

import { fontLicences } from "@nortfox/ui/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

/** The server's paths, which the dev server passes to the server on port 4100, as Caddy does (D36). */
const SERVER_PATHS = ["/v1", "/mcp", "/openapi.json", "/.well-known"];

export default defineConfig({
  // Each font ships with its licence, dist/licenses/fonts/<id>.txt (plan 2.14).
  plugins: [react(), tailwindcss(), fontLicences()],
  resolve: {
    // Read the workspace packages from their TypeScript source.
    conditions: ["@nortfox/source", ...defaultClientConditions],
  },
  build: {
    // No file becomes a data: URL, which the CSP refuses (plan 2.14, D23).
    assetsInlineLimit: 0,
  },
  server: {
    proxy: Object.fromEntries(SERVER_PATHS.map((path) => [path, "http://localhost:4100"])),
  },
});
