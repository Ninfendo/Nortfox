// SPDX-License-Identifier: AGPL-3.0-only

// The run-time half of plan 2.12's rule that only theme/apply.ts makes an
// element that loads a file. ESLint (elementsOnlyInApply in
// eslint.config.js) reads only the code as written, so a tag's name built at
// run time, such as "li" + "nk", passes it. So the setup of the browser tests
// (setup.ts) watches the page with a MutationObserver while each test runs,
// and a <link>, <style> or <script> that is added to it, in the head or the
// body, fails the test, even when it is taken away again. Only the tests of
// theme/apply.ts let its own links through (allowLookLinks).
//
// The observer sees only the page's own tree. A frame holds a document of
// its own, and a shadow root a tree of its own, open or closed, where a
// <link> or a <style> would pass unseen. packages/ui makes neither, so an
// added <iframe>, <frame>, <object> or <embed> fails the test too, and so
// does a shadow root: one that attachShadow makes, by any name, and one that
// HTML declares with <template shadowrootmode> through setHTMLUnsafe,
// setHTML, parseHTMLUnsafe or parseHTML, the ways that read such HTML.

import { afterAll, beforeAll } from "vitest";
import { FONTS } from "../src/fonts/fonts.ts";
import { STYLE_FILES } from "../src/theme/apply.ts";

/** The elements that load a file or hold CSS or code, in the HTML or the SVG namespace. */
const LOADING = "link, style, script";

/** The elements that hold a document of their own, which the observer does not see into. */
const FRAMES = "iframe, frame, object, embed";

/** Each element that the check finds. */
const FOUND = `${LOADING}, ${FRAMES}`;

let observer: MutationObserver | undefined;
let found: Element[] = [];
let lookLinksAllowed = false;

/** The elements on which the test made a shadow root. */
const shadowHosts = new WeakSet<Element>();

/** Keeps each element of FOUND that the records add, also inside an added element. */
function collect(records: readonly MutationRecord[]): void {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (node instanceof Element) {
        found.push(...(node.matches(FOUND) ? [node] : []), ...node.querySelectorAll(FOUND));
      }
    }
  }
}

/**
 * The <template> elements by which HTML declares a shadow root. An inert
 * document reads them: DOMParser declares no shadow root, so each stays a
 * <template> there.
 */
function declaredRoots(html: string): Element[] {
  return /shadowrootmode/i.test(html) ? [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("template[shadowrootmode]")] : [];
}

/** Calls `see` with each call's receiver and arguments before the method `name` of `target` runs, if the browser has the method. */
function seeCalls(target: object, name: string, see: (receiver: unknown, args: readonly unknown[]) => void): void {
  const method: unknown = Reflect.get(target, name);
  if (typeof method !== "function") {
    return;
  }
  Object.defineProperty(target, name, {
    configurable: true,
    writable: true,
    value: function (this: unknown, ...args: unknown[]): unknown {
      see(this, args);
      return Reflect.apply(method, this, args);
    },
  });
}

let shadowRootsSeen = false;

/**
 * Makes each shadow root that is made while the watch is on count as an
 * added element: attachShadow's host, and each <template shadowrootmode>
 * of the HTML that a method which declares shadow roots reads. The setup
 * calls it once, before a test file loads, so a module that keeps
 * attachShadow for later keeps the method that counts.
 */
export function seeShadowRoots(): void {
  if (shadowRootsSeen) {
    return;
  }
  shadowRootsSeen = true;
  seeCalls(Element.prototype, "attachShadow", (host) => {
    if (observer !== undefined && host instanceof Element) {
      shadowHosts.add(host);
      found.push(host);
    }
  });
  for (const [target, name] of [
    [Element.prototype, "setHTMLUnsafe"],
    [Element.prototype, "setHTML"],
    [ShadowRoot.prototype, "setHTMLUnsafe"],
    [ShadowRoot.prototype, "setHTML"],
    [Document, "parseHTMLUnsafe"],
    [Document, "parseHTML"],
  ] as const) {
    seeCalls(target, name, (_receiver, [html]) => {
      if (observer !== undefined) {
        found.push(...declaredRoots(String(html)));
      }
    });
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

/** Starts to watch the page, the head and the body, for an added element that loads a file, a frame or a shadow root. */
export function watchAddedElements(): void {
  observer?.disconnect();
  found = [];
  observer = new MutationObserver(collect);
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

/**
 * Stops watching, and gives each <link>, <style>, <script> or frame that was
 * added since the watch started, and the host of each shadow root that was
 * made, or the <template> that declared it, once, but the links of
 * theme/apply.ts where the test lets them through. A second call gives
 * nothing.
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

/** An added element, as the check names it. */
const named = (element: Element): string =>
  shadowHosts.has(element) ? `a shadow root on ${element.outerHTML.slice(0, 200)}` : element.outerHTML.slice(0, 200);

/** Stops watching, and throws when a <link>, <style>, <script>, frame or shadow root was added. */
export function checkAddedElements(): void {
  const added = addedElements();
  if (added.length > 0) {
    const what = added.length === 1 ? "element" : "elements";
    throw new Error(
      `The test added ${String(added.length)} ${what} that packages/ui does not make: ${added.map(named).join(", ")}. Only packages/ui/src/theme/apply.ts makes a <link>, <style> or <script>, a <link> with an address from a ?url import (plan 2.12), and packages/ui makes no frame and no shadow root, since this check does not see into one.`,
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
