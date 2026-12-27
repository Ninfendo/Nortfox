// SPDX-License-Identifier: AGPL-3.0-only

// The contrast of a text as the browser paints it (WCAG 2.2, 1.4.3): its
// colour over each background behind it, from the page out to the element,
// blended on a canvas as the browser blends them, so a translucent fill,
// such as an outline button's in dark, counts over the tint behind it. So
// does the opacity of the element and of each element around it, such as
// that of the label of a menu's item that cannot be chosen: it blends all
// that the element paints with what is behind it.

import { expect } from "vitest";

type Rgb = readonly [number, number, number];

/** A colour painted over what is behind it, as gamma-encoded sRGB from 0 to 1. */
function over(colour: string, behind: Rgb): Rgb {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("The browser gives no canvas.");
  }
  for (const one of [`rgb(${behind.map((channel) => String(channel * 255)).join(" ")})`, colour]) {
    // A colour that the canvas cannot read keeps the last one: the mark shows it.
    context.fillStyle = "#010203";
    context.fillStyle = one;
    if (context.fillStyle === "#010203") {
      throw new Error(`The canvas cannot paint ${one}.`);
    }
    context.fillRect(0, 0, 1, 1);
  }
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return [red / 255, green / 255, blue / 255];
}

/** What an element paints, blended with what is behind it by its opacity. */
function blended(behind: Rgb, own: Rgb, opacity: number): Rgb {
  const channel = (at: 0 | 1 | 2) => behind[at] + (own[at] - behind[at]) * opacity;
  return [channel(0), channel(1), channel(2)];
}

/** One gamma-encoded channel in linear light, by WCAG 2.2's formula. */
const linear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

/** WCAG 2.2's relative luminance. */
const luminance = ([red, green, blue]: Rgb) => 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);

/** Waits until nothing on the page fades or moves, as a dialog and a menu do that open: until then their opacity is not the one that a person reads at. */
export async function motionEnded(): Promise<void> {
  await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running").length).toBe(0);
}

/** The contrast of two colours, from 1 to 21. */
function ratio(one: Rgb, other: Rgb): number {
  const [low = 0, high = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

/** What an element's fill shows as, over each fill behind it, from the page out. */
function fillOf(element: Element | null): Rgb {
  return element === null ? [1, 1, 1] : over(getComputedStyle(element).backgroundColor, fillOf(element.parentElement));
}

/** The contrast of what `element` paints with what shows around it, its parent's paint, from 1 to 21 (WCAG 2.2, 1.4.11). */
export function fillContrast(element: Element): number {
  return ratio(fillOf(element), fillOf(element.parentElement));
}

/** The contrast of a line in `colour`, such as a focus ring or a border, with the fill of the `surface` that it lies on, from 1 to 21 (WCAG 2.2, 1.4.11). */
export function lineContrast(colour: string, surface: Element | null): number {
  const under = fillOf(surface);
  return ratio(over(colour, under), under);
}

/** The contrast of `element`'s text, or of the text of its part `pseudo`, such as ::placeholder, with what the page paints behind it, from 1 to 21. */
export function textContrast(element: Element, pseudo?: string): number {
  const nodes: Element[] = [];
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    nodes.unshift(node);
  }
  /** What the elements from the one at `at` inwards paint over `behind`, with the text in `ink` on the last, or with none. */
  const paint = (at: number, behind: Rgb, ink?: string): Rgb => {
    const node = nodes[at];
    if (node === undefined) {
      return ink === undefined ? behind : over(ink, behind);
    }
    const { backgroundColor, opacity } = getComputedStyle(node);
    return blended(behind, paint(at + 1, over(backgroundColor, behind), ink), Number(opacity));
  };
  // The canvas of the page is white, under every background.
  return ratio(paint(0, [1, 1, 1]), paint(0, [1, 1, 1], getComputedStyle(element, pseudo).color));
}
