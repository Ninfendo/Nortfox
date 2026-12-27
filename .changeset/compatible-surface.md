---
"@nortfox/server": minor
---

The compatible API's first part: the established system's API under `/3`, over the same operations as `/v1`, so a program written for it can move with its own code. `docs/api.md` gives the rules, under The compatible API.

- `GET /3/companyinformation` reads the company through `getCompany`, the operation of `GET /v1/company`, and answers in the established shape: `CompanyInformation` with its eleven keys in their order, the tenant id as `DatabaseNumber`, and `""` or `null` for a field that is not filled in.
- Every answer under `/3` is compact JSON, `application/json` with no charset and `Cache-Control: no-store`, with `/` and each character past ASCII escaped as the established API writes them.
- Each error has the established numeric code, shape and fixed text, the same in every language: 2000764 for a path with no route, 2004968 for a path id that is not an integer, 2000311 for no token, 401 for a token that names nothing, 2000663 for a missing scope, 1000030 and 1000031 for a request that is not JSON, and 1000003 for a server error.
- The compatible API reads only `Authorization: Bearer`, never the session cookie, and takes only the tokens of its own login. An API token of `/v1` and an MCP client's token get the 401.
- Caddy passes `/3` and `/3/*` to the server, in their letter case.
