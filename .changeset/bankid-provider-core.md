---
"@nortfox/server": patch
---

The first part of the BankID provider, for the record: nothing changes for users. No install can set the provider up yet, so the login page shows no BankID, and every BankID operation still refuses with 422 `bankid-not-configured`.

- The server holds a provider for BankID's relying party API version 6.0, over mutual TLS. It trusts only the root of the chosen environment, BankID's production or test root, which the code pins by their SHA-256. It reads only the fields of BankID's answers that it needs.
- A provider's error reaches a log only as its code and HTTP status, never with BankID's own text.
- A BankID start whose request has no address is refused before the provider, with 500. A server behind Caddy, or on its own socket, always has one.
- The tests run the provider against a local stand-in for BankID's API, whose certificates the `openssl` command makes at test time. No test reaches BankID.
