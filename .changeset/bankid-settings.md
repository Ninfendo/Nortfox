---
"@nortfox/server": minor
"@nortfox/i18n": minor
---

An install can set up BankID with its own BankID agreement and its own certificate (deploy/README.md, BankID).

- Three settings set BankID up: `NORTFOX_BANKID_ENVIRONMENT` (`test` or `production`), `NORTFOX_BANKID_CERTIFICATE_FILE`, the install's PKCS#12 file from BankID Keygen, and `NORTFOX_BANKID_PASSPHRASE_FILE`. Set all three, or none: with none the install has no BankID, as at launch, the login page shows no BankID button, and each BankID operation answers 422 `bankid-not-configured`.
- `NORTFOX_TEST_INSTALL=1` marks a test install, which holds no real person's data. BankID's test environment works only there, since it issues a test BankID for any personnummer. An install with real people uses production.
- The server does not start with a wrong setting, and its message names the setting and the file, never the passphrase: one or two of the three, an unknown environment, the test environment without the mark, a passphrase file that is empty, and a certificate file that is no PKCS#12, does not open with the passphrase, or holds no key or no certificate. A file of old algorithms gets a hint to export it again with modern ones. An expired certificate does not stop the start, so password sign-in goes on.
- `NORTFOX_BANKID_PROVIDER` is gone: any value now stops the start, with a message that names the new settings.
- Within the 30 days before the certificate's end, and after it, the server logs a warning at start and once a day.
- Each BankID order shows a short text in the BankID app: "Logga in på NortFox" at a sign-in, and at a verification what it approves, in the person's language.
- The login page's BankID view comes in a later release (slice 2f, part 5). Until then an install that sets up BankID shows a `Logga in med BankID` button that starts nothing.
