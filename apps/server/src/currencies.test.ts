// SPDX-License-Identifier: AGPL-3.0-only

// Each currency that the contract knows has, in packages/i18n, the minor unit
// that the contract gives it: ISO 4217's (docs/decisions/0005-money.md). So
// a screen writes an amount from the wire with its own decimals.

import { CURRENCIES } from "@nortfox/contract";
import { minorUnits } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";

describe("the currencies", () => {
  it.each(Object.entries(CURRENCIES))("%s has the same minor unit in the contract and in packages/i18n", (code, currency) => {
    expect(minorUnits(code)).toBe(currency.minorUnits);
  });
});
