---
"@nortfox/server": patch
---

A person whose answer from `acceptInvitation` was lost, with the only copy of the new identity's TOTP secret, now has a way back. A system administrator disconnects the identity, which sends a new invitation, or removes the member and invites them again. A new identity that accepts it takes the place of the old one, while the old one never confirmed its TOTP secret and is a member of no company: the old identity is deleted, and its address is free. Before, the new identity got 422 `email-taken`, and the address stayed taken for good. An identity that confirmed its secret, or that is still a member of a company, keeps its address as before.
