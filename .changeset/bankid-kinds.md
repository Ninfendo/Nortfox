---
"@nortfox/server": minor
"@nortfox/client": minor
---

The BankID operations take the two kinds of order: the BankID app on another device, by the QR code, or the app on this device. This changes the API. No install can set a BankID provider up yet, so every BankID operation still refuses with 422 `bankid-not-configured`. `docs/api.md` gives the rules, under BankID.

- `startBankIdLogin` and `startBankIdVerification` need `kind`, `other-device` or `this-device`. A start without it gets 400 at `/kind`. An order for this device may take `returnPath`, the page that the BankID app returns to.
- The answer gives `kind`, and by the kind `qrData` or `autoStartToken`, never both. An order for another device never gives the auto-start token.
- `collectBankIdLogin` and `collectBankIdVerification` take a body: `{}`, or `{"nonce": "nfn_..."}` once the BankID app has returned with it. A collect with no body gets 415.
- An order for this device completes only with its nonce, in the browser or the session that started it. BankID's address of the device must match the order's public start address of the same family. A private start address, or one of the other family, is not compared, and the server reports that, with no address.
- A personnummer that no NortFox ID holds now fails the order, with 422 `bankid-unknown-person`. Before, the order stayed pending.
- A BankID verification order works only in the session that started it. Another session gets 422 `verification-failed`.
