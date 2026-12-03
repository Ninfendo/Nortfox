// SPDX-License-Identifier: AGPL-3.0-only

// Talformat's values live twice: in the engine's appearance catalogue, which
// the contract and the API take them from, and in packages/i18n, which
// imports nothing and holds the two forms itself (plan 2.3). The server
// imports both, so this test holds them equal.

import { NUMBER_FORMATS } from "@nortfox/engine";
import { NUMBER_FORMS, NUMBER_FORM_SETTINGS } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";

describe("Talformat's values", () => {
  it("are the same in i18n and in the engine's catalogue: i18n's two forms are the catalogue's values but browser", () => {
    expect(NUMBER_FORMATS.filter((value) => value !== "browser")).toEqual([...NUMBER_FORMS]);
    expect([...NUMBER_FORMATS]).toEqual([...NUMBER_FORM_SETTINGS]);
  });
});
