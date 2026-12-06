// SPDX-License-Identifier: AGPL-3.0-only

// The browser suite's TOTP helper (person.ts), in Node (issue #160). A wrong
// digit or a wrong step would show only as a failed sign-in at the end of a
// compose run. totpCodeAt gives RFC 6238's SHA-1 test values, appendix B, cut
// to the six digits that the server takes, and unusedTotpCode never gives
// the step that the compose test used.

import { describe, expect, it } from "vitest";
import { totpCodeAt, totpStep, unusedTotpCode, type Person } from "./person.ts";

/** RFC 6238's SHA-1 secret, the ASCII text 12345678901234567890, in base32. */
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("the six digits of a TOTP secret", () => {
  // Appendix B: the time in seconds and the eight digits of SHA-1. The
  // server's codes are six digits long, the last six of these.
  it.each([
    [59, "94287082"],
    [1_111_111_109, "07081804"],
    [1_111_111_111, "14050471"],
    [1_234_567_890, "89005924"],
    [2_000_000_000, "69279037"],
    [20_000_000_000, "65353130"],
  ])("gives RFC 6238's code at %i seconds, cut to six digits", (seconds, eight) => {
    expect(totpCodeAt(SECRET, totpStep(seconds * 1000))).toBe(eight.slice(-6));
  });

  it("reads the secret in lower case, and with base32's padding", () => {
    expect(totpCodeAt(SECRET.toLowerCase(), 1)).toBe("287082");
    expect(totpCodeAt("GEZDGNBVGY3TQOJQ", 1)).toBe(totpCodeAt("GEZDGNBVGY3TQOJQ====", 1));
  });

  it("refuses a secret that is not base32", () => {
    expect(() => totpCodeAt("GEZDGNBV1", 1)).toThrow("The TOTP secret is not base32.");
  });

  it("takes 30 seconds to a step", () => {
    expect([totpStep(0), totpStep(29_999), totpStep(30_000), totpStep(59_999)]).toEqual([0, 0, 1, 1]);
  });
});

describe("a code that no sign-in has used", () => {
  /** The compose test's person, whose sign-in used `step`. */
  const used = (step: number): Person => ({ email: "elsa.lind@example.org", password: "compose-testets-lösenord", totpSecret: SECRET, totpStepUsed: step });

  /** A time inside a step. */
  const at = (step: number): number => step * 30_000 + 12_000;

  it("is the code of now when now is past the used step", () => {
    expect(unusedTotpCode(used(41_152_262), at(41_152_263))).toBe(totpCodeAt(SECRET, 41_152_263));
    expect(unusedTotpCode(used(41_152_200), at(41_152_263))).toBe(totpCodeAt(SECRET, 41_152_263));
  });

  it("is the next step's code while now is still the used step", () => {
    expect(unusedTotpCode(used(41_152_263), at(41_152_263))).toBe(totpCodeAt(SECRET, 41_152_264));
    expect(totpCodeAt(SECRET, 41_152_264)).not.toBe(totpCodeAt(SECRET, 41_152_263));
  });
});
