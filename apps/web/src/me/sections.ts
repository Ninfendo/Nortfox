// SPDX-License-Identifier: AGPL-3.0-only

// The sections of Hantera NortFox ID, in the order of the side menu
// (docs/design/screens/profile.md, The page): each one's address, its name
// in the side menu and in the document's title, and its heading. A section
// stands here only from the change that builds it, so no entry of the side
// menu opens an empty section, and its address goes to /me before then
// (routes.tsx). Data och integritet and Avtal och villkor each show an
// address that whoever runs the install may have set (getOperatorLinks;
// issue #245), and are there only when it is set. Part 5 of slice 2g builds
// the deletion under Data och integritet, which is then always there.

import type { OperatorLinks } from "@nortfox/client";
import { message, type AnyTextKey, type Message } from "@nortfox/i18n";

/** One of the operator's two links. */
type LinkName = keyof OperatorLinks;

export const SECTIONS = [
  { path: "/me", name: message("me.sections.personal"), heading: message("me.personal.title") },
  { path: "/me/security", name: message("me.sections.security"), heading: message("me.sections.security") },
  { path: "/me/activity", name: message("me.sections.activity"), heading: message("me.sections.activity") },
  { path: "/me/privacy", name: message("me.sections.privacy"), heading: message("me.sections.privacy"), needs: "privacyNotice" },
  { path: "/me/terms", name: message("me.sections.terms"), heading: message("me.sections.terms"), needs: "terms" },
  { path: "/me/about", name: message("me.sections.about"), heading: message("me.sections.about") },
] as const satisfies readonly { readonly path: string; readonly name: Message<AnyTextKey>; readonly heading: Message<AnyTextKey>; readonly needs?: LinkName }[];

/** A section of Hantera NortFox ID. */
export type Section = (typeof SECTIONS)[number];

/** Whether the section is there with these links: it needs none, or the one that it needs is set. */
export function isSet(section: Section, links: OperatorLinks): boolean {
  return !("needs" in section) || links[section.needs] !== undefined;
}

/**
 * The sections that the side menu and "Avsnitt" list. While there is no
 * answer (`links` undefined), as while it is on its way or after it failed,
 * a section that needs a link is listed only when it is `current`, the one
 * that the address names. So the section that shows is always one of the
 * list's: "Avsnitt" has its name, and one link of the side menu is marked.
 */
export function listedSections(links: OperatorLinks | undefined, current: Section): readonly Section[] {
  return SECTIONS.filter((section) => section === current || isSet(section, links ?? {}));
}
