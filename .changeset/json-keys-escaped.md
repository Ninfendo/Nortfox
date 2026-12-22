---
"@nortfox/server": patch
---

`/v1` and `/mcp` read each key of a body from its own text, as JSON says. Before, Node's `JSON.parse` could give a key written with an escape, such as `"\n"`, the key of an earlier body that holds a backslash and is as long once read, such as `"\\"`. A body whose text holds a backslash is now read by NortFox's own JSON reader, which gives every other value as `JSON.parse` did. A body with no backslash is read by `JSON.parse`, as before.
