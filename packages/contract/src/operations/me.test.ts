// SPDX-License-Identifier: AGPL-3.0-only

// addPersonalIdentityNumber takes a personnummer, which is added once and
// never changed (issue 12, The login identity 5). So its schema takes only a
// number that can be one: twelve digits with a hyphen, whose date is a date
// from 1800 to 2099, or a coordination number's day less 60, and whose last
// digit is the check digit of the ten before it (folkbokföringslagen 18 §).
// A typo that would stay for good is refused with 400 bad-format at
// /personalIdentityNumber. The numbers that pass are the fixture guard's
// test numbers; the others are no numbers at all.
//
// An event of Kontoaktivitet names the application of a sign-in: the web
// app, an MCP client, or since slice 2e, part 4a, a compatible client. One of
// a change of Språk names the new value. One of a sign-in on a new device
// says so, with the device's browser and platform from the two fixed lists
// (issue 247). listMyActivity takes which list of the events to give.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEVICE_BROWSERS, DEVICE_PLATFORMS } from "../device-codes.ts";
import { bodySchema, querySchema } from "../operation.ts";
import { fieldIssues } from "../problem.ts";
import { AccountEventDetails, LANGUAGES, addPersonalIdentityNumber, listMyActivity } from "./me.ts";

/** The problems of a body, as /v1 and MCP answer them, or none. */
function problemsOf(personalIdentityNumber: string): { code: string; pointer: string }[] {
  const parsed = (bodySchema(addPersonalIdentityNumber) ?? z.never()).safeParse({ personalIdentityNumber, password: "mitt-lösenord" }, { reportInput: true });
  return parsed.success ? [] : fieldIssues(parsed.error.issues).map(({ code, pointer }) => ({ code, pointer }));
}

describe("the application of an event of Kontoaktivitet", () => {
  it("is the web app, an MCP client or a compatible client, with the client's id and name beside it, and nothing else", () => {
    const client = { clientId: "nfg_Ab3dE5gH", clientName: "Orderprogrammet" };
    expect(AccountEventDetails.safeParse({ application: "web" }).success).toBe(true);
    expect(AccountEventDetails.safeParse({ application: "mcp-client", ...client }).success).toBe(true);
    expect(AccountEventDetails.safeParse({ application: "compatible-client", ...client }).success).toBe(true);
    expect(AccountEventDetails.safeParse({ application: "integration", ...client }).success).toBe(false);
  });
});

describe("the language of an event of Kontoaktivitet", () => {
  it("is the new value of Språk, one of the languages that a person can choose, and nothing else", () => {
    for (const language of LANGUAGES) {
      expect(AccountEventDetails.safeParse({ language, ipAddress: "192.0.2.7" }).success, language).toBe(true);
    }
    expect(AccountEventDetails.safeParse({ language: "fi" }).success).toBe(false);
  });
});

describe("the device of an event of Kontoaktivitet", () => {
  it("is new, with one browser and one platform of the fixed lists, and nothing else", () => {
    for (const browser of DEVICE_BROWSERS) {
      for (const platform of DEVICE_PLATFORMS) {
        expect(AccountEventDetails.safeParse({ device: "new", browser, platform }).success, `${browser} ${platform}`).toBe(true);
      }
    }
    for (const details of [
      { device: "known" },
      { device: "Min mobil" },
      { browser: "netscape" },
      { browser: "Mozilla/5.0" },
      { platform: "amiga" },
      { platform: "" },
      { userAgent: "Mozilla/5.0" },
      { deviceName: "Min mobil" },
    ]) {
      expect(AccountEventDetails.safeParse(details).success, JSON.stringify(details)).toBe(false);
    }
  });
});

describe("the lists that listMyActivity gives", () => {
  const query = querySchema(listMyActivity) ?? z.never();

  it("are short and full, and the field may be left out", () => {
    for (const asked of [{}, { list: "short" }, { list: "full" }]) {
      expect(query.safeParse(asked), JSON.stringify(asked)).toEqual({ success: true, data: asked });
    }
  });

  it("are no others, and the operation takes no other field", () => {
    for (const asked of [{ list: "" }, { list: "Short" }, { list: "long" }, { list: null }, { limit: "10" }]) {
      expect(query.safeParse(asked).success, JSON.stringify(asked)).toBe(false);
    }
  });
});

const BAD_FORMAT = [{ code: "bad-format", pointer: "/personalIdentityNumber" }];

describe("addPersonalIdentityNumber's personnummer", () => {
  it("takes a personnummer and a coordination number with a valid date and check digit", () => {
    for (const number of ["19900101-2385", "20000101-2384", "20100101-2382", "20260161-2381"]) {
      expect(problemsOf(number), number).toEqual([]);
    }
  });

  it("takes every personnummer and coordination number of the fixture guard's list, read from the list, so a new entry is checked too", () => {
    const listed = readFileSync(new URL("../../../../scripts/fixtures/test-values.txt", import.meta.url), "utf8")
      .split("\n")
      .map((line) => /^(personal-identity-number|coordination-number) ([0-9]{8}-[0-9]{4})$/.exec(line.trim()))
      .flatMap((match) => (match?.[2] === undefined ? [] : [match[2]]));
    expect(listed.length).toBeGreaterThanOrEqual(4);
    expect(listed).toContain("20260161-2381");
    for (const number of listed) {
      expect(problemsOf(number), number).toEqual([]);
    }
  });

  it.each(["19900101-2385", "20260161-2381"])("refuses each of the nine other last digits of %s with bad-format, with the personnummer's text and facts", (number) => {
    const right = Number(number.slice(12));
    const others = Array.from({ length: 10 }, (_, digit) => digit).filter((digit) => digit !== right);
    expect(others).toHaveLength(9);
    for (const digit of others) {
      const wrong = `${number.slice(0, 12)}${String(digit)}`;
      const parsed = (bodySchema(addPersonalIdentityNumber) ?? z.never()).safeParse({ personalIdentityNumber: wrong, password: "mitt-lösenord" }, { reportInput: true });
      expect(parsed.success, wrong).toBe(false);
      const issues = parsed.success ? [] : fieldIssues(parsed.error.issues);
      expect(issues, wrong).toEqual([
        {
          code: "bad-format",
          text: "personnummer",
          pointer: "/personalIdentityNumber",
          data: { format: "personnummer", value: wrong },
        },
      ]);
    }
  });

  it("refuses a wrong check digit: one digit wrong, two digits swapped, and one digit wrong on 29 February of a leap year", () => {
    expect(problemsOf("19900101-2384")).toEqual(BAD_FORMAT);
    expect(problemsOf("19900101-2358")).toEqual(BAD_FORMAT);
    expect(problemsOf("20000229-2380")).toEqual(BAD_FORMAT);
  });

  it("refuses a date that is no date, also with a check digit that fits", () => {
    for (const number of [
      // Month 13; 30 February; 29 February of 1900, which was no leap year; day 0; 32 January; 31 April.
      "19901301-2381",
      "19900230-2389",
      "19000229-2381",
      "19900100-2386",
      "19900132-2388",
      "19900431-2386",
      // A coordination number whose day less 60 is 32.
      "19900192-2385",
      // A century before 1800 or after 2099.
      "21900101-2385",
      "17900101-2385",
    ]) {
      expect(problemsOf(number), number).toEqual(BAD_FORMAT);
    }
  });

  it("gives one problem for a text that is no personnummer by its form", () => {
    for (const text of ["199001012385", "900101-2385", "19900101-238", "1990-01-01-2385", ""]) {
      expect(problemsOf(text), text).toEqual(BAD_FORMAT);
    }
  });
});
