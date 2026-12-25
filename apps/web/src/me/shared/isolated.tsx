// SPDX-License-Identifier: AGPL-3.0-only

// A text of the page with a value in it that someone else wrote, such as
// the name that an MCP client gave itself (docs/design/screens/profile.md,
// section 3; issue #148): the value stands in <bdi>, so no character in it
// can reorder the text around it.

import type { ReactNode } from "react";

/** What a text holds in the value's place: a character that no text of the page has. */
export const VALUE = "\uFFFC";

export interface IsolatedProps {
  /** The text, written with VALUE in the value's place. */
  readonly text: string;
  readonly children: ReactNode;
}

/** The text, with its children isolated in the place of VALUE. */
export function Isolated({ text, children }: IsolatedProps) {
  const [before, after] = text.split(VALUE);
  return (
    <>
      {before}
      <bdi>{children}</bdi>
      {after}
    </>
  );
}
