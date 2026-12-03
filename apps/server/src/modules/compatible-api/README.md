# The compatible API

NortFox serves a second API beside `/v1`: the paths and the answers of Fortnox's API, so a program written for Fortnox keeps working with NortFox ([decision 12](../../../../../docs/decisions/0012-compatible-api.md)). This page tells such a program what changes. It is the one page of NortFox that names Fortnox. Everything else calls it "the established system".

Slice 2e builds this API in six parts. This page grows with each part, and with each later slice that adds an endpoint.

## What changes for a program

- **The addresses.** Fortnox's two hosts become the install's own host, with the same paths:

  | Fortnox | NortFox |
  | --- | --- |
  | `https://api.fortnox.se/3/...` | `https://<your NortFox host>/3/...` |
  | `https://apps.fortnox.se/oauth-v1/...` | `https://<your NortFox host>/oauth-v1/...` |

## The endpoints that exist

| Method and path | Scope | What it calls |
| --- | --- | --- |
| `GET /3/companyinformation` | `companyinformation` | `getCompany`, the same operation as `GET /v1/company` |
