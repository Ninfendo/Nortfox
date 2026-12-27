// SPDX-License-Identifier: AGPL-3.0-only

// The app's one focus ring (docs/design/rules.md, section 9; #207): what a
// control of the sidebar with the keyboard's focus shows, and what it should
// show. Elsewhere a style may add its own faint shadow to the outline.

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
