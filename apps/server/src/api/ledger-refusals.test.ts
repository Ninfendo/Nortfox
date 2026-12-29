// SPDX-License-Identifier: AGPL-3.0-only

// The ledger's refusals as the API answers them. Each reason the database
// gives is either a rule a request can break, answered with 422 and its own
// code and facts, or a fault of the server, answered with 500. The table
// says which for every reason, so a new reason does not compile until someone
// decides. A unique violation (23505) is a rule's refusal only on the three
// keys that a request can meet, by the constraint's name, and a fault on any
// other.

import { PROBLEM_CODES } from "@nortfox/contract";
import { message, sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { describe, expect, it } from "vitest";
import { REFUSALS, codeOf, type RefusalReason } from "../db/refusals.ts";
import { LEDGER_REFUSALS, UNIQUE_REFUSALS, accountsWithVouchers, ledgerRule } from "./ledger-refusals.ts";

/** An error as PostgreSQL gives a refusal: the reason's SQLSTATE, the reason as the message, the facts as JSON in the detail. */
function refusal(reason: RefusalReason, facts: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(reason), { code: codeOf(reason), detail: JSON.stringify(facts) });
}

/** The seven reasons that a request through the server never meets, unless the server is at fault. */
const FAULTS: readonly RefusalReason[] = [
  "actor_missing",
  "append_only",
  "internal_only",
  "row_removal",
  "counter_move",
  "void_range_not_at_counter",
  "read_committed_only",
];

const RULES = REFUSALS.map(({ reason }) => reason).filter((reason) => !FAULTS.includes(reason));

/** The two reasons whose text names the account and its vouchers, so they have tests of their own below. */
const ACCOUNT_REASONS = ["account_has_rows", "account_used"] as const satisfies readonly RefusalReason[];

/** The rules whose text is the same whatever the facts are. */
const PLAIN_RULES = RULES.filter((reason) => !(ACCOUNT_REASONS as readonly RefusalReason[]).includes(reason));

describe("the ledger's refusals", () => {
  it("say for every reason whether it is a rule or a fault, and no more", () => {
    expect(Object.keys(LEDGER_REFUSALS).sort()).toEqual(REFUSALS.map(({ reason }) => reason).sort());
  });

  it("are faults of the server for exactly the seven reasons that no request meets", () => {
    expect(
      Object.entries(LEDGER_REFUSALS)
        .filter(([, entry]) => !entry.rule)
        .map(([reason]) => reason)
        .sort(),
    ).toEqual([...FAULTS].sort());
    for (const reason of FAULTS) {
      expect(ledgerRule(refusal(reason, { setting: "nortfox.actor_id" })), reason).toBeUndefined();
    }
  });

  it("are rules for NF001 to NF026, period_outside_fiscal_year and fiscal_year_strands_rows", () => {
    expect(RULES.map(codeOf)).toEqual([...Array.from({ length: 26 }, (_unused, index) => `NF${String(index + 1).padStart(3, "0")}`), "NF056", "NF057"]);
  });

  it.each(PLAIN_RULES)("answer %s with its code in kebab-case, which PROBLEM_CODES lists at 422, and the code's text", (reason) => {
    const rule = ledgerRule(refusal(reason));
    const code = reason.replaceAll("_", "-");
    expect(rule?.code).toBe(code);
    expect(rule?.detail).toEqual({ key: `problem.${code}` });
    expect(rule?.data).toEqual({});
    expect(Object.keys(rule ?? {}).sort()).toEqual(["code", "data", "detail"]);
    expect(PROBLEM_CODES[code as keyof typeof PROBLEM_CODES]).toBe(422);
  });

  it("are every ledger code that PROBLEM_CODES lists, and no other", () => {
    const listed = Object.entries(PROBLEM_CODES)
      // The surface's own 422, the sign-in's refusals, the company choice's, the user administration's, the invitations', the unique keys', the API tokens',
      // the MCP login's step's, the consents', the person's own login data's, a reset link's, a recovery code's, BankID's, OIDC's, the appearance's and the compatible clients' are no rule of the ledger.
      .filter(
        ([code, status]) =>
          status === 422 &&
          ![
            "idempotency-key-reused",
            "sign-in-failed",
            "setup-link-invalid",
            "company-not-available",
            "user-not-found",
            "user-invited",
            "cannot-remove-yourself",
            "program-not-administered",
            "program-not-granted",
            "program-already-granted",
            "not-in-grant",
            "right-not-covered",
            "user-not-invited",
            "already-member",
            "mail-not-configured",
            "work-email-not-mailable",
            "invitation-link-invalid",
            "sign-in-required",
            "email-taken",
            "api-token-not-found",
            "authorization-request-invalid",
            "scope-not-requested",
            "scopes-as-asked",
            "consent-not-found",
            "personal-identity-number-taken",
            "verification-required",
            "verification-failed",
            "personal-identity-number-set",
            "reset-link-invalid",
            "recovery-failed",
            "bankid-not-configured",
            "bankid-unknown-person",
            "bankid-login-required",
            "password-verification-required",
            "bankid-session-not-allowed",
            "bankid-already-in-progress",
            "oidc-not-configured",
            "oidc-link-failed",
            "oidc-account-taken",
            "oidc-provider-linked",
            "oidc-link-not-found",
            "contrast-too-low",
            "client-not-found",
          ].includes(code),
      )
      .map(([code]) => code)
      .sort();
    expect(listed).toEqual(RULES.map((reason) => reason.replaceAll("_", "-")).sort());
  });

  it("give the facts with camelCase keys, as /v1 names its fields, also inside a fact", () => {
    expect(
      ledgerRule(
        refusal("period_locked_manual", {
          end_date: "2090-06-30",
          source: "integration",
          user_id: null,
          set_by: "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b",
          set_by_kind: "user",
          set_at: "2090-01-02T10:11:12.123456+00:00",
        }),
      ),
    ).toEqual({
      code: "period-locked-manual",
      detail: message("problem.period-locked-manual"),
      data: {
        endDate: "2090-06-30",
        source: "integration",
        userId: null,
        setBy: "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b",
        setByKind: "user",
        setAt: "2090-01-02T10:11:12.123456+00:00",
      },
    });
    expect(
      ledgerRule(refusal("date_outside_fiscal_year", { date: "2091-01-01", year: { year_number: 1, from_date: "2090-01-01", to_date: "2090-12-31" } }))
        ?.data,
    ).toEqual({ date: "2091-01-01", year: { yearNumber: 1, fromDate: "2090-01-01", toDate: "2090-12-31" } });
    expect(ledgerRule(refusal("value_too_long", { field: "transaction_information", value: "x", list_of: [{ snake_name: 1 }, 2] }))?.data).toEqual({
      field: "transaction_information",
      value: "x",
      listOf: [{ snakeName: 1 }, 2],
    });
  });

  it("give the amounts of unbalanced as Money, from the database's strings of öre", () => {
    expect(ledgerRule(refusal("unbalanced", { debit: "12550", credit: "-5" }))).toEqual({
      code: "unbalanced",
      detail: message("problem.unbalanced"),
      data: { debit: { amount: "125.50", currency: "SEK" }, credit: { amount: "-0.05", currency: "SEK" } },
    });
    expect(ledgerRule(refusal("unbalanced", { debit: "92233720368547758070", credit: "0" }))?.data).toEqual({
      debit: { amount: "922337203685477580.70", currency: "SEK" },
      credit: { amount: "0.00", currency: "SEK" },
    });
  });

  // An account that vouchers hold a row on: its deletion and its deactivation.
  // The database's trigger refuses one account, with its number and its count.
  // An operation that takes several accounts refuses all of them at once. Both
  // answers have the same shape, so a program reads one.
  describe("an account that has vouchers", () => {
    const swedish = translator("sv", sv);
    const english = translator("en", en);

    /** The Swedish and the English text of a refusal. */
    function texts(refused: ReturnType<typeof ledgerRule>): readonly string[] {
      return refused === undefined ? [] : [swedish.text(refused.detail), english.text(refused.detail)];
    }

    it.each(ACCOUNT_REASONS)("is refused by %s with its code, which PROBLEM_CODES lists at 422, and the account in the facts, a list of one", (reason) => {
      const code = reason.replaceAll("_", "-");
      expect(ledgerRule(refusal(reason, { number: 6110, count: 3 }), ["number"])).toEqual({
        code,
        detail: { key: `problem.${code}`, values: { number: 6110, count: 3 } },
        data: { accounts: [{ number: 6110, count: 3 }] },
      });
      expect(PROBLEM_CODES[code as keyof typeof PROBLEM_CODES]).toBe(422);
    });

    it("says how many vouchers it is linked to, one or more, in the established words", () => {
      expect(texts(ledgerRule(refusal("account_has_rows", { number: 3097, count: 1 })))).toEqual([
        "Konto 3097 är kopplat till 1 verifikation och kan inte raderas.",
        "Account 3097 is linked to 1 voucher and cannot be deleted.",
      ]);
      expect(texts(ledgerRule(refusal("account_has_rows", { number: 3097, count: 2 })))).toEqual([
        "Konto 3097 är kopplat till 2 verifikationer och kan inte raderas.",
        "Account 3097 is linked to 2 vouchers and cannot be deleted.",
      ]);
      expect(texts(ledgerRule(refusal("account_used", { number: 3097, count: 1 })))).toEqual([
        "Konto 3097 är kopplat till 1 verifikation och kan inte inaktiveras.",
        "Account 3097 is linked to 1 voucher and cannot be deactivated.",
      ]);
      expect(texts(ledgerRule(refusal("account_used", { number: 3097, count: 2 })))).toEqual([
        "Konto 3097 är kopplat till 2 verifikationer och kan inte inaktiveras.",
        "Account 3097 is linked to 2 vouchers and cannot be deactivated.",
      ]);
    });

    it.each(ACCOUNT_REASONS)("is the same refusal from the database and from an operation, for %s", (reason) => {
      expect(accountsWithVouchers(reason, [{ number: 6110, count: 3 }])).toEqual(ledgerRule(refusal(reason, { number: 6110, count: 3 })));
    });

    it("is one of several when an operation takes more: the text says how many accounts, and the facts name each with its vouchers", () => {
      const accounts = [
        { number: 1930, count: 1 },
        { number: 6110, count: 25 },
      ] as const;
      const deleted = accountsWithVouchers("account_has_rows", accounts);
      expect(deleted).toEqual({ code: "account-has-rows", detail: message("problem.account-has-rows.several", { accounts: 2 }), data: { accounts } });
      expect(texts(deleted)).toEqual([
        "2 konton är kopplade till verifikationer och kan inte raderas.",
        "2 accounts are linked to vouchers and cannot be deleted.",
      ]);
      const deactivated = accountsWithVouchers("account_used", accounts);
      expect(deactivated).toEqual({ code: "account-used", detail: message("problem.account-used.several", { accounts: 2 }), data: { accounts } });
      expect(texts(deactivated)).toEqual([
        "2 konton är kopplade till verifikationer och kan inte inaktiveras.",
        "2 accounts are linked to vouchers and cannot be deactivated.",
      ]);
    });
  });

  describe("a unique violation", () => {
    /** An error as PostgreSQL gives a unique violation, with the constraint's name and a detail that holds the value. */
    function duplicate(constraint: string | undefined): Error {
      return Object.assign(new Error(`duplicate key value violates unique constraint "${String(constraint)}"`), {
        code: "23505",
        constraint,
        detail: "Key (email)=(karin.lund@example.com) already exists.",
      });
    }

    it("is email-taken on the identities' e-mail index, with the pointer when the operation has the field", () => {
      expect(ledgerRule(duplicate("identities_email_key"), ["token", "name", "email", "password"])).toEqual({
        code: "email-taken",
        detail: message("problem.email-taken"),
        pointer: "/email",
      });
      expect(ledgerRule(duplicate("identities_email_key"), ["token", "newIdentity"])).toEqual({
        code: "email-taken",
        detail: message("problem.email-taken"),
      });
      expect(ledgerRule(duplicate("identities_email_key"))).toEqual({ code: "email-taken", detail: message("problem.email-taken") });
    });

    it("is personal-identity-number-taken on the personnummer's key", () => {
      expect(ledgerRule(duplicate("identities_personal_identity_number_key"), ["personalIdentityNumber", "password"])).toEqual({
        code: "personal-identity-number-taken",
        detail: message("problem.personal-identity-number-taken"),
        pointer: "/personalIdentityNumber",
      });
    });

    it("is already-member on a person's one live membership in a company, which no field names", () => {
      expect(ledgerRule(duplicate("memberships_one_live"), ["token"])).toEqual({ code: "already-member", detail: message("problem.already-member") });
    });

    it("gives each code at 422, and never the database's detail", () => {
      for (const constraint of UNIQUE_REFUSALS.keys()) {
        const rule = ledgerRule(duplicate(constraint), ["email"]);
        expect(PROBLEM_CODES[rule?.code as keyof typeof PROBLEM_CODES], constraint).toBe(422);
        expect(JSON.stringify(rule)).not.toContain("karin.lund@example.com");
      }
      expect([...UNIQUE_REFUSALS.keys()].sort()).toEqual(["identities_email_key", "identities_personal_identity_number_key", "memberships_one_live", "oidc_links_account_key", "oidc_links_one_per_provider"]);
    });

    it("is a fault on any other key, or with no constraint's name", () => {
      for (const constraint of ["program_grants_once", "invitation_links_once", "sessions_token_hash_key", "constructor", undefined]) {
        expect(ledgerRule(duplicate(constraint), ["email"]), String(constraint)).toBeUndefined();
      }
    });
  });

  it("are faults for every error that is not a refusal: a plain 42501, a 23505, a code outside the list, or no error at all", () => {
    for (const error of [
      Object.assign(new Error("permission denied for table vouchers"), { code: "42501" }),
      Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", detail: "{}" }),
      Object.assign(new Error("unbalanced"), { code: "NF999", detail: "{}" }),
      Object.assign(new Error("other"), { code: "NF001", detail: "{}" }),
      new Error("unbalanced"),
      "unbalanced",
      undefined,
    ]) {
      expect(ledgerRule(error), String(error)).toBeUndefined();
    }
  });
});
