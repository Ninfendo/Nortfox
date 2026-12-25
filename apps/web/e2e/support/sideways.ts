// SPDX-License-Identifier: AGPL-3.0-only

// What scrolls sideways on a page at its width (issue #13, I36; D54), which
// the specs of the layout read (layout.spec.ts). A page that is wider than
// the window scrolls, and so does a part that scrolls on its own inside a
// page that does not, such as the frame's content area or a wide table.

import type { Page } from "@playwright/test";

/**
 * What scrolls sideways at the page's width: the document, wider than the
 * window, and each part that scrolls on its own and is wider than its box,
 * such as the frame's content area, by its id or its slot.
 */
export async function sidewaysScrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth || document.body.scrollWidth > window.innerWidth) {
      found.push("the document");
    }
    for (const element of document.body.querySelectorAll("*")) {
      const { overflowX } = getComputedStyle(element);
      if ((overflowX === "auto" || overflowX === "scroll") && element.scrollWidth > element.clientWidth) {
        found.push(element.id === "" ? (element.getAttribute("data-slot") ?? element.tagName.toLowerCase()) : `#${element.id}`);
      }
    }
    return found;
  });
}
