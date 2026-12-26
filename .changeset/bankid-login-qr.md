---
"@nortfox/client": minor
---

The client's `ApiError` has a new field, `retryAfterSeconds`: how many whole seconds the server asks to wait before the next call, from the answer's `Retry-After`. The API gives it with a 429 and a 503. It is undefined when the answer has none, or one of another form, such as a date.
