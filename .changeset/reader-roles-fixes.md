---
"@nortfox/server": patch
---

Four fixes of the database roles and the transactions, from the reviews of the ledger core and the API spine.

- `db/database.sql` closes three more functions to every role of ours: `pg_blocking_pids()`, `pg_safe_snapshot_blocking_pids()` and `pg_isolation_test_session_is_blocked()`. They showed which backend waits for which lock, so a reader could see which open transactions belong to one company, and when a change took the company's turn alone. The restore test checks them in every database of the cluster.
- A reader can set the default privileges of the group `nortfox_reader` as well as its own, and `DROP OWNED BY` the reader leaves the group's. `db/README.md` now says so, and gives a superuser's step that sets the group's entries back to PostgreSQL's defaults: after a reader is removed, after a dump is restored into another cluster, or at any time. Never run `DROP OWNED BY nortfox_reader`, which would cut every reader off.
- A reader can keep role settings for any database of the cluster, also one it cannot connect to. `db/README.md`'s step to clear them now resets every one.
- The server's database layer throws when PostgreSQL turns a COMMIT into a ROLLBACK, after a statement failed that the work caught. Before, such a write gave its value as if it were kept. No handler catches a failed statement today.
