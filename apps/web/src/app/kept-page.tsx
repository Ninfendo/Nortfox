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
// A hidden page takes no focus, so focus goes to what shows over it: the
// look, or the place of the offline bar. The next Tab then goes on from
// there. Else it would go on from the hidden field, past the look and out
// of the page. So it does too when another look takes the place of the
// first one, or the offline bar comes back, and focus is nowhere. When the
// page shows again, focus goes to what a call answered meanwhile, and that
// shows: a message or a refused field that was not there when the page was
// hidden, or the code's field of a next step that was not. Else it goes to
// where it was in the page; and when that has gone, to where the page
// starts: its heading, its message or its first field. So it never falls to
// the body. What was there then is held weakly: the page may drop a view
// while it is hidden, as when the browser leaves it, and a view may show a
// secret (me/shared/secret-views.ts).
//
// The hiding does not reach what such a page draws outside itself in the
// document, over everything, such as a dialog or an open list. Its owner asks
// useCovered, and takes it from the screen meanwhile (me/shared/over-page.ts).

import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";

const Covered = createContext(false);

/** Whether the page that the caller stands in is hidden now, with something else in its place. */
export function useCovered(): boolean {
  return useContext(Covered);
}

/** Where a page or a look starts: the first of its heading, its message and its fields, whichever takes focus. */
const START = 'main [tabindex="-1"], main input';

/** Moves focus to an element, when there is one and it shows, and says whether focus is on the page then. */
function focuses(place: Element | null | undefined): boolean {
  (place as HTMLElement | null | undefined)?.focus();
  return document.activeElement !== document.body;
}

export interface KeptPageProps {
  /** What shows in the page's place while the session cannot be read, right before it on the page (router.tsx), or undefined. */
  readonly over: ReactNode;
  readonly children: ReactNode;
}

export function KeptPage({ over, children }: KeptPageProps) {
  const own = useRef<HTMLDivElement>(null);
  // As the page was hidden: the element that had focus, the code's field, and then the answers that were there.
  const before = useRef<readonly (WeakRef<Element> | null)[] | undefined>(undefined);
  const hidden = over !== undefined;
  // Each look that shows, another one after a try that failed too, and the page once it shows again.
  useLayoutEffect(() => {
    // What a call's answer brings that takes focus: a message, a line that stands for one (data-answer), or a refused
    // field. Once the page shows again, the look has gone: these are the page's own.
    const answers = [...document.querySelectorAll("[role=alert][tabindex], [data-answer], [aria-invalid=true]")];
    // The field of a one-time code is an answer too when it is new, as in a sign-in's next step. One that was there is
    // so only when it is refused.
    const code = document.querySelector("[autocomplete^=one]");
    if (hidden) {
      before.current ??= [document.activeElement, code, ...answers].map((one) => one && new WeakRef(one));
      const look = own.current?.previousElementSibling;
      if (look?.contains(document.activeElement) !== true) {
        focuses(look?.querySelector(START) ?? look?.querySelector("main"));
      }
    } else if (before.current !== undefined) {
      const [focused, codeThen, ...were] = before.current.map((one) => one?.deref());
      before.current = undefined;
      [...answers.filter((answer) => !were.includes(answer)), code === codeThen ? null : code, focused, document.querySelector(START)].some(focuses);
    }
  }, [hidden, over]);
  return (
    <div ref={own} hidden={hidden} className="contents">
      <Covered value={hidden}>{children}</Covered>
    </div>
  );
}
