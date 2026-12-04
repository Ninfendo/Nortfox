// SPDX-License-Identifier: AGPL-3.0-only

// The fixture of every spec (issue #13, G1; plan 2.18). It fails the test on:
//
// - a request to a path of the server, /v1, /mcp, /openapi.json or
//   /.well-known, that is not a fetch, which the generated client makes,
//   but a document navigation to an operation that answers 303, such as an
//   OIDC sign-in's start (plan 2.12);
// - a request or a WebSocket to another origin, but a way out that the spec
//   declares, such as the consent page's return to an MCP client;
// - a violation of the Content-Security-Policy, which an init script records
//   as the browser tells it, and a console message about the policy;
// - an error of the page.
//
// A blocked style or font throws nothing, so the CSP's own events are the
// way to see one. probes.spec.ts makes each fault and expects its test to
// fail.

import { OPERATION_MAP } from "@nortfox/client/operation-map";
import { expect, test as base } from "@playwright/test";

declare global {
  interface Window {
    /** The CSP violations that the page saw, as the init script records them. */
    nortfoxCspViolations?: string[];
  }
}

/** A path of the server, as Caddy passes it on (deploy/caddy/Caddyfile). */
const SERVER_PATH = /^\/(v1|mcp|openapi\.json|\.well-known)(\/|$)/;

/** The paths of the operations that answer 303, which the browser goes to itself. */
const REDIRECTS = Object.values(OPERATION_MAP)
  .filter((operation) => operation.status === 303)
  .map((operation) => new RegExp(`^${operation.path.replace(/\{[^}]+\}/g, "[^/]+")}$`));

export interface GuardOptions {
  /** The origins that a spec lets the page leave for, such as an MCP client's. None by default. */
  readonly wayOut: readonly string[];
}

export const test = base.extend<GuardOptions & { readonly guard: undefined }>({
  wayOut: [[], { option: true }],
  guard: [
    async ({ page, baseURL, wayOut }, use) => {
      const site = new URL(String(baseURL));
      const faults: string[] = [];
      await page.addInitScript(() => {
        window.addEventListener("securitypolicyviolation", (event) => {
          window.nortfoxCspViolations = [...(window.nortfoxCspViolations ?? []), `${event.effectiveDirective} ${event.blockedURI}`];
        });
      });
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.origin !== site.origin) {
          if (!wayOut.includes(url.origin)) {
            faults.push(`a request to another origin: ${url.origin}`);
          }
          return;
        }
        const navigation = request.isNavigationRequest() && request.resourceType() === "document" && REDIRECTS.some((path) => path.test(url.pathname));
        if (SERVER_PATH.test(url.pathname) && request.resourceType() !== "fetch" && !navigation) {
          faults.push(`a ${request.resourceType()} request to the server's path ${url.pathname}, not the client's fetch`);
        }
      });
      page.on("websocket", (socket) => {
        if (new URL(socket.url()).host !== site.host) {
          faults.push(`a WebSocket to another origin: ${socket.url()}`);
        }
      });
      page.on("console", (message) => {
        if (/content security policy/i.test(message.text())) {
          faults.push(`a console message about the CSP: ${message.text()}`);
        }
      });
      page.on("pageerror", (error) => {
        faults.push(`a page error: ${error.message}`);
      });
      await use(undefined);
      const violations = await page.evaluate(() => window.nortfoxCspViolations ?? []).catch(() => []);
      expect([...faults, ...violations.map((violation) => `a CSP violation: ${violation}`)]).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
