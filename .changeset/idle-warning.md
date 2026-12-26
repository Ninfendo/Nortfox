---
"@nortfox/server": minor
"@nortfox/client": minor
---

The web app warns before it signs a person out for inactivity. Two minutes before the end, on every page where someone is signed in, a dialog says "Du loggas snart ut" with the time left, which counts down, and one button, "Fortsätt", which has focus. "Fortsätt", or Esc, keeps the person signed in, and leaves the page and what is typed on it as they were. Work in another tab of the same browser counts too, and closes the dialog. With no answer the page logs out, drops the company's data and shows the login page, also when the server cannot be reached. When the network comes back, the page reads again only what had failed or waited, so a network that comes and goes does not keep a session with nobody there. The session that `getSession` and `selectCompany` answer has a new field, `idleTimeout`: how many minutes without a request end this session, 15, 30, 60, 120 or 480, as the server counts it. It is the membership's "Utloggning efter inaktivitet" in a company, 120 with no company, and at most 120 after a sign-in with BankID.
