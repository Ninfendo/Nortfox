// SPDX-License-Identifier: AGPL-3.0-only

// Whether something of the page stands inside the window, and a page that is
// scrolled so that a control stands where the test wants it: the pages of
// /me bring what has the focus, and what a card says of its change, into the
// window (me/shared/in-view.ts).

/** The focus ring's 2 px, 2 px from the control (docs/design/rules.md, section 9). */
export const RING = 4;

/** Whether the element stands whole in the window, with room for `around` px over and under it. */
export function inWindow(element: Element | null | undefined, around = 0): boolean {
  const { top, bottom } = element?.getBoundingClientRect() ?? { top: -Infinity, bottom: Infinity };
  return top >= around && bottom <= window.innerHeight - around;
}

/** Scrolls the page until the element's top stands `top` px from the window's top, or as near as the page can. */
export function placeAt(element: Element, top: number): void {
  window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - top);
}

/** Scrolls the page until the element stands as low in the window as the browser leaves a control that gets the focus there. */
export function placeLow(element: Element): void {
  placeAt(element, window.innerHeight - element.getBoundingClientRect().height - RING);
}
