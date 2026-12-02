---
"@nortfox/server": patch
---

Three fixes of login from the earlier reviews.

- A member's approval of an MCP client that waits while a system administrator disconnects the member no longer holds the client. So the client's logins in other companies, its new authorization requests and their approvals, no longer wait for the disconnect's mail.
- A client that closes its connection before its request's body ends is no longer logged as "The server failed". That holds for the OAuth token, revocation and registration endpoints, every `/v1` operation that takes a body, and `/mcp`.
- A person's raise of their own "Utloggning efter inaktivitet", with `updateMyMembership`, or with `updateUser` on their own membership, now holds for the session that sent it, also when another request of that session is noted under the old idle time while the raise runs.
