// SPDX-License-Identifier: AGPL-3.0-only

// What the link page takes from its address (issue #148, The link page, items
// 2, 3 and 9): the values of a link, in the form that the server gives them,
// and else nothing. Every value here is made up.

import { describe, expect, it } from "vitest";
import { readCallback } from "./callback-address.ts";

const STATE = `nff_${"Az09_-".repeat(7)}A`;
const CODE = "4/0AMadeUp-code_of.a+provider";
const ISS = "https://issuer.example.org";

/** An address's query with these values, each as often as it stands there. */
const query = (...values: readonly (readonly [name: string, value: string])[]) => `?${new URLSearchParams(values.map(([name, value]) => [name, value])).toString()}`;

describe("the values of the link page's address", () => {
  it("are the code and the state, and iss only when it came", () => {
    expect(STATE).toHaveLength(47);
    expect(readCallback(query(["code", CODE], ["state", STATE]))).toEqual({ code: CODE, state: STATE });
    expect(readCallback(query(["state", STATE], ["iss", ISS], ["code", CODE]))).toEqual({ code: CODE, state: STATE, iss: ISS });
    expect(Object.keys(readCallback(query(["code", CODE], ["state", STATE])) ?? {})).toEqual(["code", "state"]);
  });

  it("stand among others that a provider adds, which count for nothing", () => {
    expect(readCallback(query(["scope", "email openid"], ["code", CODE], ["authuser", "0"], ["state", STATE], ["prompt", "consent"], ["session_state", "made-up"]))).toEqual({ code: CODE, state: STATE });
  });

  it.each([
    ["the shortest code and iss", "c", "i"],
    ["the longest code and iss", "c".repeat(4096), "i".repeat(2048)],
  ])("may be of any length that the server takes: %s", (_which, code, iss) => {
    expect(readCallback(query(["code", code], ["state", STATE], ["iss", iss]))).toEqual({ code, state: STATE, iss });
  });

  it.each([
    ["no value at all", ""],
    ["a question mark alone", "?"],
    ["no code", query(["state", STATE])],
    ["no state", query(["code", CODE])],
    ["an empty code", query(["code", ""], ["state", STATE])],
    ["a code that is too long", query(["code", "c".repeat(4097)], ["state", STATE])],
    ["two codes", query(["code", CODE], ["state", STATE], ["code", "another"])],
    ["an empty state", query(["code", CODE], ["state", ""])],
    ["a state of another kind", query(["code", CODE], ["state", STATE.replace("nff_", "nfw_")])],
    ["a state that is too short", query(["code", CODE], ["state", STATE.slice(0, -1)])],
    ["a state that is too long", query(["code", CODE], ["state", `${STATE}A`])],
    ["a state with a line after it", query(["code", CODE], ["state", `${STATE}\n`])],
    ["a state with another character", query(["code", CODE], ["state", STATE.replace("0", "å")])],
    ["two states", query(["code", CODE], ["state", STATE], ["state", STATE])],
    ["an empty iss", query(["code", CODE], ["state", STATE], ["iss", ""])],
    ["an iss that is too long", query(["code", CODE], ["state", STATE], ["iss", "i".repeat(2049)])],
    ["two of iss", query(["code", CODE], ["state", STATE], ["iss", ISS], ["iss", ISS])],
    ["an error", query(["error", "access_denied"], ["error_description", "Made up."], ["state", STATE])],
    ["an error beside a code", query(["code", CODE], ["state", STATE], ["error", "access_denied"])],
    ["an error with no value", query(["code", CODE], ["state", STATE], ["error", ""])],
    ["the values with other names", query(["Code", CODE], ["State", STATE])],
  ])("are none with %s", (_what, search) => {
    expect(readCallback(search)).toBeUndefined();
  });
});
