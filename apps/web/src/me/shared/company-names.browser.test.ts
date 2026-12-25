// SPDX-License-Identifier: AGPL-3.0-only

// The names of the companies that an event names by its id alone (plan
// G15): listCompanies, page by page, until each name is found or the list
// ends. The companies are made up.

import { describe, expect, it, vi } from "vitest";
import { companiesPage, madeUpCompanies } from "../../../test/fake-client.ts";
import { readCompanyNames } from "./company-names.ts";

const COMPANIES = madeUpCompanies(6);
const idOf = (index: number) => COMPANIES[index]?.id ?? "";
const nameOf = (index: number) => COMPANIES[index]?.name ?? "";

/** A list of three pages, two companies in each. */
const pages = () =>
  vi.fn((cursor: string | undefined) => {
    const from = cursor === undefined ? 0 : Number(cursor);
    return Promise.resolve(companiesPage(COMPANIES.slice(from, from + 2), COMPANIES.length, from + 2 < COMPANIES.length ? String(from + 2) : undefined));
  });

describe("readCompanyNames", () => {
  it("reads pages until it has the ids or the list ends", async () => {
    const found = pages();
    expect([...(await readCompanyNames([idOf(1), idOf(2)], found))]).toEqual([[idOf(1), nameOf(1)], [idOf(2), nameOf(2)]]);
    expect(found.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, "2"]);
    const missing = pages();
    expect([...(await readCompanyNames([idOf(4), "no-company-of-the-person"], missing))]).toEqual([[idOf(4), nameOf(4)]]);
    expect(missing.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, "2", "4"]);
  });

  it("counts an id that is asked for twice once", async () => {
    const read = pages();
    expect([...(await readCompanyNames([idOf(0), idOf(0)], read)).keys()]).toEqual([idOf(0)]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads nothing when no name is needed", async () => {
    const read = pages();
    expect((await readCompanyNames([], read)).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });
});
