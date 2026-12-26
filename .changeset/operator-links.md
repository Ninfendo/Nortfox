---
"@nortfox/server": minor
"@nortfox/client": minor
---

Whoever runs an install can link to their own privacy notice and terms. NortFox ships no text of its own, and nobody has to accept anything in it.

- Two new settings, `NORTFOX_PRIVACY_NOTICE_URL` and `NORTFOX_TERMS_URL`, each optional and each alone, hold the two addresses. An address is whole and starts with `https://`. A wrong one stops the server at start, with a message that names the setting and does not repeat its value. `deploy/README.md` has them under The privacy notice and the terms, and the compose file passes them on from `deploy/.env`.
- The new operation `getOperatorLinks`, `GET /v1/operator-links`, gives them as `OperatorLinks`: `privacyNotice` and `terms`, each left out while it is not set. Anyone may call it, also before sign-in and through MCP. The client has `getOperatorLinks()` and the type `OperatorLinks`.
- "Hantera NortFox ID" has two new sections: "Data och integritet" links to the privacy notice, and "Avtal och villkor" to the terms. Each is there only when its address is set.
- With a privacy notice set, every invitation mail ends with its address, and its link, "Integritetsmeddelande", is the last line of the invitation page and of the login page. With none set, the mail and the two pages are as before.
- Each link opens in a new tab, and the other site learns nothing of the page it came from.
