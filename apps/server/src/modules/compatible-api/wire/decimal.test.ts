// SPDX-License-Identifier: AGPL-3.0-only

// The exact decimal (decision 5; plan 2.10). Its text is the shortest form
// of its value, with no trailing zero and no exponent, as the established
// API writes an amount (issue #14, W3 and B2). It reads a number's own text
// by the JSON number grammar of RFC 8259, exponents included, exactly,
// within the bounds of plan D51: at most 34 significant digits, none more
// than 34 places before or after the point, and an exponent of at most 6
// digits. It checks the text before it builds any bigint, so a short text
// with a huge exponent, or a very long one, costs one pass over its text.
// decimal.property.test.ts reads random decimals back.

import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExactDecimal } from "./decimal.ts";

describe("ExactDecimal.toJSONText", () => {
  it.each([
    [12500n, 2, "125"],
    [20050n, 2, "200.5"],
    [10013n, 2, "100.13"],
    [125n, 0, "125"],
    [1n, 3, "0.001"],
    [-1n, 3, "-0.001"],
    [-12340n, 2, "-123.4"],
    [0n, 0, "0"],
    [0n, 5, "0"],
    [1000n, 0, "1000"],
    [1234567890123456789n, 2, "12345678901234567.89"],
    [10123456789012345678n, 18, "10.123456789012345678"],
  ])("writes %s × 10^-%i as %s", (unscaled, scale, text) => {
    expect(ExactDecimal.of(unscaled, scale).toJSONText()).toBe(text);
  });

  it("gives a text that a JSON reader reads as a number of the same value, with no trailing zero and no exponent", async () => {
    await fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }), fc.integer({ min: 0, max: 30 }), (unscaled, scale) => {
        const text = ExactDecimal.of(unscaled, scale).toJSONText();
        expect(text).toMatch(/^-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$/);
        expect(text).not.toBe("-0");
        const [whole = "", fraction = ""] = text.replace("-", "").split(".");
        const back = BigInt(whole + fraction) * 10n ** BigInt(scale - fraction.length);
        expect(text.startsWith("-") ? -back : back).toBe(unscaled);
      }),
    );
  });
});

describe("ExactDecimal.of", () => {
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])("refuses the scale %s", (scale) => {
    expect(() => ExactDecimal.of(1n, scale)).toThrow(`An exact decimal's scale is a whole number of places, 0 or more, not ${String(scale)}.`);
  });

  it("keeps the digits and the scale it was given", () => {
    expect(ExactDecimal.of(-500n, 2)).toMatchObject({ unscaled: -500n, scale: 2 });
  });
});

/** The global BigInt, before a test stubs it to count its calls. */
const REAL_BIGINT = BigInt;

describe("ExactDecimal.parse", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The text of a parsed decimal, or undefined for one that is refused. */
  function read(text: string): string | undefined {
    return ExactDecimal.parse(text)?.toJSONText();
  }

  it.each([
    ["0", "0"],
    ["-0", "0"],
    ["0.0", "0"],
    ["-0.000", "0"],
    ["0e5", "0"],
    ["125", "125"],
    ["125.00", "125"],
    ["200.50", "200.5"],
    ["100.13", "100.13"],
    ["0.1", "0.1"],
    ["100.125", "100.125"],
    ["12345678901234567.89", "12345678901234567.89"],
    ["10.123456789012345678", "10.123456789012345678"],
    ["-123.40", "-123.4"],
    ["1e2", "100"],
    ["1E2", "100"],
    ["1e+2", "100"],
    ["1.5e1", "15"],
    ["15e-1", "1.5"],
    ["1e-2", "0.01"],
    ["-2.5E-3", "-0.0025"],
    ["1e000002", "100"],
    ["9223372036854775807", "9223372036854775807"],
    ["0.0000000001", "0.0000000001"],
  ])("reads %s as %s", (text, value) => {
    expect(read(text)).toBe(value);
  });

  it.each(["", " 5", "5 ", "+5", "05", "-05", "5.", ".5", "1,5", "1.5.0", "0x10", "1e", "1e+", "e2", "Infinity", "NaN", "--1", "1_000", "١", "five"])(
    "refuses %j, which is no number by the JSON grammar",
    (text) => {
      expect(ExactDecimal.parse(text)).toBeUndefined();
    },
  );

  it("takes 34 significant digits and refuses 35", () => {
    const digits = "1234567890123456789012345678901234";
    expect(read(digits)).toBe(digits);
    expect(read(`${digits}5`)).toBeUndefined();
    expect(read(`0.${digits}`)).toBe(`0.${digits}`);
    expect(read(`0.${digits}5`)).toBeUndefined();
    expect(read(`${digits.slice(0, 17)}.${digits.slice(17)}`)).toBe(`${digits.slice(0, 17)}.${digits.slice(17)}`);
    // 35 digits whose places all lie within 34 of the point: only the count of digits refuses them.
    expect(read("12345678901234567.890123456789012345")).toBeUndefined();
    expect(read("-1234567890123456789.0123456789012345")).toBeUndefined();
    expect(read("1234567890123456789012345678901234.5e-10")).toBeUndefined();
    // Zeros before the first significant digit and after the last are no significant digits.
    expect(read(`000${digits}`)).toBeUndefined();
    expect(read(`${digits}.000000`)).toBe(digits);
  });

  it("takes a significant digit 34 places before or after the point, and refuses one 35 places away", () => {
    expect(read("1e33")).toBe(`1${"0".repeat(33)}`);
    expect(read("1e34")).toBeUndefined();
    expect(read("1e-34")).toBe(`0.${"0".repeat(33)}1`);
    expect(read("1e-35")).toBeUndefined();
    expect(read(`0.${"0".repeat(33)}1`)).toBe(`0.${"0".repeat(33)}1`);
    expect(read(`0.${"0".repeat(34)}1`)).toBeUndefined();
    expect(read(`1${"0".repeat(34)}`)).toBeUndefined();
  });

  it("refuses an exponent of 7 digits, also one of zeros", () => {
    expect(read("1e999999")).toBeUndefined();
    expect(read("1e0000001")).toBeUndefined();
    expect(read("0e1000000")).toBeUndefined();
    expect(read("1e000034")).toBeUndefined();
  });

  it.each([
    ["1e999999999", "1e999999999"],
    ["1e-999999999", "1e-999999999"],
    ["an exponent of 7 digits", "1e1234567"],
    ["100,000 digits", `1${"0".repeat(99_999)}`],
    ["100,000 digits after the point", `0.${"0".repeat(99_998)}1`],
    ["100,000 significant digits", "7".repeat(100_000)],
    ["an exponent of 100,000 digits", `1e${"9".repeat(100_000)}`],
  ])("refuses %s within a fixed time, and builds no bigint for it", (_name, text) => {
    const built = vi.fn((value: string | number | bigint | boolean) => REAL_BIGINT(value));
    vi.stubGlobal("BigInt", built);
    const started = performance.now();
    expect(ExactDecimal.parse(text)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(250);
    expect(built).not.toHaveBeenCalled();
  });
});

describe("ExactDecimal.parse's bigint", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is built for a number within the bounds from its significant digits and its place alone, which the stub above sees", () => {
    const built = vi.fn((value: string | number | bigint | boolean) => REAL_BIGINT(value));
    vi.stubGlobal("BigInt", built);
    expect(ExactDecimal.parse("-1200.500e2")?.toJSONText()).toBe("-120050");
    // The digits, and the place of the last one, 10^1.
    expect(built.mock.calls).toEqual([["-12005"], [1]]);
  });
});

describe("ExactDecimal.fromOre", () => {
  it("gives an amount in öre as kronor, with its two places", () => {
    expect(ExactDecimal.fromOre(12500n)).toMatchObject({ unscaled: 12500n, scale: 2 });
    expect(ExactDecimal.fromOre(12500n).toJSONText()).toBe("125");
    expect(ExactDecimal.fromOre(-5n).toJSONText()).toBe("-0.05");
  });
});
