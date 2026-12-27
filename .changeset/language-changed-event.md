---
"@nortfox/server": minor
"@nortfox/client": minor
---

Kontoaktivitet shows when a person changes Språk: "Språk ändrades till svenska" or "Språk ändrades till engelska", in English "Language changed to Swedish" or "Language changed to English". `listMyActivity` gives the new kind of event, `language-changed`, with the new language in `language` (`sv` or `en`) and `ipAddress` when the server knows it. `updateMe` writes it only when the language really changes, and changes made before this version have no event. No migration and no setting changes.
