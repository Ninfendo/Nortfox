// SPDX-License-Identifier: AGPL-3.0-only

// useRecoveryCode takes one change per call (issue 12, The login identity
// 12): a new mobile number, a new personal e-mail address, or the code that
// was sent to that address, in the second call. Its schema refuses a call
// with none of them, at /mobile, and a call with two or three, at each one
// after the first, so the API's description, the tool's schema and the
// client say what the server takes. A recovery code is its 26 characters of
// base32, in any letter case, with or without the hyphens between its
// groups of four.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { bodySchema } from "../operation.ts";
import { fieldIssues } from "../problem.ts";
import { useRecoveryCode } from "./auth.ts";

/** The problems of a body, as /v1 and MCP answer them, or none. */
function problemsOf(body: unknown): { code: string; pointer: string }[] {
  const parsed = (bodySchema(useRecoveryCode) ?? z.never()).safeParse(body, { reportInput: true });
  return parsed.success ? [] : fieldIssues(parsed.error.issues).map(({ code, pointer }) => ({ code, pointer }));
}

const CODE = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";
const BASE = { identifier: "alva.berg@example.com", recoveryCode: CODE };

describe("useRecoveryCode's body", () => {
  it("takes each change alone", () => {
    expect(problemsOf({ ...BASE, mobile: "070-174 06 07" })).toEqual([]);
    expect(problemsOf({ ...BASE, email: "alva.ny@example.com" })).toEqual([]);
    expect(problemsOf({ ...BASE, emailCode: "042917" })).toEqual([]);
  });

  it("refuses a call with no change at /mobile, and each change after the first", () => {
    expect(problemsOf(BASE)).toEqual([{ code: "missing-field", pointer: "/mobile" }]);
    expect(problemsOf({ ...BASE, mobile: "070-174 06 07", email: "alva.ny@example.com" })).toEqual([{ code: "invalid-value", pointer: "/email" }]);
    expect(problemsOf({ ...BASE, mobile: "070-174 06 07", email: "alva.ny@example.com", emailCode: "042917" })).toEqual([
      { code: "invalid-value", pointer: "/email" },
      { code: "invalid-value", pointer: "/emailCode" },
    ]);
    expect(problemsOf({ ...BASE, email: "alva.ny@example.com", emailCode: "042917" })).toEqual([{ code: "invalid-value", pointer: "/emailCode" }]);
  });

  it("takes a recovery code in any letter case, with or without its hyphens, and nothing else", () => {
    for (const code of [CODE, CODE.toLowerCase(), CODE.replaceAll("-", ""), "ABCDEFGH-IJKL-MNOPQRST-UVWX-YZ"]) {
      expect(problemsOf({ ...BASE, recoveryCode: code, mobile: "070-174 06 07" }), code).toEqual([]);
    }
    for (const code of ["ABCD-EFGH-IJKL-MNOP-QRST-UVWX-Y", "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZA", "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-Y1", "ABCD EFGH IJKL MNOP QRST UVWX YZ", "--ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ"]) {
      expect(problemsOf({ ...BASE, recoveryCode: code, mobile: "070-174 06 07" }), code).toEqual([{ code: "bad-format", pointer: "/recoveryCode" }]);
    }
  });
});
