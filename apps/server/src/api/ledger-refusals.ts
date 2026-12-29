// SPDX-License-Identifier: AGPL-3.0-only

// The ledger's refusals as the API answers them. The database refuses a write
// with a reason in the class NF (db/refusals.ts). Each reason is one of two:
//
// - A rule that a request can break: NF001 to NF020, which later slices also
//   answer with the established system's message, NF021 install_not_empty,
//   NF022 last_system_administrator, NF023 view_permission_missing, NF024
//   not_in_program, NF025 identity_has_memberships, NF026 account_used, and
//   period_outside_fiscal_year and fiscal_year_strands_rows. The runner
//   answers it as a rule's refusal, 422. Its code is the reason in kebab-case,
//   and its facts are the database's with camelCase keys, as /v1 names its
//   fields, and with amounts as Money. It has no pointer: the database does
//   not know which field of the request it is about. A handler that knows may
//   catch the error and refuse with a pointer of its own. The two reasons
//   about an account that vouchers use, account_has_rows and account_used,
//   name the account and the number of its vouchers in their text, and their
//   facts are a list, accounts: an operation that takes several accounts
//   refuses them all in the same shape (accountsWithVouchers).
// - A fault of the server, 500: a reason that no request through the server
//   meets unless the server is at fault. The server always sets the actor
//   (actor_missing), never writes the rows that only the database writes
//   (append_only, internal_only), has no DELETE on voucher rows
//   (row_removal), never records a void range (void_range_not_at_counter),
//   and writes at READ COMMITTED (read_committed_only). counter_move comes
//   only from a clock set back during a booking, and a retry books it.
//
// The table says which for every reason, so a new reason does not compile
// until someone decides.
//
// A unique violation (23505) is a rule's refusal on five keys (plan 2.21 and
// 2.17): the identities' e-mail address in any letter case (email-taken) and
// personnummer (personal-identity-number-taken), a person's one live
// membership in a company (already-member), and, which linkOidc meets, an
// OIDC account that another identity has linked (oidc-account-taken) and an
// identity's one link of a provider (oidc-provider-linked). The e-mail key is the only check
// of a new identity's address in acceptInvitation, since the app reads no
// other identity. Elsewhere a check of the server's comes first, and only a
// race gets past it: completeSetup's of the install, for the e-mail key, and
// the acceptance's of the person's memberships, for the membership key. Each
// is found by the constraint's name, and the answer holds the field's
// pointer when the operation has the field, and never the database's detail,
// which holds the value. A unique violation on any other key is a fault, as
// are a plain 42501 and every other SQLSTATE: ledgerRule gives nothing for
// them.

import { oreToMoney, type JsonValue } from "@nortfox/contract";
import { message, type Message } from "@nortfox/i18n";
import { readRefusal, type RefusalReason } from "../db/refusals.ts";
import type { RuleRefusal } from "./operation.ts";

/** An account that vouchers of its fiscal year hold a row on, and how many vouchers. */
export interface AccountWithVouchers {
  readonly number: number;
  readonly count: number;
}

/** The two reasons that such an account gives: it cannot be deleted, and it cannot be deactivated. */
export type AccountReason = Extract<RefusalReason, "account_has_rows" | "account_used">;

/** The text for one account, which names it and counts its vouchers, and the text for several, which counts the accounts. */
const ACCOUNT_TEXTS = {
  account_has_rows: {
    one: (account) => message("problem.account-has-rows", { number: account.number, count: account.count }),
    several: (accounts) => message("problem.account-has-rows.several", { accounts }),
  },
  account_used: {
    one: (account) => message("problem.account-used", { number: account.number, count: account.count }),
    several: (accounts) => message("problem.account-used.several", { accounts }),
  },
} as const satisfies Readonly<Record<AccountReason, { readonly one: (account: AccountWithVouchers) => Message; readonly several: (accounts: number) => Message }>>;

/**
 * The refusal of the accounts that vouchers use, one or several. The
 * database refuses one at a time; an operation that takes several names them
 * all, and gets the same code and the same shape of facts.
 */
export function accountsWithVouchers(reason: AccountReason, accounts: readonly [AccountWithVouchers, ...AccountWithVouchers[]]): RuleRefusal {
  const [first] = accounts;
  const texts = ACCOUNT_TEXTS[reason];
  return {
    code: reason.replaceAll("_", "-"),
    detail: accounts.length === 1 ? texts.one(first) : texts.several(accounts.length),
    data: { accounts: accounts.map(({ number, count }) => ({ number, count })) },
  };
}

/** How the API answers one reason: as a rule, with its text and the facts that are amounts, as a rule about an account that vouchers use, or as a fault. */
export type LedgerRefusal =
  | { readonly rule: true; readonly detail: Message; readonly amounts?: readonly string[] }
  | { readonly rule: true; readonly account: AccountReason }
  | { readonly rule: false };

export const LEDGER_REFUSALS = {
  unbalanced: { rule: true, detail: message("problem.unbalanced"), amounts: ["debit", "credit"] },
  too_few_rows: { rule: true, detail: message("problem.too-few-rows") },
  account_missing: { rule: true, detail: message("problem.account-missing") },
  account_inactive: { rule: true, detail: message("problem.account-inactive") },
  series_missing: { rule: true, detail: message("problem.series-missing") },
  series_not_manual: { rule: true, detail: message("problem.series-not-manual") },
  no_fiscal_year: { rule: true, detail: message("problem.no-fiscal-year") },
  date_outside_fiscal_year: { rule: true, detail: message("problem.date-outside-fiscal-year") },
  description_missing: { rule: true, detail: message("problem.description-missing") },
  value_too_long: { rule: true, detail: message("problem.value-too-long") },
  period_locked_manual: { rule: true, detail: message("problem.period-locked-manual") },
  period_locked_automatic: { rule: true, detail: message("problem.period-locked-automatic") },
  not_last_in_series: { rule: true, detail: message("problem.not-last-in-series") },
  reversing_voucher_exists: { rule: true, detail: message("problem.reversing-voucher-exists") },
  reversing_other_module: { rule: true, detail: message("problem.reversing-other-module") },
  account_has_rows: { rule: true, account: "account_has_rows" },
  series_code_invalid: { rule: true, detail: message("problem.series-code-invalid") },
  series_code_duplicate: { rule: true, detail: message("problem.series-code-duplicate") },
  series_code_changed: { rule: true, detail: message("problem.series-code-changed") },
  immutable_field: { rule: true, detail: message("problem.immutable-field") },
  install_not_empty: { rule: true, detail: message("problem.install-not-empty") },
  last_system_administrator: { rule: true, detail: message("problem.last-system-administrator") },
  view_permission_missing: { rule: true, detail: message("problem.view-permission-missing") },
  not_in_program: { rule: true, detail: message("problem.not-in-program") },
  identity_has_memberships: { rule: true, detail: message("problem.identity-has-memberships") },
  account_used: { rule: true, account: "account_used" },
  period_outside_fiscal_year: { rule: true, detail: message("problem.period-outside-fiscal-year") },
  fiscal_year_strands_rows: { rule: true, detail: message("problem.fiscal-year-strands-rows") },
  actor_missing: { rule: false },
  append_only: { rule: false },
  internal_only: { rule: false },
  row_removal: { rule: false },
  counter_move: { rule: false },
  void_range_not_at_counter: { rule: false },
  read_committed_only: { rule: false },
} as const satisfies Readonly<Record<RefusalReason, LedgerRefusal>>;

/** How the API answers a unique violation on one key: its code, its text, and the field it is about, if the request names one. */
export interface UniqueRefusal {
  readonly code: string;
  readonly detail: Message;
  readonly field?: string;
}

/** The unique keys that a request can meet, by the constraint's name. */
export const UNIQUE_REFUSALS: ReadonlyMap<string, UniqueRefusal> = new Map<string, UniqueRefusal>([
  ["identities_email_key", { code: "email-taken", detail: message("problem.email-taken"), field: "email" }],
  ["identities_personal_identity_number_key", { code: "personal-identity-number-taken", detail: message("problem.personal-identity-number-taken"), field: "personalIdentityNumber" }],
  ["memberships_one_live", { code: "already-member", detail: message("problem.already-member") }],
  ["oidc_links_account_key", { code: "oidc-account-taken", detail: message("problem.oidc-account-taken") }],
  ["oidc_links_one_per_provider", { code: "oidc-provider-linked", detail: message("problem.oidc-provider-linked") }],
]);

/** PostgreSQL's SQLSTATE of a unique violation. */
const UNIQUE_VIOLATION = "23505";

/** The rule's refusal of a unique violation on a key a request can meet, or undefined for any other error. */
function uniqueRule(error: unknown, fields: readonly string[]): RuleRefusal | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const { code, constraint } = error as { readonly code?: unknown; readonly constraint?: unknown };
  const entry = typeof constraint === "string" ? UNIQUE_REFUSALS.get(constraint) : undefined;
  if (code !== UNIQUE_VIOLATION || entry === undefined) {
    return undefined;
  }
  const field = entry.field !== undefined && fields.includes(entry.field) ? entry.field : undefined;
  return field === undefined ? { code: entry.code, detail: entry.detail } : { code: entry.code, detail: entry.detail, pointer: `/${field}` };
}

/** A database name in camelCase, as /v1 names its fields: end_date is endDate. */
function camelCase(name: string): string {
  return name.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}

/** A fact with camelCase keys, inside it too. */
function camelKeys(value: unknown): JsonValue {
  if (Array.isArray(value)) {
    return value.map(camelKeys);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [camelCase(name), camelKeys(item)]));
  }
  return value as JsonValue;
}

/**
 * The rule's refusal in an error from the database, or undefined when the
 * error is a fault of the server: a reason of the server's own faults, a
 * unique violation on a key that no request can meet, a plain 42501, any
 * other SQLSTATE, or no database error at all. `fields` are the names of
 * the operation's input, for a unique violation's pointer.
 */
export function ledgerRule(error: unknown, fields: readonly string[] = []): RuleRefusal | undefined {
  const refusal = readRefusal(error);
  if (refusal === undefined) {
    return uniqueRule(error, fields);
  }
  const entry: LedgerRefusal = LEDGER_REFUSALS[refusal.reason];
  if (!entry.rule) {
    return undefined;
  }
  if ("account" in entry) {
    const { number, count } = refusal.facts as { readonly number: number; readonly count: number };
    return accountsWithVouchers(entry.account, [{ number, count }]);
  }
  const amounts = new Set(entry.amounts);
  const data = Object.fromEntries(
    Object.entries(refusal.facts).map(([name, value]) => [
      camelCase(name),
      // The database gives an amount as a string of öre.
      amounts.has(name) ? oreToMoney(BigInt(value as string), "SEK") : camelKeys(value),
    ]),
  );
  return { code: refusal.reason.replaceAll("_", "-"), detail: entry.detail, data };
}
