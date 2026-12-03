---
"@nortfox/server": patch
"@nortfox/client": patch
---

A refused OIDC sign-in comes back to a page, and the OIDC docs say what the code does.

- **A refused OIDC sign-in.** `startOidcLogin` and `completeOidcLogin` no longer answer a refusal by a rule with 422 and problem JSON, which a browser that navigated there showed as it was. The browser goes with 303 to a page of the web app that shows the refusal, with its code alone in `error`: the MCP client's consent page, `<origin>/oauth/authorize?request=<id>&error=<code>`, while the authorization request that the sign-in started from lives and this browser started it; else the login page, `<origin>/login?error=<code>`. The code is `oidc-not-configured`, `sign-in-failed` or `oidc-account-not-linked`. The answer sets no cookie, and the refusal writes what it wrote before. `oidc-account-not-linked` is no longer a problem code. A field problem of the address still gets 400 problem JSON, and so do 403, 429, 500 and 503, since no rule refused it. The established system has no OIDC sign-in, so this is NortFox's own.
- **`startOidcLogin` refuses a query parameter it does not declare** with 400, as every other operation does. Only `completeOidcLogin`, where a provider brings the browser back, ignores the parameters it does not declare.
- **Apple's form POST** checks only the code, the error and the state, as before: `docs/api.md` now says so. Any other field may come twice or be of any length.
