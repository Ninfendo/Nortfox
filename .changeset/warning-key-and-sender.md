---
"@nortfox/server": patch
---

- **The warning before the automatic logout.** Enter on "Fortsätt" leaves the company switcher open behind the warning, with focus back in its search, as Esc does. It closed the switcher before. A click still closes it.
- **`NORTFOX_MAIL_FROM`.** A sender with a quote in the middle of its domain, such as `nortfox@mail.example"".other.example`, stops the server at start, since mail programs disagree on its domain. The server read it as one address before.
