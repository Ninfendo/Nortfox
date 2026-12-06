---
"@nortfox/server": minor
"@nortfox/client": minor
---

The web app has its login page. It offers the password with its TOTP step, a button for each OIDC provider of the install, and BankID only with a BankID provider. Google, Microsoft and Apple get their brand's button when the install adds the brand's logo file, and NortFox's own button with the brand's title when it does not. A refused OIDC sign-in shows its own text on the form. After the sign-in the company picker's page shows, with "Logga ut från NortFox"; the picker's lists come next. `getLoginMethods` gives `logos`, the brands whose logo file the install serves. The client also exports `@nortfox/client/operation-map`: each operation's method, path, success status and permission, by its id, without the whole API description. Caddy's image now holds the web app's build, compressed when it is built and cached by its hash, with a Content-Security-Policy that lets the page load and connect only to its own origin. An install adds its brand logos in `compose.override.yaml` (deploy/README.md).
