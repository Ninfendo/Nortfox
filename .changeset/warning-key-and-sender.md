---
"@nortfox/server": patch
---

- **The warning before the automatic logout.** Enter on "Fortsätt" leaves the company switcher open behind the warning, with focus back in its search, as Esc does. It closed the switcher before. A click still closes it. A click also gives focus to a select whose open list the pointer had left, where focus was lost before.
- **Kortkommandon.** When `?` opened it over the open company switcher, "Stäng" leaves the switcher open, with focus back on the link that had it, as Esc does. It closed the switcher before.
- **The collapsed sidebar.** When Shift+Tab takes focus from the company switcher to its button, and Esc, Enter or a click on the button then closes the switcher, the button shows the company's name and organisation number as a tooltip. It showed the initials alone before.
- **`NORTFOX_MAIL_FROM`.** A sender with a quote in the middle of its domain, such as `nortfox@mail.example"".other.example`, stops the server at start, since mail programs disagree on its domain. The server read it as one address before.
