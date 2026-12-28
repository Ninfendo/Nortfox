-- SPDX-License-Identifier: AGPL-3.0-only
--
-- The chart of accounts (slice 3a; the issue of slice 3a holds the terms).
-- See db/README.md, the sections Accounts, Refusals and The schema access.
--
-- 0003 made an account a number, a name and whether it is active. This
-- migration gives it the rest of its fields, and refuses to deactivate an
-- account that a voucher of its fiscal year holds a row on.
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
-- whatever the database's own order is.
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

SELECT meta.protect_install_table('access.vat_codes');
CREATE POLICY public_select ON access.vat_codes FOR SELECT TO nortfox_app USING (true);
GRANT SELECT ON access.vat_codes TO nortfox_app;

-- The order of the names ----------------------------------------------------------------------
--
-- The key that sorts a name in Swedish order, when it is compared in C
-- order. Capital and small letters are one, å, ä and ö come after z, and
-- their Danish and Norwegian kin æ and ø sort with ä and ö. ü sorts as y, and
-- any other letter with a mark as the letter without it. A letter written as
-- two characters, o and a diaeresis, sorts as the letter written as one.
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
  SELECT regexp_replace(
    normalize(translate(normalize(casefold(normalize(name_order.name, NFC) COLLATE pg_catalog.pg_unicode_fast), NFC), 'åäæöøü', '{||}}y'), NFD),
    '[\u0300-\u036f]', '', 'g'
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
