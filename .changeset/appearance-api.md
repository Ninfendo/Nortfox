---
"@nortfox/server": minor
"@nortfox/client": minor
---

A person's appearance, Utseende, and the login page's methods come in the API and through MCP. `docs/api.md` gives the rules, under The appearance and Signing in.

- `getMyAppearance`, `updateMyAppearance` and `resetMyAppearance` read, save and reset the person's own look: the style, the colours, the mode, the corners, the menu, the fonts, the tables, and Talformat, how amounts look on screen. Each value is an id of the catalogue, never CSS: any other value gets 400 `invalid-value` at its field. A save whose colours fail a contrast pair after the AA adjustment gets 422 `contrast-too-low`, with each failing pair, and nothing is saved. The look holds in every company. A session and a token with the scope `profile` use them.
- `getAppearanceCatalogue` gives every setting's values with their names in the person's language, which fonts have tabular digits, and the locks with their reasons.
- `getLoginMethods` tells anyone which sign-in methods the install has beside the password: BankID only with a provider, and each OIDC provider with its id, name and kind, `google`, `microsoft`, `apple` or `oidc`. It gives nothing secret.
- The server reads a request's language with the session or the token, so a signed-in request runs one query less.
- The screens that use these come in the next parts of slice 2d.
