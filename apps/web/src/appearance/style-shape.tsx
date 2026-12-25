// SPDX-License-Identifier: AGPL-3.0-only

// The small shape on a style's tile in the theme switcher (docs/design/
// theming.md, The switcher): a card with a line of text, a field and a
// button, at half their size, with the corners, the height and the shadow
// that the style's own file gives them (packages/ui/vendor/shadcn, at the
// base colours' radius of 10 px). It is drawn in the page's own colours, so
// it shows the style's shape alone, and in the system's own with a contrast
// theme, which takes a background's colour away. The numbers are a picture
// of those files, not a rule: no screen reads them. Every length is in px,
// so a larger text in the browser leaves the picture whole.

import type { Style } from "@nortfox/engine";
import { cn } from "@nortfox/ui";

interface Shape {
  /** The card's corners, in px of the picture. */
  readonly card: number;
  /** The corners of the field and the button. */
  readonly control: number;
  /** The height of the field and the button. */
  readonly height: number;
  readonly shadow: boolean;
}

const SHAPES: Readonly<Record<Style, Shape>> = {
  vega: { card: 7, control: 4, height: 18, shadow: true },
  nova: { card: 7, control: 5, height: 16, shadow: false },
  maia: { card: 9, control: 9, height: 18, shadow: false },
  lyra: { card: 0, control: 0, height: 16, shadow: false },
  mira: { card: 5, control: 4, height: 14, shadow: false },
  luma: { card: 13, control: 9, height: 18, shadow: true },
  sera: { card: 0, control: 0, height: 20, shadow: true },
  rhea: { card: 12, control: 8, height: 16, shadow: true },
};

export function StyleShape({ of }: { readonly of: Style }) {
  const { card, control, height, shadow } = SHAPES[of];
  const part = { borderRadius: control, height };
  return (
    <span className={cn("flex h-[48px] w-full max-w-[72px] flex-col justify-center gap-[6px] border border-border bg-card p-[8px]", shadow && "shadow-sm")} style={{ borderRadius: card }}>
      <span className="h-[4px] w-[32px] shrink-0 rounded-full bg-muted-foreground forced-colors:bg-[CanvasText]" />
      <span className="flex gap-[4px]">
        <span className="min-w-0 flex-1 border border-input" style={part} />
        <span className="w-[20px] shrink-0 bg-primary forced-colors:bg-[CanvasText]" style={part} />
      </span>
    </span>
  );
}
