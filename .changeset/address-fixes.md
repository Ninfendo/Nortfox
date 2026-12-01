---
"@nortfox/server": patch
"@nortfox/client": patch
---

Three fixes to the e-mail addresses of the user administration. `docs/api.md` gives the rules, under The invitations.

- The server stores every e-mail address in NFC, the work e-mail and the company's e-mail too. An address sent in a decomposed form, such as `a` and a combining diaeresis for `ä`, comes back composed, and a disconnect's invitation, its mail and the new identity get the composed form.
- `resendInvitation` sends the new invitation to the work e-mail address that `updateUser` gave the invited member, and else to the address of their latest invitation, as before. So an administrator who corrects a wrong address and sends a new invitation reaches the right mailbox, and the acceptance keeps that address as the work e-mail. Its description in `openapi.json` and the client says so.
- `disconnectUserIdentity`'s 422 `work-email-not-mailable` now gives the reason its check tests: the work e-mail is not one mailbox with its local part, before the @, in ASCII. An address all in ASCII that is not one mailbox got a reason that said its local part was outside ASCII.
