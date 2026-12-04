// SPDX-License-Identifier: AGPL-3.0-only

// The run-time half of plan 2.12's rule that only theme/apply.ts makes an
// element that loads a file. ESLint (elementsOnlyInApply in
// eslint.config.js) reads only the code as written, so a tag's name built at
// run time, such as "li" + "nk", passes it. So the setup of the browser tests
// (setup.ts) watches the page with one MutationObserver, from before the
// test file loads to a short while after its last test, and a <link>,
// <style> or <script> that is added to it, in the head or the body, fails a
// test, even when it is taken away again. After each test the setup checks
// what was added since the check before, so an element that lands between
// two tests fails the next one. After the last test it waits a few frames
// and a timer, and checks once more, so an element that lands then fails the
// file. Only the tests of theme/apply.ts let its own links through
// (allowLookLinks).
//
// The observer reads an added element's tree when its callback runs, not
// when the element was added. So it also takes each element of FOUND from
// the records' removed nodes, as one that was put inside an added element
// and taken out again before the callback ran, unless it was on the page
// when the watch started or a record added it.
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

/** Each element of FOUND that was on the page when the watch started. */
let onPage = new WeakSet<Element>();

/** Each element of FOUND that a record added, so that taking it away again is no new addition. */
const seen = new WeakSet<Element>();

/** The tags that a probe expects the check after the file's last test to find (expectLateElements). */
let lateExpected: readonly string[] | undefined;

/** The node, if it is an element of FOUND, and each element of FOUND inside it. */
const foundIn = (node: Node): Element[] => (node instanceof Element ? [...(node.matches(FOUND) ? [node] : []), ...node.querySelectorAll(FOUND)] : []);

/** Keeps an element that the check finds, but a link of theme/apply.ts where the test lets them through. */
function keep(element: Element): void {
  seen.add(element);
  if (!(lookLinksAllowed && isLookLink(element))) {
    found.push(element);
  }
}

/**
 * Keeps each element of FOUND that the records add, also inside an added
 * element, and each that they take away, unless it was on the page when the
 * watch started or a record added it.
 */
function collect(records: readonly MutationRecord[]): void {
  for (const record of records) {
    for (const node of record.addedNodes) {
      for (const element of foundIn(node)) {
        keep(element);
      }
    }
    for (const node of record.removedNodes) {
      for (const element of foundIn(node).filter((each) => !onPage.has(each) && !seen.has(each))) {
        keep(element);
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

/**
 * Starts the one watch of the page, the head and the body, for an added
 * element that loads a file, a frame or a shadow root. It stays on until the
 * check after the file's last test. A second call changes nothing.
 */
export function watchAddedElements(): void {
  if (observer !== undefined) {
    return;
  }
  found = [];
  onPage = new WeakSet(document.querySelectorAll(FOUND));
  observer = new MutationObserver(collect);
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

/**
 * Gives each <link>, <style>, <script> or frame that was added since the
 * last call, and the host of each shadow root that was made, or the
 * <template> that declared it, once, but the links of theme/apply.ts where
 * the test lets them through. The watch stays on, so a second call gives
 * only what was added after the first. A test that takes the list itself
 * checks all of it, since the setup's check after the test does not see
 * what it took.
 */
export function addedElements(): Element[] {
  if (observer !== undefined) {
    collect(observer.takeRecords());
  }
  const added = [...new Set(found)];
  found = [];
  return added;
}

/** An added element, as the check names it. */
const named = (element: Element): string =>
  shadowHosts.has(element) ? `a shadow root on ${element.outerHTML.slice(0, 200)}` : element.outerHTML.slice(0, 200);

/** When the setup's check after a test says the elements were added. */
const IN_A_TEST = "in this test, or after the check of the test before it";

/** When the setup's check after the file's last test says the elements were added. */
const AFTER_THE_LAST_TEST = "after the file's last test";

/** Throws when a <link>, <style>, <script>, frame or shadow root was added since the last check, which `when` names. */
export function checkAddedElements(when = IN_A_TEST): void {
  const added = addedElements();
  if (added.length > 0) {
    const [what, was] = added.length === 1 ? ["element", "was"] : ["elements", "were"];
    throw new Error(
      `${String(added.length)} ${what} that packages/ui does not make ${was} added ${when}: ${added.map(named).join(", ")}. Only packages/ui/src/theme/apply.ts makes a <link>, <style> or <script>, a <link> with an address from a ?url import (plan 2.12), and packages/ui makes no frame and no shadow root, since this check does not see into one.`,
    );
  }
}

/** How long the check after a file's last test waits, besides a few frames, for an element that a timer adds late. */
const LATE_MS = 250;

/** Resolves at the next frame. */
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

/**
 * The check after a file's last test. It waits a few frames and LATE_MS,
 * then throws when an element was added since the last test's check, and
 * stops the watch. When a probe expects elements (expectLateElements), it
 * throws unless it finds just those.
 */
export async function checkLateElements(): Promise<void> {
  await nextFrame();
  await nextFrame();
  await new Promise((resolve) => {
    setTimeout(resolve, LATE_MS);
  });
  await nextFrame();
  await nextFrame();
  const expected = lateExpected;
  lateExpected = undefined;
  try {
    if (expected === undefined) {
      checkAddedElements(AFTER_THE_LAST_TEST);
      return;
    }
    const tags = addedElements().map((element) => element.localName);
    if (tags.join() !== expected.join()) {
      throw new Error(`A probe expected the check after the file's last test to find ${JSON.stringify(expected)}, and it found ${JSON.stringify(tags)}.`);
    }
  } finally {
    observer?.disconnect();
    observer = undefined;
  }
}

/**
 * For a probe of the check after a file's last test: that check then
 * expects to find just these elements, by tag name, in order, and fails the
 * file when it finds others or none.
 */
export function expectLateElements(tags: readonly string[]): void {
  lateExpected = tags;
}

/** The elements that a probe expects, until the check after the file's last test has taken them. */
export function lateElementsExpected(): readonly string[] | undefined {
  return lateExpected;
}

/**
 * Lets the links of theme/apply.ts through when they are added while the
 * file or the describe block that calls it runs: the tests that put a look
 * on the page.
 */
export function allowLookLinks(): void {
  beforeAll(() => {
    lookLinksAllowed = true;
  });
  afterAll(() => {
    lookLinksAllowed = false;
  });
}
