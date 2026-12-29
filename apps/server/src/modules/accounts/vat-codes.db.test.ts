// SPDX-License-Identifier: AGPL-3.0-only

// The VAT codes and the VAT code map: the database's tables, which migration
// 0027 fills, against the files in reference-data/, which a person reads, and
// both against slice 3a's issue. The two lists below are typed from the
// issue, not from the files.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECK_VIOLATION, INSUFFICIENT_PRIVILEGE, UNIQUE_VIOLATION, expectError, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";

/** The 39 codes in the order of the list, each group with its box in the VAT return. */
const CODES: readonly (readonly [box: number | null, codes: string])[] = [
  [5, "MP1 MP2 MP3"],
  [6, "UT"],
  [7, "BVMB"],
  [8, "HFS"],
  [10, "U1"],
  [11, "U2"],
  [12, "U3"],
  [20, "IVEU"],
  [21, "ITEU"],
  [22, "ITGLOB"],
  [23, "IV"],
  [24, "IT"],
  [30, "UEU1 UTFU1 UOS1"],
  [31, "UEU2 UTFU2 UOS2"],
  [32, "UEU3 UTFU3 UOS3"],
  [35, "VTEU"],
  [36, "E"],
  [37, "3VEU"],
  [38, "3FEU"],
  [39, "FTEU"],
  [40, "ÖTEU"],
  [41, "OTTU"],
  [42, "MF"],
  [48, "I"],
  [49, "R1 R2"],
  [50, "BI"],
  [60, "UI25"],
  [61, "UI12"],
  [62, "UI6"],
  [null, "A"],
];

/** The 133 accounts of the map, by their code: a number, or a range with both its ends. */
const DEFAULTS: Readonly<Record<string, string>> = {
  MP1: "2426 3001 3106 3401 3510 3511 3518 3520 3530 3540 3550 3560-3563 3570 3590 3600 3610 3611 3613 3619 3620 3630 3680 3690 3732",
  MP2: "3002 3402",
  MP3: "3003 3403",
  BVMB: "3211",
  HFS: "3910-3914",
  U1: "2610-2613 2616",
  U2: "2620-2623 2626",
  U3: "2630-2633 2636",
  UOS1: "2614",
  UTFU2: "2624",
  UTFU3: "2634",
  UI25: "2615",
  UI12: "2625",
  UI6: "2635",
  IVEU: "4070 4075-4077 4510 4515-4517",
  ITEU: "4535-4537",
  ITGLOB: "4531-4533",
  IV: "4060 4065-4067 4410 4415-4417",
  IT: "4420 4425-4427",
  BI: "4080 4085-4087 4540 4545-4547",
  VTEU: "3108 3521",
  E: "3105 3522 3542",
  FTEU: "3308 3541",
  ÖTEU: "3305",
  OTTU: "3231 3612",
  MF: "3004 3404 3920-3922 3925 3940 3950 3980 3981 3985 3987-3996",
  I: "2640-2642 2645-2647 2649",
  R1: "1650",
  R2: "2650",
  A: "3740",
};

interface VatCode {
  readonly code: string;
  readonly box: number | null;
}

interface VatCodeDefault {
  readonly number: number;
  readonly vatCode: string;
}

const codes: readonly VatCode[] = CODES.flatMap(([box, group]) => group.split(" ").map((code) => ({ code, box })));

const defaults: readonly VatCodeDefault[] = Object.entries(DEFAULTS)
  .flatMap(([vatCode, numbers]) =>
    numbers.split(" ").flatMap((entry) => {
      const [first = 0, last = first] = entry.split("-").map(Number);
      return Array.from({ length: last - first + 1 }, (_value, index) => ({ number: first + index, vatCode }));
    }),
  )
  .sort((one, other) => one.number - other.number);

/** The JSON of a file in reference-data/. */
function referenceData(path: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../../../../reference-data/${path}`, import.meta.url), "utf8"));
}

describe("the VAT codes", () => {
  let db: TestDatabase;
  let app: Client;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
  });

  afterAll(async () => {
    await db.close();
  });

  it("are the 39 of the issue, each with its box and A with none, and the file of the year holds the same in the same order", async () => {
    expect(codes).toHaveLength(39);
    const found = await app.query<VatCode & { position: number }>("SELECT code, box, position FROM access.vat_codes ORDER BY position");
    expect(found.rows).toEqual(codes.map((code, index) => ({ ...code, position: index + 1 })));
    // The established system's screen was counted to 40 codes (the issue, check point 2), and the file says so.
    expect(referenceData("vat-codes/2026.json")).toEqual({ format: "nortfox-vat-codes/1", year: 2026, source: expect.stringMatching(/39 codes.*one may be missing/) as unknown, codes });
  });

  it("have a default for the 133 account numbers of the issue and for no other, and the file of the year holds the same", async () => {
    expect(defaults).toHaveLength(133);
    expect(new Set(defaults.map(({ number }) => number)).size).toBe(133);
    const found = await app.query<VatCodeDefault>('SELECT number, vat_code AS "vatCode" FROM access.vat_code_defaults ORDER BY number');
    expect(found.rows).toEqual(defaults);
    expect(referenceData("vat-code-map/2026.json")).toEqual({
      format: "nortfox-vat-code-map/1",
      year: 2026,
      numbering: "bas",
      source: expect.any(String) as unknown,
      accounts: defaults,
    });
    // The pairs' digest, so that a pair changed in every place at once is seen too.
    expect(
      createHash("sha256")
        .update(found.rows.map(({ number, vatCode }) => `${String(number)} ${vatCode}\n`).join(""))
        .digest("hex"),
    ).toBe("20b7e0e3d88817020810d95c0a846627998db93ec571005df692e576625f4b62");
  });

  it("are the app's to read, with or without a company, and never to write", async () => {
    const read = "SELECT pg_catalog.count(*)::integer AS codes, (SELECT pg_catalog.count(*)::integer FROM access.vat_code_defaults) AS defaults FROM access.vat_codes";
    expect((await app.query(read)).rows).toEqual([{ codes: 39, defaults: 133 }]);
    expect((await inTransaction(app, { company: "00000000-0000-4000-8000-000000000001" }, () => app.query(read))).rows).toEqual([{ codes: 39, defaults: 133 }]);
    for (const write of [
      "UPDATE access.vat_code_defaults SET vat_code = 'MP2' WHERE number = 3001",
      "INSERT INTO access.vat_code_defaults (number, vat_code) VALUES (1930, 'A')",
      "DELETE FROM access.vat_code_defaults",
      "TRUNCATE access.vat_code_defaults",
      "TRUNCATE access.vat_codes CASCADE",
    ]) {
      await expectError(app.query(write), INSUFFICIENT_PRIVILEGE);
    }
  });

  it("keep their form for the owner too: a box of the return, a place of its own, and defaults that name a code of the list for a number an account can have", async () => {
    const owner = await db.connect("owner");
    await expectError(owner.query("INSERT INTO access.vat_codes (code, box, position) VALUES ('MP4', 4, 40)"), CHECK_VIOLATION, /vat_codes_box_range/);
    await expectError(owner.query("INSERT INTO access.vat_codes (code, box, position) VALUES ('MP4', 5, 39)"), UNIQUE_VIOLATION, /vat_codes_position_unique/);
    await expectError(owner.query("INSERT INTO access.vat_code_defaults (number, vat_code) VALUES (1930, 'MP4')"), "23503", /vat_code_defaults_vat_code/);
    await expectError(owner.query("INSERT INTO access.vat_code_defaults (number, vat_code) VALUES (10000, 'A')"), CHECK_VIOLATION, /vat_code_defaults_number_range/);
  });
});
