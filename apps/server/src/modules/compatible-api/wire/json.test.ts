// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's writer (issue #14, W3): the established API's
// wire form. application/json with no charset and Cache-Control: no-store,
// and no other header of its own; compact JSON; / as \/; each code unit past
// ASCII as \u and four lower-case hex digits; & as it is; an exact number
// with no trailing zero and no exponent. An answer with no body, the 413 of
// a body past 1 MiB, has the same two headers and no body. The 204 of a
// deletion has none either, and names text/html; charset=UTF-8, as the
// established API's does (issue #294, The answers 6).

import { describe, expect, it } from "vitest";
import { ExactDecimal } from "./decimal.ts";
import { NO_BODY, wireResponse, wireText } from "./json.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

describe("wireText", () => {
  it("writes compact JSON with no space", () => {
    expect(wireText({ CompanyInformation: { Address: "", CountryCode: null, DatabaseNumber: 100001, List: [1, true, "x"] } })).toBe(
      '{"CompanyInformation":{"Address":"","CountryCode":null,"DatabaseNumber":100001,"List":[1,true,"x"]}}',
    );
  });

  it("writes / as \\/, in a value and in a key", () => {
    expect(wireText({ "a/b": "No such route.(method: GET, path: 3/companyinformation/1)" })).toBe(
      String.raw`{"a\/b":"No such route.(method: GET, path: 3\/companyinformation\/1)"}`,
    );
  });

  it("writes ä as \\u00e4, € and an astral character as lower-case escapes, and leaves & and < as they are", () => {
    expect(wireText({ Message: "Värdet är fel & <b>", Price: "€ 5", Emoji: "😀" })).toBe(
      `{"Message":"V${U}00e4rdet ${U}00e4r fel & <b>","Price":"${U}20ac 5","Emoji":"${U}d83d${U}de00"}`,
    );
  });

  it("writes every code unit above 0x7e escaped, DEL too, and the control characters and a lone surrogate in lower case", () => {
    expect(wireText(["~\u007f\u0080ÿ", "\u0001\u001f", "\ud800", "\udfff"])).toBe(
      `["~${U}007f${U}0080${U}00ff","${U}0001${U}001f","${U}d800","${U}dfff"]`,
    );
  });

  it("keeps a backslash before a slash apart from the slash's own escape", () => {
    const text = wireText("a\\/b");
    expect(text).toBe(String.raw`"a\\\/b"`);
    expect(JSON.parse(text)).toBe("a\\/b");
  });

  it.each([
    [ExactDecimal.of(12500n, 2), "125"],
    [ExactDecimal.of(20050n, 2), "200.5"],
    [ExactDecimal.of(10013n, 2), "100.13"],
    [ExactDecimal.of(-5n, 3), "-0.005"],
    [ExactDecimal.of(0n, 2), "0"],
  ])("writes the exact value %o as the number %s, with no trailing zero and no exponent", (value, text) => {
    expect(wireText({ Amount: value })).toBe(`{"Amount":${text}}`);
  });

  it("writes an exact number past a double's precision as it is", () => {
    expect(wireText([ExactDecimal.of(1234567890123456789n, 2)])).toBe("[12345678901234567.89]");
  });
});

describe("wireResponse", () => {
  it("answers with the status, application/json with no charset and Cache-Control: no-store, and no other header", async () => {
    const response = wireResponse({ status: 400, body: { ErrorInformation: { error: 1, message: "Ogiltig parameter i anropet.", code: 2000588 } } });
    expect(response.status).toBe(400);
    expect([...response.headers]).toEqual([
      ["cache-control", "no-store"],
      ["content-type", "application/json"],
    ]);
    expect(await response.text()).toBe(String.raw`{"ErrorInformation":{"error":1,"message":"Ogiltig parameter i anropet.","code":2000588}}`);
  });

  it("writes no body for an answer that has none, with the same two headers", async () => {
    const response = wireResponse({ status: 413, body: NO_BODY });
    expect(response.status).toBe(413);
    expect(response.body).toBeNull();
    expect([...response.headers]).toEqual([
      ["cache-control", "no-store"],
      ["content-type", "application/json"],
    ]);
    expect(await response.text()).toBe("");
  });

  it("writes a 204 with text/html, its charset in capitals, Cache-Control: no-store and no body", () => {
    const response = wireResponse({ status: 204, body: NO_BODY });
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect([...response.headers]).toEqual([
      ["cache-control", "no-store"],
      ["content-type", "text/html; charset=UTF-8"],
    ]);
  });
});
