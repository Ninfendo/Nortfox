# The compatible API

NortFox serves a second API beside `/v1`: the paths and the answers of Fortnox's API, so a program written for Fortnox keeps working with NortFox ([decision 12](../../../../../docs/decisions/0012-compatible-api.md)). This page tells such a program what changes. It is the one page of NortFox that names Fortnox. Everywhere else, NortFox calls it "the established system". The rules of the compatible API are in [docs/api.md](../../../../../docs/api.md#the-compatible-api).

A program can log in for a person, or as a service account of a company, and call the endpoints below. The shared query parameters, paging, the fiscal year, `lastmodified`, the body and the money reader are built, and the endpoints of later slices use them. Each later slice that adds an endpoint adds it to this page.

## What changes for a program

- **The addresses.** Fortnox's two hosts become the install's own host, with the same paths:

  | Fortnox | NortFox |
  | --- | --- |
  | `https://api.fortnox.se/3/...` | `https://<your NortFox host>/3/...` |
  | `https://apps.fortnox.se/oauth-v1/...` | `https://<your NortFox host>/oauth-v1/...` |

- **The login.** A system administrator of the company registers the program as a client in NortFox, in a browser session. The program gets a new client id and secret, and logs in once with them, by the same flow as with Fortnox. It starts at `GET /oauth-v1/auth`, with the same parameters, trades its code at `POST /oauth-v1/token` for an access token of 1 hour and a refresh token of 45 days, refreshes them there, and gives the refresh token back at `POST /oauth-v1/revoke`. No token, code or client of Fortnox works in NortFox.
- **The tenant id.** The company has another number in NortFox. The access token's `tenantId` holds it, and so does `DatabaseNumber` of `GET /3/companyinformation`. A program that uses client credentials sends this number in the `TenantId` header.
- **A service account.** The program asks for it with `account_type=service`, as with Fortnox, once its client allows service accounts. A system administrator of the company, with the role of owner or admin, activates it in their browser, once. From then on the program gets an access token of 1 hour with `grant_type=client_credentials` and the company's `TenantId`, whenever it needs one, and no refresh token. The account belongs to the company: it works until its consent is revoked or its client is deleted, also when the person who activated it leaves.

## The endpoints that exist

| Method and path | Scope | What it calls |
| --- | --- | --- |
| `GET /3/companyinformation` | `companyinformation` | `getCompany`, the same operation as `GET /v1/company` |
| `GET /3/me` | `profile` | `getMe`, the same operation as `GET /v1/me` |

## What NortFox does differently

- **JSON only.** A request whose `Accept` allows no JSON gets 400 with 1000030, also one that asks only for XML. Fortnox answers such a request in XML. NortFox may add XML in a slice of its own.
- **`Cache-Control: no-store` on every answer.** Fortnox sends it only at its login. The answers hold company data and personal data, so no cache may keep them. A program does not notice the header.
- **No licence errors.** NortFox sells no licences, so no endpoint refuses a call for one.
- **`Id` of `GET /3/me` is a short number, as text.** Fortnox gives 66 letters, digits and dots. NortFox gives the user number, the same one as the access token's `userId`, at most ten digits. A program that keeps the `Id` as text takes it, and it is the same at every login of the same person, and of the same service account.
- **A service account has no e-mail address.** `GET /3/me` gives it `""` as `Email`, where Fortnox gives an address, and its client's name as `Name`. `SysAdmin` is `false` and `Locale` is `null`, as with Fortnox.
- **Every token is looked up on every request.** So a revoked consent and a deleted client stop their access tokens at once, not when they expire. So does the end of the person's membership in the company.
- **A code that is used twice stops its tokens.** Both refuse the second use, with the same text. Fortnox keeps the tokens that the first use gave. NortFox stops them, and those of their refreshes, since a code that comes back may be stolen: that is the OAuth standard's rule (RFC 6749, 4.1.2). The consent stays, so the program logs in once more. A program must send each code once, and never again as a retry.
- **A used refresh token is taken again for 60 seconds.** Fortnox was seen to take a used refresh token again, seconds after its first use, and to give a new pair; for how long it does is not known. NortFox does so for 60 seconds from the first use, so a program whose answer was lost can ask again. After that the token gets `Invalid refresh token`, and nothing else changes. A program keeps the newest refresh token it got.
- **The claims of the access token.** The token is a JWT with the header and the 19 claims of Fortnox's, by the same names, in the same order. `userId`, `tenantId`, `clientId`, `scopes`, `scope`, `jti`, `exp` and `iat` hold NortFox's values. `excludedScopes` and `roles` are empty lists. `rightsAsJson`, `rights`, `appsServerHost`, `authsource`, `id`, `iss`, `aud`, `sub` and `token_type` are empty texts, since the values of Fortnox's were not read. NortFox publishes no key, so a program cannot check the signature.
- **`unsupported_grant_type` is `text/plain;charset=UTF-8`.** Fortnox sends some refusals of the token step as `text/html`. NortFox sends the same types, but this answer repeats what the program sent, so it is never a page on the install's own origin. The status and the body are the same.
- **The authorization step sends nobody back before the person has signed in.** Fortnox sends the browser back to the program's redirect URI when the response type is `token`, when `state` is missing and when a scope is unknown, with `error`, `error_description` and `state`. NortFox shows Fortnox's text in the browser instead, with status 400, so a link to the install can never send a browser to another site. An unknown client and a redirect URI that differs are shown in the browser by both. So a program sees no answer to such a fault, and the person reads it.
- **A PKCE challenge needs `code_challenge_method=S256`.** Fortnox lets a challenge with the method `plain`, or with no method, through to its sign-in. NortFox refuses both: such a challenge is the verifier itself, which anyone who sees the link could then use. A program that sends no challenge logs in as before, unless its client requires one.
- **The forms of a client's id and secret, of a code and of a refresh token.** A client id is `nfg_` and 8 letters and digits, a secret `nfx_` and 28, and a code `nfe_` and a refresh token `nfh_`, each with 36 hexadecimal digits in small letters: the lengths of Fortnox's, with NortFox's prefix, so NortFox's scans find a secret that leaks. A program that takes only letters and digits in these fields refuses the `_`.
- **A body past 1 MiB gets 413 Content Too Large, with no body.** That is the HTTP standard's answer, and NortFox's other APIs give it too. It has no error code, and carries `Cache-Control: no-store` and, under `/3`, `Content-Type: application/json`, as every error there does. The token step and the revoke endpoint have the same limit, and take a form of at most 100 parameters. NortFox refuses a `Content-Length` past 1 MiB before it reads a byte, and a body without one once its bytes pass 1 MiB. Fortnox's answer to such a body was not seen, so it may differ. A body that NortFox cannot read still gets 2002115.

## What waits on a check

Where a fact about Fortnox's API was not seen, NortFox takes a default, and changes it once a check shows the fact:

- Which `Accept` values Fortnox refuses. NortFox refuses one that allows no JSON.
- A `Content-Type` that is not JSON with no body. Fortnox refuses such a body on a GET with 1000031, as seen; NortFox refuses a body only, and passes the header alone. A request has a body when `Transfer-Encoding` or a `Content-Length` that is not 0 names one.
- The order of the checks. Fortnox was seen to check the route before the token, and the scope before the query. NortFox checks the `Accept` and the `Content-Type` after the token and the scope. A path id that is not an integer gets 2004968 with the route, before the token. After the format come the query's names, their values, the fiscal year and the body, as the issue sets them. A body past 1 MiB gets its 413 in the body's place. A path id past `integer` gets its answer after the body.
- The authorization step's answers that were not seen. NortFox gives its own English texts to a missing or an unknown `response_type`, a missing `scope`, an `access_type` other than `offline`, an `account_type` other than `service`, a missing `code_challenge` from a client that requires PKCE or beside a `code_challenge_method`, and a challenge in another form, and refuses a parameter other than `state` that comes twice. The status of each refusal, and the `Content-Type` of the one for a redirect URI that differs, were not read: NortFox gives 400, and `application/json`.
- Which `state` Fortnox refuses after the sign-in. One of 1001 characters, one with letters outside ASCII and one sent twice were seen to reach its sign-in. NortFox takes a `state` of any length that fits in the request's head, keeps the last of two, counts an empty one as none, and refuses one that is not UTF-8 or holds U+0000.
- What a program gets when the person denies it, and when the person's rights do not cover a scope it asks for. NortFox sends the browser back with `error=access_denied` and `state`, and in the second case the documented `error_description=Not licensed for requested scope` too. A scope of a module that NortFox does not have yet stops nobody.
- What the token step answers to a code that is too old or another client's, to another `redirect_uri` and to a wrong or missing `code_verifier`. NortFox gives the text of a code that names nothing. It takes a code whose request had no `redirect_uri` without one, or with the client's registered one.
- What the token step answers to a request that is not well formed: a body that is no form, a parameter that is missing or sent twice, a `code_verifier` that no challenge asked for. NortFox gives 400 `invalid_request` with an English text of its own, as `text/plain;charset=UTF-8`, at the revoke endpoint too. A `scope` sent with a refresh is ignored: the answer names the scopes of the new token, which are the consent's.
- What client credentials get with no `TenantId`, with one that is no number, and with that of a company where the client has no service account. NortFox gives 403 `Tenant does not exist.`, as for a number that names no company, which was seen.
- What client credentials get for a `scope` that the service account does not have. NortFox gives 400 `invalid_scope` with the text `An unsupported scope was requested`, which Fortnox gives for such a scope at the authorization step, as `text/plain;charset=UTF-8`.
- What a call gets when the person's role may not make it. NortFox gives 400 with 2000663, as for a missing scope.
- What a program gets when a person who is no system administrator would activate a service account. NortFox sends the browser back with `error=access_denied`, the documented `error_description=Missing system administrator` and `state`.
- What the revoke endpoint answers for a used refresh token, an access token and another client's token. NortFox gives `{"revoked":true}` and changes nothing, as for a token that names nothing, which was seen.
- When a refresh token's 45 days begin. NortFox counts them from its own issue, so each refresh begins them anew.
- What a new activation with other scopes does to the access tokens of the one it replaces. Those of one with the same scopes were seen to work on. NortFox lets them last out their hour in both cases.
- A path id past PostgreSQL's `integer`. NortFox gives the endpoint's answer for an id that names nothing.
- A path number of more characters than the endpoint takes, or a negative one, such as `01930`, `-1234` and `-1` for an account. NortFox counts the characters as sent, with the sign and the leading zeros, so the first two get 2001452. A shorter one is read as a number, so `0999` is 999, and a negative one names nothing.
- A bearer token that was revoked. NortFox gives the 401 of a token that names nothing.
- `page=abc` and `offset=abc` on `GET /3/companyinformation`. NortFox refuses them with 2002585, as it refuses `limit=abc`, which was seen.
- What `GET /3/me` does with the names of a query. NortFox does as on `GET /3/companyinformation`: it checks `limit`, `page`, `offset` and `lastmodified`, and ignores every other name.
- A name sent twice with a bad value first, such as `limit=abc&limit=1`. Only the last value counts, as was seen with two good values, so NortFox passes it.
- A negative `limit`, `page` or `offset` past PostgreSQL's `bigint`, such as one of 20 digits. NortFox refuses it with 2001357, as it refuses a positive one, which was seen.
- A page whose rows to skip, (page − 1) × limit, pass `bigint`. NortFox counts it as a page past the last: page 1 again on one list, and 2001889 on another, as the list answers such a page.
- `financialyear` just past PostgreSQL's `integer`, such as `2147483648`. NortFox refuses it with 1000029, as it refuses one of 11 digits, which was seen. The bound is inferred.
- The forms of `financialyeardate` beyond the ones seen. NortFox refuses `2026-6-15` and `2026/06/15` with 2000302.
- Which instant a `lastmodified` time stands for when the clocks change. In the hour that repeats when summer time ends, NortFox takes the first of its two instants. In the hour that is skipped when summer time starts, it takes the same wall time an hour later.
- The forms of a number in a body: an exponent, a leading `+`, spaces, a decimal comma, `-0`. NortFox takes the JSON number grammar, as a number and in a string, so `1e2` is 100 and `-0` is 0. In a string, `"+5"`, `" 5"` and `"1,5"` get 2000996, naming the field. As a number, `+5` and `1,5` are not JSON, so they get 2002115, and a space before a number is JSON's whitespace. A number of more than 34 significant digits, with one more than 34 places from the point, or with an exponent of more than 6 digits, gets 2000996, as a number and in a string. So `1.5e000001` is 15, and `1.5e0000001` gets 2000996.
- The forms of a whole number in a body, such as an account's number. NortFox reads a JSON number by its value, so `1.0` is 1 and `1e3` is 1000, and a string of digits, with or without a minus sign, so `"0815"` is 815. Any other value gets 2000995, naming the field, also `"1.0"`, `" 1"`, `true` and a number of more than 34 digits.
- What `""`, `null` and `API_BLANK` do on a boolean, on one of a list of words and on a whole number that must have a value. NortFox counts the first two as left out, and refuses `API_BLANK` as a wrong value.
- A word that is not on a field's list, or in another letter case. NortFox gives 400 with code 0 and the text of a missing field.
- What an error that names a value says for a list or an object. NortFox writes `array` and `object`.
- A body of whitespace alone. NortFox reads it as an empty body, 2001392.
