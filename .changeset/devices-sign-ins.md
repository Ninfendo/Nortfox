---
"@nortfox/server": minor
"@nortfox/client": minor
---

Every sign-in is on a device, and Kontoaktivitet says when the device was a new one.

- **A device is one browser for one person.** A sign-in with BankID or with a linked account is on one too, which only a sign-in with a code was before. For a device NortFox saves its times and two codes from fixed lists, such as `chrome` and `windows`, and never the browser's own text.
- **The code from the app** is asked for as before. A sign-in with BankID or a linked account sets the device cookie only in a browser that holds none. It never lets a sign-in with the password skip the code, and never moves the 90 days.
- **At the upgrade,** a session from BankID or a linked account that is open ends, once, and its person signs in again. A session from a password goes on. The migration is 0028, and no setting changes.
- **Kontoaktivitet is shorter,** as the established page is: it has no line for a sign-in on a known device or for a logout, and none for a sign-in from before the upgrade, unless it failed. A sign-in on a new device reads "Inloggning på en ny enhet", in English "Sign-in on a new device", and a list with no line "Inga händelser att visa." So a sign-in that is not the person's own is easy to find.
- **`listMyActivity` takes `list`.** `short` gives the 100 latest of the events that the page lists. Without it, or with `full`, the answer is as before: the 100 latest of every kind. A sign-in on a new device says so in `device`, with `browser` and `platform`, so a program that checks the answer against its own copy of `openapi.json` needs the new one. The server keeps the 100 latest of the short list beside the 100 latest of every kind.
- The client's `listMyActivity()` takes its input first and its options second, as in `listMyActivity({ list: "short" }, options)`. A call with options alone now gives them second.
