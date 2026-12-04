---
"@nortfox/server": minor
---

The compatible API's second part: the shared query parameters, paging, the fiscal year, `lastmodified`, the body and the money reader. `docs/api.md` gives the rules, under The compatible API.

- A route checks the query's names, and refuses an unknown one, or one in another case, with 2000588, or ignores it, as its established endpoint does. A name sent twice counts with its last value. `GET /3/companyinformation` checks `limit`, `page`, `offset` and `lastmodified`, and ignores every other name.
- A list pages by `limit`, `page` and `offset`, and answers `MetaInformation` with the total, the pages and the current page. An integer past PostgreSQL's `bigint` gets 2001357, and a page past the last gives page 1 again or 2001889, by the list.
- `lastmodified` is Swedish local time, to the second, whatever time zone the server runs in. `financialyear` and `financialyeardate` pick the company's fiscal year, which the server checks before it reads the body.
- A body is read from its raw text: each amount and rate as an exact decimal, as a number or as a string where the field takes one, never through a float. A body that is not JSON, has no wrapper, names an unknown or read-only field, or holds a number that is none gets the established error, naming the field.
- The behandlingshistorik records a write through the compatible API with the channel `compatible` (migration 0016).
