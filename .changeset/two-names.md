---
"@nortfox/server": minor
"@nortfox/client": minor
---

A person has a first name, Förnamn, and a last name, Efternamn, in place of one name. `docs/api.md` gives the rules, under Operations, A person's name.

- `completeSetup`, `inviteUser` and `acceptInvitation`'s `newIdentity` take `firstName` and `lastName`, both required, and `updateMe`, and a BankID verification of its change, takes both or neither. Each has 1 to 100 characters on one line, with no space first or last. `name` is a field of none of these bodies any more, so a body that has it gets 400 `unknown-field`. The setup link's body has the two too.
- `User` and `Invitation` keep `name`, the whole name, which NortFox makes of the two with one space between, and give `firstName` and `lastName` beside it when they are known. The history, the mails, the list of users and the user menu show the whole name as before.
- Migration 0023 changes no row. A name from before it stays whole, with no first and last name until the person gives both, since NortFox does not guess how to split it. An invitation from before it still works, and its page starts with both fields empty.
- The invitation page has the two fields, filled from the invitation, and gives a password manager the invitation's e-mail address as the user name. "Hantera NortFox ID" greets the person by the first name, or by the whole name when no first name is known.
