// SPDX-License-Identifier: AGPL-3.0-only

// The command that loads a chart template (deploy/README.md, The chart
// templates; issue #294, "Chart templates", item 2). NortFox comes with no
// chart of accounts: an install loads one from a file, in the template format
// (account-chart-format.ts) or as the publisher's spreadsheet
// (account-chart-spreadsheet.ts). Run as nortfox_owner, the role that the
// migrate step connects as (load-account-chart-main.ts), it
//
// 0. stops at once, before it reads anything else, when it is connected as
//    another role: no other role may write a template (migration 0027);
// 1. reads the file, and refuses it with everything that is wrong;
// 2. shows what the template would be: where it comes from, how many accounts
//    it has, and the number of every row that was changed or left out;
// 3. looks for a loaded template with the same name. A loaded template can
//    never be changed, so the same result changes nothing, and any other is
//    refused, with what differs;
// 4. stores the template, whole and in one transaction, only when it is told
//    to (--store). It says that it did after the commit, never before.
//
// What it prints is copied into logs. So it names accounts and rows by their
// numbers and never prints an account's name. The provenance stands in
// quotes as JSON writes a text, so its line breaks never start a line.

import { createHash } from "node:crypto";
import { argumentOf, type ChartOrder } from "./account-chart-arguments.ts";
import { ChartSource, TAX_FORMS, faultsOf, openChartTemplate, readChartTemplate, type AccountChart, type ChartAccount, type TaxForm } from "./account-chart-format.ts";
import { readChartRows, type SpreadsheetChart } from "./account-chart-spreadsheet.ts";
import { errorReport } from "./api/report.ts";
import { ChartFileRefusal, MOST_PROBLEMS } from "./chart-file.ts";
import { commit, rollBack, type Database, type Queryable } from "./db/database.ts";
import { readRefusal } from "./db/refusals.ts";
import { isSpreadsheet, readSpreadsheet } from "./spreadsheet.ts";
import { counted, inWords } from "./words.ts";

/** The role that the command runs as: the owner, as the migrate step does. */
const OWNER = "nortfox_owner";

/** An SRU code that a template gives an account in a company with this form. */
interface FormSru {
  readonly form: TaxForm;
  readonly number: number;
  readonly sru: number;
}

/** A template as the tables hold it. */
interface Template {
  readonly source: ChartSource;
  /** The SHA-256 of its file, in hexadecimal. */
  readonly sha256: string;
  /** What the operator chose where the file left a choice, as the arguments that say it. */
  readonly loadChoices: string;
  readonly accounts: readonly ChartAccount[];
  readonly srus: readonly FormSru[];
}

/** What a run did. */
export interface LoadOutcome {
  /** Shown and not stored; stored; loaded before, with the same result; or refused, since another result has the name. */
  readonly result: "shown" | "stored" | "same" | "different";
  readonly template: Template;
  /** How the rows of a spreadsheet were read. */
  readonly sheet: SpreadsheetChart | undefined;
  /** Whether a file says which accounts start active. */
  readonly activeChosen: boolean;
  /** What differs from the loaded template, when the result is "different". */
  readonly differences: readonly string[];
}

/** The template that the order gives, for an install whose VAT codes are `vatCodes`. */
function templateOf(order: ChartOrder, vatCodes: readonly string[]): Pick<LoadOutcome, "template" | "sheet"> {
  const { file, useRows, activeNumbers } = order;
  const { chart, sheet } = isSpreadsheet(file) ? fromSpreadsheet(order) : { chart: fromTemplate(order, vatCodes), sheet: undefined };
  const choices = [
    ...[...useRows].sort(([one], [other]) => one - other).map(([number, row]) => `--use-row ${String(number)}=${String(row)}`),
    ...(activeNumbers === undefined ? [] : [`--active-numbers sha256:${activeNumbers.sha256}`]),
  ];
  return {
    template: {
      source: chart.source,
      sha256: createHash("sha256").update(file).digest("hex"),
      loadChoices: choices.join(" "),
      accounts: activeNumbers === undefined ? chart.accounts : withActive(chart.accounts, activeNumbers.numbers),
      srus: chart.sruSets.flatMap(({ form, codes }) => codes.map((code) => ({ form, ...code }))),
    },
    sheet,
  };
}

/** The chart of a spreadsheet, with the provenance that the arguments give. */
function fromSpreadsheet({ file, source, useRows }: ChartOrder): { readonly chart: AccountChart; readonly sheet: SpreadsheetChart } {
  const checked = ChartSource.safeParse(source, { reportInput: true });
  if (!checked.success) {
    throw new ChartFileRefusal(faultsOf(checked.error, ([field]) => argumentOf(String(field))));
  }
  const sheet = readChartRows(readSpreadsheet(file), useRows);
  return { chart: { source: checked.data, accounts: sheet.accounts, sruSets: [] }, sheet };
}

/** The chart of a file in the template format, which answers itself what these arguments answer for a spreadsheet. */
function fromTemplate({ file, source, useRows }: ChartOrder, vatCodes: readonly string[]): AccountChart {
  // First that the file is a template at all. The arguments of a file of any other kind are not what is wrong with it.
  openChartTemplate(file);
  const answered = [...Object.keys(source).map(argumentOf), ...(useRows.size > 0 ? ["--use-row"] : [])];
  if (answered.length > 0) {
    const [are, them] = answered.length === 1 ? ["is", "it"] : ["are", "them"];
    throw new ChartFileRefusal([
      `${inWords(answered)} ${are} for a spreadsheet. A file in the template format says where it comes from, and has each account once, so leave ${them} out.`,
    ]);
  }
  return readChartTemplate(file, vatCodes);
}

/** The accounts, of which these numbers start active and no other. */
function withActive(accounts: readonly ChartAccount[], active: ReadonlySet<number>): ChartAccount[] {
  const known = new Set(accounts.map(({ number }) => number));
  const unknown = [...active].filter((number) => !known.has(number)).sort((one, other) => one - other);
  if (unknown.length > 0) {
    throw new ChartFileRefusal([`The file of --active-numbers names ${counted(unknown.length, "account", "accounts")} that the chart does not have: ${inWords(unknown)}.`]);
  }
  return accounts.map((account) => ({ ...account, active: active.has(account.number) }));
}

/** Stores the template, in the open transaction, and gives whether it did: not when its name is loaded, also by a run that ended just now. */
async function storeTemplate(tx: Queryable, { source, sha256, loadChoices, accounts, srus }: Template): Promise<boolean> {
  const added = await tx.query<{ id: string }>(
    `INSERT INTO access.account_charts (name, version_label, publisher, source_address, fetched_on, terms, numbering, source_sha256, load_choices)
     VALUES ($1, $2, $3, $4, $5, $6, $7, pg_catalog.decode($8, 'hex'), $9)
     ON CONFLICT ON CONSTRAINT account_charts_name_unique DO NOTHING RETURNING id`,
    [source.name, source.versionLabel, source.publisher, source.sourceAddress, source.fetchedOn, source.terms, source.numbering, sha256, loadChoices],
  );
  const [row] = added.rows;
  if (row === undefined) {
    return false;
  }
  await tx.query(
    `INSERT INTO access.account_chart_accounts (chart_id, number, description, active, sru, vat_code, not_for_k2)
     SELECT $1, a.number, a.description, a.active, a.sru, a."vatCode", a."notForK2"
     FROM pg_catalog.jsonb_to_recordset($2) AS a (number integer, description text, active boolean, sru integer, "vatCode" text, "notForK2" boolean)`,
    [row.id, JSON.stringify(accounts)],
  );
  await tx.query(
    `INSERT INTO access.account_chart_srus (chart_id, form, number, sru)
     SELECT $1, s.form, s.number, s.sru FROM pg_catalog.jsonb_to_recordset($2) AS s (form text, number integer, sru integer)`,
    [row.id, JSON.stringify(srus)],
  );
  return true;
}

/** The loaded template of this name, if there is one. */
async function loadedTemplate(tx: Queryable, name: string): Promise<Template | undefined> {
  const found = await tx.query<{ template: Template }>(
    `SELECT pg_catalog.jsonb_build_object(
       'source', pg_catalog.jsonb_build_object('name', c.name, 'versionLabel', c.version_label, 'publisher', c.publisher, 'sourceAddress', c.source_address,
         'fetchedOn', pg_catalog.to_char(c.fetched_on, 'YYYY-MM-DD'), 'terms', c.terms, 'numbering', c.numbering),
       'sha256', pg_catalog.encode(c.source_sha256, 'hex'),
       'loadChoices', c.load_choices,
       'accounts', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('number', a.number, 'description', a.description, 'active', a.active,
         'sru', a.sru, 'vatCode', a.vat_code, 'notForK2', a.not_for_k2) ORDER BY a.number) FROM access.account_chart_accounts AS a WHERE a.chart_id = c.id), '[]'),
       'srus', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('form', s.form, 'number', s.number, 'sru', s.sru))
         FROM access.account_chart_srus AS s WHERE s.chart_id = c.id), '[]')
     ) AS template
     FROM access.account_charts AS c WHERE c.name = $1`,
    [name],
  );
  return found.rows[0]?.template;
}

/** What the report calls each part of the provenance. */
const LABELS: Readonly<Record<keyof ChartSource, string>> = {
  name: "Name",
  versionLabel: "Version label",
  publisher: "Publisher",
  sourceAddress: "Source address",
  fetchedOn: "Fetched on",
  terms: "Terms",
  numbering: "Numbering",
};

/** What a template says of itself, each with the report's name for it. */
function factsOf({ source, sha256, loadChoices }: Template): (readonly [string, string])[] {
  return [
    ...(Object.keys(LABELS) as (keyof ChartSource)[]).map((part) => [LABELS[part], source[part]] as const),
    ["SHA-256 of the file", sha256],
    ["Choices of the load", loadChoices],
  ];
}

/** What a template says of its accounts, by their numbers: each with how the report starts when two templates differ in it. */
function accountFactsOf({ accounts, srus }: Template): (readonly [string, ReadonlyMap<number, unknown>])[] {
  const each = (of: (account: ChartAccount) => unknown): Map<number, unknown> => new Map(accounts.map((account) => [account.number, of(account)]));
  return [
    ["Accounts with another name", each(({ description }) => description)],
    ["Accounts that start active in one of the two and inactive in the other", each(({ active }) => active)],
    ["Accounts with another SRU code", each(({ sru }) => sru)],
    ["Accounts with another VAT code", each(({ vatCode }) => vatCode)],
    ["Accounts marked as not for K2 in only one of the two", each(({ notForK2 }) => notForK2)],
    ...TAX_FORMS.map((form) => [`Accounts with another SRU code for ${form}`, new Map(srus.filter((sru) => sru.form === form).map(({ number, sru }) => [number, sru]))] as const),
  ];
}

/** What differs between the template that a run gives and the one that is loaded: nothing when they are the same. An account is named by its number alone. */
function differencesOf(given: Template, loaded: Template): string[] {
  const facts = new Map(factsOf(loaded));
  const numbersOf = ({ accounts }: Template): number[] => accounts.map(({ number }) => number).sort((one, other) => one - other);
  const [inGiven, inLoaded] = [new Set(numbersOf(given)), new Set(numbersOf(loaded))];
  const inBoth = [...inGiven].filter((number) => inLoaded.has(number));
  const accountFacts = new Map(accountFactsOf(loaded));
  const accounts: (readonly [string, readonly number[]])[] = [
    ["Accounts that only the loaded template has", [...inLoaded].filter((number) => !inGiven.has(number))],
    ["Accounts that only this run gives", [...inGiven].filter((number) => !inLoaded.has(number))],
    ...accountFactsOf(given).map(([words, values]) => [words, inBoth.filter((number) => values.get(number) !== accountFacts.get(words)?.get(number))] as const),
  ];
  return [
    ...factsOf(given)
      .filter(([label, value]) => facts.get(label) !== value)
      .map(([label, value]) => `${label}: ${JSON.stringify(facts.get(label))} is loaded, and this run gives ${JSON.stringify(value)}.`),
    ...accounts.filter(([, numbers]) => numbers.length > 0).map(([words, numbers]) => `${words}: ${inWords(numbers)}.`),
  ];
}

/** Runs the command on `database`, whose connections log in as the owner. It throws a ChartFileRefusal for what the operator can put right. */
export async function loadAccountChart(database: Database, order: ChartOrder): Promise<LoadOutcome> {
  const vatCodes = await database.read({ channel: "rest" }, async (tx) => {
    const role = (await tx.query<{ role: string }>("SELECT current_user::text AS role")).rows[0]?.role;
    if (role !== OWNER) {
      throw new Error(
        `The command that loads a chart template runs as ${OWNER}, the role that the migrate step connects as, not as ${String(role)}. ` +
          "Give it the migrate step's NORTFOX_DATABASE_URL and NORTFOX_DATABASE_PASSWORD_FILE (deploy/README.md).",
      );
    }
    return commit((await tx.query<{ code: string }>("SELECT code FROM access.vat_codes ORDER BY position")).rows.map(({ code }) => code));
  });
  const { template, sheet } = templateOf(order, vatCodes);
  const outcome = (result: LoadOutcome["result"], differences: readonly string[] = []): LoadOutcome => ({ result, template, sheet, activeChosen: order.activeNumbers !== undefined, differences });
  const run = async (tx: Queryable) => {
    if (order.store && (await storeTemplate(tx, template))) {
      return commit(outcome("stored"));
    }
    const loaded = await loadedTemplate(tx, template.source.name);
    if (loaded === undefined) {
      return rollBack(outcome("shown"));
    }
    const differences = differencesOf(template, loaded);
    return rollBack(outcome(differences.length === 0 ? "same" : "different", differences));
  };
  if (!order.store) {
    return database.read({ channel: "rest" }, run);
  }
  try {
    return await database.write({ channel: "rest" }, run);
  } catch (error) {
    // The command adds a template and its accounts in one transaction. So the rule that nothing is added to a loaded template
    // refuses it only when the clock went back between the two (0027, ledger.in_this_transaction).
    if (readRefusal(error)?.reason === "append_only") {
      throw new ChartFileRefusal(["The database's clock was set back while the template was being stored, so nothing is stored. Run the command again."]);
    }
    throw error;
  }
}

/** What a run ends with, by its result. */
const ENDS: Readonly<Record<LoadOutcome["result"], (name: string) => string>> = {
  shown: () => "Nothing is stored yet. A stored template can never be changed or removed, so look through what stands above first. Then run the command again with --store.",
  stored: () => "The template is stored.",
  same: () => "This template is loaded already, with the same result. Nothing is stored now.",
  different: (name) =>
    `A template named ${JSON.stringify(name)} is loaded already, and this run gives another result. Nothing is stored. ` +
    "A loaded template is never changed, so a new version is loaded under a name of its own. What differs:",
};

/** How the rows of a spreadsheet were read: the number of every row that was changed or left out. */
function sheetReport({ head, accountsInHead, groups, joined, repeated, markedInPart, chosen }: SpreadsheetChart): string[] {
  return [
    ...(head.length === 0 ? [] : [`${counted(head.length, "row above the first account group is", "rows above the first account group are")} left out: ${inWords(head)}.`]),
    ...(accountsInHead.length === 0
      ? []
      : [
          `${counted(accountsInHead.length, "of these rows holds an account number and a name, and is", "of these rows hold an account number and a name, and are")} left out all the same: ${inWords(accountsInHead)}. ` +
            `Check that row ${String(groups[0])} is the first account group of the file.`,
        ]),
    `${counted(groups.length, "row of an account group is", "rows of account groups are")} left out: ${inWords(groups)}.`,
    ...(joined.length === 0
      ? []
      : [`${counted(joined.length, "name has", "names have")} one space in place of a line break: ${inWords(joined.map(({ number, row }) => `account ${String(number)} (row ${String(row)})`))}.`]),
    ...(repeated.length === 0
      ? []
      : [
          `${counted(repeated.length, "account stands more than once with one name, and is one account", "accounts stand more than once with one name, and each is one account")}: ` +
            `${inWords(repeated.map(({ number, rows }) => `${String(number)} (${rows.length === 1 ? "row" : "rows"} ${inWords(rows)})`))}.`,
        ]),
    ...(markedInPart.length === 0
      ? []
      : [
          `${counted(markedInPart.length, "account has the # for K2 in one place and not in another, and is marked", "accounts have the # for K2 in one place and not in another, and are marked")}: ` +
            `${inWords(markedInPart.map(({ number, withMark, without }) => `${String(number)} (with it in ${inWords(withMark)}, without it in ${inWords(without)})`))}.`,
        ]),
    ...chosen.map(
      ({ number, row, leftOut, marked, otherMark }) =>
        `--use-row chose row ${String(row)} for account ${String(number)}. What ${leftOut.length === 1 ? "row" : "the rows"} ${inWords(leftOut)} ${leftOut.length === 1 ? "says" : "say"} of it is left out.` +
        (otherMark.length === 0 ? "" : ` ${otherMarkWords(marked, otherMark)}`),
    ),
  ];
}

/** That cells which are left out say another thing of the mark for K2 than the account has. */
function otherMarkWords(marked: boolean, cells: readonly string[]): string {
  const [name, are, have, lack] = cells.length === 1 ? ["Cell", "is", "has", "does not have"] : ["Cells", "are", "have", "do not have"];
  return `${name} ${inWords(cells)}, which ${are} left out, ${marked ? lack : have} the # for K2, and the account is ${marked ? "marked" : "not marked"}.`;
}

/** What the command prints of a run. */
export function loadReport({ result, template, sheet, activeChosen, differences }: LoadOutcome): string[] {
  const { source, accounts, srus } = template;
  const active = accounts.filter((account) => account.active).length;
  const count = (has: (account: ChartAccount) => boolean): number => accounts.filter(has).length;
  const [marked, withVatCode, withSru] = [count(({ notForK2 }) => notForK2), count(({ vatCode }) => vatCode !== null), count(({ sru }) => sru !== null)];
  const forms = TAX_FORMS.map((form) => ({ form, codes: srus.filter((sru) => sru.form === form).length })).filter(({ codes }) => codes > 0);
  return [
    `A chart template, read from ${sheet === undefined ? "a file in the template format" : "the publisher's spreadsheet"}:`,
    ...factsOf(template).map(([label, value]) => `  ${label}: ${JSON.stringify(value)}`),
    `${counted(accounts.length, "account", "accounts")}: ${counted(active, "starts", "start")} active and ${counted(accounts.length - active, "starts", "start")} inactive` +
      `${activeChosen ? ", as the file of --active-numbers says" : ""}.`,
    `${counted(marked, "account is", "accounts are")} marked as not for a company under K2.`,
    ...(sheet === undefined
      ? [`${counted(withVatCode, "account has", "accounts have")} a VAT code of ${withVatCode === 1 ? "its" : "their"} own, and ${counted(withSru, "has", "have")} an SRU code of ${withSru === 1 ? "its" : "their"} own.`]
      : sheetReport(sheet)),
    ...(forms.length === 0 ? [] : [`SRU codes by the form of the income tax return: ${inWords(forms.map(({ form, codes }, index) => `${form} for ${index === 0 ? counted(codes, "account", "accounts") : String(codes)}`))}.`]),
    ENDS[result](source.name),
    ...differences.map((difference) => `  ${difference}`),
  ];
}


/** What the command prints of an error: each problem of a refusal, or the server's report of any other. */
export function failureReport(error: unknown): string[] {
  if (!(error instanceof ChartFileRefusal)) {
    return [`load-account-chart: ${errorReport(error)}`];
  }
  const { problems } = error;
  const more = problems.length - MOST_PROBLEMS;
  return [
    "load-account-chart: refused, and nothing is stored.",
    ...problems.slice(0, MOST_PROBLEMS).map((problem) => `  ${problem}`),
    ...(more > 0 ? [`  And ${counted(more, "more problem", "more problems")}.`] : []),
  ];
}
