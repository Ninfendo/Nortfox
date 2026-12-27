// SPDX-License-Identifier: AGPL-3.0-only

// The fixture of every spec (issue #13, G1; plan 2.18). It fails the test on:
//
// - a request to a path of the server, /v1, /mcp, /openapi.json,
//   /.well-known or the compatible API's /3 and /oauth-v1, that is not the
//   generated client's fetch, but a document navigation to an operation that
//   answers 303, by the operation's own method, such as an OIDC sign-in's
//   start (plan 2.12). A fetch written by hand fails too: client-fetch.ts
//   tells it from the client's (issue #260);
// - a download from an address of the site, whatever its path. For a link
//   with the download attribute the browser tells of no request, only of the
//   address that the download ended at, and a path of the server may have
//   sent it on there. A file that the page made itself, a blob, passes;
// - a request to another origin, but a way out that the spec declares, such
//   as the consent page's return to an MCP client;
// - a WebSocket, to the site's own origin too, since the app opens none, but
//   a way out that the spec declares;
// - a violation of the Content-Security-Policy, which an init script records
//   as the browser tells it, and a console message about the policy;
// - an error of the page.
//
// It knows only what the browser tells it of, which is not every request.
// Known to be missing are a shared worker's requests, a worklet's module,
// and what a page sends as it goes away, such as a fetch in pagehide. Those
// only the lint rule nortfox/no-way-to-server refuses, in the source of
// apps/web and packages/ui (client-fetch.ts says more).
//
// It watches every page of the browser context, so a window that a page
// opens, by window.open or a link with a target, is held to the same rules.
// A blocked style or font throws nothing, so the CSP's own events are the
// way to see one. probes.spec.ts makes each fault and expects its test to
// fail.

import { OPERATION_MAP } from "@nortfox/client/operation-map";
import { expect, test as base, type Page } from "@playwright/test";
import { CALLER_HEADER, isFromClient, markFetches, type FoundCalls } from "./client-fetch.ts";

declare global {
  interface Window {
    /** The CSP violations that the page saw, as the init script records them. */
    nortfoxCspViolations?: string[];
    /** Tells the fixture of a CSP violation at once, also from a window that closes before the test ends. */
    nortfoxCspViolation?: (violation: string) => Promise<void>;
  }
}

/** A path of the server, as Caddy passes it on (deploy/caddy/Caddyfile), and all of /oauth-v1. scripts/guards/deploy.test.ts holds it to the deploy guard's SERVER_PATHS. */
const SERVER_PATH = /^\/(v1|mcp|openapi\.json|\.well-known|3|oauth-v1)(\/|$)/;

/**
 * The operations that answer 303, which the browser goes to itself: each
 * one's method and path. The form that Apple's page posts to the sign-in's
 * callback is no operation (docs/api.md, Apple's form POST), and no page of
 * the app posts it, so it is not let through.
 */
const REDIRECTS = Object.values(OPERATION_MAP)
  .filter((operation) => operation.status === 303)
  .map((operation) => ({ method: operation.method, path: new RegExp(`^${operation.path.replace(/\{[^}]+\}/g, "[^/]+")}$`) }));

/** The client's places in the app's files that a caller header has named, for all the tests of a run. */
const found: FoundCalls = new Map();

export interface GuardOptions {
  /** The origins that a spec lets the page leave for, such as an MCP client's. None by default. */
  readonly wayOut: readonly string[];
}

export const test = base.extend<GuardOptions & { readonly guard: undefined }>({
  wayOut: [[], { option: true }],
  guard: [
    async ({ page, context, baseURL, wayOut }, use) => {
      const site = new URL(String(baseURL));
      const faults: string[] = [];
      /** A file of the app, read outside the page, so no spec's route changes it. */
      const read = async (file: string): Promise<string> => {
        const answer = await context.request.get(file);
        if (!answer.ok()) {
          throw new Error(`${file} answered ${String(answer.status())}.`);
        }
        return answer.text();
      };
      const callers: Promise<void>[] = [];
      /** Finds whether a fetch of the server's path is the client's, which takes a read of the file that it names, the first time. */
      const checkCaller = async (path: string, caller: string | undefined): Promise<void> => {
        const fromClient = await isFromClient(caller, site.origin, read, found).catch((error: unknown) => {
          faults.push(`the file of the code that called fetch cannot be read: ${String(error)}`);
          return false;
        });
        if (!fromClient) {
          faults.push(`a fetch of the server's path ${path} that is not the client's, from ${caller ?? "a place that the init script did not mark"}`);
        }
      };
      await context.addInitScript(markFetches, CALLER_HEADER);
      await context.exposeBinding("nortfoxCspViolation", (_source, violation: string) => {
        faults.push(`a CSP violation: ${violation}`);
      });
      await context.addInitScript(() => {
        window.addEventListener("securitypolicyviolation", (event) => {
          const violation = `${event.effectiveDirective} ${event.blockedURI}`;
          window.nortfoxCspViolations = [...(window.nortfoxCspViolations ?? []), violation];
          void window.nortfoxCspViolation?.(violation);
        });
      });
      context.on("request", (request) => {
        const url = new URL(request.url());
        if (url.origin !== site.origin) {
          if (!wayOut.includes(url.origin)) {
            faults.push(`a request to another origin: ${url.origin}`);
          }
          return;
        }
        const navigation =
          request.isNavigationRequest() &&
          request.resourceType() === "document" &&
          REDIRECTS.some(({ method, path }) => method === request.method() && path.test(url.pathname));
        if (!SERVER_PATH.test(url.pathname) || navigation) {
          return;
        }
        if (request.resourceType() === "fetch") {
          callers.push(checkCaller(url.pathname, request.headers()[CALLER_HEADER]));
        } else {
          faults.push(`a ${request.resourceType()} request, a ${request.method()}, to the server's path ${url.pathname}, not the client's fetch`);
        }
      });
      const watch = (watched: Page) => {
        watched.on("websocket", (socket) => {
          if (!wayOut.includes(new URL(socket.url()).origin)) {
            faults.push(`a WebSocket, which the app never opens: ${socket.url()}`);
          }
        });
        watched.on("download", (download) => {
          const url = new URL(download.url());
          // A blob's address has the site's origin too, and asks the server for nothing.
          if (url.origin === site.origin && url.protocol !== "blob:") {
            faults.push(`a download from the site, which ended at ${url.pathname}, not the client's fetch`);
          }
        });
        watched.on("console", (message) => {
          if (/content security policy/i.test(message.text())) {
            faults.push(`a console message about the CSP: ${message.text()}`);
          }
        });
        watched.on("pageerror", (error) => {
          faults.push(`a page error: ${error.message}`);
        });
      };
      watch(page);
      context.on("page", watch);
      await use(undefined);
      // A violation that the binding has not told yet is still in the page's own record.
      const recorded = await Promise.all(context.pages().map((open) => open.evaluate(() => window.nortfoxCspViolations ?? []).catch(() => [])));
      await Promise.all(callers);
      expect([...new Set([...faults, ...recorded.flat().map((violation) => `a CSP violation: ${violation}`)])]).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
