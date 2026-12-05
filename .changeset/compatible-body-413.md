---
"@nortfox/server": patch
---

The compatible API answers a body over 1 MiB with HTTP 413 Content Too Large and no body, by the HTTP standard, where it gave 400 with 2002115. A `Content-Length` over 1 MiB is refused before the body's reader takes a byte, and a body without one once its bytes pass 1 MiB; the reader stops there. A body of exactly 1 MiB is read as before. The 413 comes in the body's place among the checks, and carries no problem details. A body that cannot be read still gets 2002115. `docs/api.md` gives the rules, under The compatible API.
