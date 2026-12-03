---
"@nortfox/server": minor
"@nortfox/client": minor
---

The server's texts come in Swedish and English, and a server failure carries an error id. `docs/api.md` gives the rules, under Errors.

- The `detail` of every problem, and of each field problem, is in the language of the request's person, their Språk (`sv` or `en`), by REST and through MCP alike. A request that names no person, such as a sign-in from a browser with no session, gets Swedish. Before, every text was English. `title` and `code` do not change, and programs should keep reading `code`.
- A 500 `internal-error` carries `errorId`, a uuid that the server's log of the error holds too, so the install's operator can find the error from the id. The answer holds nothing else of the error. The client's `Problem` type has the new field.
- The invitation's mail and the reset mail are in Swedish, whatever the person's language, and so is the code of a new e-mail address that a recovery code asks for. The code of a new e-mail address that a signed-in person asks for is in that person's language.
- The texts, and the forms of amounts and dates on screen, live in the new package `packages/i18n`. An amount on screen is `-1 234,50` or `-1,234.50`, with the hyphen-minus. In the Swedish form the screens will show the gap between thousands by layout, with no character, so a copied amount such as `-1234,50` pastes as a number into Excel and Google Sheets set to Swedish. Texts outside the screens, such as problem details and mails, write a plain space there. The web app's screens come in the next parts of slice 2d.
