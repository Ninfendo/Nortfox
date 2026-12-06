---
"@nortfox/server": patch
---

The compatible API reads a request's body once, with a JSON reader of its own that keeps each number's exact text. A body costs a small multiple of a plain `JSON.parse`, about four for 1 MiB of numbers, whether its checks pass or refuse it. Before, a body that passed them was parsed a second time, at fifty or more. The reader takes and refuses what `JSON.parse` does. A value nested deep in a field is now read, as `JSON.parse` reads it, and gets its field's answer, such as 2000996 for a number field, where it got 2002115. `docs/api.md` gives the rules, under The compatible API.
