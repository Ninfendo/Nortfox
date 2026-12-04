# 4. Licences

Status: accepted, 2026-11-01. Amended 2026-11-02: the API description sits in `packages/client`. Amended 2026-12-03: files of a third party that NortFox keeps unchanged keep their own licence.

## Context

NortFox is free software. When someone runs a changed NortFox as a service, the changes should reach its users. Other programs, closed ones too, should be able to talk to NortFox without worrying about the licence.

## Decision

- NortFox is under the GNU Affero General Public License v3.0 only. Copyright (C) 2026 The NortFox authors. Source files carry `SPDX-License-Identifier: AGPL-3.0-only`.
- Two parts are under the MIT licence: the published API client package (`packages/client`) and the API description (`packages/client/openapi.json`). The one `LICENSE` file in `packages/client` covers both. Their identifier is `MIT`.
- A file of a third party that NortFox keeps unchanged, byte for byte, keeps its own licence. It carries no SPDX line of NortFox's, its source's licence file sits beside it, and a `SOURCE.md` there names where it comes from, with its SHA-256. Today these are shadcn/ui's style files in `packages/ui/vendor/shadcn` (MIT), which the licence check pins by their SHA-256, and the six fonts in `packages/ui/fonts` that are their projects' own files (SIL Open Font License 1.1), which the names check's list pins. Code that NortFox adapts from such a source, such as the components in `packages/ui`, is NortFox's, under the AGPL, and names its source in its second line.

## Consequences

- Whoever runs a changed NortFox for others over a network must offer them the source of that version.
- Any program can use the client and the API description, under any licence.
- `openapi.json` and the client are generated from `packages/contract`. So a contribution to the contract is also offered under MIT for those generated files. The contribution guide will say so.
- A check in CI keeps the identifiers and the licence files in place, and refuses a vendored file that changed.
- The MIT and OFL notices of the vendored files and the fonts travel with them, and the build plugin of `packages/ui` copies each font's licence next to the font in a build.
