// SPDX-License-Identifier: AGPL-3.0-only

// The document's title while a page of Hantera NortFox ID shows (plan G6;
// issue #148): "{section} | Hantera NortFox ID". No other page of the app
// sets one, so the title that stood before comes back when the page goes,
// and the frame and the login page keep theirs. The title changes in the
// same step as the screen, so it never names a page that has gone.

import { useLayoutEffect } from "react";

/** Sets the document's title while the page shows. */
export function useDocumentTitle(title: string): void {
  useLayoutEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}
