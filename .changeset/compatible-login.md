---
"@nortfox/server": minor
---

A program written for the established system can log in to the compatible API for a person, with the client id and the secret that a system administrator registered. `docs/api.md` gives the rules, under The compatible API, and the module's own page says what changes for such a program.

- `POST /oauth-v1/token` trades the code of the authorization step for an access token and a refresh token, and a refresh token for a new pair. The client proves itself with HTTP Basic. The answers and the refusals are the established ones, with their texts and content types.
- The access token is a JWT with the established token's claims, so a program reads the company's number from its `tenantId`. It works for an hour, on the compatible API alone. A refresh token lasts 45 days from its own issue, and is taken again for 60 seconds after its first use, so a program whose answer was lost stays logged in.
- `POST /oauth-v1/revoke` ends a refresh token. The access tokens it gave last out their hour.
- A token acts as its person in the one company of the consent, with the consent's scopes and the person's own rights there. `GET /3/companyinformation` reads the company with it.
- A revoked consent, a deleted client, and a person who is removed, leaves the company, is disconnected from it or deletes the NortFox ID stop the tokens on the next request. Deactivating the person stops them until the person is active again. A code that is used twice stops the tokens it gave.
- Kontoaktivitet shows a consent for such a program given and revoked, and the behandlingshistorik records the program that a change came through.
- An update ends the consents for such programs of people who have left the company since they gave them, or were disconnected and came back.
- Caddy passes the two paths to the server. Its log holds no access token of a request's address, and drops the headers `Access-Token` and `Client-Secret` of a program that still sends the older login.
