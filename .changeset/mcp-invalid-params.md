---
"@nortfox/server": patch
---

`/mcp` answers a request whose parameters break MCP's own schema, such as a `cursor` that is not a text, with JSON-RPC's `-32602`, invalid params. It answered `-32603` before, as if the server had failed. `docs/api.md` says so, under MCP.
