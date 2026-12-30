// SPDX-License-Identifier: AGPL-3.0-only

// The template format of a chart (reference-data/README.md): what a file
// gives, and every fault that has it refused, with the place of the fault and
// never with a text of the file.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { madeUpChart, someChart, type ChartFile } from "../test/account-charts.ts";
import { readChartTemplate, type AccountChart } from "./account-chart-format.ts";
import { ChartFileRefusal, MOST_FILE_BYTES } from "./chart-file.ts";

const read = (path: string): Buffer => readFileSync(new URL(`../../../reference-data/${path}`, import.meta.url));

const VAT_CODES = (JSON.parse(read("vat-codes/2026.json").toString("utf8")) as { readonly codes: readonly { readonly code: string }[] }).codes.map(({ code }) => code);

/** A template of a text, or of a value as JSON. */
function templateOf(file: unknown): AccountChart {
  return readChartTemplate(Buffer.from(typeof file === "string" ? file : JSON.stringify(file)), VAT_CODES);
}

/** What has a file refused. */
function problemsOf(file: unknown): readonly string[] {
  try {
    templateOf(file);
  } catch (error) {
    if (error instanceof ChartFileRefusal) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

/** A small template with other fields than the format has, or without one of its own. */
function changed(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return { ...someChart({ name: "Påhittad kontoplan" }), ...values };
}

/** A small template whose one account has other fields. */
function withAccount(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return changed({ accounts: [{ number: 1930, description: "Bankkontot Eken", active: true, ...values }] });
}

const ESCAPE = "\u001B";
const LONE = "\uD800";

describe("a chart template", () => {
  it("gives the made-up chart whole, with none for what an account leaves out", () => {
    const file = madeUpChart();
    const { accounts, sruSets, ...source } = readChartTemplate(read("account-charts/made-up.json"), VAT_CODES);
    const { format, accounts: written, sruSets: sets, ...provenance } = file;
    expect(format).toBe("nortfox-account-chart/1");
    expect(source).toEqual({ source: provenance });
    expect(accounts).toEqual(
      written.map((account) => ({
        number: account.number,
        description: account.description,
        active: account.active,
        sru: account.sru ?? null,
        vatCode: account.vatCode ?? null,
        notForK2: account.notForK2 ?? false,
      })),
    );
    expect(accounts).toContainEqual({ number: 2222, description: "Buffert för dåliga år", active: true, sru: null, vatCode: null, notForK2: true });
    expect(sruSets.map(({ form }) => form)).toEqual(["INK2", "INK3", "INK4", "NE"]);
    for (const { form, codes } of sruSets) {
      expect(codes).toEqual(Object.entries(sets?.[form] ?? {}).map(([number, sru]) => ({ number: Number(number), sru })));
    }
  });

  it("takes an account with every field, and a file with no set of SRU codes", () => {
    const { accounts, sruSets } = templateOf(withAccount({ sru: 2_147_483_647, vatCode: "ÖTEU", notForK2: false, active: false }));
    expect(accounts).toEqual([{ number: 1930, description: "Bankkontot Eken", active: false, sru: 2_147_483_647, vatCode: "ÖTEU", notForK2: false }]);
    expect(sruSets).toEqual([]);
    expect(templateOf(changed({ sruSets: { NE: {} } })).sruSets).toEqual([{ form: "NE", codes: [] }]);
  });

  it("takes a file that starts with a byte order mark", () => {
    expect(templateOf(`\u{FEFF}${JSON.stringify(changed({}))}`).source.name).toBe("Påhittad kontoplan");
  });

  it("gives the name in NFC, whichever form the file has it in", () => {
    expect(templateOf(changed({ name: "Pa\u030Ahittad kontoplan" })).source.name).toBe("Påhittad kontoplan");
    // 100 characters in NFC, 200 as they are sent.
    expect(templateOf(changed({ name: "a\u030A".repeat(100) })).source.name).toBe("å".repeat(100));
    // The other texts stay as they were sent.
    expect(templateOf(changed({ publisher: "Pa\u030Ahittade kontoplaner" })).source.publisher).toBe("Pa\u030Ahittade kontoplaner");
  });

  it("takes terms of several lines, with either line break", () => {
    for (const terms of ["Rad ett.\nRad två.", "Rad ett.\r\n\r\nRad två.", "Rad ett.\n"]) {
      expect(templateOf(changed({ terms })).source.terms).toBe(terms);
    }
  });
});

describe("a file that is no chart template", () => {
  it("is refused in one line when it is not JSON in UTF-8, without a word of what it holds", () => {
    const refusal = ["The file is neither a spreadsheet (.xlsx) nor a chart template: it is not JSON in UTF-8."];
    for (const text of ["", "Bankkontot Eken", '{"name": "Bankkontot Eken"', '{"name": Bankkontot}', `${JSON.stringify(changed({}))} 1`]) {
      expect(problemsOf(text), text).toEqual(refusal);
    }
    expect(() => readChartTemplate(Buffer.from('{"name": "P\u00E5"}', "latin1"), VAT_CODES)).toThrow(refusal[0]);
  });

  it("is refused in one line when its format is another, or none", () => {
    const refusal = ['The file is not a chart template: its format is not "nortfox-account-chart/1".'];
    for (const file of [[], {}, null, 1930, "\"text\"", changed({ format: "nortfox-account-chart/2" }), changed({ format: undefined }), changed({ format: ["nortfox-account-chart/1"] })]) {
      expect(problemsOf(file), JSON.stringify(file)).toEqual(refusal);
    }
  });

  it("is refused when it is larger than 5 MB", () => {
    const text = JSON.stringify(changed({}));
    expect(MOST_FILE_BYTES).toBe(5_000_000);
    expect(problemsOf(text + " ".repeat(MOST_FILE_BYTES - Buffer.byteLength(text)))).toEqual([]);
    expect(problemsOf(text + " ".repeat(MOST_FILE_BYTES - Buffer.byteLength(text) + 1))).toEqual(["The file is larger than 5 MB."]);
  });
});

describe("the provenance of a chart template", () => {
  it.each(["name", "versionLabel", "publisher", "sourceAddress", "fetchedOn", "terms"])("is refused without %s, by its name", (field) => {
    expect(problemsOf(changed({ [field]: undefined }))).toEqual([`The field /${field} is missing.`]);
  });

  it("is refused without its numbering, with the two that it may be", () => {
    expect(problemsOf(changed({ numbering: undefined }))).toEqual(['The field /numbering must be one of: "bas", "other".']);
  });

  it("is refused for every fault at once", () => {
    expect(problemsOf({ format: "nortfox-account-chart/1", accounts: [] })).toEqual([
      "The field /name is missing.",
      "The field /versionLabel is missing.",
      "The field /publisher is missing.",
      "The field /sourceAddress is missing.",
      "The field /fetchedOn is missing.",
      "The field /terms is missing.",
      'The field /numbering must be one of: "bas", "other".',
      "The field /accounts must hold at least 1 item.",
    ]);
  });

  it.each(["name", "versionLabel", "publisher", "sourceAddress"])("has %s on one line, with no space first or last and no character that is none", (field) => {
    const line = `The field /${field} holds a line break or another control character, which a name never holds.`;
    const space = `The field /${field} starts or ends with a space.`;
    for (const [text, problem] of [
      ["Rad ett\nrad två", line],
      ["Rad ett\r\nrad två", line],
      [`Fara ${ESCAPE}[2J`, line],
      ["Fara \u009B2J", line],
      ["Fara \u202Egnp.exe", line],
      ["Rad ett\u2028rad två", line],
      [`Fara ${LONE}`, `The field /${field} holds a lone surrogate, which is not a character.`],
      ["Fara \u0000", `The field /${field} holds the character U+0000, which no text may hold.`],
      [" Kontoplan", space],
      ["Kontoplan ", space],
      ["Kontoplan\u00A0", space],
      ["\u2000Kontoplan", space],
      [" ", space],
      ["", `The field /${field} must be at least 1 character long.`],
    ] as const) {
      expect(problemsOf(changed({ [field]: text })), JSON.stringify(text)).toEqual([problem]);
    }
    expect(problemsOf(changed({ [field]: 2026 }))).toEqual([`The field /${field} must be a string.`]);
  });

  it("has a name of at most 100 characters, counted in NFC, and no such bound on the others", () => {
    expect(problemsOf(changed({ name: "å".repeat(100) }))).toEqual([]);
    expect(problemsOf(changed({ name: "å".repeat(101) }))).toEqual(["The field /name must be at most 100 characters long."]);
    // U+0958 is two characters in NFC.
    expect(problemsOf(changed({ name: "\u0958".repeat(51) }))).toEqual(["The field /name must be at most 100 characters long."]);
    expect(problemsOf(changed({ versionLabel: "a".repeat(300), publisher: "a".repeat(300), sourceAddress: "a".repeat(300), terms: "a".repeat(9000) }))).toEqual([]);
    // The longest that a name of 100 characters can be before it is put in NFC: each of these is four characters.
    const written = "\u1FA7".repeat(100).normalize("NFD");
    expect(written).toHaveLength(400);
    expect(templateOf(changed({ name: written })).source.name).toBe("\u1FA7".repeat(100));
  });

  it("has a name that is far too long refused before it is put in NFC, which takes time that grows with the square of its length", () => {
    const from = performance.now();
    expect(problemsOf(changed({ name: `a${"\u0327\u0301".repeat(40_000)}` }))).toEqual(["The field /name must be at most 100 characters long."]);
    // Put in NFC, it would take more than ten seconds on an idle computer.
    expect(performance.now() - from).toBeLessThan(4_000);
  }, 60_000);

  it("has terms that may break the line, and hold no other control character", () => {
    const control = "The field /terms holds a control character other than a line break.";
    for (const text of [`Rad ett.\n${ESCAPE}[2J`, "Rad ett.\tRad två.", "Rad ett.\u2028Rad två.", "Rad ett.\u202E", "Rad ett.\u0085"]) {
      expect(problemsOf(changed({ terms: text })), JSON.stringify(text)).toEqual([control]);
    }
    expect(problemsOf(changed({ terms: "Villkor " }))).toEqual(["The field /terms starts or ends with a space."]);
    expect(problemsOf(changed({ terms: "\n\r\n" }))).toEqual(["The field /terms holds only white space."]);
    expect(problemsOf(changed({ terms: "" }))).toEqual(["The field /terms must be at least 1 character long."]);
    expect(problemsOf(changed({ terms: `Villkor${LONE}` }))).toEqual(["The field /terms holds a lone surrogate, which is not a character."]);
    expect(problemsOf(changed({ terms: "Villkor\u0000" }))).toEqual(["The field /terms holds the character U+0000, which no text may hold."]);
  });

  it("has a day that is one, and one of the two numberings", () => {
    const day = "The field /fetchedOn is not a day written as YYYY-MM-DD.";
    for (const fetchedOn of ["2026-02-29", "2026-1-2", "2026-13-01", "20260102", "2026-01-02T00:00:00Z", "0000-01-01", " 2026-01-02", ""]) {
      expect(problemsOf(changed({ fetchedOn })), fetchedOn).toEqual([day]);
    }
    expect(problemsOf(changed({ fetchedOn: "2028-02-29" }))).toEqual([]);
    expect(problemsOf(changed({ fetchedOn: 20260102 }))).toEqual(["The field /fetchedOn must be a string."]);
    expect(problemsOf(changed({ numbering: "BAS" }))).toEqual(['The field /numbering must be one of: "bas", "other".']);
    expect(problemsOf(changed({ numbering: "other" }))).toEqual([]);
  });
});

describe("the accounts of a chart template", () => {
  it("are one at least", () => {
    expect(problemsOf(changed({ accounts: [] }))).toEqual(["The field /accounts must hold at least 1 item."]);
    expect(problemsOf(changed({ accounts: undefined }))).toEqual(["The field /accounts is missing."]);
    expect(problemsOf(changed({ accounts: [null] }))).toEqual(["The field /accounts/0 must be an object."]);
  });

  it("have a name of the characters that an account's text may hold", () => {
    const place = "The field /accounts/0/description (account 1930)";
    for (const [description, problem] of [
      ["Kassa \u{1F600}", "holds characters that are not allowed (U+1F600). reference-data/README.md lists the ones that are."],
      ["Kassa\tliten", "holds characters that are not allowed (U+0009). reference-data/README.md lists the ones that are."],
      [`Kassa${ESCAPE}[2J`, "holds characters that are not allowed (U+001B and U+005B). reference-data/README.md lists the ones that are."],
      ["Kassa <liten>", "holds both < and >, which is not allowed."],
      ["\u00A0", "holds only white space."],
      ["\n", "holds only white space."],
      ["", "must be at least 1 character long."],
      ["a".repeat(201), "must be at most 200 characters long."],
      [`Kassa${LONE}`, "holds a lone surrogate, which is not a character."],
      ["Kassa\u0000", "holds the character U+0000, which no text may hold."],
      [1930, "must be a string."],
      [undefined, "is missing."],
    ] as const) {
      expect(problemsOf(withAccount({ description })), JSON.stringify(description)).toEqual([`${place} ${problem}`]);
    }
    // As the issue has it: a name may break the line, and may start or end with a space.
    expect(templateOf(withAccount({ description: " Kassa\nliten " })).accounts[0]?.description).toBe(" Kassa\nliten ");
  });

  it("may have thousands of keys that the format does not have, and each is named without the account being read anew for it", () => {
    const keys = Object.fromEntries(Array.from({ length: 4_000 }, (_, index) => [`k${String(index)}`, 1]));
    const from = performance.now();
    const problems = problemsOf(withAccount(keys));
    // Read anew for each key, the account would take more than ten seconds, and one that fills a file of 5 MB would take days.
    expect(performance.now() - from).toBeLessThan(4_000);
    expect(problems).toHaveLength(4_000);
    expect(problems.at(-1)).toBe("The field /accounts/0/? (account 1930), key 4003 of its object, is not part of the template format.");
  }, 60_000);

  it("have a number from 1 to 9999 and codes within their bounds", () => {
    for (const [number, problem] of [
      [0, "must be at least 1."],
      [10_000, "must be at most 9999."],
      [-1, "must be at least 1."],
      [19.3, "must be an integer."],
      ["1930", "must be a number."],
      [undefined, "is missing."],
    ] as const) {
      expect(problemsOf(withAccount({ number })), String(number)).toEqual([`The field /accounts/0/number ${problem}`]);
    }
    expect(templateOf(withAccount({ number: 1 })).accounts[0]?.number).toBe(1);
    expect(templateOf(withAccount({ number: 9999 })).accounts[0]?.number).toBe(9999);
    for (const [sru, problem] of [
      [0, "must be at least 1."],
      [2_147_483_648, "must be at most 2147483647."],
      [1.5, "must be an integer."],
      [null, "must be a number."],
    ] as const) {
      expect(problemsOf(withAccount({ sru })), String(sru)).toEqual([`The field /accounts/0/sru (account 1930) ${problem}`]);
    }
    expect(problemsOf(withAccount({ active: 1 }))).toEqual(["The field /accounts/0/active (account 1930) must be a boolean."]);
    expect(problemsOf(withAccount({ active: undefined }))).toEqual(["The field /accounts/0/active (account 1930) is missing."]);
    expect(problemsOf(withAccount({ notForK2: "yes" }))).toEqual(["The field /accounts/0/notForK2 (account 1930) must be a boolean."]);
  });

  it("have a VAT code of the install's list, as it is written there", () => {
    for (const vatCode of ["MP9", "mp1", "", " MP1", "O\u0308TEU", null]) {
      const [problem, ...more] = problemsOf(withAccount({ vatCode }));
      expect(more).toEqual([]);
      expect(problem, String(vatCode)).toMatch(/^The field \/accounts\/0\/vatCode \(account 1930\) must be one of: "MP1", .*"ÖTEU"/u);
    }
  });

  it("are at most as many as there are numbers, and more are not looked at one by one", () => {
    const text = JSON.stringify(changed({ accounts: 0 }));
    const withAccounts = (accounts: string): readonly string[] => problemsOf(text.replace('"accounts":0', `"accounts":[${accounts}]`));
    const each = Array.from({ length: 9999 }, (_, index) => JSON.stringify({ number: index + 1, description: "Kassa", active: true }));
    expect(withAccounts(each.join(","))).toEqual([]);
    const words = ["The field /accounts holds more than 9999 accounts, and there are no more numbers."];
    expect(withAccounts([...each, each[0]].join(","))).toEqual(words);
    const from = performance.now();
    expect(withAccounts(`${"{},".repeat(1_600_000)}{}`)).toEqual(words);
    expect(performance.now() - from).toBeLessThan(10_000);
  }, 30_000);

  it("have each number once, and the refusal names every place of it", () => {
    const account = (number: number, description: string): Record<string, unknown> => ({ number, description, active: true });
    expect(problemsOf(changed({ accounts: [account(1930, "Bank"), account(1940, "Bank"), account(1930, "Bank"), account(1940, "Kassa"), account(1930, "Bank")] }))).toEqual([
      "Account 1930 stands more than once: /accounts/0, /accounts/2 and /accounts/4.",
      "Account 1940 stands more than once: /accounts/1 and /accounts/3.",
    ]);
    // The first ten places, and the count of the rest.
    const first = Array.from({ length: 10 }, (_, index) => `/accounts/${String(index)}`).join(", ");
    expect(problemsOf(changed({ accounts: Array.from({ length: 9999 }, () => account(1930, "Bank")) }))).toEqual([`Account 1930 stands more than once: ${first} and 9989 more.`]);
  });
});

describe("the sets of SRU codes of a chart template", () => {
  it("are of the four forms, and name accounts of the file by their numbers", () => {
    expect(problemsOf(changed({ sruSets: { INK2: { "1930": 7281, "1931": 7281 } } }))).toEqual(["The field /sruSets/INK2/1931 names no account of the file."]);
    expect(problemsOf(changed({ sruSets: { INK2: {}, INK5: { "1930": 7281 } } }))).toEqual(["The field /sruSets/?, key 2 of its object, is not part of the template format."]);
    for (const number of ["01930", "1930.0", "1e3", "+1930", "0", "10000", "constructor"]) {
      const [problem, ...more] = problemsOf(changed({ sruSets: { INK2: { [number]: 7281 } } }));
      expect(more).toEqual([]);
      // One that holds a letter could be a text of the file, and is not shown.
      expect(problem, number).toBe(`The field /sruSets/INK2/${/[a-z]/.test(number) ? "?" : number} is not the number of an account.`);
    }
    expect(problemsOf(changed({ sruSets: { INK2: { "1930": 0 } } }))).toEqual(["The field /sruSets/INK2/1930 must be at least 1."]);
    expect(problemsOf(changed({ sruSets: { INK2: [7281] } }))).toEqual(["The field /sruSets/INK2 must be an object."]);
  });
});

describe("a key of a chart template", () => {
  it("is refused when the format does not have it, by its place among the keys of its object", () => {
    expect(problemsOf(changed({ license: "MIT" }))).toEqual(["The field /?, key 10 of its object, is not part of the template format."]);
    expect(problemsOf(withAccount({ defaultSide: "debit", side: "debit" }))).toEqual([
      "The field /accounts/0/? (account 1930), key 4 of its object, is not part of the template format.",
      "The field /accounts/0/? (account 1930), key 5 of its object, is not part of the template format.",
    ]);
    expect(problemsOf(JSON.stringify(changed({})).replace('"name"', '"__proto__":{"name":"x"},"name"'))).toEqual(["The field /?, key 2 of its object, is not part of the template format."]);
    // A key of the format in another object than its own is shown, and needs no place.
    expect(problemsOf(changed({ number: 1930 }))).toEqual(["The field /number is not part of the template format."]);
    // JSON.parse puts a key that is a number first, whatever its place in the file. So no place is given then.
    expect(problemsOf(changed({ license: "MIT", "1930": 1 }))).toEqual(["The field /1930 is not part of the template format.", "The field /? is not part of the template format."]);
  });

  it("shows as a question mark when it is no key of the format and no number, so no text of the file is printed", () => {
    for (const key of ["Bankkontot Eken", "Verktyg", "Verktyg-1", `x${ESCAPE}[2J`, "", "a".repeat(41), "å"]) {
      expect(problemsOf(changed({ [key]: 1 })), key).toEqual(["The field /?, key 10 of its object, is not part of the template format."]);
      expect(problemsOf(changed({ accounts: [{ [key]: 1111 }] })).at(-1), key).toBe("The field /accounts/0/?, key 1 of its object, is not part of the template format.");
      expect(problemsOf(changed({ sruSets: { INK2: { [key]: 7281 } } })), key).toEqual(["The field /sruSets/INK2/? is not the number of an account."]);
    }
    expect(problemsOf(changed({ ["1".repeat(41)]: 1 }))).toEqual(["The field /? is not part of the template format."]);
    expect(problemsOf(changed({ sruSets: { INK2: { "1930.5": 7281, "19,30": 7281, "+1930": 7281 } } }))).toEqual([
      "The field /sruSets/INK2/1930.5 is not the number of an account.",
      "The field /sruSets/INK2/19,30 is not the number of an account.",
      "The field /sruSets/INK2/+1930 is not the number of an account.",
    ]);
  });

  it("is refused when it stands twice in one object, since only one of its values would count", () => {
    const text = JSON.stringify(changed({ sruSets: { NE: { "1930": 5102 } } }));
    expect(problemsOf(text.replace('"numbering"', '"numbering":"other","numbering"'))).toEqual(["The field /numbering stands more than once."]);
    expect(problemsOf(text.replace('"1930":5102', '"1930":5102,"1930":5103'))).toEqual(["The field /sruSets/NE/1930 stands more than once."]);
    // The same key, written with an escape the second time.
    expect(problemsOf(text.replace('"description"', '"description":"Kassa","d\\u0065scription"'))).toEqual(["The field /accounts/0/description stands more than once."]);
    // In another account than the first, by that one's place.
    const accounts = '[{"number":1930,"description":"Bank","active":true},{"number":1940,"active":true,"description":"Kassa","active":true}]';
    expect(problemsOf(text.replace(/"accounts":\[.*?\]/, `"accounts":${accounts}`))).toEqual(["The field /accounts/1/active stands more than once."]);
    expect(problemsOf(text.replace('"numbering"', '"Verktyg":1,"Verktyg":2,"numbering"'))).toEqual(["The field /? stands more than once."]);
  });

  it("is not looked for deeper than the format goes, where the file is refused all the same", () => {
    const text = JSON.stringify(changed({ accounts: 0 }));
    const deep = `${'{"a":'.repeat(50_000)}{${'"b":1,'.repeat(200_000)}"b":1}${"}".repeat(50_000)}`;
    const from = performance.now();
    expect(problemsOf(text.replace('"accounts":0', `"accounts":${deep}`))).toEqual(["The field /accounts must be an array."]);
    expect(performance.now() - from).toBeLessThan(10_000);
    expect(problemsOf(text.replace('"accounts":0', '"accounts":[{"number":{"a":1,"a":2},"description":"Kassa","active":true}]'))).toEqual(["The field /accounts/0/number must be a number."]);
  }, 30_000);

  it("is told from a text, also one that looks like a key", () => {
    const publisher = 'A "publisher": {"a":1,"a":2} \\" [,]';
    expect(templateOf(changed({ publisher })).source.publisher).toBe(publisher);
    const two: ChartFile["accounts"] = [
      { number: 1930, description: "Bank: ett", active: true },
      { number: 1940, description: "Bank, två", active: true },
    ];
    expect(templateOf(changed({ accounts: two })).accounts).toHaveLength(2);
  });

  it("is found after a text that holds one straight quote, which JSON writes with a backslash", () => {
    const text = JSON.stringify(changed({ publisher: 'Ett "mått', accounts: [{ number: 1930, description: 'Skylt 7"', active: true }] }));
    expect(templateOf(text).source.publisher).toBe('Ett "mått');
    expect(problemsOf(text.replace('"numbering"', '"numbering":"other","numbering"'))).toEqual(["The field /numbering stands more than once."]);
    expect(problemsOf(text.replace('"active":true', '"active":false,"active":true'))).toEqual(["The field /accounts/0/active stands more than once."]);
    // A backslash at the end of a text, which JSON writes as two, escapes no quote.
    const slash = JSON.stringify(changed({ publisher: "Ett \\" }));
    expect(problemsOf(slash.replace('"numbering"', '"numbering":"other","numbering"'))).toEqual(["The field /numbering stands more than once."]);
  });
});
