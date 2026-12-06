# 5. Money

Status: accepted, 2026-11-01. Amended 2026-11-02: the compatible API takes amounts and exchange rates in the established API's forms. Amended 2026-11-02 by the owner, in slice 2a: a voucher row stores its debit and its credit separately, as the established API keeps them. Amended 2026-12-03, in slice 2d: the forms of an amount on screen moved to `packages/i18n`, and follow the person's Talformat. Amended 2026-12-04, in slice 2e: the compatible API's reader is built, with its bounds. Amended 2026-12-06, in slice 2e: the compatible API reads a body once, with a JSON reader of its own (#150).

## Context

A JavaScript number is a binary float: `0.1 + 0.2` is not `0.3`. In accounting, one öre wrong is wrong.

## Decision

- Inside NortFox, an amount is a whole number of the currency's minor unit, held as a `bigint`: öre for SEK. Other currencies use their own minor unit from ISO 4217.
- In PostgreSQL, amounts are `bigint` columns.
- On the native API (`/v1`), an amount is a decimal string with a currency code, for example `{"amount": "1234.50", "currency": "SEK"}`. It has no more decimals than the currency has. A JSON number is refused.
- The compatible API ([decision 12](0012-compatible-api.md)) takes and gives amounts in the forms that the established API uses, endpoint by endpoint:
  - It takes an amount as a JSON number, and also as a string where the established endpoint takes one. The established voucher endpoint takes both, such as `200.50` and `"200.50"`.
  - In its answers, each amount has the form that the established endpoint gives it. That is mostly a JSON number, but some answers give a string.
  - It reads each amount from its own text in the request, never through a float, and writes each one in its answers from the exact value.
  - The established API rounds some amounts that have more decimals than it keeps. Each slice's issue records how its established endpoints round, and the compatible endpoint does the same.
- A voucher row stores a debit and a credit, each a `bigint` of zero or more, kept as they were sent. So one row can hold both, as in the established API, where a row sent with debit 10 and credit 4 reads back as 10 and 4. Balances and reports use debit minus credit. In SIE, which has one signed amount per row, a row is that difference: debit positive, credit negative.
- On the native API, exchange rates are decimal strings too, never numbers.
- The compatible API takes and gives an exchange rate in the forms that the established API uses, as it does an amount. It reads the rate like an amount, from its own text, never through a float. The same holds for any other exact decimal in the established API.
- Rounding happens in one place, `packages/engine`, with one named rule for each case (VAT, currency conversion, accruals).
- An amount is never a JavaScript number, anywhere. Nor is an exchange rate.

## Consequences

- Sums are exact. A balance is a sum of `bigint` values.
- Every client of the native API must read decimal strings. The generated client keeps them as strings.
- An amount on the native API fits a `bigint` of the minor unit: for SEK, -92233720368547758.08 to 92233720368547758.07. A larger one is refused with 400 `out-of-range`, as the caller's own input, before it reaches the database.
- The compatible API cannot use a plain JSON parser on a request with money or an exchange rate in it, because that parser turns every number into a float. It reads the raw request text (slice 2e): each number keeps its own text, and a field that takes a number reads it, or a string by the same JSON grammar where the field takes one, as an exact decimal. It takes at most 34 significant digits, none more than 34 places before or after the point, and an exponent of at most 6 digits, and checks the text before it builds any number, so a body of a few bytes such as `1e999999999` cannot make the server build a huge one. Anything else is refused, naming the field ([docs/api.md](../api.md#the-compatible-api)). The body is read once, by a JSON reader of NortFox's own that keeps each number's text in one pass (#150): it takes and refuses what `JSON.parse` does, costs a small multiple of a plain parse, and every check and field reads that one value.
- TypeScript refuses to mix `bigint` and `number`, and the lint rule `restrict-plus-operands` catches an amount glued to a string.
- The forms of an amount on screen come from `packages/i18n` (slice 2d): `formatAmount` writes a `bigint` of a currency's minor unit, and `parseAmount` reads one, in the person's Talformat, `-1 234,50` (space and comma) or `-1,234.50` (comma and point), with the hyphen-minus in both forms, never U+2212 ([design rules, section 1](../design/rules.md#1-numbers-and-dates)). On a screen the gap between thousands of the Swedish form comes from the layout, with no character, so a copied amount pastes as a number; texts outside the screens write the plain space U+0020 (the owner's choice of 2026-12-03). The digits are NortFox's own string work on the `bigint`, never the output of `Intl.NumberFormat`. `packages/engine` keeps only the wire form. Files and exports (SIE, reports, PDFs, the archive) keep their own fixed formats, whatever the person's Talformat.
