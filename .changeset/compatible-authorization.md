---
"@nortfox/server": minor
"@nortfox/client": minor
---

The first half of the compatible API's login: a program sends a person's browser to the authorization step, and the person lets the program in for one of their companies. `docs/api.md` gives the rules, under The compatible API. The token step, where the program changes its code for tokens, comes with the next part, so no program can log in yet.

- `GET /oauth-v1/auth` takes the authorization request of a client that a system administrator registered, with the established parameters. A good request is kept for 10 minutes, bound to a login cookie of the browser, and the browser goes to the web app's page. A faulty one gets 400 with a fixed text and goes nowhere, since no person has signed in yet. Caddy passes the path to the server, and its log of a request that it cannot pass on holds the value of no `state` parameter.
- The page signs the person in, shows the list of their companies first, and then "Aktivering": the program's name, the scopes in the order it asked for them, "Avbryt" and "Godkänn & aktivera". The person takes the scopes as they are. The choice of a company there changes nothing of the person's session.
- `getAuthorizationRequest`, `approveAuthorizationRequest` and `denyAuthorizationRequest` take the requests of both kinds of client. `AuthorizationRequest` has a `kind`, `mcp` or `compatible`, and `serviceAccount`, and its `scopes` may be any that a consent can hold. An approval with other scopes than a compatible client asked for gets the new 422 `scopes-as-asked`. The approval makes the consent, which `listConsents` gives, and sends the browser back with a code and the program's `state`.
- A sign-in at the step of a compatible client is an event of Kontoaktivitet and an entry of the behandlingshistorik with the application `compatible-client`, and Kontoaktivitet shows it as "Integration" with the client's name.
- Six scopes have a new Swedish label on every screen that shows a scope: "Kostnadsställe", "Valuta", "Leverantör", "Leverantörsfaktura", "Inbox" and "Arkivplats". Thirteen more scopes, which only a client of the compatible API asks for, have labels in Swedish and English.
- The text of 422 `bankid-session-not-allowed` says that a session from a BankID login approves no client, of either kind.
