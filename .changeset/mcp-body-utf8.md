---
"@nortfox/server": patch
---

`/mcp` reads a message as `/v1` reads a body: JSON in UTF-8, of at most 1 MiB. Bytes that are not UTF-8 get HTTP 400 with JSON-RPC's parse error, `-32700`, and nothing runs, where they became U+FFFD and the call went on. `docs/api.md` gives the rules, under MCP.
