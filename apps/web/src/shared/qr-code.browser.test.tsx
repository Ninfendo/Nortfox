// SPDX-License-Identifier: AGPL-3.0-only

// The QR code of a secret (plan D39; docs/design/rules.md, section 3;
// login.md, section 2): uqr's matrix drawn in JSX as one SVG path, black on
// a white tile with a quiet zone of four modules, never inverted, also in
// the dark look and under the system's forced colours, with no filter or
// blend on its way to the page. The path
// draws the matrix's dark modules and nothing else, and a picture of the
// code, as the screen shows it, has each module in its colour, the quiet
// zone's too: a stroke, a shift or a see-through path leaves the path's
// text as it is, and no app could read the code. No img, no data: or
// blob: address, and no text of SVG: the page draws the path itself, so the
// CSP's img-src 'self' holds. The text encoded is made up.

import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { encode } from "uqr";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { showAppearance } from "../app/look.ts";
import { QrCode } from "./qr-code.tsx";

const { t } = translator("sv", sv);

/** A made-up otpauth URI, as acceptInvitation gives one. */
const URI = "otpauth://totp/NortFox:nora.vik%40example.org?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=NortFox";
/** The same for a long address, whose code has more and smaller modules. */
const LONG_URI = URI.replace("nora.vik%40example.org", "alexandra.fjallstrom%40ekonomiavdelningen.example.org");

/**
 * The dark modules that a path of rectangles, one row each, draws, as a
 * matrix of the given size. Every part of the path must be such a
 * rectangle, so no part draws what the matrix does not hold.
 */
function modulesOf(path: string, size: number): boolean[][] {
  const matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const read: string[] = [];
  for (const [whole, x, y, width, back] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/gu)) {
    read.push(whole);
    expect(back, whole).toBe(width);
    for (let column = Number(x); column < Number(x) + Number(width); column += 1) {
      const row = matrix[Number(y)];
      if (row !== undefined) {
        row[column] = true;
      }
    }
  }
  expect(read.join(""), "the path holds only rectangles of one row").toBe(path);
  return matrix;
}

/** The modules of the picture that the screen shows of the code: whether each is dark at its centre, or "neither" for a colour that is not black or white. */
async function paintedModules(svg: Element, size: number): Promise<(boolean | "neither")[][]> {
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

afterEach(async () => {
  await setForcedColours("none");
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

  it("is hidden from a screen reader when it has no label, and fits in a button that has the name", async () => {
    await render(
      <button type="button" aria-label={t("invitation.qr-code")}>
        <QrCode text={URI} />
      </button>,
    );
    const button = page.getByRole("button", { name: t("invitation.qr-code") });
    await expect.element(button).toBeVisible();
    const svg = button.element().querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.hasAttribute("role")).toBe(false);
    expect(svg?.hasAttribute("aria-label")).toBe(false);
    expect(svg?.getBoundingClientRect().width).toBe(200);
    // HTML lets a button hold no div.
    expect(button.element().querySelectorAll("div")).toHaveLength(0);
    const tile = svg?.parentElement;
    expect(tile === null || tile === undefined ? undefined : tile.getBoundingClientRect().width).toBe(200);
    expect(tile === null || tile === undefined ? "" : getComputedStyle(tile).backgroundColor).toBe("rgb(255, 255, 255)");
  });

  it("refuses a path with any part that is not a rectangle of one row", () => {
    expect(() => modulesOf("M0 0h49v49h-49zM4 4h7v1h-7z", 49)).toThrow();
    expect(() => modulesOf("M4 4h7v1h-6z", 49)).toThrow();
  });

  it("stays black on a white tile in the dark look, never inverted, with no filter or blend on its way to the page", async () => {
    await setColourScheme("dark");
    await showAppearance({ ...DEFAULT_APPEARANCE, mode: "dark" }).ready;
    try {
      await render(
        <>
          <p className="text-foreground">{t("invitation.key")}</p>
          <QrCode text={URI} label={t("invitation.qr-code")} />
        </>,
      );
      // The dark look is on the page: its text is light, so a code that followed the look would not be black.
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(getComputedStyle(page.getByText(t("invitation.key")).element()).color).not.toBe("rgb(0, 0, 0)");
      const svg = page.getByRole("img", { name: t("invitation.qr-code") }).element();
      const path = svg.querySelector("path");
      expect(path === null ? "" : getComputedStyle(path).fill).toBe("rgb(0, 0, 0)");
      const tile = svg.parentElement;
      expect(tile === null ? "" : getComputedStyle(tile).backgroundColor).toBe("rgb(255, 255, 255)");
      for (let element: Element | null = path; element !== null; element = element.parentElement) {
        expect(getComputedStyle(element).filter, element.tagName).toBe("none");
        expect(getComputedStyle(element).mixBlendMode, element.tagName).toBe("normal");
      }
    } finally {
      await showAppearance(DEFAULT_APPEARANCE).ready;
    }
  });

  it("stays black on a white tile under the system's forced colours, a dark contrast theme", async () => {
    await setColourScheme("dark");
    await setForcedColours("active");
    await render(
      <>
        <p className="bg-white">{t("invitation.key")}</p>
        <QrCode text={URI} label={t("invitation.qr-code")} />
      </>,
    );
    // The theme is on the page: it takes the white of any other element's background.
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    expect(getComputedStyle(page.getByText(t("invitation.key")).element()).backgroundColor).not.toBe("rgb(255, 255, 255)");
    const svg = page.getByRole("img", { name: t("invitation.qr-code") }).element();
    const path = svg.querySelector("path");
    expect(path === null ? "" : getComputedStyle(path).fill).toBe("rgb(0, 0, 0)");
    const tile = svg.parentElement;
    expect(tile === null ? "" : getComputedStyle(tile).backgroundColor).toBe("rgb(255, 255, 255)");
  });

  it.each([
    ["the light look", "light", "none", URI],
    ["the light look, for a long address", "light", "none", LONG_URI],
    ["the dark look", "dark", "none", URI],
    ["a dark contrast theme", "dark", "active", URI],
  ] as const)("shows each module of the matrix in its colour on the screen, with the quiet zone white, in %s", async (_case, mode, forced, text) => {
    await setColourScheme(mode);
    await setForcedColours(forced);
    await showAppearance({ ...DEFAULT_APPEARANCE, mode }).ready;
    try {
      await render(<QrCode text={text} label={t("invitation.qr-code")} />);
      const image = page.getByRole("img", { name: t("invitation.qr-code") });
      await expect.element(image).toBeVisible();
      const { size, data } = encode(text, { border: 4, ecc: "M" });
      expect(await paintedModules(image.element(), size)).toEqual(data);
    } finally {
      await showAppearance(DEFAULT_APPEARANCE).ready;
    }
  });

  it("loads no image: no img element, and no data: or blob: address anywhere", async () => {
    const shown = await render(<QrCode text={URI} label={t("invitation.qr-code")} />);
    const html = shown.container.innerHTML;
    expect(shown.container.querySelectorAll("img, image, use, foreignObject")).toHaveLength(0);
    expect(html).not.toMatch(/data:|blob:|href=/u);
  });
});
