// SPDX-License-Identifier: AGPL-3.0-only

// The contrast of a text as the browser paints it (WCAG 2.2, 1.4.3): its
// colour over each background behind it, from the page out to the element,
// blended on a canvas as the browser blends them, so a translucent fill,
// such as an outline button's in dark, counts over the tint behind it.

type Rgb = readonly [number, number, number];

/** The colours painted one over the other, the first at the back, as gamma-encoded sRGB from 0 to 1. */
function painted(colours: readonly string[]): Rgb {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("The browser gives no canvas.");
  }
  for (const colour of colours) {
    // A colour that the canvas cannot read keeps the last one: the mark shows it.
    context.fillStyle = "#010203";
    context.fillStyle = colour;
    if (context.fillStyle === "#010203") {
      throw new Error(`The canvas cannot paint ${colour}.`);
    }
    context.fillRect(0, 0, 1, 1);
  }
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return [red / 255, green / 255, blue / 255];
}

/** One gamma-encoded channel in linear light, by WCAG 2.2's formula. */
const linear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

/** WCAG 2.2's relative luminance. */
const luminance = ([red, green, blue]: Rgb) => 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);

/** The contrast of `element`'s text, or of the text of its part `pseudo`, such as ::placeholder, with what the page paints behind it, from 1 to 21. */
export function textContrast(element: Element, pseudo?: string): number {
  const behind: string[] = [];
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    behind.unshift(getComputedStyle(node).backgroundColor);
  }
  // The canvas of the page is white, under every background.
  const back = luminance(painted(["#ffffff", ...behind]));
  const front = luminance(painted(["#ffffff", ...behind, getComputedStyle(element, pseudo).color]));
  return (Math.max(back, front) + 0.05) / (Math.min(back, front) + 0.05);
}
