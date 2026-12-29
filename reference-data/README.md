# Reference data

What is the same for every company: the lists that follow the year, and the file format of a chart template. A person reads and checks them here.

| File | What it holds |
| --- | --- |
| `vat-codes/<year>.json` | The VAT codes (Momskod), in the order of their boxes, each with its box in Skatteverket's VAT return. A code with no box has `null`. They are the established system's codes as far as they have been read, and one may be missing: the file says so. The table is `access.vat_codes`. |
| `vat-code-map/<year>.json` | The VAT code that an account number has by default, for a chart with BAS numbering. It copies the established system's own default codes, as recorded from its API on 2026-11-01. The table is `access.vat_code_defaults`. |
| `account-charts/made-up.json` | A chart template with made-up accounts, for the tests. No company should keep its books by it. |
| [bas-chart.md](bas-chart.md) | Why the BAS chart is not here, and whose terms its files come under. |

**The two lists of VAT codes.** Each file names its source in `source` and its form in `format`. The server does not read them: a migration puts the lists in the database, and a test holds the two equal (`apps/server/src/modules/accounts/vat-codes.db.test.ts`). A change of a list is a new migration and the changed file, in one PR.

## Chart templates

A chart template is a named, versioned set of accounts that a fiscal year's chart is filled from. Each install loads its own, and NortFox comes with none. A template that is loaded can never be changed or taken away, since a company's year may name it. So a new version of a chart is a new template, with a name of its own ([db/README.md](../db/README.md#chart-templates)).

The command that loads a template is a later part of slice 3a. It will read this format, and the publisher's spreadsheet.

### The template format

One JSON file, in UTF-8. `account-charts/made-up.json` is an example of all of it.

```json
{
  "format": "nortfox-account-chart/1",
  "name": "Påhittad kontoplan 2026",
  "versionLabel": "1.0",
  "publisher": "Påhittade kontoplaner",
  "sourceAddress": "https://example.com/pahittad-kontoplan-2026.json",
  "fetchedOn": "2026-01-02",
  "terms": "Påhittad för NortFox tester.",
  "numbering": "bas",
  "accounts": [
    { "number": 1930, "description": "Bankkontot Eken", "active": true },
    { "number": 2222, "description": "Buffert för dåliga år", "active": false, "sru": 9222, "vatCode": "MF", "notForK2": true }
  ],
  "sruSets": { "INK2": { "1930": 2102 }, "NE": { "1930": 5102 } }
}
```

| Field | What it holds |
| --- | --- |
| `format` | `nortfox-account-chart/1` |
| `name` | The template's name, 1 to 100 characters, unique in the install. A year that is filled from it shows this name as its chart. |
| `versionLabel` | The version, as the publisher prints it |
| `publisher` | Who publishes the chart |
| `sourceAddress` | Where the file was fetched |
| `fetchedOn` | The day it was fetched, `YYYY-MM-DD` |
| `terms` | The terms that the chart may be used under. It may have several lines |
| `numbering` | `bas` when the numbers follow the BAS chart's, and `other` when not. With `bas`, an account with no `vatCode` gets the default of its number from the VAT code map when a year is filled |
| `accounts` | At least one account, each number once |
| `accounts[].number` | 1 to 9999 |
| `accounts[].description` | The account's name, 1 to 200 characters, not only white space. It holds the characters that an account's name may hold everywhere: letters of any language, the digits 0 to 9, spaces, line breaks, and the signs `'"` `` ` `` `\–:.´’,;^¤#%§£$€¢¥©™°&/()=+-*_!?²³®½@`. The combining diaeresis and ring above are taken too, and no other combining mark |
| `accounts[].active` | Whether the account starts active |
| `accounts[].sru` | Its SRU code, a whole number from 1 to 2147483647. May be left out |
| `accounts[].vatCode` | Its VAT code, one of `vat-codes/<year>.json`. May be left out |
| `accounts[].notForK2` | `true` when the publisher marks the account as not for a company under K2. May be left out. Nothing shows the mark yet |
| `sruSets` | Sets of SRU codes, one per form of the income tax return: `INK2`, `INK3`, `INK4` and `NE`. Each gives an account of the template, by its number, its code. May be left out, and so may each set. When a year is filled, an account with no `sru` of its own gets the code of the company's form |

The name, the version, the publisher and the address each stand on one line, with no control character and with no space first or last. The terms follow the same rule, but for their line breaks.

## What may not be here

No publisher's chart, in any form: not as a file, not pasted as text, and not as a list of its numbers. [bas-chart.md](bas-chart.md) says why. A guard reads every file of the repository and fails on one (`scripts/guards/account-charts.ts`).
