# The compatible API

NortFox serves a second API beside `/v1`: the paths and the answers of Fortnox's API, so a program written for Fortnox keeps working with NortFox ([decision 12](../../../../../docs/decisions/0012-compatible-api.md)). This page tells such a program what changes. It is the one page of NortFox that names Fortnox. Everywhere else, NortFox calls it "the established system". The rules of the compatible API are in [docs/api.md](../../../../../docs/api.md#the-compatible-api).

Slice 2e builds this API in six parts. This page grows with each part, and with each later slice that adds an endpoint. Part 1 brings the paths, the errors, the answers on the wire and the first endpoint. Part 2 brings the shared query parameters, paging, the fiscal year, `lastmodified`, the body and the money reader, as [docs/api.md](../../../../../docs/api.md#the-compatible-api) gives them. The login comes with parts 3 to 5: part 3 brings the clients, and part 4a the authorization step. No program can call an endpoint with a token until part 4b brings the token step.

## What changes for a program

- **The addresses.** Fortnox's two hosts become the install's own host, with the same paths:

  | Fortnox | NortFox |
  | --- | --- |
  | `https://api.fortnox.se/3/...` | `https://<your NortFox host>/3/...` |
  | `https://apps.fortnox.se/oauth-v1/...` | `https://<your NortFox host>/oauth-v1/...` |

- **The login** (parts 3 to 5). A system administrator of the company registers the program as a client in NortFox, in a browser session. The program gets a new client id and secret, and logs in once with them, by the same flow as with Fortnox. It starts at `GET /oauth-v1/auth`, with the same parameters. A service account needs the company's tenant id in NortFox, which `DatabaseNumber` of `GET /3/companyinformation` gives.

## The endpoints that exist

| Method and path | Scope | What it calls |
| --- | --- | --- |
| `GET /3/companyinformation` | `companyinformation` | `getCompany`, the same operation as `GET /v1/company` |

## What NortFox does differently

- **JSON only.** A request whose `Accept` allows no JSON gets 400 with 1000030, also one that asks only for XML. Fortnox answers such a request in XML. NortFox may add XML in a slice of its own.
- **`Cache-Control: no-store` on every answer.** Fortnox sends it only at its login. The answers hold company data and personal data, so no cache may keep them. A program does not notice the header.
- **No licence errors.** NortFox sells no licences, so no endpoint refuses a call for one.
- **Every token is looked up on every request** (part 4b). So a revoked consent and a deleted client stop their access tokens at once, not when they expire.
- **The authorization step sends nobody back before the person has signed in** (part 4a). Fortnox sends the browser back to the program's redirect URI when the response type is `token`, when `state` is missing and when a scope is unknown, with `error`, `error_description` and `state`. NortFox shows Fortnox's text in the browser instead, with status 400, so a link to the install can never send a browser to another site. An unknown client and a redirect URI that differs are shown in the browser by both. So a program sees no answer to such a fault, and the person reads it.
- **A PKCE challenge needs `code_challenge_method=S256`** (part 4a). Fortnox lets a challenge with the method `plain`, or with no method, through to its sign-in. NortFox refuses both: such a challenge is the verifier itself, which anyone who sees the link could then use. A program that sends no challenge logs in as before, unless its client requires one.
- **A service account cannot be activated yet.** Until part 5, `account_type=service` gets `Client does not allow service account` for every client.
- **The forms of a client's id and secret** (part 3) **and of a code** (part 4a). A client id is `nfg_` and 8 letters and digits, a secret `nfx_` and 28, and a code `nfe_` and 36 hexadecimal digits in small letters: the lengths of Fortnox's, with NortFox's prefix, so NortFox's scans find a secret that leaks. A program that takes only letters and digits in these fields refuses the `_`.
- **A body past 1 MiB gets 413 Content Too Large, with no body.** That is the HTTP standard's answer, and NortFox's other APIs give it too. It has no error code, and carries `Content-Type: application/json` and `Cache-Control: no-store`, as every answer does. NortFox refuses a `Content-Length` past 1 MiB before it reads a byte, and a body without one once its bytes pass 1 MiB. Fortnox's answer to such a body was not seen, so it may differ. A body that NortFox cannot read still gets 2002115.

## What waits on a check

Where a fact about Fortnox's API was not seen, NortFox takes a default, and changes it once a check shows the fact:

- Which `Accept` values Fortnox refuses. NortFox refuses one that allows no JSON.
- A `Content-Type` that is not JSON with no body. Fortnox refuses such a body on a GET with 1000031, as seen; NortFox refuses a body only, and passes the header alone. A request has a body when `Transfer-Encoding` or a `Content-Length` that is not 0 names one.
- The order of the checks. Fortnox was seen to check the route before the token, and the scope before the query. NortFox checks the `Accept` and the `Content-Type` after the token and the scope. A path id that is not an integer gets 2004968 with the route, before the token. After the format come the query's names, their values, the fiscal year and the body, as the issue sets them. A body past 1 MiB gets its 413 in the body's place. A path id past `integer` gets its answer after the body.
- The authorization step's answers that were not seen. NortFox gives its own English texts to a missing or an unknown `response_type`, a missing `scope`, an `access_type` other than `offline`, an `account_type` other than `service` and a challenge in another form, and refuses a parameter other than `state` that comes twice. The status of each refusal, and the `Content-Type` of the one for a redirect URI that differs, were not read: NortFox gives 400, and `application/json`.
- Which `state` Fortnox refuses after the sign-in. One of 1001 characters, one with letters outside ASCII and one sent twice were seen to reach its sign-in. NortFox takes a `state` of any length that fits in the request's head, keeps the last of two, counts an empty one as none, and refuses one that is not UTF-8 or holds U+0000.
- What a program gets when the person denies it, and when the person's rights do not cover a scope it asks for. NortFox sends the browser back with `error=access_denied` and `state`, and in the second case the documented `error_description=Not licensed for requested scope` too. A scope of a module that NortFox does not have yet stops nobody.
- A path id past PostgreSQL's `integer`. NortFox gives the endpoint's answer for an id that names nothing.
- A bearer token that was revoked. NortFox gives the 401 of a token that names nothing.
- `page=abc` and `offset=abc` on `GET /3/companyinformation`. NortFox refuses them with 2002585, as it refuses `limit=abc`, which was seen.
- A name sent twice with a bad value first, such as `limit=abc&limit=1`. Only the last value counts, as was seen with two good values, so NortFox passes it.
- A negative `limit`, `page` or `offset` past PostgreSQL's `bigint`, such as one of 20 digits. NortFox refuses it with 2001357, as it refuses a positive one, which was seen.
- A page whose rows to skip, (page − 1) × limit, pass `bigint`. NortFox counts it as a page past the last: page 1 again on one list, and 2001889 on another, as the list answers such a page.
- `financialyear` just past PostgreSQL's `integer`, such as `2147483648`. NortFox refuses it with 1000029, as it refuses one of 11 digits, which was seen. The bound is inferred.
- The forms of `financialyeardate` beyond the ones seen. NortFox refuses `2026-6-15` and `2026/06/15` with 2000302.
- Which instant a `lastmodified` time stands for when the clocks change. In the hour that repeats when summer time ends, NortFox takes the first of its two instants. In the hour that is skipped when summer time starts, it takes the same wall time an hour later.
- The forms of a number in a body: an exponent, a leading `+`, spaces, a decimal comma, `-0`. NortFox takes the JSON number grammar, as a number and in a string, so `1e2` is 100 and `-0` is 0. In a string, `"+5"`, `" 5"` and `"1,5"` get 2000996, naming the field. As a number, `+5` and `1,5` are not JSON, so they get 2002115, and a space before a number is JSON's whitespace. A number of more than 34 significant digits, with one more than 34 places from the point, or with an exponent of more than 6 digits, gets 2000996, as a number and in a string. So `1.5e000001` is 15, and `1.5e0000001` gets 2000996.
- A body of whitespace alone. NortFox reads it as an empty body, 2001392.
