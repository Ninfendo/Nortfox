// SPDX-License-Identifier: AGPL-3.0-only

// The look that every browser test of packages/ui runs under (setup.ts):
// the style Nova in light, with made-up token values and Inter for every
// text. A test of one part of a look puts another on the page and gives this
// one back (withFonts); its file lets the look's links through
// (allowLookLinks of added-elements.ts).

import { afterAll, beforeAll } from "vitest";
import { applyLook, type Look, type LookFonts } from "../src/theme/apply.ts";
import { allowLookLinks } from "./added-elements.ts";

export const LOOK: Look = {
  fonts: { body: "inter", heading: "inter", numbers: "inter" },
  style: "nova",
  mode: "light",
  tokens: [
    { name: "--background", value: "oklch(1 0 0)" },
    { name: "--foreground", value: "oklch(0.2 0 0)" },
    { name: "--popover", value: "oklch(1 0 0)" },
    { name: "--popover-foreground", value: "oklch(0.2 0 0)" },
    { name: "--primary", value: "oklch(0.3 0 0)" },
    { name: "--primary-foreground", value: "oklch(0.98 0 0)" },
    { name: "--border", value: "oklch(0.9 0 0)" },
    { name: "--input", value: "oklch(0.9 0 0)" },
    { name: "--ring", value: "oklch(0.7 0 0)" },
    { name: "--radius", value: "0.625rem" },
  ],
};

/** The describe block that calls it runs with these fonts. */
export function withFonts(fonts: LookFonts): void {
  withLook({ fonts });
}

/** The describe block that calls it runs with these parts of a look, and LOOK's others. */
export function withLook(parts: Partial<Look>): void {
  allowLookLinks();
  beforeAll(async () => {
    await applyLook({ ...LOOK, ...parts });
  });
  afterAll(async () => {
    await applyLook(LOOK);
  });
}
