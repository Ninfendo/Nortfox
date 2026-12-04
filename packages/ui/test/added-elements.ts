// SPDX-License-Identifier: AGPL-3.0-only

// The run-time half of plan 2.12's rule that only theme/apply.ts makes an
// element that loads a file. ESLint (elementsOnlyInApply in
// eslint.config.js) reads only the code as written, so a tag's name built at
// run time, such as "li" + "nk", passes it. So the setup of the browser tests
// (setup.ts) watches the page with a MutationObserver while each test runs,
// and a <link>, <style> or <script> that is added to it, in the head or the
// body, fails the test, even when it is taken away again. Only the tests of
// theme/apply.ts let its own links through (allowLookLinks).

import { afterAll, beforeAll } from "vitest";
import { FONTS } from "../src/fonts/fonts.ts";
import { STYLE_FILES } from "../src/theme/apply.ts";

/** The elements that load a file or hold CSS or code, in the HTML or the SVG namespace. */
const LOADING = "link, style, script";

let observer: MutationObserver | undefined;
let found: Element[] = [];
let lookLinksAllowed = false;

/** Keeps each element of LOADING that the records add, also inside an added element. */
function collect(records: readonly MutationRecord[]): void {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (node instanceof Element) {
        found.push(...(node.matches(LOADING) ? [node] : []), ...node.querySelectorAll(LOADING));
      }
    }
  }
}

/** A stylesheet link that theme/apply.ts makes: its mark, and the address of a style's file or of the marked font's CSS. */
function isLookLink(element: Element): boolean {
  if (!(element instanceof HTMLLinkElement) || element.rel !== "stylesheet") {
    return false;
  }
  const href = element.getAttribute("href");
  if (element.hasAttribute("data-nortfox-style")) {
    return Object.values<string>(STYLE_FILES).includes(href ?? "");
  }
  const font = element.getAttribute("data-nortfox-font");
  return font !== null && Object.entries(FONTS).some(([id, { css }]) => id === font && css === href);
}

/** Starts to watch the page, the head and the body, for an added element that loads a file. */
export function watchAddedElements(): void {
  observer?.disconnect();
  found = [];
  observer = new MutationObserver(collect);
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

/**
 * Stops watching, and gives each <link>, <style> or <script> that was added
 * since the watch started, once, but the links of theme/apply.ts where the
 * test lets them through. A second call gives nothing.
 */
export function addedElements(): Element[] {
  if (observer !== undefined) {
    collect(observer.takeRecords());
    observer.disconnect();
    observer = undefined;
  }
  const added = [...new Set(found)].filter((element) => !(lookLinksAllowed && isLookLink(element)));
  found = [];
  return added;
}

/** Stops watching, and throws when a <link>, <style> or <script> was added. */
export function checkAddedElements(): void {
  const added = addedElements();
  if (added.length > 0) {
    const elements = added.map((element) => element.outerHTML.slice(0, 200)).join(", ");
    const what = added.length === 1 ? "element that loads a file or holds" : "elements that load a file or hold";
    throw new Error(
      `The test added ${String(added.length)} ${what} CSS or code: ${elements}. Only packages/ui/src/theme/apply.ts makes one, a <link> with an address from a ?url import (plan 2.12).`,
    );
  }
}

/**
 * Lets the links of theme/apply.ts through in the tests of the file or the
 * describe block that calls it: the tests that put a look on the page.
 */
export function allowLookLinks(): void {
  beforeAll(() => {
    lookLinksAllowed = true;
  });
  afterAll(() => {
    lookLinksAllowed = false;
  });
}
