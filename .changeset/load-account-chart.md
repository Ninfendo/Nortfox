---
"@nortfox/server": minor
---

An install can now load a chart of accounts from a file, with a command of its own. It takes the BAS chart as its publisher's spreadsheet, or a file in NortFox's own template format. The command first shows what it would store, and stores it only when you add `--store`, since a stored chart can never be changed. You can give it a list of the accounts that start active. `deploy/README.md` (The chart templates) says how to run it. No screen shows the chart yet.
