---
"@nortfox/server": patch
---

`resendInvitation` and `disconnectUserIdentity` send their mail after the commit, beside the server's other work after answers. Before, each held the member's row while its mail went, so the member's other changes waited for a slow mail server, each on a connection of the server's pool, and a burst of them could keep every other company's requests waiting. The mail and the answers are the same. A mail that the mail server refuses no longer makes the call answer 500 and change nothing: the change stays, the server logs the failure without the address, and an administrator sends a new invitation with `resendInvitation`. `inviteUser` still sends its mail before its commit. `docs/api.md` says so, under The users and The invitations.
