// SPDX-License-Identifier: AGPL-3.0-only

// The name of a company that a refusal gives the id of alone (issue #148,
// Data och integritet: R5): it is read from listCompanies, page by page. The
// companies are made up.

import type { Operations } from "@nortfox/client";
import { describe, expect, it, vi } from "vitest";
import { companiesPage, fakeClient, madeUpCompanies, refusal } from "../../../test/fake-client.ts";
import { readCompanyName } from "./company-names.ts";

const COMPANIES = madeUpCompanies(6);
const [FIRST, , THIRD, , FIFTH] = COMPANIES;
const UNKNOWN = "0c0ffee0-0000-4000-8000-00000000ffff";

/** A made-up list of two companies a page. */
function pages() {
  const listCompanies = vi.fn<Operations["listCompanies"]>(({ cursor = "0" } = {}) => {
    const from = Number(cursor);
    const next = from + 2;
    return Promise.resolve(companiesPage(COMPANIES.slice(from, next), COMPANIES.length, next < COMPANIES.length ? String(next) : undefined));
  });
  return { listCompanies, client: fakeClient({ listCompanies }), asked: () => listCompanies.mock.calls.map(([input]) => input) };
}

describe("a company's name by its id", () => {
  it.each([
    ["on the first page", FIRST, [{ limit: 500 }]],
    ["on the second", THIRD, [{ limit: 500 }, { limit: 500, cursor: "2" }]],
    ["on the last", FIFTH, [{ limit: 500 }, { limit: 500, cursor: "2" }, { limit: 500, cursor: "4" }]],
  ] as const)("reads pages of 500 until one has it: %s", async (_where, company, calls) => {
    const { client, asked } = pages();
    await expect(readCompanyName(client, company?.id, new AbortController().signal)).resolves.toBe(company?.name);
    expect(asked()).toEqual(calls);
  });

  it("gives none when the list ends without it", async () => {
    const { client, asked } = pages();
    await expect(readCompanyName(client, UNKNOWN, new AbortController().signal)).resolves.toBeUndefined();
    expect(asked()).toHaveLength(3);
  });

  it("reads one page and gives none when no company is asked for", async () => {
    const { client, asked } = pages();
    await expect(readCompanyName(client, undefined, new AbortController().signal)).resolves.toBeUndefined();
    expect(asked()).toEqual([{ limit: 500 }]);
  });

  it("gives none when a page cannot be read, as when the server refuses a cursor that it made before it started again", async () => {
    const { client, listCompanies } = pages();
    listCompanies.mockResolvedValueOnce(companiesPage([], 6, "2")).mockRejectedValueOnce(refusal(400, "invalid-request", "Made-up detail."));
    await expect(readCompanyName(client, THIRD?.id, new AbortController().signal)).resolves.toBeUndefined();
    expect(listCompanies).toHaveBeenCalledTimes(2);
  });

  it("reads no more once nobody waits for it, and gives up the call that runs", async () => {
    const { client, listCompanies } = pages();
    const wait = new AbortController();
    let given: AbortSignal | undefined;
    listCompanies.mockImplementation(
      (_input, { signal } = {}) =>
        new Promise((_resolve, reject) => {
          given = signal;
          signal?.addEventListener("abort", () => {
            reject(new DOMException("The call gave up.", "AbortError"));
          });
        }),
    );
    const name = readCompanyName(client, THIRD?.id, wait.signal);
    await expect.poll(() => listCompanies.mock.calls.length).toBe(1);
    wait.abort();
    await expect(name).resolves.toBeUndefined();
    expect(given?.aborted).toBe(true);
    // Nor when it is over before it starts, or between two pages.
    await expect(readCompanyName(client, THIRD?.id, wait.signal)).resolves.toBeUndefined();
    const between = new AbortController();
    listCompanies.mockImplementation(() => {
      between.abort();
      return Promise.resolve(companiesPage([], 6, "2"));
    });
    await expect(readCompanyName(client, THIRD?.id, between.signal)).resolves.toBeUndefined();
    expect(listCompanies).toHaveBeenCalledTimes(2);
  });
});
