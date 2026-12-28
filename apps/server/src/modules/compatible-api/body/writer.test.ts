// SPDX-License-Identifier: AGPL-3.0-only

// The writer's number forms (issue #14, B2; plan 2.5, 2.10). An amount is
// written from its exact value as a JSON number with no trailing zero and no
// exponent: 125, 200.5 and 100.13, never 125.00 or 1.25e2. Where the
// endpoint gives a string, the same text is a JSON string. A value read by
// the money reader is written back as the same number.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ExactDecimal } from "../wire/decimal.ts";
import { wireText } from "../wire/json.ts";

describe("the writer's number forms", () => {
  it.each([
    [12500n, 2, "125"],
    [20050n, 2, "200.5"],
    [10013n, 2, "100.13"],
    [10n, 2, "0.1"],
    [-50n, 2, "-0.5"],
    [0n, 2, "0"],
    [1n, 10, "0.0000000001"],
    [10n ** 33n, 0, `1${"0".repeat(33)}`],
    [100125n, 3, "100.125"],
  ])("writes %s × 10^-%i as the number %s, and as the string where the endpoint gives one", (unscaled, scale, text) => {
    const amount = ExactDecimal.of(unscaled, scale);
    expect(wireText({ Amount: amount, AmountText: amount.toJSONText() })).toBe(`{"Amount":${text},"AmountText":"${text}"}`);
  });

  it("writes an amount in öre with no trailing zero", () => {
    expect(wireText({ Total: ExactDecimal.fromOre(12500n), Vat: ExactDecimal.fromOre(3125n) })).toBe('{"Total":125,"Vat":31.25}');
  });

  it("writes no exponent and no trailing zero for any decimal, and a value read back is the same number", async () => {
    await fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 34n) + 1n, max: 10n ** 34n - 1n }), fc.integer({ min: 0, max: 34 }), (unscaled, scale) => {
        const amount = ExactDecimal.of(unscaled, scale);
        const written = wireText([amount]);
        expect(written).toMatch(/^\[-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?\]$/);
        expect(ExactDecimal.parse(written.slice(1, -1))?.toJSONText()).toBe(amount.toJSONText());
      }),
    );
  });
});
