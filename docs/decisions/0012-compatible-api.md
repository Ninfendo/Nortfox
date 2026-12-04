# 12. The compatible API

Status: accepted, 2026-11-02. Amended 2026-11-02: the adapter's two PRs need no owner-ok label. Amended 2026-12-04, in slice 2e: not every established endpoint refuses an unknown query name; the company read and the read of the locked period ignore one, as the live checks of 2026-12-02 showed.

## Context

Many companies and their accountants use programs that talk to the established Swedish accounting system through its API, the established API. A company that moves to NortFox should keep those programs. The owner chose that NortFox's API should work as a drop-in replacement for the established API, with more on top.

## Decision

- NortFox has a second API surface, the compatible API. It follows the established API: its paths, its resource and field names, its JSON shapes, its paging, its query parameters, its error format and codes, and its login flow ([decision 8](0008-authentication.md)). The query parameters are the ones the established API shares across its endpoints: the choice of fiscal year (`financialyear` and `financialyeardate`), `lastmodified`, the filters and the sorting.
- A voucher booked with no fiscal year goes into the company's default year, as one booked through the established API goes into its preselected year ([plan, slice 3b](../plan.md#5-build-order)). That the preselected year is the year marked as the default is likely but not confirmed, and which year a read with no year uses is open. 3b's issue settles both.
- A query parameter that an endpoint does not take is handled endpoint by endpoint, as the established API handles it. Each compatible endpoint does what its established endpoint does, and its tests pin only what was seen there:
  - Some endpoints refuse an unknown or wrongly cased name, such as `foo=bar` or `FinancialYear`, with the established error, as the voucher list does.
  - Others ignore it, whatever its value. The company read checks the values of `limit`, `page`, `offset` and `lastmodified`, and ignores every other name. The read of the locked period ignores every name tried but `limit` and `lastmodified`, whose values it checks, and `financialyear` also with a year that does not exist; 3b builds it.
- An integration that works with the established API then keeps its own code. It changes its addresses and its client credentials, and logs in once with the new client. A service account also gets its company's tenant id in NortFox.
- One operation registry ([decision 3](0003-contract-first-rest-and-mcp.md)) serves the native API under `/v1`, the compatible API and MCP. A compatible endpoint maps its request onto an operation in the registry, and the operation's answer back onto the established API's shape. So each rule is enforced once, and every permission and every database check is the same on each surface.
- The compatible API takes and gives money and exchange rates in the forms that the established API uses: a JSON number, and a string where the established endpoint takes or gives one ([decision 5](0005-money.md)). It reads each one exactly, from its own text in the request, never through a float. It writes each one in its answers from the exact value.
- The native API stays as decided: contract first, money as decimal strings, problem details and idempotency keys. What the established API lacks is on `/v1` and in MCP only.
- The compatible API starts in slice 2e of the [plan](../plan.md#step-2-the-foundation). That slice builds its shared parts: the routing, the paging, the query parameters, the error format and codes, the money reader, the login flow and the registration of its clients. It also adds the compatible endpoints for the operations of the slices before it. No slice before 2e ships a compatible endpoint.
- From 2e on, each slice that adds an operation the established API also has adds its compatible endpoint in the same PR.
- The two surfaces over one registry, with a compatible endpoint in each slice, are the starting design. The owner may change it.
- The compatible API is an adapter. Its code lives in one folder, named by a neutral id, and its one docs page lives in that folder. That folder is the second exception to the names rule ([decision 11](0011-names-policy.md)): inside it, the adapter may name the established system.
- Before the folder, the names check learns that a marker exempts only the established system's name ([decision 11](0011-names-policy.md)).
- The folder comes in two PRs, in this order, because the names check reads the marker allowlist from `main` ([decision 11](0011-names-policy.md)):
  1. A PR adds only the folder's line to the marker allowlist, with the file's header brought up to date. It has no marker and no text that names the established system.
  2. After that PR merges, the slice's PR adds the folder, its `.protected-name-ok` marker and its content, the docs page included.

  In one PR, the new marker would fail the names check, because its line is not on `main` yet.
- The public tests of the compatible API use hand-written fixtures with made-up data. The parity tests, which compare NortFox with the established system itself, are kept outside this repository. Public CI never calls the established system.

## Consequences

- An integration written for the established API works with NortFox, for the operations that NortFox has, once it has NortFox's addresses and its own client there and has logged in once.
- A rule cannot differ between the surfaces, because each calls the same operation.
- Outside the adapter's folder, nothing names the established system. Nothing from the folder that names it reaches `openapi.json`, the client, `packages/i18n`, `docs/system` or a changeset.
- Both PRs that add the folder use neutral words in their titles, bodies, branch names, commits and changesets, because a squash merge copies the title and body into `main`.
- Caddy passes the compatible API's paths and its login paths to the server, as it does `/v1` ([decision 7](0007-self-hosting-and-backups.md)).
- A compatible endpoint keeps two promises: its operation's rules, and the established API's shape. Its tests pin the shape.
