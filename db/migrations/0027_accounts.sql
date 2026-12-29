-- SPDX-License-Identifier: AGPL-3.0-only
--
-- The chart of accounts (slice 3a; the issue of slice 3a holds the terms).
-- See db/README.md, the sections Fiscal years and periods, Accounts, Chart
-- templates, Refusals and The schema access.
--
-- 0003 made an account a number, a name and whether it is active. This
-- migration gives it the rest of its fields, and refuses to deactivate an
-- account that a voucher of its fiscal year holds a row on. It adds the
-- install's VAT codes and its chart templates, and fills a new year's chart
-- from a template.
--
-- An account belongs to one fiscal year, so each rule here is about the
-- account's own year: a voucher of another year locks nothing.

-- One reason more -----------------------------------------------------------------------------
--
-- The list of the reasons, 0012's with account_used: an account that a
-- voucher holds a row on stays active. NF021 to NF049 are the rules that a
-- request can break.
CREATE OR REPLACE FUNCTION ledger.refusal_reasons() RETURNS TABLE (reason text, code text)
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT v.column1, v.column2
  FROM (VALUES
    ('unbalanced', 'NF001'),
    ('too_few_rows', 'NF002'),
    ('account_missing', 'NF003'),
    ('account_inactive', 'NF004'),
    ('series_missing', 'NF005'),
    ('series_not_manual', 'NF006'),
    ('no_fiscal_year', 'NF007'),
    ('date_outside_fiscal_year', 'NF008'),
    ('description_missing', 'NF009'),
    ('value_too_long', 'NF010'),
    ('period_locked_manual', 'NF011'),
    ('period_locked_automatic', 'NF012'),
    ('not_last_in_series', 'NF013'),
    ('reversing_voucher_exists', 'NF014'),
    ('reversing_other_module', 'NF015'),
    ('account_has_rows', 'NF016'),
    ('series_code_invalid', 'NF017'),
    ('series_code_duplicate', 'NF018'),
    ('series_code_changed', 'NF019'),
    ('immutable_field', 'NF020'),
    ('install_not_empty', 'NF021'),
    ('last_system_administrator', 'NF022'),
    ('view_permission_missing', 'NF023'),
    ('not_in_program', 'NF024'),
    ('identity_has_memberships', 'NF025'),
    ('account_used', 'NF026'),
    ('actor_missing', 'NF050'),
    ('append_only', 'NF051'),
    ('internal_only', 'NF052'),
    ('row_removal', 'NF053'),
    ('counter_move', 'NF054'),
    ('void_range_not_at_counter', 'NF055'),
    ('period_outside_fiscal_year', 'NF056'),
    ('fiscal_year_strands_rows', 'NF057'),
    ('read_committed_only', 'NF058')
  ) AS v
  ORDER BY v.column2;
END;

-- The VAT codes -------------------------------------------------------------------------------
--
-- Momskod: what an account's turnover or tax is in the VAT return. The list
-- is the same for every company, so it is the install's: the app reads it,
-- and only a migration writes it. The box is the field of the VAT return
-- that the code's amounts go to; A goes to none. The position is the place
-- in the list. The codes sort in C order, so that ÖTEU comes after VTEU
-- whatever the database's own order is. reference-data/ holds the same list
-- and the same map, one file of each per year, and a test holds them equal.
CREATE TABLE access.vat_codes (
  code text COLLATE "C" PRIMARY KEY,
  box smallint CONSTRAINT vat_codes_box_range CHECK (box BETWEEN 5 AND 62),
  position smallint NOT NULL CONSTRAINT vat_codes_position_unique UNIQUE
);

INSERT INTO access.vat_codes (code, box, position) VALUES
  ('MP1', 5, 1),
  ('MP2', 5, 2),
  ('MP3', 5, 3),
  ('UT', 6, 4),
  ('BVMB', 7, 5),
  ('HFS', 8, 6),
  ('U1', 10, 7),
  ('U2', 11, 8),
  ('U3', 12, 9),
  ('IVEU', 20, 10),
  ('ITEU', 21, 11),
  ('ITGLOB', 22, 12),
  ('IV', 23, 13),
  ('IT', 24, 14),
  ('UEU1', 30, 15),
  ('UTFU1', 30, 16),
  ('UOS1', 30, 17),
  ('UEU2', 31, 18),
  ('UTFU2', 31, 19),
  ('UOS2', 31, 20),
  ('UEU3', 32, 21),
  ('UTFU3', 32, 22),
  ('UOS3', 32, 23),
  ('VTEU', 35, 24),
  ('E', 36, 25),
  ('3VEU', 37, 26),
  ('3FEU', 38, 27),
  ('FTEU', 39, 28),
  ('ÖTEU', 40, 29),
  ('OTTU', 41, 30),
  ('MF', 42, 31),
  ('I', 48, 32),
  ('R1', 49, 33),
  ('R2', 49, 34),
  ('BI', 50, 35),
  ('UI25', 60, 36),
  ('UI12', 61, 37),
  ('UI6', 62, 38),
  ('A', NULL, 39);

-- The VAT code that an account of a chart with BAS numbering has unless the
-- chart gives it one: the established system's own defaults, by the account's
-- number. A number that is not here gets none.
CREATE TABLE access.vat_code_defaults (
  number integer PRIMARY KEY CONSTRAINT vat_code_defaults_number_range CHECK (number BETWEEN 1 AND 9999),
  vat_code text COLLATE "C" NOT NULL CONSTRAINT vat_code_defaults_vat_code REFERENCES access.vat_codes (code)
);

INSERT INTO access.vat_code_defaults (number, vat_code) VALUES
  (1650, 'R1'), (2426, 'MP1'), (2610, 'U1'), (2611, 'U1'), (2612, 'U1'), (2613, 'U1'), (2614, 'UOS1'), (2615, 'UI25'),
  (2616, 'U1'), (2620, 'U2'), (2621, 'U2'), (2622, 'U2'), (2623, 'U2'), (2624, 'UTFU2'), (2625, 'UI12'), (2626, 'U2'),
  (2630, 'U3'), (2631, 'U3'), (2632, 'U3'), (2633, 'U3'), (2634, 'UTFU3'), (2635, 'UI6'), (2636, 'U3'), (2640, 'I'),
  (2641, 'I'), (2642, 'I'), (2645, 'I'), (2646, 'I'), (2647, 'I'), (2649, 'I'), (2650, 'R2'), (3001, 'MP1'),
  (3002, 'MP2'), (3003, 'MP3'), (3004, 'MF'), (3105, 'E'), (3106, 'MP1'), (3108, 'VTEU'), (3211, 'BVMB'), (3231, 'OTTU'),
  (3305, 'ÖTEU'), (3308, 'FTEU'), (3401, 'MP1'), (3402, 'MP2'), (3403, 'MP3'), (3404, 'MF'), (3510, 'MP1'), (3511, 'MP1'),
  (3518, 'MP1'), (3520, 'MP1'), (3521, 'VTEU'), (3522, 'E'), (3530, 'MP1'), (3540, 'MP1'), (3541, 'FTEU'), (3542, 'E'),
  (3550, 'MP1'), (3560, 'MP1'), (3561, 'MP1'), (3562, 'MP1'), (3563, 'MP1'), (3570, 'MP1'), (3590, 'MP1'), (3600, 'MP1'),
  (3610, 'MP1'), (3611, 'MP1'), (3612, 'OTTU'), (3613, 'MP1'), (3619, 'MP1'), (3620, 'MP1'), (3630, 'MP1'), (3680, 'MP1'),
  (3690, 'MP1'), (3732, 'MP1'), (3740, 'A'), (3910, 'HFS'), (3911, 'HFS'), (3912, 'HFS'), (3913, 'HFS'), (3914, 'HFS'),
  (3920, 'MF'), (3921, 'MF'), (3922, 'MF'), (3925, 'MF'), (3940, 'MF'), (3950, 'MF'), (3980, 'MF'), (3981, 'MF'),
  (3985, 'MF'), (3987, 'MF'), (3988, 'MF'), (3989, 'MF'), (3990, 'MF'), (3991, 'MF'), (3992, 'MF'), (3993, 'MF'),
  (3994, 'MF'), (3995, 'MF'), (3996, 'MF'), (4060, 'IV'), (4065, 'IV'), (4066, 'IV'), (4067, 'IV'), (4070, 'IVEU'),
  (4075, 'IVEU'), (4076, 'IVEU'), (4077, 'IVEU'), (4080, 'BI'), (4085, 'BI'), (4086, 'BI'), (4087, 'BI'), (4410, 'IV'),
  (4415, 'IV'), (4416, 'IV'), (4417, 'IV'), (4420, 'IT'), (4425, 'IT'), (4426, 'IT'), (4427, 'IT'), (4510, 'IVEU'),
  (4515, 'IVEU'), (4516, 'IVEU'), (4517, 'IVEU'), (4531, 'ITGLOB'), (4532, 'ITGLOB'), (4533, 'ITGLOB'), (4535, 'ITEU'), (4536, 'ITEU'),
  (4537, 'ITEU'), (4540, 'BI'), (4545, 'BI'), (4546, 'BI'), (4547, 'BI');

SELECT meta.protect_install_table('access.vat_codes');
SELECT meta.protect_install_table('access.vat_code_defaults');
CREATE POLICY public_select ON access.vat_codes FOR SELECT TO nortfox_app USING (true);
CREATE POLICY public_select ON access.vat_code_defaults FOR SELECT TO nortfox_app USING (true);
GRANT SELECT ON access.vat_codes, access.vat_code_defaults TO nortfox_app;

-- The chart templates -------------------------------------------------------------------------
--
-- A template is a named, versioned set of accounts that a year's chart is
-- filled from, such as a publisher's chart. No template comes with NortFox:
-- an install loads its own, as the owner. A template belongs to the install,
-- so the app reads every one, and only the owner adds one.
--
-- name: unique in the install by itself, whatever the version, since a chart
--   is named by its name alone where a program picks one. It is in the one
--   Unicode form NFC, so that a letter written as one character and the same
--   letter written as two make one name, not two.
-- version_label, publisher, source_address, fetched_on, terms: where the
--   chart comes from, in which version, when it was fetched, and under which
--   terms it may be used.
-- source_sha256: the SHA-256 of the file that was loaded.
-- load_choices: what the person who loaded it chose where the file left a
--   choice, or the empty text.
-- numbering: bas when the numbers follow the BAS chart's, and other when not.
-- loaded_at, loaded_xact: when it was loaded and in which transaction, which
--   the trigger below writes.
--
-- A template is shown and can never be corrected. So each text stands on one
-- line, with no control character and none that turns the text around, and
-- with no space first or last. The terms may have several lines.
CREATE TABLE access.account_charts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT account_charts_name_unique UNIQUE
    CONSTRAINT account_charts_name_length CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT account_charts_name_normalized CHECK (name IS NFC NORMALIZED)
    CONSTRAINT account_charts_name_one_line CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]')
    CONSTRAINT account_charts_name_outer_space CHECK (name !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  version_label text NOT NULL
    CONSTRAINT account_charts_version_label_given CHECK (version_label <> '')
    CONSTRAINT account_charts_version_label_one_line CHECK (version_label !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]')
    CONSTRAINT account_charts_version_label_outer_space CHECK (version_label !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  publisher text NOT NULL
    CONSTRAINT account_charts_publisher_given CHECK (publisher <> '')
    CONSTRAINT account_charts_publisher_one_line CHECK (publisher !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]')
    CONSTRAINT account_charts_publisher_outer_space CHECK (publisher !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  source_address text NOT NULL
    CONSTRAINT account_charts_source_address_given CHECK (source_address <> '')
    CONSTRAINT account_charts_source_address_one_line CHECK (source_address !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]')
    CONSTRAINT account_charts_source_address_outer_space CHECK (source_address !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  fetched_on date NOT NULL,
  source_sha256 bytea NOT NULL CONSTRAINT account_charts_source_sha256_form CHECK (octet_length(source_sha256) = 32),
  terms text NOT NULL
    CONSTRAINT account_charts_terms_given CHECK (terms COLLATE pg_catalog.pg_unicode_fast ~ '[^[:space:]]')
    CONSTRAINT account_charts_terms_one_line CHECK (terms !~ '[\u0001-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]')
    CONSTRAINT account_charts_terms_outer_space CHECK (terms !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  load_choices text NOT NULL
    CONSTRAINT account_charts_load_choices_one_line CHECK (load_choices !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]')
    CONSTRAINT account_charts_load_choices_outer_space CHECK (load_choices !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  numbering text NOT NULL CONSTRAINT account_charts_numbering_known CHECK (numbering IN ('bas', 'other')),
  loaded_at timestamptz NOT NULL,
  loaded_xact xid8 NOT NULL
);

-- A template's accounts, by the same checks as a year's accounts have
-- (below), so that no year fails on one. not_for_k2: the publisher marks the
-- account as not for a company under K2. Nothing shows the mark yet. It is
-- kept because a template cannot be loaded again to add it.
CREATE TABLE access.account_chart_accounts (
  chart_id uuid NOT NULL CONSTRAINT account_chart_accounts_chart REFERENCES access.account_charts (id),
  number integer NOT NULL CONSTRAINT account_chart_accounts_number_range CHECK (number BETWEEN 1 AND 9999),
  description text NOT NULL
    CONSTRAINT account_chart_accounts_description_length CHECK (char_length(description) BETWEEN 1 AND 200)
    CONSTRAINT account_chart_accounts_description_not_blank CHECK (description COLLATE pg_catalog.pg_unicode_fast ~ '[^[:space:]]'),
  vat_code text COLLATE "C" CONSTRAINT account_chart_accounts_vat_code REFERENCES access.vat_codes (code),
  sru integer CONSTRAINT account_chart_accounts_sru_range CHECK (sru >= 1),
  active boolean NOT NULL,
  not_for_k2 boolean NOT NULL,
  PRIMARY KEY (chart_id, number)
);

-- A template's sets of SRU codes, one set per form of the income tax return:
-- INK2 for a limited company or an economic association, INK3 for a
-- foundation or a non-profit association, INK4 for a partnership and NE for a
-- sole trader.
CREATE TABLE access.account_chart_srus (
  chart_id uuid NOT NULL,
  form text NOT NULL CONSTRAINT account_chart_srus_form_known CHECK (form IN ('INK2', 'INK3', 'INK4', 'NE')),
  number integer NOT NULL,
  sru integer NOT NULL CONSTRAINT account_chart_srus_sru_range CHECK (sru >= 1),
  PRIMARY KEY (chart_id, form, number),
  CONSTRAINT account_chart_srus_account FOREIGN KEY (chart_id, number) REFERENCES access.account_chart_accounts (chart_id, number)
);

-- A template never changes once its transaction has ended, for the owner too:
-- a year that was filled from it names it, and then it is a part of the
-- company's räkenskapsinformation (BFL 7 kap. 2 §). No row is changed or
-- removed, and an account or an SRU code is added only in the transaction
-- that adds the template (ledger.in_this_transaction). The time alone would
-- not tell: transactions that one message starts have the same one.
--
-- An account of a template that is not seen is refused too, and not left to
-- the foreign key. That is checked at the statement's end, and would take the
-- account when another transaction has committed the template since.
CREATE FUNCTION access.account_charts_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, 'operation', TG_OP));
  END IF;
  IF TG_TABLE_NAME = 'account_charts' THEN
    IF NEW.loaded_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'loaded_at', 'operation', 'create'));
    END IF;
    IF NEW.loaded_xact IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'loaded_xact', 'operation', 'create'));
    END IF;
    NEW.loaded_at := clock_timestamp();
    NEW.loaded_xact := pg_current_xact_id();
  ELSIF NOT EXISTS (SELECT FROM access.account_charts AS c WHERE c.id = NEW.chart_id AND ledger.in_this_transaction(c.loaded_xact, c.loaded_at)) THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, 'operation', TG_OP));
  END IF;
  RETURN NEW;
END
$rules$;

CREATE TRIGGER account_charts_rules BEFORE INSERT OR UPDATE OR DELETE ON access.account_charts
  FOR EACH ROW EXECUTE FUNCTION access.account_charts_rules();
CREATE TRIGGER account_charts_rules BEFORE INSERT OR UPDATE OR DELETE ON access.account_chart_accounts
  FOR EACH ROW EXECUTE FUNCTION access.account_charts_rules();
CREATE TRIGGER account_charts_rules BEFORE INSERT OR UPDATE OR DELETE ON access.account_chart_srus
  FOR EACH ROW EXECUTE FUNCTION access.account_charts_rules();

SELECT meta.protect_install_table('access.account_charts');
SELECT meta.protect_install_table('access.account_chart_accounts');
SELECT meta.protect_install_table('access.account_chart_srus');
CREATE POLICY public_select ON access.account_charts FOR SELECT TO nortfox_app USING (true);
CREATE POLICY public_select ON access.account_chart_accounts FOR SELECT TO nortfox_app USING (true);
CREATE POLICY public_select ON access.account_chart_srus FOR SELECT TO nortfox_app USING (true);
GRANT SELECT ON access.account_charts, access.account_chart_accounts, access.account_chart_srus TO nortfox_app;

-- The order of the names ----------------------------------------------------------------------
--
-- The key that sorts a name in Swedish order, when it is compared in C
-- order. Capital and small letters are one, å, ä and ö come after z, and
-- their Danish and Norwegian kin æ and ø sort with ä and ö. ü sorts as y.
-- Seven characters are å, ä, ö or ü with one more mark, such as ǻ and ǟ, and
-- sort as å, ä, ö and ü. Any other mark that Unicode splits from a Latin
-- letter is dropped, so é sorts as e. Unicode splits no stroke, so đ, ħ, ł and
-- ŧ are named here, which sort as the letter without it, and ð, which sorts
-- as d. Any other letter outside a to z, such as þ, comes after ö. A letter
-- written as two characters, o and a diaeresis, sorts as the letter written
-- as one.
--
-- The three characters after z stand for å, ä and ö. No name that an
-- operation takes may hold one of them.
--
-- An ICU collation would sort like this too, but a new ICU version may change
-- its order and break an index without a word. The normal forms and the case
-- folding here are PostgreSQL's own, which Unicode never changes for a
-- character that it has assigned, and no part reads ICU or the database's
-- locale. The answer has the database's own collation, so an index, an ORDER
-- BY and a comparison each say COLLATE "C".
CREATE FUNCTION ledger.name_order(name text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT translate(
    regexp_replace(
      normalize(translate(normalize(casefold(normalize(name_order.name, NFC) COLLATE pg_catalog.pg_unicode_fast), NFC), 'åäöüǻǟȫǖǘǚǜ', '{|}y{|}yyyy'), NFD),
      '[\u0300-\u036f]', '', 'g'
    ),
    'æøđðħłŧ', '|}ddhlt'
  );
END;
GRANT EXECUTE ON FUNCTION ledger.name_order(text) TO nortfox_app;

-- The account's fields ------------------------------------------------------------------------
--
-- vat_code: Momskod, one of the list, or none.
-- sru: the SRU code that the income tax return takes the account's sum by, or none.
-- default_side: Föreslå debet/kredit, the side that a new voucher row starts on, or neither.
-- transaction_information_settings: Transaktionsinfo, what the account says of a row's text.
-- transaction_information: Föreslå transaktionsinfo, the text that a new row starts with, or the empty one.
-- cost_center_settings, project_settings: what the account says of a row's cost centre and project.
--
-- The proposed cost centre and project come with the tables that they will
-- name (slice 3f).
--
-- A name is 1 to 200 characters, and not only white space: a name of one
-- no-break space or one line break would show as nothing. What counts as
-- white space differs between locales, so the check says whose rule it is.
--
-- No operation has made an account yet, so no account of an install breaks a
-- check. If one does, the migration fails, names the check and changes nothing.
ALTER TABLE ledger.accounts
  ADD COLUMN vat_code text COLLATE "C" CONSTRAINT accounts_vat_code REFERENCES access.vat_codes (code),
  ADD COLUMN sru integer CONSTRAINT accounts_sru_range CHECK (sru >= 1),
  ADD COLUMN default_side text CONSTRAINT accounts_default_side_known CHECK (default_side IN ('debit', 'credit')),
  ADD COLUMN transaction_information_settings text NOT NULL DEFAULT 'allowed'
    CONSTRAINT accounts_transaction_information_settings_known CHECK (transaction_information_settings IN ('allowed', 'mandatory', 'not-allowed')),
  ADD COLUMN transaction_information text NOT NULL DEFAULT ''
    CONSTRAINT accounts_transaction_information_length CHECK (char_length(transaction_information) <= 100),
  ADD COLUMN cost_center_settings text NOT NULL DEFAULT 'allowed'
    CONSTRAINT accounts_cost_center_settings_known CHECK (cost_center_settings IN ('allowed', 'mandatory', 'not-allowed')),
  ADD COLUMN project_settings text NOT NULL DEFAULT 'allowed'
    CONSTRAINT accounts_project_settings_known CHECK (project_settings IN ('allowed', 'mandatory', 'not-allowed')),
  ADD CONSTRAINT accounts_number_range CHECK (number BETWEEN 1 AND 9999),
  ADD CONSTRAINT accounts_description_length CHECK (char_length(description) BETWEEN 1 AND 200),
  ADD CONSTRAINT accounts_description_not_blank CHECK (description COLLATE pg_catalog.pg_unicode_fast ~ '[^[:space:]]');

-- The orders of a year's accounts but the number's, which the unique key
-- gives. Each ends with the active flag as a part of the key, so a list of
-- the active accounts passes the inactive ones without reading their rows.
CREATE INDEX accounts_by_name ON ledger.accounts (company_id, fiscal_year_id, (ledger.name_order(description)) COLLATE "C", number, active);
CREATE INDEX accounts_by_vat_code ON ledger.accounts (company_id, fiscal_year_id, vat_code, number, active);
CREATE INDEX accounts_by_sru ON ledger.accounts (company_id, fiscal_year_id, sru, number, active);

-- The new columns and the new index with an expression get no statistics either (0001).
SELECT meta.hide_statistics('ledger.accounts');

-- An account in use stays active --------------------------------------------------------------
--
-- 0003's rules of an account, with one more: an account that a voucher of
-- its year holds a row on cannot be made inactive, struck rows included, as
-- it cannot be removed. The refusal gives the number of vouchers. It looks
-- for one row first and counts only to refuse, so a change of an account
-- that is not used costs one look in the index. Only the step from active to
-- inactive is refused: an account that was made inactive before this rule
-- keeps its flag, and may be renamed and made active.
--
-- A booking and this step never pass each other. A new row holds the
-- account's row FOR SHARE, and this trigger runs once the change has the row
-- for itself. Its look is a statement of its own at READ COMMITTED, so it
-- sees the row that the change waited for.
CREATE OR REPLACE FUNCTION ledger.accounts_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
DECLARE
  used bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    used := ledger.account_voucher_count(OLD.company_id, OLD.fiscal_year_id, OLD.number);
    IF used > 0 THEN
      PERFORM ledger.refuse('account_has_rows', jsonb_build_object('number', OLD.number, 'count', used));
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.modified_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'modified_at', 'operation', 'create'));
    END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'id', 'operation', 'update'));
    END IF;
    IF NEW.fiscal_year_id IS DISTINCT FROM OLD.fiscal_year_id THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'fiscal_year_id', 'operation', 'update'));
    END IF;
    IF NEW.number IS DISTINCT FROM OLD.number THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'number', 'operation', 'update'));
    END IF;
    IF NEW.modified_at IS DISTINCT FROM OLD.modified_at THEN
      PERFORM ledger.refuse('internal_only', jsonb_build_object('table', 'ledger.accounts', 'field', 'modified_at'));
    END IF;
    IF OLD.active AND NOT NEW.active AND EXISTS (
      SELECT FROM ledger.voucher_rows AS r
      WHERE r.company_id = OLD.company_id AND r.fiscal_year_id = OLD.fiscal_year_id AND r.account_number = OLD.number
    ) THEN
      PERFORM ledger.refuse('account_used', jsonb_build_object(
        'number', OLD.number, 'count', ledger.account_voucher_count(OLD.company_id, OLD.fiscal_year_id, OLD.number)
      ));
    END IF;
  END IF;
  NEW.modified_at := clock_timestamp();
  RETURN NEW;
END
$rules$;

-- The index of an account's rows (0004) with each row's voucher in it. A
-- refusal counts an account's vouchers, and one that takes many accounts
-- counts them for each. With the voucher last in the key, the count reads the
-- index alone, in order: no row of the table, and nothing to sort. Over a
-- year with 1,000,000 rows that took a tenth of the time.
DROP INDEX ledger.voucher_rows_by_account;
CREATE INDEX voucher_rows_by_account ON ledger.voucher_rows (company_id, fiscal_year_id, account_number, voucher_id);

-- A year's template --------------------------------------------------------------------------
--
-- account_chart_id: the template that the year's accounts were filled from,
-- or none for a year that got them in another way. Only the INSERT that makes
-- the year gives it. No update changes it, clears it or gives it to a year
-- that has none: the year would then name a template that its accounts did
-- not come from. While a year names a template, account_chart_type is the
-- template's name, whatever a write says, so the two never differ.
--
-- The template was loaded before the year: another transaction has committed
-- it. The one that adds a template makes no year from it, since the year would
-- lack each account that is added after it.
ALTER TABLE ledger.fiscal_years
  ADD COLUMN account_chart_id uuid CONSTRAINT fiscal_years_account_chart REFERENCES access.account_charts (id);

-- The new column gets no statistics either (0001).
SELECT meta.hide_statistics('ledger.fiscal_years');

-- An id that names no such template is refused here, as the foreign key
-- refuses one (23503). The key alone would also take a template that another
-- transaction commits before the statement's end, whose name is not read here,
-- and one of this transaction.
CREATE FUNCTION ledger.fiscal_years_account_chart() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $chart$
DECLARE
  chart_name text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_chart_id IS DISTINCT FROM OLD.account_chart_id THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'account_chart_id', 'operation', 'update'));
  END IF;
  IF NEW.account_chart_id IS NOT NULL THEN
    SELECT c.name INTO chart_name FROM access.account_charts AS c
    WHERE c.id = NEW.account_chart_id AND NOT ledger.in_this_transaction(c.loaded_xact, c.loaded_at);
    IF NOT FOUND THEN
      RAISE EXCEPTION USING
        ERRCODE = 'foreign_key_violation',
        CONSTRAINT = 'fiscal_years_account_chart',
        MESSAGE = 'A fiscal year names only a chart template that was loaded before it (fiscal_years_account_chart).',
        DETAIL = format('Key (account_chart_id)=(%s) names no template that an earlier transaction loaded.', NEW.account_chart_id);
    END IF;
    NEW.account_chart_type := chart_name;
  END IF;
  RETURN NEW;
END
$chart$;
CREATE TRIGGER fiscal_years_account_chart BEFORE INSERT OR UPDATE ON ledger.fiscal_years
  FOR EACH ROW EXECUTE FUNCTION ledger.fiscal_years_account_chart();

-- The form of the income tax return that a company with this number gives, or
-- none when the number does not tell. The number's digits alone count. A
-- personal identity number has a month in its third and fourth digits, so its
-- third digit is 0 or 1, which no organisation number's is. That is read
-- first, since a personal identity number may start with any digit.
CREATE FUNCTION ledger.income_tax_form(organization_number text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT CASE
      WHEN substr(d.digits, 3, 1) IN ('0', '1') THEN 'NE'
      WHEN substr(d.digits, 1, 1) IN ('5', '7') THEN 'INK2'
      WHEN substr(d.digits, 1, 1) = '8' THEN 'INK3'
      WHEN substr(d.digits, 1, 1) = '9' THEN 'INK4'
    END
  FROM (SELECT regexp_replace(income_tax_form.organization_number, '[^0-9]', '', 'g') AS digits) AS d;
END;

-- The year's accounts come with the year: every account of its template, in
-- the same statement, so either both are made or neither is, and no year is
-- filled twice. The app has no other way to fill a year from a template.
-- Nobody else sees the year before it is committed, so the fill takes no lock
-- and no turn (0002), and the behandlingshistorik gets each account from the
-- accounts' own trigger.
--
-- An account keeps the VAT code and the SRU code that the template gives it.
-- Without a VAT code it gets the default of its number, when the template's
-- numbers follow the BAS chart's. Without an SRU code it gets the one in the
-- template's set for the company's form of return. Every account starts with
-- Debet proposed, as the accounts of the established system's own charts do
-- where that was seen (the issue, check point 19).
CREATE FUNCTION ledger.fiscal_years_make_accounts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $made$
BEGIN
  INSERT INTO ledger.accounts (company_id, fiscal_year_id, number, description, active, vat_code, sru, default_side)
  SELECT NEW.company_id, NEW.id, a.number, a.description, a.active, COALESCE(a.vat_code, v.vat_code), COALESCE(a.sru, s.sru), 'debit'
  FROM access.account_charts AS c
  JOIN access.account_chart_accounts AS a ON a.chart_id = c.id
  LEFT JOIN access.vat_code_defaults AS v ON v.number = a.number AND c.numbering = 'bas'
  LEFT JOIN access.account_chart_srus AS s ON s.chart_id = a.chart_id AND s.number = a.number
    AND s.form = (SELECT ledger.income_tax_form(k.organization_number) FROM ledger.companies AS k WHERE k.company_id = NEW.company_id)
  WHERE c.id = NEW.account_chart_id
  ORDER BY a.number;
  RETURN NULL;
END
$made$;
CREATE TRIGGER fiscal_years_make_accounts AFTER INSERT ON ledger.fiscal_years
  FOR EACH ROW WHEN (NEW.account_chart_id IS NOT NULL) EXECUTE FUNCTION ledger.fiscal_years_make_accounts();
