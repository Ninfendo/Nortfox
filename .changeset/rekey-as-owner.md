---
"@nortfox/server": patch
---

The rekey command now runs as the owner role, `nortfox_owner`, with the migrate step's settings and password, and no longer as the app role. Migration 0015 takes its four functions from the app role, so no query of the app can list the sealed TOTP secrets, BankID QR start secrets or OIDC code verifiers. `deploy/README.md` gives the new command: a container of its own of the migrate step, with the key files for that run alone. Connected as any other role, the command stops before it reads or writes anything, and says which role it needs.

- When the command retires an old key id, it now says to keep a copy of that key's file off the host as long as a backup from before the retirement is kept, since a restore to such a backup needs it. Before, it said the file could go.
