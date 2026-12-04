// SPDX-License-Identifier: AGPL-3.0-only

// Each of the 26 fonts loads in the browser, from the install itself: its
// CSS reaches its files, and the browser takes them (plan 2.14).

import { describe, expect, it } from "vitest";
import { allowLookLinks } from "../../test/added-elements.ts";
import { applyLook } from "../theme/apply.ts";
import { FONTS, type FontId } from "./fonts.ts";

// Each font loads through a look, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

/** Letters of the latin and the latin-ext subsets, and digits. */
const SAMPLE = "Åäö Ąę 1234,50";

describe("each font", () => {
  it.each(Object.keys(FONTS) as FontId[])("%s loads from its CSS", async (id) => {
    expect(FONTS[id].css).toMatch(new RegExp(`/fonts/css/${id}\\.css$`));
    await applyLook({ style: "nova", mode: "light", tokens: [], fonts: { body: id, heading: id, numbers: "inter" } });
    for (const weight of id === "raleway" ? [400, 500, 600, 700] : [400]) {
      const faces = await document.fonts.load(`${String(weight)} 16px "${FONTS[id].family}"`, SAMPLE);
      expect(faces.length, `${id} ${String(weight)}`).toBeGreaterThan(0);
      expect(faces.every((face) => face.status === "loaded")).toBe(true);
    }
  });
});
