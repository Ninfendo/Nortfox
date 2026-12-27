// SPDX-License-Identifier: AGPL-3.0-only

// The loading parts (docs/design/rules.md, section 5; plan 2.9): a place
// that loads shows a skeleton only once it has loaded for 300 ms, so a quick
// answer never flickers; on a refetch the old data stays where it is, with a
// thin progress line at the top of the area, over the gap above it, so no
// row moves when the line comes and goes. A busy button keeps its label and
// gains a spinner and aria-busy, which packages/ui's Button does. The parts
// are drawing only: the area that loads says aria-busy. PageLoading is such
// an area: a whole page that loads, while the session is read, while the
// person's texts come and while the page's file comes, one after the other.
// These are one wait to the person, so its 300 ms count from the first, and
// the skeleton that one of them showed stays in the next. So it is in a part
// of a page that waits for one thing after another, as BankID's view does for
// its file and then for its order's start: it says when the wait began
// (Loading's since). A page whose file needs the connection says so in the
// skeleton's place while the browser is offline, as a list does
// (list-failure.tsx).

import { Skeleton } from "@nortfox/ui";
import { useLayoutEffect, useState } from "react";

/** How long a place loads before its skeleton shows. */
export const SKELETON_AFTER_MS = 300;

/** The skeleton's `rows` rows. */
function Rows({ rows }: { readonly rows: number }) {
  return (
    <div data-slot="loading" aria-hidden className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={`row-${String(row)}`} className="h-9 w-full" />
      ))}
    </div>
  );
}

/**
 * A skeleton of `rows` rows, shown once its place has loaded for 300 ms. In a
 * part of a wait that began before it, `since` is when that was, on the
 * page's clock (performance.now()): the 300 ms count from then, and a
 * skeleton that the part before has shown stays.
 */
export function Loading({ rows = 3, since }: { readonly rows?: number; readonly since?: number | undefined }) {
  const [shown, setShown] = useState(false);
  // Before the browser paints, as PageLoading's, so the skeleton does not blink between two parts.
  useLayoutEffect(() => {
    const left = since === undefined ? SKELETON_AFTER_MS : since + SKELETON_AFTER_MS - performance.now();
    if (left <= 0) {
      setShown(true);
    }
    const wait = window.setTimeout(() => {
      setShown(true);
    }, left);
    return () => {
      window.clearTimeout(wait);
    };
  }, [since]);
  return shown ? <Rows rows={rows} /> : null;
}

/** How long after a page's wait has ended another one is a wait of its own, in milliseconds: the next part of one wait starts as the last one ends. */
const NEXT_PART_WITHIN = 100;

/** When the page's wait began, and when its last part ended, on the page's clock. */
const pageWait = { began: 0, ended: Number.NEGATIVE_INFINITY };

/**
 * A page that loads: nothing for 300 ms, and then a skeleton in the column
 * of the pages outside the frame, with no text, since the person's texts
 * may not have come; or `waitsFor`, what the load waits for, while it
 * cannot go on.
 */
export function PageLoading({ waitsFor }: { readonly waitsFor?: string | undefined }) {
  const [shown, setShown] = useState(false);
  // Before the browser paints, so a skeleton that the wait has shown does not blink when its next part starts.
  useLayoutEffect(() => {
    const now = performance.now();
    if (now - pageWait.ended > NEXT_PART_WITHIN) {
      pageWait.began = now;
    }
    const left = pageWait.began + SKELETON_AFTER_MS - now;
    if (left <= 0) {
      setShown(true);
    }
    const wait = window.setTimeout(() => {
      setShown(true);
    }, left);
    return () => {
      window.clearTimeout(wait);
      pageWait.ended = performance.now();
    };
  }, []);
  return (
    <div data-slot="page-loading" aria-busy={waitsFor === undefined} className="mx-auto w-full max-w-[400px] px-4 py-10">
      {shown && (waitsFor === undefined ? <Rows rows={3} /> : <p className="text-sm text-muted-foreground">{waitsFor}</p>)}
    </div>
  );
}

/** The thin line at the top of an area while its data is read again: out of the flow, just above the area, which is `relative`. */
export function Refreshing({ active }: { readonly active: boolean }) {
  return active ? <div data-slot="refreshing" aria-hidden className="absolute inset-x-0 -top-1 h-0.5 animate-pulse rounded-full bg-primary" /> : null;
}
