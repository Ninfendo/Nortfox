# Reference data

Lists that are the same for every company, one file of each per year. A person reads and checks them here. The server does not read them: a migration puts the lists in the database, and a test holds the two equal (`apps/server/src/modules/accounts/vat-codes.db.test.ts`). A change of a list is a new migration and the changed file, in one PR.

| File | What it holds |
| --- | --- |
| `vat-codes/<year>.json` | The VAT codes (Momskod), in the order of the list, each with its box in Skatteverket's VAT return. A code with no box has `null`. The table is `access.vat_codes`. |
| `vat-code-map/<year>.json` | The VAT code that an account number has by default, for a chart with BAS numbering. It copies the established system's own default codes, as recorded from its API on 2026-11-01. The table is `access.vat_code_defaults`. |

Each file names its source in `source` and its form in `format`.
