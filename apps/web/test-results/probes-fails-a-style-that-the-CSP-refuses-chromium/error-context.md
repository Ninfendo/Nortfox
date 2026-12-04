# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: probes.spec.ts >> fails a style that the CSP refuses
- Location: e2e\probes.spec.ts:36:1

# Error details

```
Error: expect(received).toEqual(expected) // deep equality

- Expected  - 1
+ Received  + 4

- Array []
+ Array [
+   "a console message about the CSP: Applying inline style violates the following Content Security Policy directive 'style-src 'self''. Either the 'unsafe-inline' keyword, a hash ('sha256-mXG7JU8TV69JbFGTY1sCBEeSnX7esCXEfbnsKvyjrqE='), or a nonce ('nonce-...') is required to enable inline execution. The action has been blocked.",
+   "a CSP violation: style-src-elem inline",
+ ]
```

# Page snapshot

```yaml
- generic [ref=e3]:
  - link "Hoppa till innehållet" [ref=e4] [cursor=pointer]:
    - /url: "#content"
  - paragraph [ref=e5]: NortFox
  - main [ref=e6]:
    - generic [ref=e8]:
      - group [ref=e9]:
        - generic [ref=e10]: E-post eller personnummer
        - textbox "E-post eller personnummer" [active] [ref=e12]
      - group [ref=e13]:
        - generic [ref=e14]: Lösenord
        - generic [ref=e15]:
          - textbox "Lösenord" [ref=e16]
          - button "Visa lösenord" [ref=e17]
      - button "Logga in" [ref=e18]
```

# Test source

```ts
  1  | // SPDX-License-Identifier: AGPL-3.0-only
  2  | 
  3  | // The fixture of every spec (issue #13, G1; plan 2.18). It fails the test on:
  4  | //
  5  | // - a request to a path of the server, /v1, /mcp, /openapi.json or
  6  | //   /.well-known, that is not a fetch, which the generated client makes,
  7  | //   but a document navigation to an operation that answers 303, such as an
  8  | //   OIDC sign-in's start (plan 2.12);
  9  | // - a request or a WebSocket to another origin, but a way out that the spec
  10 | //   declares, such as the consent page's return to an MCP client;
  11 | // - a violation of the Content-Security-Policy, which an init script records
  12 | //   as the browser tells it, and a console message about the policy;
  13 | // - an error of the page.
  14 | //
  15 | // A blocked style or font throws nothing, so the CSP's own events are the
  16 | // way to see one. probes.spec.ts makes each fault and expects its test to
  17 | // fail.
  18 | 
  19 | import { OPERATION_MAP } from "@nortfox/client/operation-map";
  20 | import { expect, test as base } from "@playwright/test";
  21 | 
  22 | declare global {
  23 |   interface Window {
  24 |     /** The CSP violations that the page saw, as the init script records them. */
  25 |     nortfoxCspViolations?: string[];
  26 |   }
  27 | }
  28 | 
  29 | /** A path of the server, as Caddy passes it on (deploy/caddy/Caddyfile). */
  30 | const SERVER_PATH = /^\/(v1|mcp|openapi\.json|\.well-known)(\/|$)/;
  31 | 
  32 | /** The paths of the operations that answer 303, which the browser goes to itself. */
  33 | const REDIRECTS = Object.values(OPERATION_MAP)
  34 |   .filter((operation) => operation.status === 303)
  35 |   .map((operation) => new RegExp(`^${operation.path.replace(/\{[^}]+\}/g, "[^/]+")}$`));
  36 | 
  37 | export interface GuardOptions {
  38 |   /** The origins that a spec lets the page leave for, such as an MCP client's. None by default. */
  39 |   readonly wayOut: readonly string[];
  40 | }
  41 | 
  42 | export const test = base.extend<GuardOptions & { readonly guard: undefined }>({
  43 |   wayOut: [[], { option: true }],
  44 |   guard: [
  45 |     async ({ page, baseURL, wayOut }, use) => {
  46 |       const site = new URL(String(baseURL));
  47 |       const faults: string[] = [];
  48 |       await page.addInitScript(() => {
  49 |         window.addEventListener("securitypolicyviolation", (event) => {
  50 |           window.nortfoxCspViolations = [...(window.nortfoxCspViolations ?? []), `${event.effectiveDirective} ${event.blockedURI}`];
  51 |         });
  52 |       });
  53 |       page.on("request", (request) => {
  54 |         const url = new URL(request.url());
  55 |         if (url.origin !== site.origin) {
  56 |           if (!wayOut.includes(url.origin)) {
  57 |             faults.push(`a request to another origin: ${url.origin}`);
  58 |           }
  59 |           return;
  60 |         }
  61 |         const navigation = request.isNavigationRequest() && request.resourceType() === "document" && REDIRECTS.some((path) => path.test(url.pathname));
  62 |         if (SERVER_PATH.test(url.pathname) && request.resourceType() !== "fetch" && !navigation) {
  63 |           faults.push(`a ${request.resourceType()} request to the server's path ${url.pathname}, not the client's fetch`);
  64 |         }
  65 |       });
  66 |       page.on("websocket", (socket) => {
  67 |         if (new URL(socket.url()).host !== site.host) {
  68 |           faults.push(`a WebSocket to another origin: ${socket.url()}`);
  69 |         }
  70 |       });
  71 |       page.on("console", (message) => {
  72 |         if (/content security policy/i.test(message.text())) {
  73 |           faults.push(`a console message about the CSP: ${message.text()}`);
  74 |         }
  75 |       });
  76 |       page.on("pageerror", (error) => {
  77 |         faults.push(`a page error: ${error.message}`);
  78 |       });
  79 |       await use(undefined);
  80 |       const violations = await page.evaluate(() => window.nortfoxCspViolations ?? []).catch(() => []);
> 81 |       expect([...faults, ...violations.map((violation) => `a CSP violation: ${violation}`)]).toEqual([]);
     |                                                                                              ^ Error: expect(received).toEqual(expected) // deep equality
  82 |     },
  83 |     { auto: true },
  84 |   ],
  85 | });
  86 | 
  87 | export { expect };
  88 | 
```