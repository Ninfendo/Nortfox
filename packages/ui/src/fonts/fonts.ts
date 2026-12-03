// SPDX-License-Identifier: AGPL-3.0-only

// The 26 fonts of the theme switcher, in shadcn's switcher order
// (docs/design/theming.md), each served by the install (plan 2.14). Each
// font's CSS is a file of NortFox's own in css/: for the 20 fonts from
// Fontsource, the latin and latin-ext subsets only; for the other six, the
// projects' own files in packages/ui/fonts/, unchanged (D4): five with a
// reserved font name, and Playfair, whose licence names none. A font's CSS loads when a look uses it (theme/apply.ts),
// and its files when the page shows a letter in it.

import dmSans from "./css/dm-sans.css?url";
import ebGaramond from "./css/eb-garamond.css?url";
import figtree from "./css/figtree.css?url";
import geistMono from "./css/geist-mono.css?url";
import geist from "./css/geist.css?url";
import ibmPlexSans from "./css/ibm-plex-sans.css?url";
import instrumentSans from "./css/instrument-sans.css?url";
import instrumentSerif from "./css/instrument-serif.css?url";
import inter from "./css/inter.css?url";
import jetbrainsMono from "./css/jetbrains-mono.css?url";
import lora from "./css/lora.css?url";
import manrope from "./css/manrope.css?url";
import merriweather from "./css/merriweather.css?url";
import montserrat from "./css/montserrat.css?url";
import notoSans from "./css/noto-sans.css?url";
import notoSerif from "./css/noto-serif.css?url";
import nunitoSans from "./css/nunito-sans.css?url";
import outfit from "./css/outfit.css?url";
import oxanium from "./css/oxanium.css?url";
import playfairDisplay from "./css/playfair-display.css?url";
import publicSans from "./css/public-sans.css?url";
import raleway from "./css/raleway.css?url";
import robotoSlab from "./css/roboto-slab.css?url";
import roboto from "./css/roboto.css?url";
import sourceSans3 from "./css/source-sans-3.css?url";
import spaceGrotesk from "./css/space-grotesk.css?url";

export interface Font {
  /** The family name that the font's CSS declares. */
  readonly family: string;
  /** The generic family that the browser falls back to while the font loads. */
  readonly generic: "sans-serif" | "serif" | "monospace";
  /** The font's CSS, which Vite gives a hashed name. */
  readonly css: string;
}

export const FONTS = {
  inter: { family: "Inter Variable", generic: "sans-serif", css: inter },
  "noto-sans": { family: "Noto Sans Variable", generic: "sans-serif", css: notoSans },
  "nunito-sans": { family: "Nunito Sans Variable", generic: "sans-serif", css: nunitoSans },
  figtree: { family: "Figtree Variable", generic: "sans-serif", css: figtree },
  roboto: { family: "Roboto Variable", generic: "sans-serif", css: roboto },
  raleway: { family: "Raleway", generic: "sans-serif", css: raleway },
  "dm-sans": { family: "DM Sans Variable", generic: "sans-serif", css: dmSans },
  "public-sans": { family: "Public Sans Variable", generic: "sans-serif", css: publicSans },
  outfit: { family: "Outfit Variable", generic: "sans-serif", css: outfit },
  "jetbrains-mono": { family: "JetBrains Mono Variable", generic: "monospace", css: jetbrainsMono },
  geist: { family: "Geist Variable", generic: "sans-serif", css: geist },
  "geist-mono": { family: "Geist Mono Variable", generic: "monospace", css: geistMono },
  lora: { family: "Lora", generic: "serif", css: lora },
  merriweather: { family: "Merriweather", generic: "serif", css: merriweather },
  "playfair-display": { family: "Playfair", generic: "serif", css: playfairDisplay },
  "noto-serif": { family: "Noto Serif Variable", generic: "serif", css: notoSerif },
  "roboto-slab": { family: "Roboto Slab Variable", generic: "serif", css: robotoSlab },
  oxanium: { family: "Oxanium Variable", generic: "sans-serif", css: oxanium },
  manrope: { family: "Manrope Variable", generic: "sans-serif", css: manrope },
  "space-grotesk": { family: "Space Grotesk Variable", generic: "sans-serif", css: spaceGrotesk },
  montserrat: { family: "Montserrat Variable", generic: "sans-serif", css: montserrat },
  "ibm-plex-sans": { family: "IBM Plex Sans", generic: "sans-serif", css: ibmPlexSans },
  "source-sans-3": { family: "Source Sans 3", generic: "sans-serif", css: sourceSans3 },
  "instrument-sans": { family: "Instrument Sans Variable", generic: "sans-serif", css: instrumentSans },
  "eb-garamond": { family: "EB Garamond Variable", generic: "serif", css: ebGaramond },
  "instrument-serif": { family: "Instrument Serif", generic: "serif", css: instrumentSerif },
} as const satisfies Record<string, Font>;

export type FontId = keyof typeof FONTS;

/** The value of a font token, such as --font-sans: the font's family, then its generic one. */
export function fontStack(id: FontId): string {
  const font: Font = FONTS[id];
  return `"${font.family}", ${font.generic}`;
}
