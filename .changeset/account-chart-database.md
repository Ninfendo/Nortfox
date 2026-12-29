---
"@nortfox/server": minor
---

The database is ready for the chart of accounts. No screen and no API operation shows it yet.

- An account can hold a VAT code, an SRU code, a proposed side and text for a new voucher row, and rules for the row's text, cost centre and project.
- An account that a voucher of its year holds a row on can no longer be made inactive. The refusal says how many vouchers there are.
- A new fiscal year can get its accounts from a chart template. NortFox comes with no chart: each install loads its own, and `reference-data/bas-chart.md` says why.
- An account's number is 1 to 9999, and its name is 1 to 200 characters.
