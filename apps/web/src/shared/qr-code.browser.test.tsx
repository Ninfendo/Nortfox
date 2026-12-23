// SPDX-License-Identifier: AGPL-3.0-only

// The QR code of a secret (plan D39; docs/design/rules.md, section 3;
// login.md, section 2): uqr's matrix drawn in JSX as one SVG path, black on
// a white tile with a quiet zone of four modules, never inverted, also in
// dark mode. No img, no data: or blob: address, and no text of SVG: the
// page draws the path itself, so the CSP's img-src 'self' holds. The text
// encoded is made up.

import { sv, translator } from "@nortfox/i18n";
import { encode } from "uqr";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { QrCode } from "./qr-code.tsx";

const { t } = translator("sv", sv);

/** A made-up otpauth URI, as acceptInvitation gives one. */
const URI = "otpauth://totp/NortFox:nora.vik%40example.org?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=NortFox";

/** The dark modules that a path of rectangles, one row each, draws, as a matrix of the given size. */
function modulesOf(path: string, size: number): boolean[][] {
  const matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/gu)) {
    for (let column = Number(x); column < Number(x) + Number(width); column += 1) {
      const row = matrix[Number(y)];
      if (row !== undefined) {
        row[column] = true;
      }
    }
  }
  return matrix;
}

afterEach(async () => {
  await setColourScheme("light");
});

describe("QrCode", () => {
  it("draws uqr's matrix as one path, with a quiet zone of four modules, 200 px wide, named for a screen reader", async () => {
    await render(<QrCode text={URI} label={t("invitation.qr-code")} />);
    const image = page.getByRole("img", { name: t("invitation.qr-code") });
    await expect.element(image).toBeVisible();
    const svg = image.element();
    expect(svg.tagName.toLowerCase()).toBe("svg");
    const paths = svg.querySelectorAll("path");
    expect(paths).toHaveLength(1);
    expect(svg.children).toHaveLength(1);
    const { size, data } = encode(URI, { border: 4, ecc: "M" });
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${String(size)} ${String(size)}`);
    expect(modulesOf(paths[0]?.getAttribute("d") ?? "", size)).toEqual(data);
    // The quiet zone: four modules of white on each side.
    for (const edge of [0, 1, 2, 3, size - 4, size - 3, size - 2, size - 1]) {
      expect(data[edge]?.every((dark) => !dark)).toBe(true);
      expect(data.every((row) => row[edge] === false)).toBe(true);
    }
    expect(svg.getBoundingClientRect().width).toBe(200);
  });

  it("stays black on a white tile in dark mode, never inverted", async () => {
    await setColourScheme("dark");
    document.documentElement.classList.add("dark");
    try {
      await render(<QrCode text={URI} label={t("invitation.qr-code")} />);
      const svg = page.getByRole("img", { name: t("invitation.qr-code") }).element();
      expect(getComputedStyle(svg.querySelector("path") ?? svg).fill).toBe("rgb(0, 0, 0)");
      const tile = svg.parentElement;
      expect(tile === null ? "" : getComputedStyle(tile).backgroundColor).toBe("rgb(255, 255, 255)");
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("loads no image: no img element, and no data: or blob: address anywhere", async () => {
    const shown = await render(<QrCode text={URI} label={t("invitation.qr-code")} />);
    const html = shown.container.innerHTML;
    expect(shown.container.querySelectorAll("img, image, use, foreignObject")).toHaveLength(0);
    expect(html).not.toMatch(/data:|blob:|href=/u);
  });
});
