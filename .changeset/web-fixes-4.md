---
"@nortfox/server": patch
"@nortfox/client": minor
---

The web app has one focus ring colour, and the ring and a field's border show with at least 3:1 on every surface that a control sits on, in every style, theme colour and mode. The company switcher and the user menu have the same ring as every other control. That holds for "Visa lösenord" inside its field too, also when Chrome or Edge has filled in the password, and for the red border of a field with an error, which was too weak in dark mode. A field in the styles Luma and Rhea has a border, which it did not have, and a switch that is off shows as clearly there as in the other styles. In Lyra the ring of a menu's entry and of an option in a list shows on all four sides. A saved look keeps its choices: only these adjusted colours move.

- A click in an amount puts the caret beside the digit that was clicked, on the side that was clicked, also when the mouse moves a little in the click and when the click, or a finger's tap, brings the window back.
- A choice in Utseende keeps what another window saved before, also when the person goes to another page or company right after it, unless the values cannot be read. A choice of the base colour changes no other setting. A choice made right before the tab closes or reloads is saved too, over the values that the window has; Firefox before 133 may lose it.
- Tab scrolls a control in Utseende and Mitt utseende far enough in that its whole focus ring shows. Mitt utseende does not scroll sideways with a large font in the browser, also in dark mode and after a save that failed. A closed list grows with a text that takes more lines, in every style and browser, and in Mira a name in the open list leaves room for its check.
- "Utseende" and "Kortkommandon" in the user menu keep the focus that they take, in a window of any width, also when the menu is the last to close.
- The warning before the sign-out for inactivity keeps its offline bar readable, in a low window too, and in a narrow one with a large font, where it scrolled sideways: why "Fortsätt" cannot be pressed stands under it, clear of the button and of the bar, where the window has the room, and the button stays in view when the browser goes offline.
- A dialog stands on whole pixels, so its lines and the borders of its fields are sharp on a screen at 100 %.
- On Hantera NortFox ID, "Hoppa till innehållet" stands over the page when it shows, and the tip with a long company name does not stop a press on "Logga ut". Kontoaktivitet shows a quotation mark in a program's name as an apostrophe also when a combining sign or an invisible character stands beside it, and a combining sign, a small raised letter or bracket, or a sign of sheet music or of another script that reads as a quotation mark too.
- The client takes the option `keepalive` with a call, for a page that is about to go: the browser sends the call on after the page has gone.
