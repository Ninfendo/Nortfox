// SPDX-License-Identifier: AGPL-3.0-only

// A heading that takes focus when it shows, on a page outside the app
// (docs/design/screens/login.md, sections 1, 7 and 8): the page's own as it
// loads, the secret's when it appears, and the answer's when it takes the
// form's place, so focus never falls to the body.

import { useEffect, useRef } from "react";

export function FocusedHeading({ text, level }: { readonly text: string; readonly level: 1 | 2 }) {
  const own = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    own.current?.focus();
  }, []);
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
