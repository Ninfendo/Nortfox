// SPDX-License-Identifier: AGPL-3.0-only

// Whether the browser is online (docs/design/rules.md, section 5): from
// navigator.onLine and its events. A call that fails while the browser says
// it is offline reads it again, since the event can come after the failure.
// So does a part of the page once it listens: a change between its first
// render and then told it nothing.

import { useCallback, useEffect, useState } from "react";

/** Whether the browser is online, and a way to read it again. */
export function useOnline(): { readonly online: boolean; readonly recheck: () => void } {
  const [online, setOnline] = useState(() => navigator.onLine);
  const recheck = useCallback(() => {
    setOnline(navigator.onLine);
  }, []);
  useEffect(() => {
    window.addEventListener("online", recheck);
    window.addEventListener("offline", recheck);
    recheck();
    return () => {
      window.removeEventListener("online", recheck);
      window.removeEventListener("offline", recheck);
    };
  }, [recheck]);
  return { online, recheck };
}
