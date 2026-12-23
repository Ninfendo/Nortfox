// SPDX-License-Identifier: AGPL-3.0-only

// The loading parts (docs/design/rules.md, section 5; plan 2.9): a place
// that loads shows a skeleton only once it has loaded for 300 ms, so a quick
// answer never flickers; on a refetch the old data stays, with a thin
// progress line at the top of the area. A busy button keeps its label and
// gains a spinner and aria-busy, which packages/ui's Button does. The parts
// are drawing only: the area that loads says aria-busy.

import { Skeleton } from "@nortfox/ui";
import { useEffect, useState } from "react";

/** How long a place loads before its skeleton shows. */
export const SKELETON_AFTER_MS = 300;

/** A skeleton of `rows` rows, shown once its place has loaded for 300 ms. */
export function Loading({ rows = 3 }: { readonly rows?: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const wait = window.setTimeout(() => {
      setShown(true);
    }, SKELETON_AFTER_MS);
    return () => {
      window.clearTimeout(wait);
    };
  }, []);
  return shown ? (
    <div data-slot="loading" aria-hidden className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={`row-${String(row)}`} className="h-9 w-full" />
      ))}
    </div>
  ) : null;
}

/** The thin line at the top of an area while its data is read again. */
export function Refreshing({ active }: { readonly active: boolean }) {
  return active ? <div data-slot="refreshing" aria-hidden className="h-0.5 w-full animate-pulse rounded-full bg-primary" /> : null;
}
