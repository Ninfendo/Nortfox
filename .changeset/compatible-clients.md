---
"@nortfox/client": minor
"@nortfox/server": minor
---

The clients of the compatible API in `/v1` and MCP, and their consents. `docs/api.md` gives the rules, under The clients of the compatible API.

- A system administrator registers a client of the compatible API with `createClient`, in a browser session: a name, one redirect URI (https, or http to a loopback host, with no fragment), the scopes it may ask for, whether it requires PKCE and whether it allows service accounts. NortFox gives it a client id, `nfg_` and 8 letters and digits, and a secret, `nfx_` and 28, shown once and kept only as its hash. `rotateClientSecret` gives it a new secret, and the old one is refused from then on. A token is refused both with 403 `session-required`, and a session from a BankID login with 422 `bankid-session-not-allowed`.
- `listClients`, `getClient`, `updateClient` and `deleteClient` work through the API and MCP, with the new scope `integrations`. A client of another company, a deleted one and an id that names none get 422 `client-not-found`.
- A client registers scopes of `CLIENT_SCOPES`: the established API's 27 scope names but its brand name.
- The new permission `clients:admin` is a system administrator's. A session that chose its company before this release holds it only once it chooses the company again.
- `listConsents` and `revokeConsent` take the consents of the compatible clients too. Each `Consent` has a `kind`, `mcp`, `user` or `serviceAccount`, and its `client` is a `ConsentClient`, which was `OAuthClient`. A consent of a deleted client is listed no more.
- Every person has a user number, `User.number`, unique in the install and never given out again. The migration numbers the existing people in the order they were made.
- The behandlingshistorik keeps each registration, change, new secret and deletion of a client, and each consent of a compatible client given and revoked.
