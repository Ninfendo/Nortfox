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

import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";

/** An open view: how it closes. */
interface View {
  readonly close: () => void;
}

const views = new Set<View>();

/** Closes every open view that holds a secret, and takes what they show from the page before it returns. */
export function closeAll(): void {
  flushSync(() => {
    for (const { close } of [...views]) {
      close();
    }
  });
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
