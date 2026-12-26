---
"@nortfox/server": minor
"@nortfox/client": minor
---

On an install with BankID set up, the login page's "Logga in med BankID" now works, by a QR code. A person chooses it, scans the code with the BankID app on another device, and is signed in.

- **The QR code** shows for 5 minutes, with the time that is left. "Förläng tiden" shows for the last 30 seconds and gives 5 minutes again, as often as the person wants. A screen reader hears the time that is left now and then, not each second.
- **BankID's own messages** say what to do in the app, and why a sign-in failed, in Swedish and in English. "Försök igen" starts again, and "Avbryt" cancels at BankID and goes back to the login page.
- **The first time** a person signs in with BankID, the page asks for the password of the NortFox ID once, under "Verifiera med lösenord". After that BankID alone is enough. The personnummer must be on the NortFox ID.
- **When the server or the network fails** the QR code stays and the page tries again by itself, and says so when it has failed for 30 seconds.
- The BankID app on the same device as the browser comes in a later release. Until then a person who signs in on a phone needs the BankID app on another device.
- The refusal of too many BankID calls from one browser (429) has new words in Swedish.

The client's `ApiError` has a new field, `retryAfterSeconds`: how many whole seconds the server asks to wait before the next call, from the answer's `Retry-After`. The API gives it with a 429 and a 503. It is undefined when the answer has none, or one of another form, such as a date.
