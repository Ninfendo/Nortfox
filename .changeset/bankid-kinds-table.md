---
"@nortfox/server": patch
---

The table of BankID orders gets ready for the two kinds of order, for the record: nothing changes for users. No install can set a BankID provider up yet, so every BankID operation still refuses with 422 `bankid-not-configured`.

- Migration 0018 gives each BankID order its kind: for another device, by the QR code, or for this device, by the BankID app on the same device. An order for this device keeps the hash of its nonce and the address it started from, sealed under the install key. Every order of the API is still for another device.
- An order for this device that BankID has completed waits in a new held status until its nonce comes back. The database moves it on only with the right nonce, once.
- A BankID verification order is bound to the session that started it, and no other session of the person can collect or use it. The migration deletes the verification orders that are open at the upgrade, since none has that binding. An order lives 10 minutes at most, so a person in the middle of one starts again.
- The rekey command moves the sealed start address to the new key, as it moves the other sealed secrets.
