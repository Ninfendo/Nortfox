---
"@nortfox/server": patch
---

A BankID sign-in or verification no longer fails when the database makes the server wait just as BankID answers. BankID gives the answer of a signed order once. The server holds the order for 21 seconds, to ask BankID and to write the answer down. When that write waited longer, such as behind another transaction's lock, the server could ask BankID again and get a refusal. The order then failed with 500 `internal-error`, and the person's signature was lost.

- The page now keeps getting `pending`, and the sign-in or the verification goes through once the first write is done.
- When that write never comes, as when the server stopped right after BankID answered, the order stays `pending` and ends at its 10 minutes. The person can cancel it and start again at any time. Before, it failed after 23 seconds.
- The server's log gets one line for each such refusal of BankID's, `The BankID provider's collect failed: invalidParameters (bankid), status 400.`, so a slow database shows there.
- A new migration, `0022_bankid_takeover.sql`, adds one column to the BankID orders. No setting changes, and the API's answers keep their form.
