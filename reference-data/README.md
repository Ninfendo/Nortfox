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

The install's own command loads a template from a file, in the template format or as the BAS chart's spreadsheet from its publisher (The command that loads a template, below).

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
| `terms` | The terms that the chart may be used under. It may have several lines. When the publisher states none, it says so, and where that was read |
| `numbering` | `bas` when the numbers follow the BAS chart's, and `other` when not. With `bas`, an account with no `vatCode` gets the default of its number from the VAT code map when a year is filled |
| `accounts` | At least one account, each number once |
| `accounts[].number` | 1 to 9999 |
| `accounts[].description` | The account's name, 1 to 200 characters, not only white space. It holds the characters that an account's name may hold everywhere: letters of any language, the digits 0 to 9, the space, the no-break space, a line feed, a carriage return, and the signs `'"` `` ` `` `\–:.´’,;^¤#%§£$€¢¥©™°&/()=+-*_!?²³®½@`. The combining diaeresis and ring above are taken too, and no other combining mark. No other kind of space is taken, a tab included |
| `accounts[].active` | Whether the account starts active |
| `accounts[].sru` | Its SRU code, a whole number from 1 to 2147483647. May be left out |
| `accounts[].vatCode` | Its VAT code, one of `vat-codes/<year>.json`. May be left out |
| `accounts[].notForK2` | `true` when the publisher marks the account as not for a company under K2. May be left out. Nothing shows the mark yet |
| `sruSets` | Sets of SRU codes, one per form of the income tax return: `INK2`, `INK3`, `INK4` and `NE`. Each gives an account of the template, by its number, its code. May be left out, and so may each set. When a year is filled, an account with no `sru` of its own gets the code of the company's form |

The name, the version, the publisher and the address each stand on one line, with no control character and with no space first or last. The terms follow the same rule, but for their line breaks.

### The command that loads a template

[deploy/README.md](../deploy/README.md#the-chart-templates) says how an operator runs it. It tells the two kinds of file apart by their first bytes, not by their name. A file is at most 5 MB.

Without `--store` the command reads, checks and shows, and stores nothing. It prints the numbers of accounts and rows, and never an account's name. So a key of a template file that the format does not have shows as `?`. A character that an account's name may not hold is given by its number in Unicode, such as `U+00AD`, since many of them do not show. So is one that stands beside the digits of an account's number in a spreadsheet. Of a file with many faults it prints the first 100, and how many more there are.

| Argument | What it is |
| --- | --- |
| `<file>` | The chart's file |
| `--store` | Stores the template |
| `--name`, `--version-label`, `--publisher`, `--source-address`, `--fetched-on`, `--terms`, `--numbering` | Where a spreadsheet comes from: the fields `name` to `numbering` above, by the same rules. All seven are needed. A file in the template format says them itself, and is refused with one of them |
| `--use-row <account>=<row>` | The row that counts for an account that a spreadsheet gives different names. What the other rows say of that number is left out, so when one of them only has a wrong number, correct it in a copy of the file instead. It may stand more than once, for one account each |
| `--active-numbers <file>` | A file of account numbers, one on each line and nothing else. These accounts start active and the rest inactive, also when a template file says another thing. Each number is an account of the chart, and stands once |

The template keeps the SHA-256 of its file, and what the operator chose: each `--use-row`, and the SHA-256 of the file of `--active-numbers`. Of a copy that the operator has changed, it is the copy's SHA-256, and not the one of the publisher's file. A second run with the same name is held against all of it. When the file, a part of where it comes from, a choice or an account differs, the command says what, changes nothing and exits with 1. Two forms of one name in Unicode are the same name.

**The publisher's spreadsheet** (`.xlsx`) has one sheet, and is read so:

- Column A holds an account and B its name. Column C holds an account under it and D its name. A row may hold one of the two, or both.
- An account is four digits, and the first is not 0. A `#` after them marks it as not for a company under K2 (`notForK2`).
- A row with two digits in column A is an account group. The groups, and the rows above the first one, are left out. The command says which rows above the first group hold an account number and a name all the same: when the row of the first group is written wrong, its accounts are among them.
- White space that holds a line break becomes one space in a name. Nothing else is changed in a name as a spreadsheet program shows it.
- An account that stands more than once with one name is one account. When only some of its places have the `#`, it has the mark, and the command says in which cells. With two names it is refused, until `--use-row` says which row counts. That row alone then gives the name and the mark, and the command says which of the cells that are left out differ in the mark.
- A row with nothing in it is skipped. Any other row is refused, with its number. So are a second sheet, a formula, and a cell that holds a truth value or an error.
- The number format of a cell is not read. When a format shows something else than the cell holds, the command takes what the cell holds, and does not say so: a number without the `#` that the format puts after it, a value that the format hides, and a date as the number that a spreadsheet program keeps for it. The command prints how many accounts are marked as not for K2, to hold against the file.
- What the file holds and a spreadsheet program does not show for another reason is refused: a hidden sheet, a hidden row, and a value in a hidden column or under a merged cell. A row with no height and a column with no width are hidden.
- A file with a password and a file in the old `.xls` form are refused, and so is a form of `.xlsx` that the command does not read. The refusal then says how to save the file again in a spreadsheet program.
- The spreadsheet has no VAT codes and no SRU codes. An account gets its VAT code from the VAT code map when a year is filled, with `--numbering bas`. Every account starts active, unless `--active-numbers` is given.

## What may not be here

No publisher's chart, in any form: not as a file, not pasted as text, and not as a list of its numbers, such as a file for `--active-numbers`. [bas-chart.md](bas-chart.md) says why. A guard reads every file of the repository and fails on one (`scripts/guards/account-charts.ts`).
