// SPDX-License-Identifier: AGPL-3.0-only

// The sections of Hantera NortFox ID, in the order of the side menu
// (docs/design/screens/profile.md, The page): each one's address, its name
// in the side menu and in the document's title, and its heading. A section
// stands here only from the change that builds it, so no entry of the side
// menu opens an empty section, and its address goes to /me before then
// (routes.tsx). Säkerhet and Data och integritet come later in slice 2g.

import { message, type AnyTextKey, type Message } from "@nortfox/i18n";

export const SECTIONS = [
  { path: "/me", name: message("me.sections.personal"), heading: message("me.personal.title") },
  { path: "/me/activity", name: message("me.sections.activity"), heading: message("me.sections.activity") },
  { path: "/me/about", name: message("me.sections.about"), heading: message("me.sections.about") },
] as const satisfies readonly { readonly path: string; readonly name: Message<AnyTextKey>; readonly heading: Message<AnyTextKey> }[];

/** A section of Hantera NortFox ID. */
export type Section = (typeof SECTIONS)[number];
