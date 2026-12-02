// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { address } from "../testing/personal-data.ts";
import { allowedIn, parseThirdParty, THIRD_PARTY_FILE } from "./third-party.ts";

const ann = address("ann.berg", "zarquon.zz");
const bo = address("bo", "zarquon.zz");
const OFL = "packages/ui/fonts/t/OFL.txt";

describe("parseThirdParty", () => {
  it("reads one entry per line, and skips empty lines and comments", () => {
    const { values, problems } = parseThirdParty(`# The list\n\n${OFL} email ${ann}\n  ${OFL}   email ${bo}  \nfonts/T.ttf email ${ann}\n`);
    expect(problems).toEqual([]);
    expect(values.get(OFL)).toEqual([
      { line: 3, path: OFL, kind: "email", key: ann },
      { line: 4, path: OFL, kind: "email", key: bo },
    ]);
    expect(values.get("fonts/T.ttf")).toEqual([{ line: 5, path: "fonts/T.ttf", kind: "email", key: ann }]);
  });

  it.each([
    ["too few fields", `${OFL} email`, 'is not "<path> email <address>".'],
    ["too many fields", `${OFL} email ${ann} more`, 'is not "<path> email <address>".'],
    ["another kind", `${OFL} personal-identity-number 19900101-2385`, 'is not "<path> email <address>".'],
    ["an absolute path", `/OFL.txt email ${ann}`, ": the path is not a file inside the repository."],
    ["a path that leaves the repository", `../OFL.txt email ${ann}`, ": the path is not a file inside the repository."],
    ["a path with a backslash", `fonts\\OFL.txt email ${ann}`, ": the path is not a file inside the repository."],
    ["an address in capitals", `${OFL} email ${ann.toUpperCase()}`, ": the value is not one e-mail address in lower case."],
    ["a value that is no address", `${OFL} email zarquon`, ": the value is not one e-mail address in lower case."],
    [
      "an address that the guard always lets through",
      `${OFL} email ${address("ann", "example.com")}`,
      ": the value is at a domain the guard always lets through, so it needs no entry.",
    ],
  ])("refuses %s, and names only the line", (_case, line, problem) => {
    const { values, problems } = parseThirdParty(`# list\n${line}\n`);
    expect(values.size).toBe(0);
    expect(problems).toEqual([`${THIRD_PARTY_FILE}:2${problem.startsWith(":") ? problem : ` ${problem}`}`]);
  });

  it("refuses a value that is on the list for the same file already", () => {
    const { problems } = parseThirdParty(`${OFL} email ${ann}\n${OFL} email ${ann}\nfonts/T.ttf email ${ann}\n`, "list.txt");
    expect(problems).toEqual(["list.txt:2: the value is on the list for this file already."]);
  });
});

describe("allowedIn", () => {
  const { values } = parseThirdParty(`${OFL} email ${ann}\n`);

  it("gives the entry that lets a value through in this file, and none in another file or for another value", () => {
    expect(allowedIn(values, OFL, { kind: "email", key: ann })).toEqual({ line: 1, path: OFL, kind: "email", key: ann });
    expect(allowedIn(values, "docs/a.md", { kind: "email", key: ann })).toBeUndefined();
    expect(allowedIn(values, OFL, { kind: "email", key: bo })).toBeUndefined();
    expect(allowedIn(values, OFL, { kind: "organisation-number", key: ann })).toBeUndefined();
  });
});

describe("the committed list", () => {
  it("has no problems", () => {
    const text = readFileSync(new URL("./third-party.txt", import.meta.url), "utf8");
    expect(parseThirdParty(text).problems).toEqual([]);
  });
});
