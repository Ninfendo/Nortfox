// SPDX-License-Identifier: AGPL-3.0-only

// A page outside the frame that a change of the session leaves as it is
// (router.tsx), also while the session cannot be read (issue #231;
// docs/design/screens/login.md, section 7). The failed look, or the offline
// bar, then shows in its place, and the page stays mounted under it, hidden:
// its step, what the person has filled in and a call that runs are there
// once the session has been read. Nothing of it shows, is read out or can
// be reached meanwhile, so it names nobody whose session may have ended.
// The look comes first in the document, so the skip link's #content is the
// look's.
//
// A hidden page takes no focus. When it shows again, focus goes to what a
// call answered meanwhile, a message or a refused field; else to where it
// was in the page; and when that has gone, to where the page starts: its
// heading, its message or its first field. So it never falls to the body.

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** What a call's answer brings that takes focus: a message, or a refused field. */
const ANSWER = '[role="alert"][tabindex], [aria-invalid="true"]';

/** Where a page starts: the first of its heading, its message and its fields, whichever takes focus. */
const START = 'main [tabindex="-1"], main input';

export interface KeptPageProps {
  /** What shows in the page's place while the session cannot be read, or undefined. */
  readonly over: ReactNode;
  readonly children: ReactNode;
}

export function KeptPage({ over, children }: KeptPageProps) {
  const own = useRef<HTMLDivElement>(null);
  // The answer that showed and the element that had focus as the page was hidden.
  const before = useRef<{ readonly answer: Element | null | undefined; readonly focused: Element | null } | undefined>(undefined);
  const hidden = over !== undefined;
  useLayoutEffect(() => {
    const answer = own.current?.querySelector(ANSWER);
    if (hidden) {
      before.current = { answer, focused: document.activeElement };
    } else if (before.current !== undefined) {
      const was = before.current;
      before.current = undefined;
      for (const place of [answer === was.answer ? undefined : answer, was.focused, own.current?.querySelector(START)]) {
        (place as HTMLElement | null | undefined)?.focus();
        if (document.activeElement !== document.body) {
          return;
        }
      }
    }
  }, [hidden]);
  return (
    <>
      {over}
      <div ref={own} hidden={hidden} className="contents">
        {children}
      </div>
    </>
  );
}
