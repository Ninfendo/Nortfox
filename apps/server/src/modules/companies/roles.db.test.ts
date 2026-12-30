// SPDX-License-Identifier: AGPL-3.0-only

// The database roles (docs/decisions/0009): the app reads and writes rows,
// nothing more, and no runtime role is a superuser or bypasses row level
// security.

import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  DATABASE_FILE,
  OTHER_DATABASES_FILE,
  PREFIX,
  ROLES_FILE,
  TEMPORARY_ROLE_PREFIX,
  adminClient,
  connectAs,
  makeReaderRole,
} from "../../../test/cluster.ts";
import {
  INSUFFICIENT_PRIVILEGE,
  backendPid,
  begin,
  expectError,
  expectRefusal,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type TestDatabase,
} from "../../../test/database.ts";
import { addCompany } from "../../../test/ledger.ts";
import { guardedRelations } from "../../db/table-guard.ts";

/** The app's privileges on each table: SELECT, and only the writes each table needs. */
const APP_PRIVILEGES: Readonly<Record<string, readonly string[]>> = {
  "access.account_chart_accounts": ["SELECT"],
  "access.account_chart_srus": ["SELECT"],
  "access.account_charts": ["SELECT"],
  "access.account_events": ["INSERT", "SELECT"],
  "access.api_tokens": ["INSERT", "SELECT", "UPDATE"],
  "access.appearances": ["DELETE", "INSERT", "SELECT", "UPDATE"],
  "access.attempt_counters": [],
  "access.bankid_orders": [],
  "access.catalogue_groups": ["SELECT"],
  "access.catalogue_permissions": ["SELECT"],
  "access.catalogue_program_permissions": ["SELECT"],
  "access.catalogue_programs": ["SELECT"],
  "access.compatible_access_tokens": [],
  "access.compatible_client_secrets": [],
  "access.compatible_clients": ["INSERT", "SELECT", "UPDATE"],
  "access.compatible_codes": [],
  "access.compatible_consents": ["INSERT", "SELECT", "UPDATE"],
  "access.compatible_refresh_tokens": [],
  "access.compatible_requests": [],
  "access.consents": ["INSERT", "SELECT", "UPDATE"],
  "access.email_changes": [],
  "access.events": ["INSERT", "SELECT"],
  "access.idempotency_keys": ["INSERT", "SELECT"],
  // UPDATE by column: every column but bankid_enabled_at (migration 0013) and number (migration 0017), IDENTITY_UPDATE_COLUMNS below.
  "access.identities": ["SELECT"],
  "access.install_keys": [],
  "access.invitation_links": [],
  "access.invitations": ["INSERT", "SELECT", "UPDATE"],
  "access.known_devices": [],
  "access.login_challenges": [],
  "access.membership_contacts": ["DELETE", "INSERT", "SELECT", "UPDATE"],
  "access.memberships": ["INSERT", "SELECT", "UPDATE"],
  "access.oauth_access_tokens": [],
  "access.oauth_clients": ["SELECT"],
  "access.oauth_codes": [],
  "access.oauth_refresh_tokens": [],
  "access.oauth_requests": [],
  "access.oidc_links": ["SELECT"],
  "access.oidc_requests": [],
  "access.password_credentials": [],
  "access.program_admins": ["DELETE", "INSERT", "SELECT"],
  "access.program_grants": ["DELETE", "INSERT", "SELECT", "UPDATE"],
  "access.recent_companies": ["INSERT", "SELECT", "UPDATE"],
  "access.recovery_codes": [],
  "access.reset_tokens": [],
  "access.service_accounts": ["SELECT"],
  "access.sessions": [],
  "access.setup_tokens": [],
  "access.totp_secrets": [],
  "access.vat_code_defaults": ["SELECT"],
  "access.vat_codes": ["SELECT"],
  "audit.history": ["SELECT"],
  "ledger.accounts": ["DELETE", "INSERT", "SELECT", "UPDATE"],
  "ledger.automatic_locks": ["SELECT", "UPDATE"],
  "ledger.companies": ["INSERT", "SELECT", "UPDATE"],
  "ledger.deleted_voucher_rows": ["SELECT"],
  "ledger.deleted_vouchers": ["SELECT"],
  "ledger.fiscal_years": ["INSERT", "SELECT", "UPDATE"],
  "ledger.idempotency_keys": ["INSERT", "SELECT"],
  "ledger.period_locks": ["INSERT", "SELECT", "UPDATE"],
  "ledger.periods": ["INSERT", "SELECT", "UPDATE"],
  "ledger.reader_roles": [],
  "ledger.transaction_actors": [],
  "ledger.void_ranges": ["SELECT"],
  "ledger.voucher_counters": ["SELECT"],
  "ledger.voucher_rows": ["INSERT", "SELECT", "UPDATE"],
  "ledger.voucher_series": ["DELETE", "INSERT", "SELECT", "UPDATE"],
  "ledger.vouchers": ["DELETE", "INSERT", "SELECT", "UPDATE"],
  "meta.schema_migrations": [],
};

/** The columns of access.identities that the app may update: every one but bankid_enabled_at, which only the owner's function sets (migration 0013), and number, the user number, which no role changes (migration 0017). */
const IDENTITY_UPDATE_COLUMNS = [
  "id",
  "name",
  "email",
  "personal_identity_number",
  "mobile",
  "language",
  "two_step",
  "status",
  "created_at",
  "deleted_at",
  "first_name",
  "last_name",
];

/** A reader's privileges: SELECT on each company table, and nothing on an install-wide table. */
const READER_PRIVILEGES: Readonly<Record<string, readonly string[]>> = {
  "access.account_chart_accounts": [],
  "access.account_chart_srus": [],
  "access.account_charts": [],
  "access.account_events": [],
  "access.api_tokens": [],
  "access.appearances": [],
  "access.attempt_counters": [],
  "access.bankid_orders": [],
  "access.catalogue_groups": [],
  "access.catalogue_permissions": [],
  "access.catalogue_program_permissions": [],
  "access.catalogue_programs": [],
  "access.compatible_access_tokens": [],
  "access.compatible_client_secrets": [],
  "access.compatible_clients": [],
  "access.compatible_codes": [],
  "access.compatible_consents": [],
  "access.compatible_refresh_tokens": [],
  "access.compatible_requests": [],
  "access.consents": [],
  "access.email_changes": [],
  "access.events": ["SELECT"],
  "access.idempotency_keys": [],
  "access.identities": [],
  "access.install_keys": [],
  "access.invitation_links": [],
  "access.invitations": ["SELECT"],
  "access.known_devices": [],
  "access.login_challenges": [],
  "access.membership_contacts": [],
  "access.memberships": ["SELECT"],
  "access.oauth_access_tokens": [],
  "access.oauth_clients": [],
  "access.oauth_codes": [],
  "access.oauth_refresh_tokens": [],
  "access.oauth_requests": [],
  "access.oidc_links": [],
  "access.oidc_requests": [],
  "access.password_credentials": [],
  "access.program_admins": ["SELECT"],
  "access.program_grants": ["SELECT"],
  "access.recent_companies": [],
  "access.recovery_codes": [],
  "access.reset_tokens": [],
  "access.service_accounts": [],
  "access.sessions": [],
  "access.setup_tokens": [],
  "access.totp_secrets": [],
  "access.vat_code_defaults": [],
  "access.vat_codes": [],
  "audit.history": ["SELECT"],
  "ledger.accounts": ["SELECT"],
  "ledger.automatic_locks": ["SELECT"],
  "ledger.companies": ["SELECT"],
  "ledger.deleted_voucher_rows": ["SELECT"],
  "ledger.deleted_vouchers": ["SELECT"],
  "ledger.fiscal_years": ["SELECT"],
  "ledger.idempotency_keys": ["SELECT"],
  "ledger.period_locks": ["SELECT"],
  "ledger.periods": ["SELECT"],
  "ledger.reader_roles": ["SELECT"],
  "ledger.transaction_actors": [],
  "ledger.void_ranges": ["SELECT"],
  "ledger.voucher_counters": ["SELECT"],
  "ledger.voucher_rows": ["SELECT"],
  "ledger.voucher_series": ["SELECT"],
  "ledger.vouchers": ["SELECT"],
  "meta.schema_migrations": [],
};

/**
 * The functions each role may call. The rest run as the owner: inside the
 * database's own triggers and policies, or called by the rekey command, which
 * connects as the owner (migration 0014).
 */
const CALLABLE_FUNCTIONS: Readonly<Record<string, readonly string[]>> = {
  nortfox_app: [
    "access.accept_invitation_as_new",
    "access.activate_service_account",
    "access.active_membership",
    "access.api_token_by_token",
    "access.bankid_login_order",
    "access.bankid_verification_order",
    "access.cancel_bankid_login",
    "access.cancel_bankid_verification",
    "access.cancel_own_bankid_orders",
    "access.challenge_by_token",
    "access.choose_company",
    "access.claim_attempt",
    "access.claim_bankid_collect",
    "access.claim_email_change_attempt",
    "access.clear_attempts",
    "access.company_people",
    "access.compatible_access_token_by_token",
    "access.compatible_client_by_id",
    "access.compatible_client_by_secret",
    "access.compatible_client_of_request",
    "access.compatible_code_grant",
    "access.compatible_consent_clients",
    "access.compatible_refresh_grant",
    "access.compatible_request_by_token",
    "access.compatible_service_account_consent",
    "access.complete_bankid_login",
    "access.complete_bankid_verification",
    "access.complete_setup",
    "access.confirm_bankid_login",
    "access.confirm_totp_secret",
    "access.count_failure",
    "access.count_password_identity",
    "access.create_setup_token",
    "access.current_person_id",
    "access.email_change_for",
    "access.end_other_sessions",
    "access.end_session",
    "access.enrol_totp_secret",
    "access.fail_bankid_order",
    "access.find_login",
    "access.folds_as_lower_case",
    "access.forget_known_devices",
    "access.give_back_failure",
    "access.hold_oidc_device",
    "access.hold_password_login",
    "access.identifier_form",
    "access.install_key",
    "access.invitation_by_token",
    "access.is_listed_event",
    "access.issue_compatible_code",
    "access.issue_compatible_service_account_token",
    "access.issue_invitation_link",
    "access.issue_oauth_code",
    "access.issue_reset_token",
    "access.keep_oidc_device",
    "access.known_device",
    "access.link_oidc",
    "access.lock_attempts",
    "access.lock_session",
    "access.make_recovery_code",
    "access.note_bankid_pending",
    "access.oauth_access_token_by_token",
    "access.oauth_client_of_request",
    "access.oauth_request_by_token",
    "access.oauth_token_consent",
    "access.oidc_link_request",
    "access.oidc_login_identity",
    "access.open_bankid_login",
    "access.open_bankid_verification",
    "access.open_challenge",
    "access.open_compatible_request",
    "access.open_email_change",
    "access.open_oauth_request",
    "access.open_oidc_link",
    "access.open_oidc_login",
    "access.open_session",
    "access.pending_totp_secret",
    "access.purge_expired",
    "access.recovery_code_for",
    "access.redeem_compatible_code",
    "access.redeem_compatible_refresh_token",
    "access.redeem_oauth_code",
    "access.redeem_oauth_refresh_token",
    "access.register_oauth_client",
    "access.remember_device",
    "access.renew_compatible_client_secret",
    "access.reuse_compatible_code",
    "access.revoke_compatible_refresh_token",
    "access.revoke_oauth_token",
    "access.session_by_token",
    "access.session_lives",
    "access.set_password",
    "access.take_administrators_turn",
    "access.take_invitations_turn",
    "access.touch_session",
    "access.unlink_oidc",
    "access.use_bankid_verification",
    "access.use_challenge",
    "access.use_compatible_request",
    "access.use_email_change",
    "access.use_invitation_link",
    "access.use_oauth_request",
    "access.use_oidc_login",
    "access.use_recovery_code",
    "access.use_reset_token",
    "access.use_signed_bankid_login",
    "access.use_signed_bankid_verification",
    "access.use_totp_step",
    "access.verification_password",
    "ledger.applicable_locks",
    "ledger.automatic_lock_end_date",
    "ledger.current_company_id",
    "ledger.day_in_sweden",
    "ledger.lock_covering",
    "ledger.locked_through",
    "ledger.name_order",
    "ledger.today_in_sweden",
  ],
  nortfox_test_reader_a: ["ledger.current_company_id", "ledger.current_role_oid", "ledger.reader_company_id"],
};

/**
 * The routines of ours, as a condition on pg_proc AS p and pg_namespace AS
 * n: in every schema but PostgreSQL's own, outside the extensions, such as
 * btree_gist's in public.
 */
const OUR_ROUTINES = `n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend AS d WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = p.oid AND d.deptype = 'e')`;

const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"];

/** db/README.md, whose steps to remove a reader a test runs. */
const README_FILE = fileURLToPath(new URL("../../../../../db/README.md", import.meta.url));

/**
 * The SQL that db/README.md gives in the block right after the paragraph
 * that starts with `lead`, as it stands there, for a test to run.
 */
function readmeSql(lead: string): string {
  const readme = readFileSync(README_FILE, "utf8").replaceAll("\r\n", "\n");
  const start = readme.indexOf(`\n${lead}`);
  const block = start < 0 ? undefined : /^[^\n]*\n\n```sql\n([\s\S]*?)```/.exec(readme.slice(start + 1))?.[1];
  if (block === undefined) {
    throw new Error(`db/README.md gives no SQL after a paragraph that starts with "${lead}".`);
  }
  return block;
}

/** PostgreSQL's SQLSTATE for a role that objects or entries still depend on. */
const DEPENDENT_OBJECTS_STILL_EXIST = "2BP01";

/** The functions that read the locks of every backend: pg_locks's, and three that show which backend waits for which. db/database.sql closes them. */
const LOCK_FUNCTIONS = [
  "pg_catalog.pg_lock_status()",
  "pg_catalog.pg_blocking_pids(integer)",
  "pg_catalog.pg_safe_snapshot_blocking_pids(integer)",
  "pg_catalog.pg_isolation_test_session_is_blocked(integer, integer[])",
];

describe("the database roles", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  const company = randomUUID();
  const actor = randomUUID();

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    await addCompany(app, { actor, kind: "user" }, { id: company });
  });

  afterAll(async () => {
    await db.close();
  });

  it.each([
    ["make a table in ledger", "CREATE TABLE ledger.mine (a integer)"],
    ["make a table in public", "CREATE TABLE public.mine (a integer)"],
    ["make a schema", "CREATE SCHEMA mine"],
    ["add a column", "ALTER TABLE ledger.companies ADD COLUMN mine integer"],
    ["drop a table", "DROP TABLE audit.history"],
    ["take a table over", "ALTER TABLE ledger.companies OWNER TO nortfox_app"],
    ["drop a trigger", "DROP TRIGGER audit_history ON ledger.companies"],
    ["disable a trigger", "ALTER TABLE ledger.companies DISABLE TRIGGER audit_history"],
    ["disable every trigger", "ALTER TABLE ledger.companies DISABLE TRIGGER ALL"],
    ["make a trigger", "CREATE TRIGGER mine BEFORE INSERT ON ledger.companies FOR EACH ROW EXECUTE FUNCTION ledger.refuse_truncate()"],
    ["stop forcing row level security", "ALTER TABLE ledger.companies NO FORCE ROW LEVEL SECURITY"],
    ["turn row level security off", "ALTER TABLE ledger.companies DISABLE ROW LEVEL SECURITY"],
    ["drop a policy", "DROP POLICY company_app ON ledger.companies"],
    ["make a policy", "CREATE POLICY mine ON ledger.companies TO nortfox_app USING (true)"],
    ["replace a function", "CREATE OR REPLACE FUNCTION ledger.current_company_id() RETURNS uuid LANGUAGE sql RETURN NULL"],
    ["make a function", "CREATE FUNCTION public.mine() RETURNS integer LANGUAGE sql RETURN 1"],
    ["make a temporary table", "CREATE TEMPORARY TABLE mine (a integer)"],
    ["make a temporary function", "CREATE FUNCTION pg_temp.mine() RETURNS integer LANGUAGE sql RETURN 1"],
    ["install an extension", "CREATE EXTENSION pgcrypto"],
    ["empty a table", "TRUNCATE ledger.companies"],
    ["switch the triggers off as for replication", "SET session_replication_role = replica"],
    ["become the owner", "SET ROLE nortfox_owner"],
    ["become a reader", "SET ROLE nortfox_reader"],
    ["give itself a role", "GRANT nortfox_owner TO nortfox_app"],
    ["call a function that only triggers call", "SELECT ledger.refuse('unbalanced', '{}')"],
    ["check a date against the lock as the triggers do", `SELECT ledger.assert_open('${randomUUID()}', '2090-01-01', true)`],
    ["check a voucher against the lock as the triggers do", `SELECT ledger.assert_voucher_open('${randomUUID()}', '${randomUUID()}', 'A', '2090-01-01')`],
    ["read the actor through the trigger's helper", "SELECT * FROM ledger.current_actor()"],
    ["read the actor that a transaction keeps", "SELECT * FROM ledger.transaction_actors"],
    ["change the actor that a transaction keeps", "DELETE FROM ledger.transaction_actors"],
    ["change the channel that a transaction keeps", "UPDATE ledger.transaction_actors SET channel = 'mcp'"],
    ["change a stored idempotency key", "UPDATE ledger.idempotency_keys SET response_status = 200"],
    ["delete a stored idempotency key", "DELETE FROM ledger.idempotency_keys"],
    ["call the trigger that stamps an idempotency key", "SELECT ledger.idempotency_keys_rules()"],
    ["give out the next tenant id", "SELECT nextval('ledger.database_number_seq')"],
    ["make a table in access", "CREATE TABLE access.mine (a integer)"],
    ["read the password hashes", "SELECT * FROM access.password_credentials"],
    ["read the sessions", "SELECT * FROM access.sessions"],
    ["delete an identity", "DELETE FROM access.identities"],
    ["empty the identities", "TRUNCATE access.identities"],
    ["call the trigger that keeps the identities' rules", "SELECT access.identities_rules()"],
    ["call the trigger that keeps a column set once", "SELECT access.keep_set_once()"],
    ["delete a membership", "DELETE FROM access.memberships"],
    ["empty the memberships", "TRUNCATE access.memberships"],
    ["call the trigger that keeps the memberships' rules", "SELECT access.memberships_rules()"],
    ["call the check of a company's system administrator", "SELECT access.keep_system_administrator()"],
    ["switch the check of a company's system administrator off", "ALTER TABLE access.memberships DISABLE TRIGGER memberships_system_administrator"],
    ["drop the check of a company's system administrator", "DROP TRIGGER companies_system_administrator ON ledger.companies"],
    ["change an entry of the behandlingshistorik", "UPDATE access.events SET heading = 'sign-in'"],
    ["delete an entry of the behandlingshistorik", "DELETE FROM access.events"],
    ["call the trigger that keeps the entries", "SELECT access.events_rules()"],
    ["call the trigger that stamps the work contacts", "SELECT access.membership_contacts_rules()"],
    ["change the permission catalogue", "UPDATE access.catalogue_permissions SET manual_only = false"],
    ["add a right to a program's set", "INSERT INTO access.catalogue_program_permissions (program, permission, in_full) VALUES ('read', 'vouchers.book', true)"],
    ["change a VAT code's box", "UPDATE access.vat_codes SET box = 5"],
    ["add a VAT code", "INSERT INTO access.vat_codes (code, box, position) VALUES ('MP4', 5, 40)"],
    ["take a VAT code away", "DELETE FROM access.vat_codes"],
    [
      "load a chart template",
      `INSERT INTO access.account_charts (name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering)
       VALUES ('Påhittad kontoplan', '1.0', 'Påhittade kontoplaner', 'https://example.com/a.json', '2026-01-02', pg_catalog.sha256('a'), 'Påhittad.', '', 'bas')`,
    ],
    ["rename a chart template", "UPDATE access.account_charts SET name = 'En annan'"],
    ["take an account out of a chart template", "DELETE FROM access.account_chart_accounts"],
    ["change a chart template's SRU codes", "UPDATE access.account_chart_srus SET sru = 1"],
    ["call the trigger that keeps the chart templates", "SELECT access.account_charts_rules()"],
    ["call the trigger that keeps the accounts' rules", "SELECT ledger.accounts_rules()"],
    ["call the trigger that fills a year's chart", "SELECT ledger.fiscal_years_make_accounts()"],
    ["call the trigger that keeps a year's template", "SELECT ledger.fiscal_years_account_chart()"],
    ["ask for the form of return that a number gives", "SELECT ledger.income_tax_form('556000-0167')"],
    ["call the trigger that keeps the grants' rules", "SELECT access.program_grants_rules()"],
    ["switch the grants' rules off", "ALTER TABLE access.program_grants DISABLE TRIGGER program_grants_rules"],
    ["empty the grants", "TRUNCATE access.program_grants"],
    ["change a program administrator", "UPDATE access.program_admins SET program = 'read'"],
    ["call the trigger that keeps the program administrators' rules", "SELECT access.program_admins_rules()"],
    ["delete an invitation", "DELETE FROM access.invitations"],
    ["empty the invitations", "TRUNCATE access.invitations"],
    ["call the trigger that keeps the invitations' rules", "SELECT access.invitations_rules()"],
    ["call the trigger that stops a member's older invitations", "SELECT access.supersede_invitations()"],
    ["call the trigger that stops a removed member's invitation", "SELECT access.withdraw_invitations()"],
    ["call the trigger that stops an invitation's link", "SELECT access.stop_invitation_links()"],
    ["read the invitation links", "SELECT * FROM access.invitation_links"],
    ["use an invitation link by hand", "UPDATE access.invitation_links SET used_at = pg_catalog.clock_timestamp()"],
    ["switch the invitations' rules off", "ALTER TABLE access.invitations DISABLE TRIGGER invitations_rules"],
    ["delete an API token", "DELETE FROM access.api_tokens"],
    ["empty the API tokens", "TRUNCATE access.api_tokens"],
    ["call the trigger that keeps the API tokens' rules", "SELECT access.api_tokens_rules()"],
    ["call the trigger that writes an API token's entries", "SELECT access.api_tokens_entries()"],
    ["switch the API tokens' rules off", "ALTER TABLE access.api_tokens DISABLE TRIGGER api_tokens_rules"],
    ["switch the API tokens' entries off", "ALTER TABLE access.api_tokens DISABLE TRIGGER api_tokens_entries"],
    ["read the actor's via through the trigger's helper", "SELECT via_kind, via_id FROM ledger.current_actor()"],
    ["change the via that a transaction keeps", "UPDATE ledger.transaction_actors SET via_id = NULL"],
    ["register an MCP client by hand", "INSERT INTO access.oauth_clients (client_id, client_name, redirect_uris, grant_types, created_at) VALUES ('x', 'x', '{}', '{}', pg_catalog.now())"],
    ["change an MCP client", "UPDATE access.oauth_clients SET client_name = 'x'"],
    ["delete an MCP client", "DELETE FROM access.oauth_clients"],
    ["call the trigger that keeps the MCP clients' rules", "SELECT access.oauth_clients_rules()"],
    ["call the check of a client's redirect URIs", "SELECT access.oauth_redirect_uris_form('{}')"],
    ["read the authorization requests", "SELECT * FROM access.oauth_requests"],
    ["use an authorization request by hand", "UPDATE access.oauth_requests SET used_at = pg_catalog.clock_timestamp()"],
    ["read the OAuth codes", "SELECT * FROM access.oauth_codes"],
    ["read the MCP access tokens", "SELECT * FROM access.oauth_access_tokens"],
    ["revoke an MCP access token by hand", "UPDATE access.oauth_access_tokens SET revoked_at = pg_catalog.clock_timestamp()"],
    ["read the MCP refresh tokens", "SELECT * FROM access.oauth_refresh_tokens"],
    ["use an MCP refresh token by hand", "UPDATE access.oauth_refresh_tokens SET used_at = pg_catalog.clock_timestamp()"],
    ["delete a consent", "DELETE FROM access.consents"],
    ["empty the consents", "TRUNCATE access.consents"],
    ["call the trigger that keeps the consents' rules", "SELECT access.consents_rules()"],
    ["call the trigger that writes a consent's entries", "SELECT access.consents_entries()"],
    ["switch the consents' rules off", "ALTER TABLE access.consents DISABLE TRIGGER consents_rules"],
    ["switch the consents' entries off", "ALTER TABLE access.consents DISABLE TRIGGER consents_entries"],
    ["read the password reset links", "SELECT * FROM access.reset_tokens"],
    ["use a password reset link by hand", "UPDATE access.reset_tokens SET used_at = pg_catalog.clock_timestamp()"],
    ["read the recovery codes", "SELECT * FROM access.recovery_codes"],
    ["use a recovery code by hand", "UPDATE access.recovery_codes SET used_at = pg_catalog.clock_timestamp()"],
    ["read the e-mail changes", "SELECT * FROM access.email_changes"],
    ["use an e-mail change by hand", "UPDATE access.email_changes SET used_at = pg_catalog.clock_timestamp()"],
    ["call the trigger that erases a deleted identity", "SELECT access.erase_identity()"],
    ["erase an identity's rows by hand", `SELECT access.erase_identity_rows(ARRAY['${randomUUID()}']::uuid[])`],
    ["call the trigger that keeps a member's identity active", "SELECT access.keep_member_identity_active()"],
    ["switch the erasure of a deleted identity off", "ALTER TABLE access.identities DISABLE TRIGGER identities_erase"],
    ["switch the check of a member's identity off", "ALTER TABLE access.memberships DISABLE TRIGGER memberships_identity_active"],
    ["read the BankID orders", "SELECT * FROM access.bankid_orders"],
    ["complete a BankID order by hand", "UPDATE access.bankid_orders SET status = 'complete'"],
    ["call the trigger that keeps the BankID orders' rules", "SELECT access.bankid_orders_rules()"],
    ["switch the BankID orders' rules off", "ALTER TABLE access.bankid_orders DISABLE TRIGGER bankid_orders_rules"],
    ["read the OIDC requests", "SELECT * FROM access.oidc_requests"],
    ["use an OIDC request by hand", "UPDATE access.oidc_requests SET used_at = pg_catalog.clock_timestamp()"],
    [
      "link an OIDC account by hand",
      "INSERT INTO access.oidc_links (identity_id, provider, subject, account_label, linked_at) VALUES (pg_catalog.gen_random_uuid(), 'google', 'x', 'x', pg_catalog.now())",
    ],
    ["unlink an OIDC account by hand", "DELETE FROM access.oidc_links"],
    ["turn BankID on by hand", "UPDATE access.identities SET bankid_enabled_at = pg_catalog.clock_timestamp()"],
    // The clients of the compatible API (migration 0017).
    ["give a person another user number", "UPDATE access.identities SET number = 1"],
    ["give out the next user number", "SELECT nextval('access.user_number_seq')"],
    ["call the trigger that stamps a user number", "SELECT access.stamp_user_number()"],
    ["delete a compatible client", "DELETE FROM access.compatible_clients"],
    ["empty the compatible clients", "TRUNCATE access.compatible_clients"],
    ["call the trigger that keeps the compatible clients' rules", "SELECT access.compatible_clients_rules()"],
    ["call the trigger that writes a compatible client's entries", "SELECT access.compatible_clients_entries()"],
    ["switch the compatible clients' entries off", "ALTER TABLE access.compatible_clients DISABLE TRIGGER compatible_clients_entries"],
    ["read the compatible clients' secrets", "SELECT * FROM access.compatible_client_secrets"],
    ["replace a compatible client's secret by hand", "UPDATE access.compatible_client_secrets SET replaced_at = pg_catalog.clock_timestamp()"],
    ["make a service account by hand", "INSERT INTO access.service_accounts (account_company_id, compatible_client_id) VALUES (pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())"],
    ["change a service account", "UPDATE access.service_accounts SET created_at = pg_catalog.clock_timestamp()"],
    ["delete a service account", "DELETE FROM access.service_accounts"],
    ["call the trigger that keeps the service accounts' rules", "SELECT access.service_accounts_rules()"],
    ["delete a compatible consent", "DELETE FROM access.compatible_consents"],
    ["empty the compatible consents", "TRUNCATE access.compatible_consents"],
    ["call the trigger that keeps the compatible consents' rules", "SELECT access.compatible_consents_rules()"],
    ["call the trigger that writes a compatible consent's entries", "SELECT access.compatible_consents_entries()"],
    ["switch the compatible consents' rules off", "ALTER TABLE access.compatible_consents DISABLE TRIGGER compatible_consents_rules"],
    // The compatible API's authorization step.
    ["read the compatible requests", "SELECT * FROM access.compatible_requests"],
    ["use a compatible request by hand", "UPDATE access.compatible_requests SET used_at = pg_catalog.clock_timestamp()"],
    ["read the compatible codes", "SELECT * FROM access.compatible_codes"],
    ["use a compatible code by hand", "UPDATE access.compatible_codes SET used_at = pg_catalog.clock_timestamp()"],
    [
      "call the rule of a live compatible request",
      "SELECT access.compatible_request_lives(NULL::access.compatible_requests, NULL::access.compatible_clients, pg_catalog.now())",
    ],
    // The compatible API's tokens.
    ["read the compatible access tokens", "SELECT * FROM access.compatible_access_tokens"],
    [
      "make a compatible access token by hand",
      `INSERT INTO access.compatible_access_tokens (token_hash, consent_id, compatible_client_id, scopes, created_at, expires_at)
       VALUES ('\\x00', '${randomUUID()}', '${randomUUID()}', '{bookkeeping}', pg_catalog.now(), pg_catalog.now())`,
    ],
    ["give a compatible access token a longer life", "UPDATE access.compatible_access_tokens SET expires_at = 'infinity'"],
    ["read the compatible refresh tokens", "SELECT * FROM access.compatible_refresh_tokens"],
    ["use a compatible refresh token by hand", "UPDATE access.compatible_refresh_tokens SET used_at = pg_catalog.clock_timestamp()"],
    ["delete the compatible refresh tokens", "DELETE FROM access.compatible_refresh_tokens"],
    [
      "call the rule of a refresh token that is still taken",
      "SELECT access.compatible_refresh_token_lives(NULL::access.compatible_refresh_tokens, pg_catalog.now(), pg_catalog.now())",
    ],
    ["stop a grant's tokens by its id", `SELECT access.stop_compatible_grant('${randomUUID()}', pg_catalog.now())`],
    // The rekey command runs as the owner (migration 0014): the app lists no sealed value, moves none, counts no key's rows and retires no key id.
    ["list every person's sealed values, as only the rekey command does", "SELECT * FROM access.sealed_values_to_move(0)"],
    ["move a sealed value, as only the rekey command does", `SELECT access.move_sealed_value('totp-secret', '${randomUUID()}', '\\x0100', '\\x0101')`],
    ["count the rows that need each install key, as only the rekey command does", "SELECT * FROM access.install_key_needs(pg_catalog.now())"],
    ["retire an install key, as only the rekey command does", "SELECT access.retire_install_key(1, 2, pg_catalog.now())"],
  ])("refuses the app to %s", async (_case, sql) => {
    await expectError(app.query(sql), INSUFFICIENT_PRIVILEGE);
  });

  it("refuses the app to read past row level security", async () => {
    await app.query("SET row_security = off");
    try {
      await expectError(
        inTransaction(app, { company }, () => app.query("SELECT * FROM ledger.companies")),
        INSUFFICIENT_PRIVILEGE,
        /query would be affected by row-level security policy/,
      );
    } finally {
      await app.query("RESET row_security");
    }
  });

  it("gives the app exactly the privileges each table needs, and a reader only SELECT", async () => {
    const tables = await guardedRelations(owner);
    expect([...tables].sort()).toEqual(Object.keys(APP_PRIVILEGES).sort());
    for (const [role, wanted] of [
      ["nortfox_app", APP_PRIVILEGES],
      ["nortfox_test_reader_a", READER_PRIVILEGES],
    ] as const) {
      for (const table of tables) {
        const found = await owner.query<{ privilege: string }>(
          "SELECT p AS privilege FROM pg_catalog.unnest($3::text[]) AS p WHERE pg_catalog.has_table_privilege($1, $2, p) ORDER BY 1",
          [role, table, TABLE_PRIVILEGES],
        );
        expect(found.rows.map((row) => row.privilege), `${role} on ${table}`).toEqual(wanted[table]);
      }
      // The tenant id and the user number come from sequences that only the database's triggers draw from.
      for (const name of ["ledger.database_number_seq", "access.user_number_seq"]) {
        const sequence = await owner.query<{ may: boolean }>("SELECT pg_catalog.has_sequence_privilege($1, $2, 'USAGE, SELECT, UPDATE') AS may", [role, name]);
        expect(sequence.rows[0]?.may, `${role} on ${name}`).toBe(false);
      }
    }
  });

  it("gives the app UPDATE of access.identities by column, on every column but the time BankID was turned on and the user number, and no other privilege by column", async () => {
    const found = await owner.query<{ relation: string; column: string; grantee: string; privilege: string }>(
      `SELECT c.oid::pg_catalog.regclass::text AS relation, a.attname::text AS column, pg_catalog.pg_get_userbyid(g.grantee)::text AS grantee, g.privilege_type AS privilege
       FROM pg_catalog.pg_class AS c
       JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
       CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS g
       WHERE g.grantee <> c.relowner AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       ORDER BY 1, a.attnum, 3, 4`,
    );
    expect(found.rows).toEqual(IDENTITY_UPDATE_COLUMNS.map((column) => ({ relation: "access.identities", column, grantee: "nortfox_app", privilege: "UPDATE" })));
  });

  it("makes no runtime role, nor the owner, a superuser, or able to make roles or databases, replicate or bypass row level security", async () => {
    const found = await app.query<{
      name: string;
      super: boolean;
      createrole: boolean;
      createdb: boolean;
      replication: boolean;
      bypassrls: boolean;
      login: boolean;
      inherit: boolean;
    }>(`
      SELECT rolname::text AS name, rolsuper AS super, rolcreaterole AS createrole, rolcreatedb AS createdb,
        rolreplication AS replication, rolbypassrls AS bypassrls, rolcanlogin AS login, rolinherit AS inherit
      FROM pg_catalog.pg_roles
      WHERE rolname IN ('nortfox_owner', 'nortfox_app', 'nortfox_reader')
        OR oid IN (SELECT m.member FROM pg_catalog.pg_auth_members AS m WHERE m.roleid = 'nortfox_reader'::pg_catalog.regrole)
      ORDER BY 1`);
    const none = { super: false, createrole: false, createdb: false, replication: false, bypassrls: false };
    expect(found.rows).toEqual([
      { name: "nortfox_app", ...none, login: true, inherit: false },
      { name: "nortfox_owner", ...none, login: true, inherit: true },
      { name: "nortfox_reader", ...none, login: false, inherit: false },
      { name: "nortfox_test_reader_a", ...none, login: true, inherit: true },
      { name: "nortfox_test_reader_b", ...none, login: true, inherit: true },
      { name: "nortfox_test_reader_c", ...none, login: true, inherit: true },
    ]);
  });

  it("makes the app, the owner and the reader group members of no role, and each reader role a member of the group that cannot SET ROLE to it", async () => {
    const found = await app.query<{ member: string; granted: string; inherit: boolean; set: boolean; admin: boolean }>(`
      SELECT member.rolname::text AS member, granted.rolname::text AS granted,
        m.inherit_option AS inherit, m.set_option AS set, m.admin_option AS admin
      FROM pg_catalog.pg_auth_members AS m
      JOIN pg_catalog.pg_roles AS member ON member.oid = m.member
      JOIN pg_catalog.pg_roles AS granted ON granted.oid = m.roleid
      WHERE member.rolname IN ('nortfox_owner', 'nortfox_app', 'nortfox_reader')
        OR granted.rolname IN ('nortfox_owner', 'nortfox_app', 'nortfox_reader')
      ORDER BY 1, 2`);
    expect(found.rows).toEqual([
      { member: "nortfox_test_reader_a", granted: "nortfox_reader", inherit: true, set: false, admin: false },
      { member: "nortfox_test_reader_b", granted: "nortfox_reader", inherit: true, set: false, admin: false },
      { member: "nortfox_test_reader_c", granted: "nortfox_reader", inherit: true, set: false, admin: false },
    ]);
  });

  /** The routines of ours, in any schema, that `role` may run, by name. */
  async function callableBy(role: string): Promise<string[]> {
    const found = await owner.query<{ name: string }>(
      `SELECT DISTINCT n.nspname || '.' || p.proname AS name
       FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE ${OUR_ROUTINES} AND pg_catalog.has_function_privilege($1, p.oid, 'EXECUTE')
       ORDER BY 1`,
      [role],
    );
    return found.rows.map((row) => row.name);
  }

  it("lets the app and a reader call only the functions they need", async () => {
    for (const [role, wanted] of Object.entries(CALLABLE_FUNCTIONS)) {
      expect(await callableBy(role), role).toEqual(wanted);
    }
  });

  it("counts a routine of ours in any schema, and leaves out the extensions' and PostgreSQL's own", async () => {
    await owner.query("BEGIN");
    try {
      await owner.query(`
        CREATE FUNCTION public.work_in() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp RETURN (SELECT 'x');
        GRANT EXECUTE ON FUNCTION public.work_in() TO nortfox_app;`);
      expect(await callableBy("nortfox_app")).toEqual([...(CALLABLE_FUNCTIONS["nortfox_app"] ?? []), "public.work_in"]);
    } finally {
      await owner.query("ROLLBACK");
    }
    // btree_gist's functions are in public, and the app may run them.
    const extension = await owner.query<{ count: bigint }>(
      `SELECT count(*) AS count FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND pg_catalog.has_function_privilege('nortfox_app', p.oid, 'EXECUTE')`,
    );
    expect(extension.rows[0]?.count).toBeGreaterThan(0n);
  });

  it("opens no function of ours to PUBLIC, pins each one's search path, and runs each trigger with the owner's rights", async () => {
    const found = await owner.query<{ name: string; owner: string; public: boolean; config: string[] | null; trigger: boolean; definer: boolean }>(`
      SELECT n.nspname || '.' || p.proname AS name, pg_catalog.pg_get_userbyid(p.proowner)::text AS owner,
        EXISTS (
          SELECT FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS a WHERE a.grantee = 0
        ) AS public,
        p.proconfig AS config, p.prorettype = 'pg_catalog.trigger'::pg_catalog.regtype AS trigger, p.prosecdef AS definer
      FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
      WHERE ${OUR_ROUTINES}
      ORDER BY 1`);
    expect(found.rows.filter((row) => row.trigger).length).toBeGreaterThan(0);
    for (const row of found.rows) {
      expect(row, row.name).toMatchObject({ owner: "nortfox_owner", public: false, config: ["search_path=pg_catalog, pg_temp"] });
      if (row.trigger) {
        expect(row.definer, row.name).toBe(true);
      }
    }
  });

  it.each([
    ["lo_creat", "SELECT pg_catalog.lo_creat(-1)"],
    ["lo_create", "SELECT pg_catalog.lo_create(0)"],
    ["lo_from_bytea", "SELECT pg_catalog.lo_from_bytea(0, '\\x6e6f7274666f78'::bytea)"],
  ])("refuses the app, a reader and the owner a large object, which no table, policy or history would hold: %s", async (_name, sql) => {
    const reader = await db.connect("readerA");
    for (const client of [app, reader, owner]) {
      await expectError(client.query(sql), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
    }
    const admin = await db.admin();
    const found = await admin.query<{ count: bigint }>("SELECT count(*) AS count FROM pg_catalog.pg_largeobject_metadata");
    expect(found.rows[0]?.count).toBe(0n);
  });

  it.each([
    ["as text", "SELECT pg_catalog.pg_logical_emit_message(false, 'nortfox', 'made-up bytes')"],
    ["as bytes", "SELECT pg_catalog.pg_logical_emit_message(true, 'nortfox', '\\x6e6f7274666f78'::bytea, false)"],
  ])(
    "refuses the app, a reader and the owner a message in the WAL, which the backups would keep outside every table: %s",
    async (_name, sql) => {
      const reader = await db.connect("readerA");
      for (const client of [app, reader, owner]) {
        await expectError(client.query(sql), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_logical_emit_message/);
      }
    },
  );

  // The ledger's triggers take an advisory lock for each company, its turn
  // (ledger.take_turn). A role that held a company's key could stop its
  // bookings, so db/database.sql leaves advisory locks to the owner alone.
  it("lets no role of ours but the owner take an advisory lock, which could hold a company's turn, and the owner only the ones it takes", async () => {
    const found = await owner.query<{ name: string; app: boolean; reader: boolean; owner: boolean }>(`
      SELECT p.oid::pg_catalog.regprocedure::text AS name,
        pg_catalog.has_function_privilege('nortfox_app', p.oid, 'EXECUTE') AS app,
        pg_catalog.has_function_privilege('nortfox_test_reader_a', p.oid, 'EXECUTE') AS reader,
        pg_catalog.has_function_privilege('nortfox_owner', p.oid, 'EXECUTE') AS owner
      FROM pg_catalog.pg_proc AS p
      WHERE p.pronamespace = 'pg_catalog'::pg_catalog.regnamespace AND p.proname LIKE '%advisory%'`);
    expect(found.rows.length).toBe(21);
    expect(found.rows.filter((row) => row.app || row.reader)).toEqual([]);
    expect(
      found.rows
        .filter((row) => row.owner)
        .map((row) => row.name)
        .sort(),
    ).toEqual(["pg_advisory_lock(bigint)", "pg_advisory_unlock(bigint)", "pg_advisory_xact_lock(integer,integer)", "pg_advisory_xact_lock_shared(integer,integer)"]);
    const reader = await db.connect("readerA");
    for (const client of [app, reader]) {
      for (const sql of ["SELECT pg_catalog.pg_advisory_lock(4646210, 1)", "SELECT pg_catalog.pg_try_advisory_lock_shared(1)", "SELECT pg_catalog.pg_advisory_xact_lock(1)"]) {
        await expectError(client.query(sql), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_(try_)?advisory/);
      }
    }
  });

  // The company's turn is an advisory lock on the hash of the company's id.
  // pg_locks, and pg_lock_status() under it, would show it to every role
  // while it is held, with its mode and its transaction: when each other
  // company books, and when it changes a lock. Three more functions read the
  // same locks and show which backend waits for which: with the ids of the
  // transactions in pg_stat_activity, a reader would see which open
  // transactions belong to one company, that one of them took the turn
  // alone, and, from pg_xact_status(), whether it committed. So
  // db/database.sql closes all five.
  it("refuses the app, a reader and the owner pg_locks, and the functions that show which backend waits for which, which would show another company's turn while it changes", async () => {
    const changer = await db.connect("app");
    const reader = await db.connect("readerA");
    const admin = await db.admin();
    const other = await addCompany(changer);
    // A connection of its own, ended below, so the file holds no more at once.
    const waiter = await connectAs("nortfox_app", db.name);
    let waiting: Promise<unknown> | undefined;
    await begin(changer, { company: other, actor, kind: "user" });
    try {
      // A change of the automatic lock takes the company's turn alone, and a
      // second one in the same company waits for it.
      await changer.query("UPDATE ledger.automatic_locks SET notice_days = notice_days");
      const holder = await backendPid(changer);
      const waits = await backendPid(waiter);
      await begin(waiter, { company: other, actor, kind: "user" });
      waiting = waiter.query("UPDATE ledger.automatic_locks SET notice_days = notice_days");
      await untilWaitingForLock(admin, waits);
      for (const client of [app, reader, owner]) {
        await expectError(client.query("SELECT classid, objid, mode FROM pg_catalog.pg_locks WHERE locktype = 'advisory'"), INSUFFICIENT_PRIVILEGE, /permission denied for view pg_locks/);
        await expectError(client.query("SELECT classid, objid, mode FROM pg_catalog.pg_lock_status()"), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_lock_status/);
        await expectError(client.query("SELECT pg_catalog.pg_blocking_pids($1)", [waits]), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_blocking_pids/);
        await expectError(
          client.query("SELECT pg_catalog.pg_safe_snapshot_blocking_pids($1)", [waits]),
          INSUFFICIENT_PRIVILEGE,
          /permission denied for function pg_safe_snapshot_blocking_pids/,
        );
        await expectError(
          client.query("SELECT pg_catalog.pg_isolation_test_session_is_blocked($1, $2)", [waits, [holder]]),
          INSUFFICIENT_PRIVILEGE,
          /permission denied for function pg_isolation_test_session_is_blocked/,
        );
      }
      // The superuser still sees the turn, and who waits for it.
      const turns = await admin.query<{ mode: string; granted: boolean }>(
        `SELECT mode, granted FROM pg_catalog.pg_locks
         WHERE locktype = 'advisory' AND classid = 4646210 AND database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = $1)
         ORDER BY granted DESC`,
        [db.name],
      );
      expect(turns.rows).toEqual([
        { mode: "ExclusiveLock", granted: true },
        { mode: "ExclusiveLock", granted: false },
      ]);
      const blocking = await admin.query<{ pids: number[] }>("SELECT pg_catalog.pg_blocking_pids($1) AS pids", [waits]);
      expect(blocking.rows).toEqual([{ pids: [holder] }]);
    } finally {
      await changer.query("ROLLBACK");
      await waiting;
      await waiter.query("ROLLBACK");
      await waiter.end();
    }
    const privileges = await admin.query<{ who: string; view: boolean; fn: string[] }>(
      `SELECT who, pg_catalog.has_table_privilege(who, 'pg_catalog.pg_locks', 'SELECT') AS view,
         ARRAY(SELECT fn FROM pg_catalog.unnest($2::text[]) AS fn WHERE pg_catalog.has_function_privilege(who, fn, 'EXECUTE') ORDER BY 1) AS fn
       FROM pg_catalog.unnest($1::text[]) AS who ORDER BY 1`,
      [["nortfox_app", "nortfox_owner", "nortfox_reader", "nortfox_test_reader_a"], LOCK_FUNCTIONS],
    );
    expect(privileges.rows.filter((row) => row.view || row.fn.length > 0)).toEqual([]);
  });

  // A limit that db/README.md states. PostgreSQL lets every role set its own
  // defaults, for the cluster or in any database of it, one it may not
  // connect to too, and has no privilege to take that away. So a reader can
  // keep some text of its own in the cluster's catalog, outside the ledger.
  // Only PostgreSQL's own settings that any role may set take it: a setting
  // of ours is refused, and so are another role's defaults. A superuser sees
  // them, and clears every one by the steps of db/README.md. The reader here
  // is a role of this test's own: a run that stops in the middle leaves no
  // setting on a role that the next run uses, and its setup drops the role.
  it("lets a reader keep text only in its own role's defaults, in any database, which a superuser sees and clears by the steps of db/README.md", async () => {
    const admin = await db.admin();
    const role = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    // A database of the cluster that the reader may not connect to, as postgres and template1 are in an install.
    const closed = `${PREFIX}${inject("nortfoxRun")}_closed_${randomBytes(4).toString("hex")}`;
    const stored = "'stored by a reader, one', 'two'";
    const settingsOf = async (): Promise<string[]> => {
      const found = await admin.query<{ setting: string }>(
        `SELECT CASE WHEN s.setdatabase = 0 THEN 'every database' WHEN d.datname = $2 THEN 'ledger' ELSE 'closed' END || ': ' || c.setting AS setting
         FROM pg_catalog.pg_db_role_setting AS s
         LEFT JOIN pg_catalog.pg_database AS d ON d.oid = s.setdatabase
         CROSS JOIN LATERAL pg_catalog.unnest(s.setconfig) AS c (setting)
         WHERE s.setrole = $1::pg_catalog.regrole ORDER BY 1`,
        [role, db.name],
      );
      return found.rows.map((row) => row.setting);
    };
    try {
      await makeReaderRole(admin, role);
      await admin.query(`CREATE DATABASE ${closed}`);
      const inClosed = await adminClient(closed);
      try {
        await inClosed.query(readFileSync(OTHER_DATABASES_FILE, "utf8"));
      } finally {
        await inClosed.end();
      }
      await expectError(connectAs(role, closed), INSUFFICIENT_PRIVILEGE, /permission denied for database/);
      const reader = await connectAs(role, db.name);
      try {
        await reader.query(`ALTER ROLE CURRENT_USER IN DATABASE ${db.name} SET search_path = ${stored}`);
        await reader.query(`ALTER ROLE CURRENT_USER IN DATABASE ${closed} SET search_path = 'kept where it cannot connect'`);
        await reader.query("ALTER ROLE CURRENT_USER SET search_path = 'kept for every database'");
        await expectError(reader.query(`ALTER ROLE CURRENT_USER IN DATABASE ${db.name} SET nortfox.company_id = '${company}'`), INSUFFICIENT_PRIVILEGE);
        await expectError(reader.query(`ALTER ROLE nortfox_test_reader_b IN DATABASE ${db.name} SET search_path = ${stored}`), INSUFFICIENT_PRIVILEGE);
      } finally {
        await reader.end();
      }
      expect(await settingsOf()).toEqual([
        'closed: search_path="kept where it cannot connect"',
        'every database: search_path="kept for every database"',
        'ledger: search_path="stored by a reader, one", two',
      ]);
      await admin.query(readmeSql("To clear a reader's role settings,").replaceAll("example_reader", role));
      expect(await settingsOf()).toEqual([]);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${closed} WITH (FORCE)`);
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
    }
  });

  // A second limit that db/README.md states. Every role may set default
  // privileges for the objects it would make, with any roles as grantees,
  // and PostgreSQL has no privilege to take that away. A reader has the
  // privileges of the group nortfox_reader, so it may set the group's too.
  // No role but the owner can make an object, and no role can make one as
  // the group, so such an entry changes no rule. But it stays in the ledger
  // database's own catalog, and it holds the roles it names: DROP ROLE
  // refuses them until a superuser runs DROP OWNED BY, as the removal steps
  // in db/README.md do. The group's entries name the group, not the reader
  // that set them, so DROP OWNED BY the reader leaves them: the removal steps
  // set them back to PostgreSQL's defaults, which removes them.
  it("lets a reader keep default privileges of its own and of the group nortfox_reader, which hold it and the roles they name until the removal steps of db/README.md run", async () => {
    const admin = await db.admin();
    const reader = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    const named = `${reader}_named`;
    const entries = async (): Promise<string[]> => {
      const found = await admin.query<{ entry: string }>(
        `SELECT pg_catalog.pg_get_userbyid(d.defaclrole) || ' ' || d.defaclobjtype::text || ' ' || COALESCE(n.nspname, '*') || ' ' || d.defaclacl::text COLLATE "C" AS entry
         FROM pg_catalog.pg_default_acl AS d LEFT JOIN pg_catalog.pg_namespace AS n ON n.oid = d.defaclnamespace
         WHERE pg_catalog.pg_get_userbyid(d.defaclrole) IN ($1, $2, 'nortfox_reader') ORDER BY 1`,
        [reader, named],
      );
      return found.rows.map((row) => row.entry);
    };
    try {
      await makeReaderRole(admin, reader);
      await makeReaderRole(admin, named);
      await inTransaction(owner, { company, actor, kind: "system" }, () => owner.query(BIND, [company, reader]));
      const client = await connectAs(reader, db.name);
      try {
        await client.query(`ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT ON TABLES TO ${named}, nortfox_app`);
        await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA audit GRANT USAGE ON TYPES TO ${named}`);
        // The group's too, of every kind: grants in a schema and for every
        // schema, with a grant option, and revokes from PUBLIC and from the
        // group itself. Each entry also names a role that stays, or lacks a
        // privilege that PostgreSQL gives by default, so it outlives DROP
        // OWNED BY the reader that is removed first, and the group's steps
        // must clear it.
        await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader IN SCHEMA ledger GRANT ALL ON TABLES TO nortfox_app, nortfox_owner, ${named}`);
        await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader GRANT USAGE ON TYPES TO ${named}`);
        await client.query("ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader REVOKE USAGE ON TYPES FROM PUBLIC");
        await client.query("ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC");
        await client.query("ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader REVOKE ALL ON TABLES FROM nortfox_reader");
        await client.query("ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader GRANT SELECT ON SEQUENCES TO nortfox_app WITH GRANT OPTION");
        await client.query("ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader GRANT CREATE ON SCHEMAS TO PUBLIC");
        await client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader GRANT SELECT ON LARGE OBJECTS TO ${named}, nortfox_app`);
        // Never for another role.
        await expectError(client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_owner GRANT SELECT ON TABLES TO ${named}`), INSUFFICIENT_PRIVILEGE);
        await expectError(client.query(`ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_test_reader_b GRANT SELECT ON TABLES TO ${named}`), INSUFFICIENT_PRIVILEGE);
      } finally {
        await client.end();
      }
      // The entries for every schema also keep the role's own privileges on what it would make.
      expect(await entries()).toEqual([
        `nortfox_reader L * {nortfox_app=r/nortfox_reader,nortfox_reader=rw/nortfox_reader,${named}=r/nortfox_reader}`,
        "nortfox_reader S * {nortfox_app=r*/nortfox_reader,nortfox_reader=rwU/nortfox_reader}",
        `nortfox_reader T * {nortfox_reader=U/nortfox_reader,${named}=U/nortfox_reader}`,
        "nortfox_reader f * {nortfox_reader=X/nortfox_reader}",
        "nortfox_reader n * {=C/nortfox_reader,nortfox_reader=UC/nortfox_reader}",
        "nortfox_reader r * {}",
        `nortfox_reader r ledger {nortfox_owner=arwdDxtm/nortfox_reader,nortfox_app=arwdDxtm/nortfox_reader,${named}=arwdDxtm/nortfox_reader}`,
        `${reader} T audit {${named}=U/${reader}}`,
        `${reader} r * {nortfox_app=ar/${reader},${reader}=arwdDxtm/${reader},${named}=ar/${reader}}`,
      ]);
      // A reader's entries hold the reader, and an entry that names another
      // reader holds that one too.
      await expectError(admin.query(`DROP ROLE ${named}`), DEPENDENT_OBJECTS_STILL_EXIST);
      await expectError(admin.query(`DROP ROLE ${reader}`), DEPENDENT_OBJECTS_STILL_EXIST);
      await removeReader(admin, named, async () => {
        // DROP OWNED BY the reader takes it out of the group's entries, but
        // leaves an entry of each kind for the group's steps to clear.
        expect(await entries()).toEqual([
          "nortfox_reader L * {nortfox_app=r/nortfox_reader,nortfox_reader=rw/nortfox_reader}",
          "nortfox_reader S * {nortfox_app=r*/nortfox_reader,nortfox_reader=rwU/nortfox_reader}",
          "nortfox_reader T * {nortfox_reader=U/nortfox_reader}",
          "nortfox_reader f * {nortfox_reader=X/nortfox_reader}",
          "nortfox_reader n * {=C/nortfox_reader,nortfox_reader=UC/nortfox_reader}",
          "nortfox_reader r * {}",
          "nortfox_reader r ledger {nortfox_owner=arwdDxtm/nortfox_reader,nortfox_app=arwdDxtm/nortfox_reader}",
          `${reader} r * {nortfox_app=ar/${reader},${reader}=arwdDxtm/${reader}}`,
        ]);
      });
      expect(await entries()).toEqual([`${reader} r * {nortfox_app=ar/${reader},${reader}=arwdDxtm/${reader}}`]);
      await removeReader(admin, reader);
      expect(await entries()).toEqual([]);
      const left = await admin.query("SELECT FROM pg_catalog.pg_roles WHERE rolname IN ($1, $2)", [reader, named]);
      expect(left.rows).toEqual([]);
      expect(await readBindings()).toEqual([]);
      // The group keeps every privilege that was granted to it.
      const kept = await admin.query<{ may: boolean }>("SELECT pg_catalog.has_table_privilege('nortfox_reader', 'ledger.companies', 'SELECT') AS may");
      expect(kept.rows).toEqual([{ may: true }]);
    } finally {
      for (const role of [named, reader]) {
        const exists = await admin.query("SELECT FROM pg_catalog.pg_roles WHERE rolname = $1", [role]);
        if (exists.rows.length > 0) {
          await admin.query(`DROP OWNED BY ${role}`);
          await admin.query(`DROP ROLE ${role}`);
        }
      }
      await inTransaction(owner, { company, actor, kind: "system" }, () => owner.query("DELETE FROM ledger.reader_roles"));
    }
  });

  it("keeps the large objects, the WAL messages, the advisory locks, pg_locks and the functions that show which backend waits for which closed when db/database.sql runs again", async () => {
    const admin = await db.admin();
    await admin.query(readFileSync(DATABASE_FILE, "utf8"));
    await expectError(app.query("SELECT pg_catalog.lo_create(0)"), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
    await expectError(app.query("SELECT pg_catalog.pg_logical_emit_message(false, 'nortfox', 'x')"), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
    await expectError(app.query("SELECT pg_catalog.pg_advisory_lock(1)"), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
    await expectError(app.query("SELECT FROM pg_catalog.pg_locks"), INSUFFICIENT_PRIVILEGE, /permission denied for view pg_locks/);
    await expectError(app.query("SELECT FROM pg_catalog.pg_lock_status()"), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_lock_status/);
    await expectError(app.query("SELECT pg_catalog.pg_blocking_pids(1)"), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_blocking_pids/);
    await expectError(app.query("SELECT pg_catalog.pg_safe_snapshot_blocking_pids(1)"), INSUFFICIENT_PRIVILEGE, /permission denied for function pg_safe_snapshot_blocking_pids/);
    await expectError(
      app.query("SELECT pg_catalog.pg_isolation_test_session_is_blocked(1, '{}')"),
      INSUFFICIENT_PRIVILEGE,
      /permission denied for function pg_isolation_test_session_is_blocked/,
    );
  });

  it("lets no role of ours connect to another database of the cluster once db/other-databases.sql has run in it, as an install's first start runs it in postgres and template1", async () => {
    const admin = await adminClient();
    // A database with PostgreSQL's own privileges, as postgres and template1 come.
    const other = `${PREFIX}${inject("nortfoxRun")}_other_${randomBytes(4).toString("hex")}`;
    const roles = ["nortfox_owner", "nortfox_app", "nortfox_test_reader_a"];
    /** What each of our roles gets when it connects to the other database: "connected", or the error's code. */
    const connections = async (): Promise<string[]> =>
      Promise.all(
        roles.map(async (role) => {
          try {
            const client = await connectAs(role, other);
            await client.end();
            return "connected";
          } catch (error) {
            return String((error as { code?: unknown }).code);
          }
        }),
      );
    try {
      await admin.query(`CREATE DATABASE ${other}`);
      expect(await connections()).toEqual(["connected", "connected", "connected"]);
      const inOther = await adminClient(other);
      try {
        await inOther.query(readFileSync(DATABASE_FILE, "utf8"));
        await inOther.query(readFileSync(OTHER_DATABASES_FILE, "utf8"));
        // Safe to run again.
        await inOther.query(readFileSync(OTHER_DATABASES_FILE, "utf8"));
        const privileges = await inOther.query<{ who: string; may: boolean }>(
          `SELECT who, pg_catalog.has_database_privilege(who, pg_catalog.current_database(), 'CONNECT, TEMPORARY') AS may
           FROM pg_catalog.unnest($1::text[]) AS who ORDER BY 1`,
          [[...roles, "nortfox_reader"]],
        );
        expect(privileges.rows.filter((row) => row.may)).toEqual([]);
      } finally {
        await inOther.end();
      }
      expect(await connections()).toEqual([INSUFFICIENT_PRIVILEGE, INSUFFICIENT_PRIVILEGE, INSUFFICIENT_PRIVILEGE]);
      // The superuser still connects.
      const again = await adminClient(other);
      await again.end();
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${other} WITH (FORCE)`);
      await admin.end();
    }
  });

  /** The companies that `role` reads, in a connection of its own. */
  async function readBy(role: string): Promise<string[]> {
    const reader = await connectAs(role, db.name);
    try {
      return (await reader.query<{ company_id: string }>("SELECT company_id FROM ledger.companies")).rows.map((row) => row.company_id);
    } finally {
      await reader.end();
    }
  }

  const BIND = "INSERT INTO ledger.reader_roles AS t (company_id, role_oid) VALUES ($1, $2::pg_catalog.regrole) RETURNING pg_catalog.to_jsonb(t) AS row";

  /** The names of the company's reader bindings, read as the owner. */
  async function readBindings(): Promise<string[]> {
    return inTransaction(owner, { company }, async () =>
      (await owner.query<{ name: string }>("SELECT role_name AS name FROM ledger.reader_roles ORDER BY 1")).rows.map((row) => row.name),
    );
  }

  /**
   * Removes the reader `role` by the steps that db/README.md gives: the
   * owner's statements, with the company and an actor set, then the
   * superuser's, as `admin` in the ledger database, and last the
   * superuser's steps that clear the group's default privileges.
   * `beforeGroupSteps`, if given, runs just before those last steps.
   */
  async function removeReader(admin: Client, role: string, beforeGroupSteps?: () => Promise<void>): Promise<void> {
    const steps = readmeSql("To remove a reader,");
    const [asOwner = "", asSuperuser = ""] = steps.replaceAll("example_reader", role).split(/^-- then, as a superuser.*$/m);
    const statements = (sql: string): string[] =>
      sql
        .split("\n")
        .filter((line) => !line.startsWith("--"))
        .join("\n")
        .split(";")
        .map((statement) => statement.trim())
        .filter((statement) => statement !== "");
    expect(statements(asOwner).length).toBeGreaterThan(0);
    expect(statements(asSuperuser).length).toBeGreaterThan(0);
    await inTransaction(owner, { company, actor, kind: "system" }, async () => {
      for (const statement of statements(asOwner)) {
        await owner.query(statement);
      }
    });
    for (const statement of statements(asSuperuser)) {
      await admin.query(statement);
    }
    await beforeGroupSteps?.();
    await admin.query(readmeSql("To clear the default privileges of the group `nortfox_reader`,"));
  }

  it("binds a reader role by its oid and its name: a role made again with the name, another role renamed to it, or the bound role renamed, reads nothing until the owner binds it", async () => {
    const admin = await db.admin();
    const name = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    const renamed = `${name}_old`;
    try {
      await makeReaderRole(admin, name);
      await inTransaction(owner, { company, actor, kind: "system" }, () => owner.query(BIND, [company, name]));
      expect(await readBy(name)).toEqual([company]);
      // The bound role, renamed, and then given its name back.
      await admin.query(`ALTER ROLE ${name} RENAME TO ${renamed}`);
      expect(await readBy(renamed)).toEqual([]);
      await admin.query(`ALTER ROLE ${renamed} RENAME TO ${name}`);
      expect(await readBy(name)).toEqual([company]);
      // Dropped and made again with the same name, as a superuser would.
      await admin.query(`DROP ROLE ${name}`);
      await makeReaderRole(admin, name);
      expect(await readBy(name)).toEqual([]);
      // Another role, renamed to the name.
      await admin.query(`DROP ROLE ${name}`);
      await makeReaderRole(admin, renamed);
      await admin.query(`ALTER ROLE ${renamed} RENAME TO ${name}`);
      expect(await readBy(name)).toEqual([]);
    } finally {
      await admin.query(`DROP ROLE IF EXISTS ${name}`);
      await admin.query(`DROP ROLE IF EXISTS ${renamed}`);
    }
  });

  it("gives nothing to a role that gets the oid of a binding that a dump of another cluster brought, and lets the owner delete such bindings and bind again", async () => {
    const admin = await db.admin();
    const old = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    const landed = `${old}_new`;
    try {
      // In the old cluster: the role `old`, bound to the company.
      await makeReaderRole(admin, old);
      const bound = await inTransaction(owner, { company, actor, kind: "system" }, async () =>
        (await owner.query<{ row: Record<string, unknown> }>(BIND, [company, old])).rows[0]?.row,
      );
      // The dump holds that row as it was. In the new cluster another role,
      // `landed`, gets the oid it holds. pg_restore loads the rows before it
      // makes the triggers, so none runs.
      await makeReaderRole(admin, landed);
      const oid = (await admin.query<{ oid: string }>("SELECT $1::pg_catalog.regrole::pg_catalog.oid::text AS oid", [landed])).rows[0]?.oid;
      await admin.query("BEGIN");
      try {
        await admin.query("SET LOCAL session_replication_role = replica");
        await admin.query("INSERT INTO ledger.reader_roles SELECT * FROM pg_catalog.jsonb_populate_record(NULL::ledger.reader_roles, $1)", [
          { ...bound, id: randomUUID(), role_oid: oid },
        ]);
        await admin.query("COMMIT");
      } catch (error) {
        await admin.query("ROLLBACK");
        throw error;
      }
      expect(await readBy(landed)).toEqual([]);
      // The owner deletes the company's bindings, as db/README.md says to after
      // such a restore, and binds the role again.
      await inTransaction(owner, { company, actor, kind: "system" }, () => owner.query("DELETE FROM ledger.reader_roles"));
      await inTransaction(owner, { company, actor, kind: "system" }, () => owner.query(BIND, [company, landed]));
      expect(await readBy(landed)).toEqual([company]);
      await inTransaction(owner, { company, actor, kind: "system" }, () => owner.query("DELETE FROM ledger.reader_roles"));
    } finally {
      await admin.query(`DROP ROLE IF EXISTS ${old}`);
      await admin.query(`DROP ROLE IF EXISTS ${landed}`);
    }
  });

  it("writes a binding's role name itself, from the role its oid names, refuses one that is given, and never lets the oid or the name change", async () => {
    const admin = await db.admin();
    const name = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    const settings = { company, actor, kind: "system" } as const;
    try {
      await makeReaderRole(admin, name);
      await expectRefusal(
        inTransaction(owner, settings, () =>
          owner.query("INSERT INTO ledger.reader_roles (company_id, role_oid, role_name) VALUES ($1, $2::pg_catalog.regrole, $2)", [company, name]),
        ),
        "immutable_field",
        { field: "role_name", operation: "create" },
      );
      const bound = await inTransaction(owner, settings, async () => (await owner.query<{ row: Record<string, unknown> }>(BIND, [company, name])).rows[0]?.row);
      expect(bound?.["role_name"]).toBe(name);
      for (const [set, field] of [
        ["role_oid = 'nortfox_test_reader_c'::pg_catalog.regrole", "role_oid"],
        ["role_name = 'nortfox_test_reader_c'", "role_name"],
      ] as const) {
        await expectRefusal(
          inTransaction(owner, settings, () => owner.query(`UPDATE ledger.reader_roles SET ${set} WHERE id = $1`, [bound?.["id"]])),
          "immutable_field",
          { field, operation: "update" },
        );
      }
      // An oid that names no role gives no name, and the NOT NULL refuses it.
      await expectError(
        inTransaction(owner, settings, () => owner.query("INSERT INTO ledger.reader_roles (company_id, role_oid) VALUES ($1, 0)", [company])),
        "23502",
        /role_name/,
      );
      await inTransaction(owner, settings, () => owner.query("DELETE FROM ledger.reader_roles"));
    } finally {
      await admin.query(`DROP ROLE IF EXISTS ${name}`);
    }
  });

  it("puts a wrong attribute or membership right when db/roles.sql runs again", async () => {
    const admin = await db.admin();
    const roles = readFileSync(ROLES_FILE, "utf8");
    try {
      await admin.query("ALTER ROLE nortfox_app CREATEDB");
      await admin.query("GRANT nortfox_reader TO nortfox_app");
      await admin.query(roles);
      const found = await admin.query<{ createdb: boolean; memberships: bigint }>(`
        SELECT r.rolcreatedb AS createdb, (SELECT count(*) FROM pg_catalog.pg_auth_members AS m WHERE m.member = r.oid) AS memberships
        FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'nortfox_app'`);
      expect(found.rows).toEqual([{ createdb: false, memberships: 0n }]);
    } finally {
      await admin.query(roles);
    }
  });
});
