// SPDX-License-Identifier: AGPL-3.0-only

// Whether a person sees a look and a screen reader reads it: nothing covers
// it, such as a sheet or its scrim, and no ancestor hides it from the
// accessibility tree, as a modal dialog does to the page behind it.

/** What keeps `element` from being seen or read: each point inside it that another element covers, and each ancestor that hides it. Empty when nothing does. */
export function coveredOrHidden(element: Element): string[] {
  const found: string[] = [];
  const box = element.getBoundingClientRect();
  for (const [x, y] of [
    [box.left + 4, box.top + 4],
    [box.left + box.width / 2, box.top + box.height / 2],
    [box.right - 4, box.bottom - 4],
  ] as const) {
    const top = document.elementFromPoint(x, y);
    if (top === null || !element.contains(top)) {
      found.push(`(${String(Math.round(x))}, ${String(Math.round(y))}) is covered by ${top?.outerHTML.slice(0, 80) ?? "nothing"}`);
    }
  }
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    if (node.getAttribute("aria-hidden") === "true" || node.hasAttribute("inert")) {
      found.push(`${node.tagName.toLowerCase()} hides it`);
    }
  }
  return found;
}
