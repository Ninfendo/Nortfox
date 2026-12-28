---
---

On an install with BankID set up, a person signs in with the BankID app on the same device as the browser too, and shows the QR code in full screen.

- **On this device.** On a phone or a tablet, "Logga in med BankID" opens the BankID app at once. "Starta BankID-appen" opens it when it did not come by itself, as when the server's answer was slow or the person had left the page meanwhile. On a computer the QR code comes first, and "Öppna BankID på den här enheten" opens the app there. "Använd BankID på en annan enhet" goes back to the QR code.
- **Back from the app.** When the person is done, the app opens NortFox again and the sign-in goes on. When the app opens a new tab, the sign-in goes on in the tab where the person began, and the new one says so. It follows by itself once the person is signed in. At a person's first sign-in with BankID the first tab asks for the password.
- **Full screen.** A press on the QR code shows it as large as the window allows, with the time that is left, "Förläng tiden" and "Stäng". A press on the code, "Stäng" and Esc close it.
- **Help.** "Hjälp att skanna QR-koden" says how to scan the code.
- **When there are too many calls** (429) while BankID waits, the page says so in plain words, "För många försök just nu. Sidan försöker igen av sig själv.", and tries again by itself.
- A double-click on "Verifiera" at the first sign-in with BankID can no longer choose a company in the list that comes next.
- The link that opens the BankID app on a phone or a tablet tells BankID the install's address, and never the page's path. No other link sends the address of a page to another site.
