---
"@nortfox/client": minor
"@nortfox/server": minor
---

A program written for the established system can log in to the compatible API as a service account of a company: a login of its own, which is no person's. `docs/api.md` gives the rules, under The compatible API, and the module's own page says what changes for such a program.

- A system administrator of the company activates the service account once, in the browser: the program sends them to `GET /oauth-v1/auth` with `account_type=service`, once its client allows service accounts. Anyone else's approval sends the browser back with `error=access_denied` and `Missing system administrator`, and makes nothing. A person's consent of a compatible client works as before, beside it.
- `POST /oauth-v1/token` takes `grant_type=client_credentials` with the company's number in the header `TenantId`, and gives an access token of an hour, with no refresh token. A `scope` narrows the token. A number of a company that has not activated the client gets the same 403 as a number of no company.
- The account acts as itself: with the rights that its scopes give, as an integration in the period lock and the behandlingshistorik, which names the account and its program. It works on when the person who activated it leaves the company or deletes the NortFox ID. A revoked consent and a deleted client stop its tokens on the next request.
- `listConsents` gives a service account's consent with the kind `serviceAccount`, and a system administrator revokes it with `revokeConsent`.
- `GET /3/me` tells a program whom its token acts for, a person or a service account, with the scope `profile`. It reads through `getMe`, the operation of `GET /v1/me`. `Me.twoStep` is now optional: a service account has none, and every person has one as before.
- A form at the token step and the revoke endpoint holds at most 100 parameters.
