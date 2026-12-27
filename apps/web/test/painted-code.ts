// SPDX-License-Identifier: AGPL-3.0-only

// The QR code as the screen shows it, read off a picture of it: each module
// in its colour. A stroke, a shift, a filter or something over the code
// leaves the text of its path as it is, and no app could read the code.

import { page } from "vitest/browser";

/** The modules of the picture that the screen shows of the code `svg`, `size` a side with the quiet zone: whether each is dark at its centre, or "neither" for a colour that is not black or white. */
export async function paintedModules(svg: Element, size: number): Promise<(boolean | "neither")[][]> {
  const base64 = await page.screenshot({ element: svg, save: false });
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))]));
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("The browser gives no canvas to read the picture.");
  }
  context.drawImage(picture, 0, 0);
  const { data } = context.getImageData(0, 0, picture.width, picture.height);
  const at = (module: number, length: number) => Math.floor(((module + 0.5) * length) / size);
  return Array.from({ length: size }, (_row, y) =>
    Array.from({ length: size }, (_column, x) => {
      const pixel = (at(y, picture.height) * picture.width + at(x, picture.width)) * 4;
      const colour = [...data.slice(pixel, pixel + 3)];
      return colour.every((part) => part < 32) ? true : colour.every((part) => part > 223) ? false : "neither";
    }),
  );
}
