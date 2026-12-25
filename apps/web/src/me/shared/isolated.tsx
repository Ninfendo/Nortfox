// SPDX-License-Identifier: AGPL-3.0-only

// What somebody else wrote, such as the name that an MCP client gave
// itself, a company's name or an account's label, and a text of the page's
// with such a value in it (docs/design/screens/profile.md, section 3; issue
// #148). The value stands in <bdi>, so no character in it can reorder the
// text around it, and in a box of its own that clips what it paints, so
// marks stacked on its letters never cover the page's own words, as on the
// consent page (oauth/consent-page.tsx). The box is as wide as the value,
// and at most as its place, where a longer value goes to a line of its own
// and breaks there.

import type { ReactNode } from "react";

/** What a text holds in the value's place: a character that no text of the page has. */
export const VALUE = "\uFFFC";

/** The box: on the line of the words beside it. */
const OWN_BOX = "inline-block max-w-full overflow-clip align-bottom";

/** A value that somebody else wrote, alone. */
export function Written({ children }: { readonly children: ReactNode }) {
  return <bdi className={OWN_BOX}>{children}</bdi>;
}

export interface IsolatedProps {
  /** The text, written with VALUE in the value's place. */
  readonly text: string;
  /** Whether the whole text is the value's own, such as its quotes: it then stands in the box with the value, and no line breaks between them. */
  readonly inBox?: boolean | undefined;
  readonly children: ReactNode;
}

/** The text, with its children isolated in the place of VALUE. */
export function Isolated({ text, inBox = false, children }: IsolatedProps) {
  const [before, after] = text.split(VALUE);
  return inBox ? (
    <span className={OWN_BOX}>
      {before}
      <bdi>{children}</bdi>
      {after}
    </span>
  ) : (
    <>
      <span data-slot="own-words">{before}</span>
      <Written>{children}</Written>
      {after}
    </>
  );
}
