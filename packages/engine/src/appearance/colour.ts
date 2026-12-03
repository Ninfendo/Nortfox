// SPDX-License-Identifier: AGPL-3.0-only

// The colour maths of the appearance (docs/design/theming.md, "AA
// adjustments"; plan D14). A token's value is an oklch colour, as shadcn's
// themes write it. Its contrast is WCAG 2.2's, computed the way browsers
// paint the colour and axe measures it:
//
// - oklch to OKLab, OKLab to LMS, LMS to XYZ (D65) and XYZ to linear sRGB,
//   with CSS Color 4's matrices, then the sRGB transfer function;
// - each gamma-encoded channel clipped to 0..1, as browsers do with a colour
//   outside sRGB's gamut;
// - a translucent colour blended with what is behind it in gamma-encoded
//   sRGB, as browsers and axe do;
// - WCAG 2.2's relative luminance, with the coefficients 0.2126, 0.7152 and
//   0.0722, and the ratio unrounded, so 4.499 fails 4.5.

/** A colour in oklch: lightness 0..1, chroma 0 or more, hue in degrees, and alpha 0..1. */
export interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
  readonly alpha: number;
}

/** A colour as gamma-encoded sRGB, each channel 0..1. */
export type Rgb = readonly [number, number, number];

/** Thrown for a text that is not an oklch colour in the form that the tokens use. */
export class ColourError extends Error {
  override readonly name = "ColourError";
}

/** A plain decimal number with no sign, as shadcn's token values write them. */
const NUMBER = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;

/** oklch(L C H) or oklch(L C H / A), with A a number or a percentage. */
const OKLCH = new RegExp(String.raw`^oklch\((${NUMBER}) (${NUMBER}) (${NUMBER})(?: / (${NUMBER})(%?))?\)$`, "u");

/**
 * Reads a token's value: oklch with a lightness of 0 to 1, a chroma of 0 or
 * more, a hue, and an alpha of 0 to 1 or 0% to 100% after a slash.
 */
export function parseOklch(text: string): Oklch {
  const match = OKLCH.exec(text);
  if (match === null) {
    throw new ColourError(`"${text}" is not an oklch colour in the form oklch(L C H) or oklch(L C H / A).`);
  }
  const [, l, c, h, alpha, percent] = match;
  const lightness = Number(l);
  const opacity = alpha === undefined ? 1 : Number(alpha) / (percent === "%" ? 100 : 1);
  if (lightness > 1 || opacity > 1) {
    throw new ColourError(`"${text}" has a lightness or an alpha above 1.`);
  }
  return { l: lightness, c: Number(c), h: Number(h), alpha: opacity };
}

/** A number with at most four decimals, and no trailing zeros. */
function short(value: number): string {
  return String(Math.round(value * 10_000) / 10_000);
}

/** Writes a colour as a token's value: oklch with at most four decimals, and the alpha as a percentage only when it is below one. */
export function formatOklch(colour: Oklch): string {
  const alpha = colour.alpha < 1 ? ` / ${short(colour.alpha * 100)}%` : "";
  return `oklch(${short(colour.l)} ${short(colour.c)} ${short(colour.h)}${alpha})`;
}

type Matrix = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];

// CSS Color 4's matrices, as colorjs.io holds them.
const OKLAB_TO_LMS: Matrix = [
  [1.0, 0.3963377773761749, 0.2158037573099136],
  [1.0, -0.1055613458156586, -0.0638541728258133],
  [1.0, -0.0894841775298119, -1.2914855480194092],
];
const LMS_TO_XYZ: Matrix = [
  [1.2268798758459243, -0.5578149944602171, 0.2813910456659647],
  [-0.0405757452148008, 1.112286803280317, -0.0717110580655164],
  [-0.0763729366746601, -0.4214933324022432, 1.5869240198367816],
];
const XYZ_TO_LINEAR_SRGB: Matrix = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
];

// And the way back.
const LINEAR_SRGB_TO_XYZ: Matrix = [
  [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
  [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
  [0.01933081871559182, 0.11919477979462598, 0.9505321522496607],
];
const XYZ_TO_LMS: Matrix = [
  [0.819022437996703, 0.3619062600528904, -0.1288737815209879],
  [0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
  [0.0481771893596242, 0.2642395317527308, 0.6335478284694309],
];
const LMS_TO_OKLAB: Matrix = [
  [0.210454268309314, 0.7936177747023054, -0.0040720430116193],
  [1.9779985324311684, -2.42859224204858, 0.450593709617411],
  [0.0259040424655478, 0.7827717124575296, -0.8086757549230774],
];

/** The sRGB transfer function's inverse, on a gamma-encoded channel of either sign. */
function decode(channel: number): number {
  const magnitude = Math.abs(channel);
  return magnitude <= 0.04045 ? channel / 12.92 : Math.sign(channel) * ((magnitude + 0.055) / 1.055) ** 2.4;
}

function multiply(matrix: Matrix, [x, y, z]: Rgb): Rgb {
  const row = ([a, b, c]: readonly [number, number, number]): number => a * x + b * y + c * z;
  return [row(matrix[0]), row(matrix[1]), row(matrix[2])];
}

/** The sRGB transfer function, on a linear channel of either sign. */
function encode(linear: number): number {
  const magnitude = Math.abs(linear);
  return magnitude > 0.0031308 ? Math.sign(linear) * (1.055 * magnitude ** (1 / 2.4) - 0.055) : 12.92 * linear;
}

/** One channel clipped to 0..1. */
function clip(channel: number): number {
  return Math.min(1, Math.max(0, channel));
}

/** The colour as gamma-encoded sRGB, each channel clipped to 0..1, as a browser paints it. The alpha is left out: blendOver takes it. */
export function srgbOf(colour: Oklch): Rgb {
  const radians = (colour.h * Math.PI) / 180;
  const lab: Rgb = [colour.l, colour.c * Math.cos(radians), colour.c * Math.sin(radians)];
  const [l, m, s] = multiply(OKLAB_TO_LMS, lab);
  const linear = multiply(XYZ_TO_LINEAR_SRGB, multiply(LMS_TO_XYZ, [l ** 3, m ** 3, s ** 3]));
  return [clip(encode(linear[0])), clip(encode(linear[1])), clip(encode(linear[2]))];
}

/** A chroma below this is a grey's, whose hue means nothing: it gets the hue 0. */
const GREY = 1e-6;

/** The opaque oklch colour of a gamma-encoded sRGB colour: the way back from srgbOf, for a colour that a blend made. */
export function oklchOf(rgb: Rgb): Oklch {
  const linear: Rgb = [decode(rgb[0]), decode(rgb[1]), decode(rgb[2])];
  const [l, m, s] = multiply(XYZ_TO_LMS, multiply(LINEAR_SRGB_TO_XYZ, linear));
  const [lightness, a, b] = multiply(LMS_TO_OKLAB, [Math.cbrt(l), Math.cbrt(m), Math.cbrt(s)]);
  const chroma = Math.hypot(a, b);
  const hue = chroma < GREY ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return { l: lightness, c: chroma, h: hue, alpha: 1 };
}

/** What a browser paints for the colour over `behind`: the two blended by the colour's alpha in gamma-encoded sRGB. */
export function blendOver(colour: Oklch, behind: Rgb): Rgb {
  const [r, g, b] = srgbOf(colour);
  const mix = (front: number, back: number): number => colour.alpha * front + (1 - colour.alpha) * back;
  return [mix(r, behind[0]), mix(g, behind[1]), mix(b, behind[2])];
}

/** One gamma-encoded channel in linear light, by WCAG 2.2's formula. */
function linearOf(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.2's relative luminance of a gamma-encoded sRGB colour. */
export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * linearOf(r) + 0.7152 * linearOf(g) + 0.0722 * linearOf(b);
}

/** WCAG 2.2's contrast ratio of two colours, from 1 to 21, unrounded. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
