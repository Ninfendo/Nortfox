// SPDX-License-Identifier: AGPL-3.0-only

// The open views of /me that hold a secret or a typed password, such as the
// verification dialog, the authenticator's key and the recovery code
// (docs/design/rules.md, section 3; plan 2.18, G11; issue #148, Shown once).
// Each gives its close function while it is open, and drops what it holds
// when it closes. They all close when the browser leaves the page: it may
// keep the page as it stands for Back and Forward, and the page it keeps
// must hold no secret. They close too before the page leaves for a provider.
// React writes the page anew before closeAll returns, so what they held is
// gone from the document by then.
//
// A secret that an answer brings is gone from the page's memory by then too.
// React keeps the state from before a change until it draws the view's place
// again, and on a page that the browser keeps nothing does. So the state
// holds the answer in a box, and the view's close empties the box. A view
// that goes with its section, or with the session, does not close. A call of
// its own that runs then, such as the check of a code, holds what the view
// held until it has its answer. So the box is emptied then too. What the
// person has typed is a text, which no box empties. So closeAll closes twice:
// React keeps two copies of a form that stays on the page, such as "Byt
// lösenord", and writes one of them at a time. It also keeps the last text
// field that had the focus, though it has gone from the page, so such a field
// is emptied as it goes (shared/fields.tsx).

import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";

/** What an answer brought that an open view shows: the view's close puts an empty one in its place, and so does useSecretBox. */
export interface SecretBox<T> {
  secret: T;
}

/** An open view: how it closes. */
interface View {
  readonly close: () => void;
}

const views = new Set<View>();

/** Closes every open view that holds a secret, and takes what they show from the page, and from both of React's copies of it, before it returns. A view that stays on the page is told twice. The page stands where it stood, for a person who comes back to it, whatever has the focus then. */
export function closeAll(): void {
  const top = window.scrollY;
  for (let copy = 0; copy < 2; copy += 1) {
    flushSync(() => {
      for (const { close } of [...views]) {
        close();
      }
    });
  }
  // The browser moves to a field that has the focus as it lays the page out anew. A call that names one side alone waits for that, and one to the page's corner does not.
  window.scrollTo({ top });
}

// The browser leaves the page: this file loads with the pages of /me, and listens from then on.
window.addEventListener("pagehide", closeAll);

/** Adds an open view, until the function that it gives back is called. */
function opened(close: () => void): () => void {
  const view = { close };
  views.add(view);
  return () => {
    views.delete(view);
  };
}

/** A view that holds a secret while it is open: `close` closes it and drops what it holds, and is undefined while it is closed. */
export function useSecretView(close: (() => void) | undefined): void {
  useLayoutEffect(() => (close === undefined ? undefined : opened(close)), [close]);
}

/**
 * Empties the box of the view that calls this as the view leaves the page,
 * whatever holds the box still. React's StrictMode, in development, takes the
 * effects of a view that stays away too, and gives them back at once: the box
 * is emptied only when they have not come back.
 */
export function useSecretBox<T>(box: SecretBox<T>, empty: T): void {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      queueMicrotask(() => {
        if (!here.current) {
          box.secret = empty;
        }
      });
    };
  }, [box, empty]);
}
