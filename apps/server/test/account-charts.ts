// SPDX-License-Identifier: AGPL-3.0-only

// Chart templates for the database tests: the made-up one of reference-data/,
// and small ones that a test makes. loadChart puts a template in the tables
// as the owner, in one transaction, as the install's own command does. The
// names, the publisher and the SRU codes are made up.

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { inTransaction } from "./database.ts";

/** The return forms that a template may have a set of SRU codes for. */
export const TAX_FORMS = ["INK2", "INK3", "INK4", "NE"] as const;
export type TaxForm = (typeof TAX_FORMS)[number];

/** An account of a template file. */
export interface ChartAccount {
  readonly number: number;
  readonly description: string;
  readonly active: boolean;
  readonly sru?: number;
  readonly vatCode?: string;
  readonly notForK2?: boolean;
}

/** A template file (reference-data/README.md, the template format). */
export interface ChartFile {
  readonly format: string;
  readonly name: string;
  readonly versionLabel: string;
  readonly publisher: string;
  readonly sourceAddress: string;
  readonly fetchedOn: string;
  readonly terms: string;
  readonly numbering: string;
  readonly accounts: readonly ChartAccount[];
  readonly sruSets?: Readonly<Partial<Record<TaxForm, Readonly<Record<string, number>>>>>;
}

/** The made-up template of reference-data/, the only one in the repository. */
export function madeUpChart(): ChartFile {
  return JSON.parse(readFileSync(new URL("../../../reference-data/account-charts/made-up.json", import.meta.url), "utf8")) as ChartFile;
}

/** A small template with a name of its own, BAS numbering and one account, unless the test says otherwise. */
export function someChart(values: Partial<ChartFile> = {}): ChartFile {
  return {
    format: "nortfox-account-chart/1",
    name: `Påhittad kontoplan ${randomUUID()}`,
    versionLabel: "1.0",
    publisher: "Påhittade kontoplaner",
    sourceAddress: "https://example.com/pahittad-kontoplan.json",
    fetchedOn: "2026-01-02",
    terms: "Påhittad för NortFox tester.",
    numbering: "bas",
    accounts: [{ number: 1930, description: "Bankkontot Eken", active: true }],
    ...values,
  };
}

/** A template's columns that the loader gives, in the order of insertChart's values. */
const CHART_COLUMNS = "name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering";

/** Adds a template with no account yet, in the open transaction of `owner`, and gives its id. */
export async function insertChart(owner: Client, chart: ChartFile, loadChoices = ""): Promise<string> {
  const found = await owner.query<{ id: string }>(`INSERT INTO access.account_charts (${CHART_COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [
    chart.name,
    chart.versionLabel,
    chart.publisher,
    chart.sourceAddress,
    chart.fetchedOn,
    createHash("sha256").update(JSON.stringify(chart)).digest(),
    chart.terms,
    loadChoices,
    chart.numbering,
  ]);
  const [row] = found.rows;
  if (row === undefined) {
    throw new Error("The template was not added.");
  }
  return row.id;
}

/** Adds accounts to a template, in the open transaction of `owner`. */
export async function insertChartAccounts(owner: Client, chart: string, accounts: readonly ChartAccount[]): Promise<void> {
  await owner.query(
    `INSERT INTO access.account_chart_accounts (chart_id, number, description, vat_code, sru, active, not_for_k2)
     SELECT $1, a.number, a.description, a."vatCode", a.sru, a.active, COALESCE(a."notForK2", false)
     FROM pg_catalog.jsonb_to_recordset($2) AS a (number integer, description text, "vatCode" text, sru integer, active boolean, "notForK2" boolean)`,
    [chart, JSON.stringify(accounts)],
  );
}

/** Adds a form's set of SRU codes to a template, in the open transaction of `owner`. */
export async function insertChartSrus(owner: Client, chart: string, form: string, codes: Readonly<Record<string, number>>): Promise<void> {
  await owner.query(
    `INSERT INTO access.account_chart_srus (chart_id, form, number, sru)
     SELECT $1, $2, s.key::integer, s.value::integer FROM pg_catalog.jsonb_each_text($3) AS s`,
    [chart, form, JSON.stringify(codes)],
  );
}

/** Loads a template as `owner`, whole and in one transaction, and gives its id. */
export async function loadChart(owner: Client, chart: ChartFile, loadChoices = ""): Promise<string> {
  return inTransaction(owner, {}, async () => {
    const id = await insertChart(owner, chart, loadChoices);
    await insertChartAccounts(owner, id, chart.accounts);
    for (const [form, codes] of Object.entries(chart.sruSets ?? {})) {
      await insertChartSrus(owner, id, form, codes);
    }
    return id;
  });
}
