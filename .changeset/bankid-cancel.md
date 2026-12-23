---
"@nortfox/server": minor
"@nortfox/client": minor
---

BankID gets cancel, its errors, a collect of the verification without a key, and a limit per login cookie for the sign-in's collects. No install can set a BankID provider up yet, so every BankID operation still refuses with 422 `bankid-not-configured`. `docs/api.md` gives the rules, under BankID.

- Two new operations cancel an order: `cancelBankIdLogin`, `POST /v1/auth/bankid/{orderId}/cancel`, and `cancelBankIdVerification`, `POST /v1/me/verifications/bankid/{orderId}/cancel`. Each takes no body and answers 204. A pending order fails at NortFox and then at BankID; an order that BankID has signed while its nonce has not come, and a sign-in at the first login's password step, fail at NortFox alone. An order that does not work here gets 422. A new start in the same browser or session cancels its earlier orders first.
- BankID's errors answer as issue #153's section 6 says: 422 `bankid-already-in-progress` at a verification's start; 502 `bankid-failed` for BankID's failure, which fails the order at a collect; 503 `bankid-unavailable` with `Retry-After` for BankID's maintenance at a start, and at a collect `pending`, with the third in a row failing the order with 502; and 500 for an error of NortFox's own, which at a collect fails the order, so each later collect of it gets 500 again. Before, every error of the provider answered 500, and a collect left the order pending.
- `collectBankIdVerification` and `cancelBankIdVerification` take no idempotency key. A key that a caller sends is ignored. Before, the collect needed a key, and a repeat with it got 409 `answer-shown-once`. The generated client's `collectBankIdVerification` takes no key.
- `collectBankIdLogin` and `cancelBankIdLogin` count in the bucket of the login cookie they bring, 20 at once and one more a second, beside a cap per address of 300 at once and 10 more a second. Before, they counted in the address's bucket of 20 with every other operation before sign-in, so two people behind one address who signed in at once met 429 now and then. A 429 of the cookie's bucket names the browser's BankID sign-in in its detail, not the address.
- A hint code is letters, 1 to 64. A code of another form, and a pending code on a failed order, are left out of the answer and reported.
- A wrong nonce on a sign-in at the password step fails the order, also when a collect at the same time took the order there. Before, the order stayed at the step.
- A collect's claim holds the order until BankID answers, so a slow answer of BankID's lets no second collect ask BankID about the same order. A collect whose claim waited over a second for the database asks BankID nothing and answers `pending`.
