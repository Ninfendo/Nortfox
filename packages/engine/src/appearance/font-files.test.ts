// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { ownFontOf, ownFonts } from "./font-files.ts";

/** The font files of packages/ui/fonts, as the pinned list names them. */
const FILES = [
  "packages/ui/fonts/raleway/Raleway-v4020-Regular.otf",
  "packages/ui/fonts/raleway/Raleway-v4020-Bold.otf",
  "packages/ui/fonts/lora/Lora-wght.woff2",
  "packages/ui/fonts/merriweather/Merriweather-opsz-wdth-wght.woff2",
  "packages/ui/fonts/playfair-display/PlayfairRomanVF.woff2",
  "packages/ui/fonts/ibm-plex-sans/IBMPlexSansVar-Roman.woff2",
  "packages/ui/fonts/source-sans-3/SourceSans3VF-Upright.ttf.woff2",
];

describe("ownFonts", () => {
  it("knows each font by its folder's name, and by what the folder's name and a file's own name begin with alike", () => {
    expect(ownFonts(FILES)).toEqual([
      { id: "raleway", starts: ["raleway"] },
      { id: "lora", starts: ["lora"] },
      { id: "merriweather", starts: ["merriweather"] },
      { id: "playfair-display", starts: ["playfairdisplay", "playfair"] },
      { id: "ibm-plex-sans", starts: ["ibmplexsans"] },
      { id: "source-sans-3", starts: ["sourcesans3"] },
    ]);
  });

  it("takes a shared start only of four letters or more", () => {
    expect(ownFonts(["fonts/kilvant-sans/KilBold.woff2", "fonts/zorbex/ZorbVF.woff2"])).toEqual([
      { id: "kilvant-sans", starts: ["kilvantsans"] },
      { id: "zorbex", starts: ["zorbex", "zorb"] },
    ]);
  });

  it("gives a folder once, with the starts of each of its files", () => {
    expect(ownFonts(["fonts/zorbex-display/ZorbexDisplay-Bold.woff2", "fonts/zorbex-display/ZorbRomanVF.woff2"])).toEqual([
      { id: "zorbex-display", starts: ["zorbexdisplay", "zorb"] },
    ]);
  });

  it("reads a path with backslashes", () => {
    expect(ownFonts(["C:\\x\\packages\\ui\\fonts\\playfair-display\\PlayfairRomanVF.woff2"])).toEqual([
      { id: "playfair-display", starts: ["playfairdisplay", "playfair"] },
    ]);
  });

  it("knows no font without a file, nor by a path without a folder, so no empty start marks every file", () => {
    expect(ownFonts([])).toEqual([]);
    const fonts = ownFonts(["Lora-wght.woff2", "./Lora-wght.woff2", "/Lora-wght.woff2"]);
    expect(fonts).toEqual([]);
    expect(ownFontOf("inter-latin-wght-normal", fonts)).toBeUndefined();
  });
});

describe("ownFontOf", () => {
  const fonts = ownFonts(FILES);

  it.each([
    ["playfair-latin-wght-normal", "playfair-display"],
    ["playfair-display-latin-400-normal", "playfair-display"],
    ["PlayfairRomanVF", "playfair-display"],
    ["lora-latin-ext-400-normal", "lora"],
    ["Lora-Bold", "lora"],
    ["ibm-plex-sans-latin-wght-normal", "ibm-plex-sans"],
    ["source-sans-3-latin-wght-normal", "source-sans-3"],
  ])("finds the font that a file named %s is of: %s", (name, id) => {
    expect(ownFontOf(name, fonts)).toBe(id);
  });

  it.each(["inter-latin-wght-normal", "playfai-latin-wght-normal", "source-serif-4-latin-wght-normal", "noto-sans-latin-wght-normal"])(
    "finds none for %s",
    (name) => {
      expect(ownFontOf(name, fonts)).toBeUndefined();
    },
  );
});
