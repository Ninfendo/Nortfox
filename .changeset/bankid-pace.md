---
"@nortfox/server": minor
"@nortfox/client": patch
---

The BankID collects keep BankID's pace and its hint code. No install can set a BankID provider up yet, so every BankID operation still refuses with 422 `bankid-not-configured`. `docs/api.md` gives the rules, under BankID.

- The server asks BankID at most once every two seconds per order, as BankID asks, and the start counts as the first ask. A collect within two seconds of the last ask answers from the order as it is: `pending`, with the hint code that the order kept, and for an order for another device the QR data of its own second. Of two collects at once of a pending order, one asks BankID, and the other answers `pending`, with the hint code that the order kept. Before, both asked BankID, and both of a verification's answered what the order became. Of a sign-in's, when BankID answered complete, one got the session and the other found the order used, or both answered the password step. Two collects at once that bring the nonce of a held order answer as before.
- BankID's answer to the start has no hint code, so the collects in the first two seconds after a start answer `pending` with no hint code. Before, every collect of a pending order asked BankID and gave its hint code.
- A failed order answers `failed` with BankID's failed code at every later collect. Before, only the collect that found the failure gave the code. An order that NortFox failed, such as on a wrong nonce, gives no hint code.
- A verification's QR data counts its seconds from BankID's answer to the start, as a sign-in's does.
