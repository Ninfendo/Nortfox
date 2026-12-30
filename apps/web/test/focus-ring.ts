// SPDX-License-Identifier: AGPL-3.0-only

// The app's one focus ring (docs/design/rules.md, section 9; #207): what a
// control of the sidebar with the keyboard's focus shows, and what it should
// show. Elsewhere a style may add its own faint shadow to the outline. And
// whether the ring shows whole: a box that scrolls cuts off what goes past
// its edge.

/** The ring that rules.md asks for: a solid outline of 2 px in --ring, 2 px from the control's edge, and no ring drawn as a shadow. */
export const FOCUS_RING = { outline: "solid 2px 2px", inRing: true, shadows: 0 } as const;

/** How the focus of `element` shows: its outline's style, width and offset, whether that has --ring's colour, and how many of its shadows are a ring. */
export function focusRingOf(element: Element): { readonly outline: string; readonly inRing: boolean; readonly shadows: number } {
  const { outlineStyle, outlineWidth, outlineOffset, outlineColor, boxShadow } = getComputedStyle(element);
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.color = "var(--ring)";
  const ring = getComputedStyle(probe).color;
  probe.remove();
  // "<colour> <x> <y> <blur> <spread>": a ring is a shadow with no offset, no blur and some spread.
  return { outline: `${outlineStyle} ${outlineWidth} ${outlineOffset}`, inRing: outlineColor === ring, shadows: (boxShadow.match(/ 0px 0px 0px (?!0px)[\d.]+px/gu) ?? []).length };
}

/** How far the ring goes past its control's edge, in px: 2 px, 2 px from it. */
export const RING = 4;

/** The sides on which `element` or its ring goes past what a box around it shows, or past the window, each with how many px of it are cut off. Empty when all of it shows. */
export function cutSides(element: Element): string[] {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const cut = { left: RING - left, top: RING - top, right: right + RING - clientWidth, bottom: bottom + RING - clientHeight };
  for (let around = element.parentElement; around !== null && around !== document.body; around = around.parentElement) {
    if (getComputedStyle(around).overflowY !== "visible") {
      const box = around.getBoundingClientRect();
      // What an element clips begins inside its border.
      const [x, y] = [box.left + around.clientLeft, box.top + around.clientTop];
      cut.left = Math.max(cut.left, x - (left - RING));
      cut.top = Math.max(cut.top, y - (top - RING));
      cut.right = Math.max(cut.right, right + RING - (x + around.clientWidth));
      cut.bottom = Math.max(cut.bottom, bottom + RING - (y + around.clientHeight));
    }
  }
  // A part of a pixel is no cut.
  return Object.entries(cut).flatMap(([side, past]) => (past > 0.5 ? [`${side}: ${String(Math.round(past))} px`] : []));
}
