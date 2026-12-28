---
"@nortfox/server": patch
---

`/mcp` answers a `tools/list` or an `initialize` whose own parameters break MCP's schema, such as a `cursor` that is not a text, with JSON-RPC's `-32602`, invalid params, as it already did for a `tools/call`. It answered `-32603` before, as if the server had failed. `docs/api.md` names the codes, under MCP.
