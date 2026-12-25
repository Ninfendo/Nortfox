// SPDX-License-Identifier: AGPL-3.0-only

// A heading that takes focus when it shows, on a page outside the app
// (docs/design/screens/login.md, sections 1, 7 and 8): the page's own as it
// loads, the secret's when it appears, and the answer's when it takes the
// form's place, so focus never falls to the body. The heading of a page
// that says who is signed in takes focus again when that person changes and
// takes the focused control away, such as "Logga ut från NortFox".

import { useEffect, useRef } from "react";

export interface FocusedHeadingProps {
  readonly text: string;
  readonly level: 1 | 2;
  /** The person that the page says is signed in, or none. */
  readonly person?: string | undefined;
}

export function FocusedHeading({ text, level, person }: FocusedHeadingProps) {
  const own = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    own.current?.focus();
  }, []);
  useEffect(() => {
    if (document.activeElement === document.body) {
      own.current?.focus();
    }
  }, [person]);
  return level === 1 ? (
    <h1 ref={own} tabIndex={-1} className="text-2xl font-semibold outline-none">
      {text}
    </h1>
  ) : (
    <h2 ref={own} tabIndex={-1} className="text-lg font-semibold outline-none">
      {text}
    </h2>
  );
}
