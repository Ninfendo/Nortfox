// SPDX-License-Identifier: AGPL-3.0-only

import type { QueryResult, QueryResultRow } from "pg";
import { describe, expect, it } from "vitest";
import { personLanguage } from "./language.ts";

/** A transaction that answers every query with `rows`, and keeps what it was asked. */
function answering(rows: readonly object[]) {
  const asked: { text: string; values: unknown }[] = [];
  return {
    asked,
    query: <Row extends QueryResultRow>(text: string, values?: unknown) => {
      asked.push({ text, values });
      return Promise.resolve({ rows } as unknown as QueryResult<Row>);
    },
  };
}

describe("personLanguage", () => {
  it.each(["sv", "en"])("gives the person's language %s, read by the identity's id", async (language) => {
    const tx = answering([{ language }]);
    await expect(personLanguage(tx, "person-1")).resolves.toBe(language);
    expect(tx.asked).toEqual([{ text: "SELECT language FROM access.identities WHERE id = $1", values: ["person-1"] }]);
  });

  it.each([[[]], [[{ language: "de" }]]])("throws when the lookup cannot read a language of the person: %j", async (rows) => {
    await expect(personLanguage(answering(rows), "person-1")).rejects.toThrow("The lookup acts as a person whose language it cannot read.");
  });
});
