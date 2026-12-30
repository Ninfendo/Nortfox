// SPDX-License-Identifier: AGPL-3.0-only

// The contrast pairs and the AA adjustment (docs/design/theming.md, "AA
// adjustments"; docs/design/README.md, rule 5; plan D14). The server checks
// them before it saves a person's appearance, and the screen applies the
// same, so a theme that fails is refused by the API, not just by the screen.
//
// - The adjusted pairs are theming.md's. A failing one moves the colour that
//   the pair names to move in lightness alone, keeping its hue and chroma,
//   until the minimum plus 0.05 holds, so axe agrees at the boundary. It
//   moves away from the other colour first, and the other way when that way
//   cannot reach the minimum. A translucent colour that no lightness brings
//   there is made opaque over what is behind it first. A pair that no
//   lightness fixes stays failing.
// - A colour that stands on several surfaces, as the focus ring does (#207)
//   and a field's border (#228), has a pair for each, and they are adjusted
//   together: the colour goes one way until every one of them holds, since a
//   move for one surface can bring it too near another. A field's own fill
//   is a surface of the ring too, since a control can stand inside a field,
//   as "Visa lösenord" does: a part of --input, by the style and the mode
//   (FIELD_FILL), over what the field stands on. It is made once --input is
//   adjusted, so it is the fill that shows. So is the fill that a browser
//   gives a field in its place once it has filled it in, such as a saved
//   password: --autofill (resolve.ts).
// - The text pairs of the design README's rule 5 are checked and never
//   adjusted: their failure refuses the theme.
// - The theme colour pairs (primary and sidebar-primary, each with its
//   foreground) are adjusted: "the text colour on the primary is chosen
//   automatically for contrast". The menu's bold accent is the
//   sidebar-primary pair, and its subtle accent the sidebar-accent pair.
// - Every surface is painted over the page's background. A menu of glass
//   paints the sidebar at 70 % over it, as shadcn's menu of glass does, so
//   the pairs over the sidebar are checked over that blend.

import type { Style } from "./catalogue.ts";
import { blendOver, contrastRatio, formatOklch, oklchOf, parseOklch, relativeLuminance, srgbOf, type Oklch, type Rgb } from "./colour.ts";

/** A mode's tokens: each name with its CSS value, an oklch colour but the radius. */
export type Tokens = Readonly<Record<string, string>>;

/** Two tokens whose contrast the appearance holds, the least ratio, and which of the two the adjustment moves. */
export interface ContrastPair {
  /** The token in front, or "white" for white text, which only the solid destructive button has. */
  readonly foreground: string;
  readonly background: string;
  readonly minimum: number;
  /** The colour the AA adjustment moves, or none for a text pair, which is only checked. */
  readonly adjust: "foreground" | "background" | "none";
}

/** A pair's ratio in one set of tokens. */
export interface PairCheck {
  readonly foreground: string;
  readonly background: string;
  readonly minimum: number;
  readonly ratio: number;
}

/** The adjustment stops this far above each minimum, so a check that rounds, such as axe's, agrees at the boundary. */
export const MARGIN = 0.05;

/** A menu of glass shows the sidebar at this alpha over the page, as shadcn's bg-popover/70 does. */
export const TRANSLUCENT_MENU_ALPHA = 0.7;

const fill = (light = 0, dark = 0.3) => ({ light, dark });

/**
 * The part of --input that each style fills a field with, in each mode, as
 * its file does with bg-input/30 (.cn-input and .cn-input-group). A test of
 * packages/ui holds the two equal.
 */
export const FIELD_FILL: Readonly<Record<Style, Readonly<Record<"light" | "dark", number>>>> = {
  vega: fill(),
  nova: fill(),
  maia: fill(0.3),
  lyra: fill(),
  mira: fill(0.2),
  luma: fill(0.5, 0.5),
  sera: fill(0, 0),
  rhea: fill(0.5, 0.5),
};

const adjusted = (foreground: string, background: string, minimum: number, adjust: "foreground" | "background" = "foreground"): ContrastPair => ({
  foreground,
  background,
  minimum,
  adjust,
});
const text = (foreground: string, background: string): ContrastPair => ({ foreground, background, minimum: 4.5, adjust: "none" });

/** Where a field stands: on the page, on a card, and on a popup, a dialog and a side panel. */
const FIELD_SURFACES = ["background", "card", "popover"];

/** The tokens of a field's fill where the field stands on `surface`, its own and the browser's, which adjustTokens derives. */
const fieldOn = (surface: string): string => `field-on-${surface}`;
const autofillOn = (surface: string): string => `autofill-on-${surface}`;

/** Every pair, the adjusted ones in the order they are adjusted, then the text pairs. */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  adjusted("muted-foreground", "muted", 4.5),
  ...FIELD_SURFACES.map((surface) => adjusted("input", surface, 3)),
  // The one ring of the app: a control can also stand on a muted surface, in the sidebar, in a status's look and inside a field.
  ...[...FIELD_SURFACES, "muted", "sidebar", "destructive-tint", "ok-tint", "warning-tint", ...FIELD_SURFACES.map(fieldOn), ...FIELD_SURFACES.map(autofillOn)].map((surface) => adjusted("ring", surface, 3)),
  ...[1, 2, 3, 4, 5].map((index) => adjusted(`chart-${String(index)}`, "card", 3)),
  adjusted("primary-foreground", "primary", 4.5),
  adjusted("sidebar-primary-foreground", "sidebar-primary", 4.5),
  // A link stands on the page, and on a popup and a side panel, which are lighter than the page in dark.
  adjusted("link", "background", 4.5),
  adjusted("link", "popover", 4.5),
  adjusted("destructive-ink", "destructive-tint", 4.5),
  adjusted("ok-ink", "ok-tint", 4.5),
  adjusted("warning-ink", "warning-tint", 4.5),
  adjusted("white", "destructive-solid", 4.5, "background"),
  text("foreground", "background"),
  text("card-foreground", "card"),
  text("popover-foreground", "popover"),
  text("secondary-foreground", "secondary"),
  text("accent-foreground", "accent"),
  text("muted-foreground", "background"),
  text("sidebar-foreground", "sidebar"),
  text("sidebar-accent-foreground", "sidebar-accent"),
  text("nav-active-fg", "nav-active-bg"),
];

/** A pair that is adjusted, and the token that it moves. */
type AdjustedPair = ContrastPair & { readonly adjust: "foreground" | "background" };

/** The adjusted pairs by the token that they move, in the list's order: those of one token are adjusted together. */
const ADJUSTMENTS: ReadonlyMap<string, readonly AdjustedPair[]> = CONTRAST_PAIRS.filter((pair): pair is AdjustedPair => pair.adjust !== "none").reduce(
  (byToken, pair) => byToken.set(pair[pair.adjust], [...(byToken.get(pair[pair.adjust]) ?? []), pair]),
  new Map<string, readonly AdjustedPair[]>(),
);

const WHITE = "oklch(1 0 0)";

/**
 * The results already computed, by their inputs. The work is pure, and a
 * check of every combination asks the same pairs again and again, so each
 * answer is kept. The inputs are the catalogue's token values and what the
 * adjustment makes of them, so the caches stay small.
 */
const parsedColours = new Map<string, Oklch>();
const ratios = new Map<string, number>();
const adjustments = new Map<string, string | null>();

function remember<Value>(cache: Map<string, Value>, key: string, make: () => Value): Value {
  if (cache.has(key)) {
    return cache.get(key) as Value;
  }
  const value = make();
  cache.set(key, value);
  return value;
}

/** A token's value; white for the name white. A pair that names a token the set lacks is a fault of the caller. */
function valueOf(tokens: Tokens, name: string): string {
  const value = name === "white" ? WHITE : tokens[name];
  if (value === undefined) {
    throw new Error(`The tokens have no ${name}, which a contrast pair names.`);
  }
  return value;
}

/** A token's colour. */
function colourOf(tokens: Tokens, name: string): Oklch {
  const value = valueOf(tokens, name);
  return remember(parsedColours, value, () => parseOklch(value));
}

/** The inputs of a pair's ratio and adjustment: the two colours, the page behind them, and whether the sidebar is of glass under the pair. */
function keyOf(tokens: Tokens, pair: Pick<ContrastPair, "foreground" | "background">, glassMenu: boolean): string {
  return [pair.foreground, pair.background, valueOf(tokens, pair.foreground), valueOf(tokens, pair.background), valueOf(tokens, "background"), String(glassMenu && pair.background === "sidebar")].join("|");
}

/** What a surface paints over the page: the page itself, the sidebar at 70 % in a menu of glass, any other surface by its own alpha. */
function painted(tokens: Tokens, name: string, colour: Oklch, glassMenu: boolean): Rgb {
  const page = srgbOf(colourOf(tokens, "background"));
  const alpha = glassMenu && name === "sidebar" ? colour.alpha * TRANSLUCENT_MENU_ALPHA : colour.alpha;
  return blendOver({ ...colour, alpha }, page);
}

/** A pair's background as painted. */
const backOf = (tokens: Tokens, { background }: Pick<ContrastPair, "background">, glassMenu: boolean): Rgb => painted(tokens, background, colourOf(tokens, background), glassMenu);

/** The ratio of a pair's foreground, over its background as painted, to that background. */
export function pairRatio(tokens: Tokens, pair: Pick<ContrastPair, "foreground" | "background">, glassMenu: boolean): number {
  return remember(ratios, keyOf(tokens, pair, glassMenu), () => {
    const back = backOf(tokens, pair, glassMenu);
    return contrastRatio(blendOver(colourOf(tokens, pair.foreground), back), back);
  });
}

/** The ratio a pair would have with `colour` in place of the colour it moves. */
type RatioAt = (colour: Oklch) => number;

/** A pair's minimum, and its ratio by the colour it moves. */
interface Moving {
  readonly minimum: number;
  readonly ratioAt: RatioAt;
}

/** The steps of lightness a token can write: four decimals. */
const STEPS = 10_000;

/**
 * The colour with the least move of its lightness, in one direction, at
 * which the pair reaches `target`; undefined when that direction cannot. It
 * searches the lightnesses that a token writes, four decimals, and judges
 * each colour as the token writes it, so the colour it gives holds as written.
 */
function moveOneWay(colour: Oklch, ratioAt: RatioAt, target: number, up: boolean): Oklch | undefined {
  const written = (step: number): Oklch => parseOklch(formatOklch({ ...colour, l: step / STEPS }));
  let holds = up ? STEPS : 0;
  if (ratioAt(written(holds)) < target) {
    return undefined;
  }
  let fails = up ? Math.floor(colour.l * STEPS) : Math.ceil(colour.l * STEPS);
  while (Math.abs(holds - fails) > 1) {
    const middle = Math.trunc((fails + holds) / 2);
    if (ratioAt(written(middle)) >= target) {
      holds = middle;
    } else {
      fails = middle;
    }
  }
  return written(holds);
}

/** The colour with the least move one way at which every pair holds; undefined when that way cannot. Each step passes a surface, so a surface behind it stays passed. */
function moveForAll(colour: Oklch, pairs: readonly Moving[], up: boolean): Oklch | undefined {
  const failing = pairs.find((pair) => pair.ratioAt(colour) < pair.minimum);
  if (!failing) {
    return colour;
  }
  const moved = moveOneWay(colour, failing.ratioAt, failing.minimum + MARGIN, up);
  return moved && moveForAll(moved, pairs, up);
}

/** A pair's ratio by the colour that it moves. */
function ratioAtOf(tokens: Tokens, pair: AdjustedPair, glassMenu: boolean): RatioAt {
  if (pair.adjust === "foreground") {
    const back = backOf(tokens, pair, glassMenu);
    return (colour) => contrastRatio(blendOver(colour, back), back);
  }
  const front = colourOf(tokens, pair.foreground);
  return (colour) => {
    const surface = painted(tokens, pair.background, colour, glassMenu);
    return contrastRatio(blendOver(front, surface), surface);
  };
}

/** The new value of the colour that the pairs move, or null when they hold already or no lightness fixes them all. */
function movedValue(tokens: Tokens, pairs: readonly AdjustedPair[], glassMenu: boolean): string | null {
  const failing = pairs.find((pair) => pairRatio(tokens, pair, glassMenu) < pair.minimum);
  if (!failing) {
    return null;
  }
  const moving = colourOf(tokens, failing[failing.adjust]);
  const back = backOf(tokens, failing, glassMenu);
  // What the moving colour is painted over, to make it opaque when its alpha keeps it from the minimum, and the colour that it moves away from first.
  const [behind, other] =
    failing.adjust === "foreground" ? [back, back] : [srgbOf(colourOf(tokens, "background")), blendOver(colourOf(tokens, failing.foreground), back)];
  const lighter = relativeLuminance(blendOver(moving, behind)) >= relativeLuminance(other);
  const together = pairs.map((pair) => ({ minimum: pair.minimum, ratioAt: ratioAtOf(tokens, pair, glassMenu) }));
  const eitherWay = (colour: Oklch) => moveForAll(colour, together, lighter) ?? moveForAll(colour, together, !lighter);
  const moved = eitherWay(moving) ?? (moving.alpha < 1 ? eitherWay(oklchOf(blendOver(moving, behind))) : undefined);
  return moved ? formatOklch(moved) : null;
}

/**
 * The tokens after the AA adjustment: each colour that adjusted pairs move,
 * in order, so each sees what the ones before it left. A text pair is never
 * moved. `glassMenu` says whether the menu is of glass in this mode, and
 * `fieldFill` is the part of --input that the style fills a field with,
 * whose colour on each surface comes with the tokens, as the browser's own
 * fill does.
 */
export function adjustTokens(tokens: Tokens, glassMenu: boolean, fieldFill: number): Tokens {
  const result: Record<string, string> = { ...tokens };
  for (const [token, pairs] of ADJUSTMENTS) {
    const value = remember(adjustments, pairs.map((pair) => keyOf(result, pair, glassMenu)).join("|"), () => movedValue(result, pairs, glassMenu));
    if (value !== null) {
      result[token] = value;
    }
    if (token === "input") {
      const input = colourOf(result, token);
      for (const surface of FIELD_SURFACES) {
        const over = (fill: Oklch) => formatOklch(oklchOf(blendOver(fill, srgbOf(colourOf(result, surface)))));
        result[fieldOn(surface)] = over({ ...input, alpha: input.alpha * fieldFill });
        result[autofillOn(surface)] = over(colourOf(result, "autofill"));
      }
    }
  }
  return result;
}

/**
 * The share of the sidebar's foreground in its secondary text, such as an
 * organisation number (docs/design/app-shell.md): 80 % over the sidebar.
 * packages/ui's theme.css paints it as the CSS mix
 * color-mix(in srgb, var(--sidebar-foreground) 80%, transparent).
 */
export const SIDEBAR_SECONDARY_ALPHA = 0.8;

/**
 * The ratio of the sidebar's secondary text to the sidebar, as painted: the
 * foreground at 80 % over the sidebar, which a menu of glass paints at 70 %
 * over the page. app-shell.md holds it to 4.5:1 in every menu colour.
 */
export function sidebarSecondaryRatio(tokens: Tokens, glassMenu: boolean): number {
  const foreground = colourOf(tokens, "sidebar-foreground");
  const back = painted(tokens, "sidebar", colourOf(tokens, "sidebar"), glassMenu);
  return contrastRatio(blendOver({ ...foreground, alpha: foreground.alpha * SIDEBAR_SECONDARY_ALPHA }, back), back);
}

/** Every pair's ratio in `tokens`. A pair fails when its ratio, unrounded, is below its minimum. */
export function checkPairs(tokens: Tokens, glassMenu: boolean): PairCheck[] {
  return CONTRAST_PAIRS.map(({ foreground, background, minimum }) => ({ foreground, background, minimum, ratio: pairRatio(tokens, { foreground, background }, glassMenu) }));
}
