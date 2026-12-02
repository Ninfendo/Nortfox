-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0012 the profile: the password reset links, the recovery codes and the
-- e-mail changes that wait for their code; the functions through which the
-- person changes their own password and TOTP secret, and a password reset
-- forgets the known devices; the identity of an
-- identifier form that an attempt counter counts; the deletion of an identity,
-- which the database refuses while the identity holds an active or an
-- inactive membership, and which erases the identity's login and profile
-- data in the same update, and at its commit what its own transaction wrote
-- after it; and Kontoaktivitet: no event for a deleted identity, and the
-- events of the API tokens and the consents, which their triggers write. See
-- db/README.md, the schema access, and decisions 0008 and 0009 in
-- docs/decisions/.
--
-- The three new tables are install-wide and secret
-- (apps/server/src/db/table-guard.ts, INSTALL_TABLES): the app reaches them
-- only through the functions below. A reset link is kept only as the SHA-256
-- of its token, and a recovery code and an e-mail code only as their HMAC,
-- under a key that the install secret gives, with the key's id. No column
-- holds one in clear.
--
-- The times come from the server's clock, which the server passes in, so a
-- test can move it. The database stamps one: when the erasure of a deleted
-- identity revoked its MCP tokens.

-- A refusal ------------------------------------------------------------------
--
-- identity_has_memberships: an identity becomes deleted only while it holds
-- no active and no inactive membership, and a deleted identity never gets
-- one. The list gets the new reason in its place by code.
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

-- The identity of an identifier form ------------------------------------------------
--
-- An identity has two identifier forms, its e-mail address and its
-- personnummer, and the server counts the failures of each under the HMAC
-- of the form (plan 2.20), the same for a known and an unknown identifier.
-- A counter of a form keeps the identity that the form named at its latest
-- count, if any, so the identity's deletion erases it. A counter whose
-- subject is an identity's own id names none: its subject is the identity.
ALTER TABLE access.attempt_counters
  ADD COLUMN identity_id uuid CONSTRAINT attempt_counters_identity_id_fkey REFERENCES access.identities (id),
  ADD CONSTRAINT attempt_counters_identity_of_form CHECK (identity_id IS NULL OR subject LIKE 'hmac:%');
CREATE INDEX attempt_counters_identity ON access.attempt_counters (identity_id) WHERE identity_id IS NOT NULL;

-- Counts one failure as 0006's count_failure does, and keeps the identity
-- that `person` names, or none, on the counter. It takes the place of 0006's;
-- a call with its four arguments names none.
DROP FUNCTION access.count_failure(text, text, interval, timestamptz);
CREATE FUNCTION access.count_failure(subject text, kind text, span interval, at timestamptz, person uuid DEFAULT NULL)
RETURNS TABLE (
  failures integer, window_started_at timestamptz, last_failure_at timestamptz, locked_until timestamptz,
  before_failures integer, before_window_started_at timestamptz, before_last_failure_at timestamptz, before_locked_until timestamptz
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.attempt_counters AS a (subject, kind, window_started_at, failures, last_failure_at, identity_id)
  VALUES (count_failure.subject, count_failure.kind, count_failure.at, 1, count_failure.at, count_failure.person)
  ON CONFLICT (subject, kind) DO UPDATE SET
    window_started_at = CASE WHEN a.window_started_at + count_failure.span > count_failure.at THEN a.window_started_at ELSE count_failure.at END,
    failures = CASE WHEN a.window_started_at + count_failure.span > count_failure.at THEN a.failures + 1 ELSE 1 END,
    last_failure_at = count_failure.at,
    identity_id = excluded.identity_id
  RETURNING new.failures, new.window_started_at, new.last_failure_at, new.locked_until,
    old.failures, old.window_started_at, old.last_failure_at, old.locked_until;
END;

-- Gives back a failure that was counted before its check, when the check
-- found none, as 0006's give_back_failure does: the last one forgets the
-- counter. It takes the place of 0006's. A right attempt is no failure, so
-- its time is no last failure either, which the delays of the password's
-- rules count from: when the count it gives back is still the counter's last
-- (`counted` failures at `counted_at`, as count_failure gave them), the
-- counter's last failure becomes the one before it again, `last_before`. A
-- count that came after it keeps its own time. A call with its two
-- arguments only takes the failure back.
DROP FUNCTION access.give_back_failure(text, text);
CREATE FUNCTION access.give_back_failure(subject text, kind text, counted integer DEFAULT NULL, counted_at timestamptz DEFAULT NULL, last_before timestamptz DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $give$
DECLARE
  held_failures integer;
  held_last timestamptz;
BEGIN
  SELECT a.failures, a.last_failure_at INTO held_failures, held_last FROM access.attempt_counters AS a
  WHERE a.subject = give_back_failure.subject AND a.kind = give_back_failure.kind
  FOR UPDATE;
  IF held_failures = 1 THEN
    DELETE FROM access.attempt_counters AS a WHERE a.subject = give_back_failure.subject AND a.kind = give_back_failure.kind;
  ELSIF held_failures > 1 THEN
    UPDATE access.attempt_counters AS a SET
      failures = a.failures - 1,
      last_failure_at = CASE
        WHEN held_failures = give_back_failure.counted AND held_last = give_back_failure.counted_at AND give_back_failure.last_before IS NOT NULL
        THEN give_back_failure.last_before
        ELSE a.last_failure_at
      END
    WHERE a.subject = give_back_failure.subject AND a.kind = give_back_failure.kind;
  END IF;
END
$give$;

-- The identity's part of a password sign-in's count, in one statement, the
-- same for a known and an unknown identifier. The server first counts the
-- failure in the counter of its identifier form, `subject`, naming no
-- identity (count_failure), and decides from that count alone whether the
-- attempt may run: so an attempt that must wait does the same work for every
-- identifier, and rolls it back. For an attempt that may run, this names
-- `person`, or none, on the form's counter, and, when `person` is given,
-- counts the failure in that identity's own counter too. It gives the row
-- of the identity's counter after the count and as it was just before, as
-- count_failure gives it; none when `person` is NULL.
CREATE FUNCTION access.count_password_identity(subject text, person uuid, span interval, at timestamptz)
RETURNS TABLE (
  failures integer, window_started_at timestamptz, last_failure_at timestamptz, locked_until timestamptz,
  before_failures integer, before_window_started_at timestamptz, before_last_failure_at timestamptz, before_locked_until timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $count$
BEGIN
  UPDATE access.attempt_counters AS a SET identity_id = count_password_identity.person
  WHERE a.subject = count_password_identity.subject AND a.kind = 'password';
  IF count_password_identity.person IS NOT NULL THEN
    RETURN QUERY SELECT c.*
      FROM access.count_failure(count_password_identity.person::text, 'password', count_password_identity.span, count_password_identity.at) AS c;
  END IF;
END
$count$;

-- The password reset links ------------------------------------------------------------
--
-- "Glömt ditt lösenord?": a link that carries a long random token (nfp_),
-- for an identity, valid until its end, 20 minutes by the server's choice
-- (open point 16), and once. A secret install-wide table.
CREATE TABLE access.reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL CONSTRAINT reset_tokens_token_hash_form CHECK (octet_length(token_hash) = 32),
  identity_id uuid NOT NULL REFERENCES access.identities (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT reset_tokens_token_hash_key UNIQUE (token_hash)
);
CREATE TRIGGER reset_tokens_set_once BEFORE UPDATE ON access.reset_tokens
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at');
SELECT meta.protect_install_table('access.reset_tokens');

-- The recovery codes ----------------------------------------------------------------
--
-- Återställning: an identity's recovery code, with which a person without a
-- personnummer changes the e-mail address or the mobile number while signed
-- out (issue 12, the login identity 12). It is kept only as its HMAC, under
-- a key that the install secret gives, with the key's id (1 to 255). An
-- identity has one at most: a new code replaces the old. It works once.
-- (identity_id, id) is a key too, so an e-mail change names a code with its
-- identity. A secret install-wide table.
CREATE TABLE access.recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES access.identities (id),
  code_hmac bytea NOT NULL CONSTRAINT recovery_codes_code_hmac_form CHECK (octet_length(code_hmac) = 32),
  key_id smallint NOT NULL CONSTRAINT recovery_codes_key_id_range CHECK (key_id BETWEEN 1 AND 255),
  created_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT recovery_codes_one_per_identity UNIQUE (identity_id),
  CONSTRAINT recovery_codes_identity_id_id_key UNIQUE (identity_id, id)
);
CREATE TRIGGER recovery_codes_set_once BEFORE UPDATE ON access.recovery_codes
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at');
SELECT meta.protect_install_table('access.recovery_codes');

-- The e-mail changes ----------------------------------------------------------------
--
-- A new personal e-mail address, which takes effect only with the code sent
-- to it (issue 12, the login identity 8 and 12): the address, 1 to 254
-- characters whose fold is its lower case, as an identity's address must
-- be; the code, kept only as its HMAC with the key's id; the recovery code
-- it waits on, when it came through one, which must be its own identity's
-- and which it is used up with; its end, 20 minutes by the server's choice;
-- five wrong attempts, each claimed before its code is checked; and when it
-- was used. An identity has one at most: a new change replaces the old, and
-- a new recovery code takes away the change that waited on the old one. A
-- secret install-wide table.
CREATE TABLE access.email_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES access.identities (id),
  email text NOT NULL
    CONSTRAINT email_changes_email_length CHECK (char_length(email) BETWEEN 1 AND 254)
    CONSTRAINT email_changes_email_folds_as_lower_case CHECK (access.folds_as_lower_case(email)),
  code_hmac bytea NOT NULL CONSTRAINT email_changes_code_hmac_form CHECK (octet_length(code_hmac) = 32),
  key_id smallint NOT NULL CONSTRAINT email_changes_key_id_range CHECK (key_id BETWEEN 1 AND 255),
  recovery_code_id uuid,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  wrong_attempts smallint NOT NULL DEFAULT 0 CONSTRAINT email_changes_attempts_range CHECK (wrong_attempts BETWEEN 0 AND 5),
  used_at timestamptz,
  CONSTRAINT email_changes_one_per_identity UNIQUE (identity_id),
  CONSTRAINT email_changes_recovery_code_fkey FOREIGN KEY (identity_id, recovery_code_id) REFERENCES access.recovery_codes (identity_id, id) ON DELETE CASCADE
);
CREATE TRIGGER email_changes_set_once BEFORE UPDATE ON access.email_changes
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at');
SELECT meta.protect_install_table('access.email_changes');

-- The functions of the profile ------------------------------------------------------------
--
-- The app's only way to the three tables. Each runs as the owner, with its
-- search path pinned, and only the app may call it. One that makes or uses a
-- row first locks the identity's row, and reads its status after the lock:
-- so a deletion of the identity at the same time waits for it, and then
-- erases what it made, or it waits for the deletion, and then makes or uses
-- nothing. A function that acts for a person reads the person from the
-- transaction's settings (access.current_person_id), never from a parameter,
-- but for the two that a signed-out person's request calls before it knows
-- the person by the token or the identifier.

-- Issues a reset link for the active identity whose e-mail address is
-- `address`, in any letter case, folded as the unique index folds it, and
-- gives the address as the identity has it and the person's name, which the
-- mail goes to; nothing for an address that no active identity has. It runs
-- before the person is known, so it takes the address that the person typed,
-- the same statement for a known and an unknown one. A personnummer finds no
-- identity here: a link goes by the e-mail address alone.
CREATE FUNCTION access.issue_reset_token(token_hash bytea, address text, at timestamptz, expires_at timestamptz)
RETURNS TABLE (email text, name text)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH found AS (
    SELECT i.id, i.email, i.name
    FROM access.identities AS i
    WHERE normalize(casefold(normalize(i.email, NFD) COLLATE pg_catalog.pg_unicode_fast), NFC)
        = normalize(casefold(normalize(issue_reset_token.address, NFD) COLLATE pg_catalog.pg_unicode_fast), NFC)
      AND i.status = 'active'
    FOR SHARE OF i
  ), issued AS (
    INSERT INTO access.reset_tokens (token_hash, identity_id, created_at, expires_at)
    SELECT issue_reset_token.token_hash, f.id, issue_reset_token.at, issue_reset_token.expires_at FROM found AS f
    RETURNING identity_id
  )
  SELECT f.email, f.name FROM found AS f JOIN issued AS d ON d.identity_id = f.id;
END;

-- Uses a live reset link once, by its hash, before its end, and gives its
-- identity; NULL for any other link. It holds the identity's row until the
-- transaction ends, with the lock that the new password's write takes too
-- (FOR NO KEY UPDATE), so the new password that follows is set before a
-- deletion of the identity, which then erases it, or not at all. Of two uses
-- at once, of one link or of two links of one identity, the second waits for
-- the first: so neither waits for the other in a circle when each then sets
-- the password, and the second finds one link used.
CREATE FUNCTION access.use_reset_token(token_hash bytea, at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  person uuid;
BEGIN
  SELECT t.identity_id INTO person FROM access.reset_tokens AS t
  WHERE t.token_hash = use_reset_token.token_hash AND t.used_at IS NULL AND t.expires_at > use_reset_token.at;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  UPDATE access.reset_tokens AS t SET used_at = use_reset_token.at
  WHERE t.token_hash = use_reset_token.token_hash AND t.used_at IS NULL AND t.expires_at > use_reset_token.at;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN person;
END
$use$;

-- Makes a recovery code for the transaction's person, whose identity is
-- active and has no personnummer, and gives its id; NULL otherwise. The new
-- code replaces the person's old one, with the e-mail change that waited on
-- it. It locks the identity's row first, so two codes made at once take
-- turns, and one code is left.
CREATE FUNCTION access.make_recovery_code(code_hmac bytea, key_id integer, at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $make$
DECLARE
  person uuid := access.current_person_id();
  made uuid;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' AND i.personal_identity_number IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  DELETE FROM access.recovery_codes AS r WHERE r.identity_id = person;
  INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at)
  VALUES (person, make_recovery_code.code_hmac, make_recovery_code.key_id, make_recovery_code.at)
  RETURNING id INTO made;
  RETURN made;
END
$make$;

-- The live recovery code of an identity that is active and has no
-- personnummer: its id, and its HMAC with the key's id, which the server
-- compares with the code given. Nothing for a used one. It runs before the
-- person is known, by the identifier, so it takes the person.
CREATE FUNCTION access.recovery_code_for(person uuid)
RETURNS TABLE (code_id uuid, key_id integer, code_hmac bytea)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT r.id, r.key_id::integer, r.code_hmac
  FROM access.recovery_codes AS r JOIN access.identities AS i ON i.id = r.identity_id
  WHERE r.identity_id = recovery_code_for.person AND r.used_at IS NULL AND i.status = 'active' AND i.personal_identity_number IS NULL;
END;

-- Uses a live recovery code of the transaction's person once, for a change
-- of the mobile number, and gives true; false for any other code, or an
-- identity that is not active or has a personnummer. It locks the identity's
-- row first, with the lock that the change of the row takes too, so of two
-- uses at once the second waits for the first, and then finds the code used.
CREATE FUNCTION access.use_recovery_code(code uuid, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' AND i.personal_identity_number IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE access.recovery_codes AS r SET used_at = use_recovery_code.at
  WHERE r.id = use_recovery_code.code AND r.identity_id = person AND r.used_at IS NULL;
  RETURN FOUND;
END
$use$;

-- Opens an e-mail change for the transaction's person, whose identity is
-- active, and gives its id; NULL otherwise. With `recovery_code`, the change
-- waits on that code, which must be a live code of the person's, whose
-- identity has no personnummer. The new change replaces the person's old
-- one. It locks the identity's row first, so two changes opened at once take
-- turns, and one change is left.
CREATE FUNCTION access.open_email_change(email text, code_hmac bytea, key_id integer, recovery_code uuid, at timestamptz, expires_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $open$
DECLARE
  person uuid := access.current_person_id();
  numbered boolean;
  made uuid;
BEGIN
  SELECT i.personal_identity_number IS NOT NULL INTO numbered
  FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF open_email_change.recovery_code IS NOT NULL AND (numbered OR NOT EXISTS (
    SELECT FROM access.recovery_codes AS r WHERE r.id = open_email_change.recovery_code AND r.identity_id = person AND r.used_at IS NULL
  )) THEN
    RETURN NULL;
  END IF;
  DELETE FROM access.email_changes AS c WHERE c.identity_id = person;
  INSERT INTO access.email_changes (identity_id, email, code_hmac, key_id, recovery_code_id, created_at, expires_at)
  VALUES (
    person, open_email_change.email, open_email_change.code_hmac, open_email_change.key_id, open_email_change.recovery_code,
    open_email_change.at, open_email_change.expires_at
  )
  RETURNING id INTO made;
  RETURN made;
END
$open$;

-- The live e-mail change of the transaction's person that waits on
-- `recovery_code`, or on none when it is NULL: not used, before its end,
-- with an attempt left, of an active identity. It gives the new address and
-- the code's HMAC with the key's id, which the server compares with the code
-- given, and the code's end, which the person's profile shows.
CREATE FUNCTION access.email_change_for(recovery_code uuid, at timestamptz)
RETURNS TABLE (change_id uuid, email text, key_id integer, code_hmac bytea, wrong_attempts smallint, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, c.email, c.key_id::integer, c.code_hmac, c.wrong_attempts, c.expires_at
  FROM access.email_changes AS c JOIN access.identities AS i ON i.id = c.identity_id
  WHERE c.identity_id = access.current_person_id() AND i.status = 'active'
    AND c.recovery_code_id IS NOT DISTINCT FROM email_change_for.recovery_code
    AND c.used_at IS NULL AND c.expires_at > email_change_for.at AND c.wrong_attempts < 5;
END;

-- Claims one attempt of a live e-mail change of the transaction's person,
-- before its code is checked, and gives the attempt's number, or NULL when
-- none is left. Parallel calls get five in all.
CREATE FUNCTION access.claim_email_change_attempt(change uuid, at timestamptz) RETURNS integer
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE access.email_changes AS c SET wrong_attempts = c.wrong_attempts + 1
  WHERE c.id = claim_email_change_attempt.change AND c.identity_id = access.current_person_id()
    AND c.used_at IS NULL AND c.expires_at > claim_email_change_attempt.at AND c.wrong_attempts < 5
  RETURNING c.wrong_attempts;
END;

-- Uses a live e-mail change of the transaction's person once, after a
-- claimed attempt's right code, gives that attempt back, and gives the new
-- address; NULL otherwise. A change that waits on a recovery code uses the
-- code up in the same call, and only while it is unused and the identity has
-- no personnummer. It locks the identity's row first, then the recovery
-- code's, so of two uses at once, of the change or of its code, the second
-- waits for the first, and then finds it used. The person's unused reset
-- links go too: each was mailed to the address that the change replaces, so
-- the mailbox the person leaves can set the password no more. A use of a
-- link takes the identity's row first too, so it comes before the change, or
-- finds its link gone.
CREATE FUNCTION access.use_email_change(change uuid, at timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  person uuid := access.current_person_id();
  numbered boolean;
  waits uuid;
  address text;
BEGIN
  SELECT i.personal_identity_number IS NOT NULL INTO numbered
  FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT c.recovery_code_id INTO waits FROM access.email_changes AS c WHERE c.id = use_email_change.change AND c.identity_id = person;
  IF waits IS NOT NULL THEN
    IF numbered THEN
      RETURN NULL;
    END IF;
    PERFORM FROM access.recovery_codes AS r WHERE r.id = waits AND r.used_at IS NULL FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE access.email_changes AS c SET used_at = use_email_change.at, wrong_attempts = c.wrong_attempts - 1
  WHERE c.id = use_email_change.change AND c.identity_id = person
    AND c.used_at IS NULL AND c.expires_at > use_email_change.at AND c.wrong_attempts > 0
  RETURNING c.email INTO address;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF waits IS NOT NULL THEN
    UPDATE access.recovery_codes AS r SET used_at = use_email_change.at WHERE r.id = waits;
  END IF;
  DELETE FROM access.reset_tokens AS t WHERE t.identity_id = person AND t.used_at IS NULL;
  RETURN address;
END
$use$;

GRANT EXECUTE ON FUNCTION
  access.count_failure(text, text, interval, timestamptz, uuid),
  access.give_back_failure(text, text, integer, timestamptz, timestamptz),
  access.count_password_identity(text, uuid, interval, timestamptz),
  access.issue_reset_token(bytea, text, timestamptz, timestamptz),
  access.use_reset_token(bytea, timestamptz),
  access.make_recovery_code(bytea, integer, timestamptz),
  access.recovery_code_for(uuid),
  access.use_recovery_code(uuid, timestamptz),
  access.open_email_change(text, bytea, integer, uuid, timestamptz, timestamptz),
  access.email_change_for(uuid, timestamptz),
  access.claim_email_change_attempt(uuid, timestamptz),
  access.use_email_change(uuid, timestamptz)
TO nortfox_app;

-- The password, the TOTP secret and the known devices ------------------------------
--
-- The app's way to the password, the TOTP secrets and the known devices when
-- the person changes them, or a password reset does (issue 12, The login
-- identity 4, 7 and 9; plan 2.18; open point 19). Each acts for the
-- transaction's person (access.current_person_id) and only for an active
-- identity. One that writes locks the identity's row first, as those above
-- do. The person's own name, mobile number, language, two-step choice and
-- personnummer are columns of the person's own row, which the app changes
-- itself under the person policy.

-- The password hash of the transaction's person, which the server checks a
-- verification against; NULL for an identity with no password, one that is
-- not active, or no person.
CREATE FUNCTION access.verification_password() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT p.password_hash
  FROM access.identities AS i JOIN access.password_credentials AS p ON p.identity_id = i.id
  WHERE i.id = access.current_person_id() AND i.status = 'active';
END;

-- Sets the transaction's person's password, the server's Argon2id hash of
-- it, and gives true; false for an identity that is not active, or no
-- person. Every login challenge of the person goes with the old password: a
-- challenge is a sign-in that passed the old password, so none ends in a
-- session after the change. A TOTP step that holds its challenge comes
-- first, and the change then ends the session it opened with the others; or
-- it finds its challenge gone.
CREATE FUNCTION access.set_password(password_hash text, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $set$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO access.password_credentials AS p (identity_id, password_hash, changed_at)
  VALUES (person, set_password.password_hash, set_password.at)
  ON CONFLICT (identity_id) DO UPDATE SET password_hash = excluded.password_hash, changed_at = excluded.changed_at;
  DELETE FROM access.login_challenges AS c WHERE c.identity_id = person;
  RETURN true;
END
$set$;

-- Holds the login that a password step read and checked, for the rest of
-- its transaction: the transaction's person's identity FOR SHARE, active,
-- with the two-step choice `two_step` and the password hash `password_hash`
-- still. It gives true then, and false otherwise, also with no person. The
-- step checks the password with no transaction open, between the read and
-- the session or challenge it then opens, which its second transaction opens
-- as the person; a change of the password or of the two-step choice in
-- between (set_password, updateTwoStep) holds the row FOR NO KEY UPDATE,
-- which the share lock waits for. So such a change comes first, and the step
-- finds the login changed and opens nothing; or it waits for the step, and
-- then ends what the step opened.
CREATE FUNCTION access.hold_password_login(two_step text, password_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $hold$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i
  WHERE i.id = person AND i.status = 'active' AND i.two_step = hold_password_login.two_step
  FOR SHARE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- A statement after the lock, so it reads the password as the change that came first left it.
  PERFORM FROM access.password_credentials AS p
  WHERE p.identity_id = person AND p.password_hash = hold_password_login.password_hash;
  RETURN FOUND;
END
$hold$;

-- Whether the session `session` of the transaction's person has not ended. A
-- change of the person's login data reads it once it holds the identity's
-- row: a change of the password ends the person's other sessions, and a
-- reset every session, while each holds that row, so a call whose session
-- such a change ended finds it ended, and changes nothing.
CREATE FUNCTION access.session_lives(session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT EXISTS (
    SELECT FROM access.sessions AS s
    WHERE s.id = session_lives.session AND s.identity_id = access.current_person_id() AND s.ended_at IS NULL
  );
END;

-- Makes a new pending TOTP secret of the transaction's person, sealed by the
-- server and bound to its id, in place of the pending one, if any, and gives
-- true; false for an identity that is not active, or no person. The active
-- secret stays the person's until confirm_totp_secret.
CREATE FUNCTION access.enrol_totp_secret(secret_id uuid, secret bytea, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $enrol$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM access.totp_secrets AS t WHERE t.identity_id = person AND t.state = 'pending';
  INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at)
  VALUES (enrol_totp_secret.secret_id, person, enrol_totp_secret.secret, 'pending', enrol_totp_secret.at);
  RETURN true;
END
$enrol$;

-- The pending TOTP secret of the transaction's person, whose identity is
-- active: its id and the sealed secret, which the server opens to check a
-- code of it.
CREATE FUNCTION access.pending_totp_secret()
RETURNS TABLE (secret_id uuid, secret bytea)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, t.secret
  FROM access.totp_secrets AS t JOIN access.identities AS i ON i.id = t.identity_id
  WHERE t.identity_id = access.current_person_id() AND t.state = 'pending' AND i.status = 'active';
END;

-- Makes the transaction's person's pending secret `secret_id` the person's
-- active one, once, with the step of a right code of it, which it takes as
-- a sign-in takes a step: only after the last one taken. The secret it
-- replaces is deleted, so its codes are refused from then on. It gives
-- true; false when the secret is not the person's pending one, the step is
-- not after the last, or the identity is not active. Of two confirmations
-- at once, the second waits for the first, and then finds no pending secret.
CREATE FUNCTION access.confirm_totp_secret(secret_id uuid, step bigint, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $confirm$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM FROM access.totp_secrets AS t
  WHERE t.id = confirm_totp_secret.secret_id AND t.identity_id = person AND t.state = 'pending'
    AND (t.last_used_step IS NULL OR t.last_used_step < confirm_totp_secret.step);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM access.totp_secrets AS t WHERE t.identity_id = person AND t.state = 'active';
  UPDATE access.totp_secrets AS t
  SET state = 'active', last_used_step = confirm_totp_secret.step, confirmed_at = confirm_totp_secret.at
  WHERE t.id = confirm_totp_secret.secret_id;
  RETURN true;
END
$confirm$;

-- Forgets every known device of the transaction's person, whose identity is
-- active, as a password reset does, and gives how many; 0 for no person. The
-- next sign-in on each device then asks for a TOTP code. It locks the
-- identity's row first, as the writers above do.
CREATE FUNCTION access.forget_known_devices() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $forget$
DECLARE
  person uuid := access.current_person_id();
  forgotten integer;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  DELETE FROM access.known_devices AS d WHERE d.identity_id = person;
  GET DIAGNOSTICS forgotten = ROW_COUNT;
  RETURN forgotten;
END
$forget$;

GRANT EXECUTE ON FUNCTION
  access.verification_password(),
  access.set_password(text, timestamptz),
  access.hold_password_login(text, text),
  access.session_lives(uuid),
  access.enrol_totp_secret(uuid, bytea, timestamptz),
  access.pending_totp_secret(),
  access.confirm_totp_secret(uuid, bigint, timestamptz),
  access.forget_known_devices()
TO nortfox_app;

-- A deleted identity's memberships ----------------------------------------------------
--
-- The owner also reads the memberships of a deleted identity, in every
-- company, whatever the transaction's settings: only the identities'
-- trigger reads through this policy, when an identity becomes deleted, and
-- this migration, once, for the identities deleted before it. A deleted
-- identity holds no active or inactive membership (below), so this shows no
-- reader of the live memberships, such as the one membership function,
-- anything more. The app has only the company policies.
CREATE POLICY deleted_owner ON access.memberships FOR SELECT TO nortfox_owner
  USING (EXISTS (SELECT FROM access.identities AS i WHERE i.id = memberships.user_id AND i.status = 'deleted'));

-- Deleting an identity ------------------------------------------------------------------
--
-- What a deleted identity's login and profile hold, and no entry needs
-- (issue 12, the login identity 13 and 14; plan 2.22), erased for each of
-- `persons`: its login challenges, its sessions, its counts of failed
-- attempts, also those of an identifier form of it, the keys of its writes,
-- Kontoaktivitet, its recovery code, its e-mail change, its reset links,
-- its known devices, its TOTP secrets, its password and its recent
-- companies. Every MCP access and refresh token of the person's consents is
-- revoked, at the database's clock. The identities' trigger (below) erases
-- the work e-mail and phone of every membership of the identity too, the
-- removed and left ones among them, since only a trigger may read the
-- memberships across companies (the one membership function's catalog
-- check). It keeps the identity's id and name, every membership, the API
-- tokens and the consents, the invitations, the entries and the
-- behandlingshistorik, since the entries and the rights history need them.
--
-- It never waits for a row that another transaction holds: it skips the
-- row (SKIP LOCKED), and the purge erases it later (below). A sign-in step
-- of the identity that runs at the same time holds its counter, its
-- challenge, its secret or its device, and may then wait for the
-- identity's row, which the deletion holds: if the erasure waited for that
-- step, each would wait for the other in a circle (40P01). So does a
-- logout, which holds its session and then writes Kontoaktivitet. Such a
-- step finds the identity deleted, and opens nothing that lets anyone in;
-- what it held, or wrote at the last moment, stays until the purge's next
-- run. A row that it skips can point to a row that it would erase: a
-- session to its known device (ON DELETE SET NULL), and an e-mail change
-- to the recovery code it waits on (ON DELETE CASCADE). Erasing that row
-- would change the held one, and so wait for it. So the e-mail changes go
-- before the recovery codes, and a known device or a recovery code that a
-- row still points to stays, until the purge's next run has erased that
-- row. Only the identities' trigger, the purge and this migration call it,
-- as the owner.
CREATE FUNCTION access.erase_identity_rows(persons uuid[]) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $erase$
BEGIN
  DELETE FROM access.login_challenges AS c WHERE c.id IN (
    SELECT x.id FROM access.login_challenges AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.sessions AS s WHERE s.id IN (
    SELECT x.id FROM access.sessions AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.attempt_counters AS a WHERE (a.subject, a.kind) IN (
    SELECT x.subject, x.kind FROM access.attempt_counters AS x
    WHERE x.subject = ANY (erase_identity_rows.persons::text[]) OR x.identity_id = ANY (erase_identity_rows.persons)
    FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.idempotency_keys AS k WHERE k.id IN (
    SELECT x.id FROM access.idempotency_keys AS x WHERE x.actor_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.account_events AS e WHERE e.id IN (
    SELECT x.id FROM access.account_events AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  UPDATE access.oauth_access_tokens AS t SET revoked_at = clock_timestamp() WHERE t.id IN (
    SELECT x.id FROM access.oauth_access_tokens AS x JOIN access.consents AS k ON k.id = x.consent_id
    WHERE k.identity_id = ANY (erase_identity_rows.persons) AND x.revoked_at IS NULL
    FOR UPDATE OF x SKIP LOCKED
  );
  UPDATE access.oauth_refresh_tokens AS t SET revoked_at = clock_timestamp() WHERE t.id IN (
    SELECT x.id FROM access.oauth_refresh_tokens AS x JOIN access.consents AS k ON k.id = x.consent_id
    WHERE k.identity_id = ANY (erase_identity_rows.persons) AND x.revoked_at IS NULL
    FOR UPDATE OF x SKIP LOCKED
  );
  DELETE FROM access.email_changes AS c WHERE c.id IN (
    SELECT x.id FROM access.email_changes AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.recovery_codes AS r WHERE r.id IN (
    SELECT x.id FROM access.recovery_codes AS x
    WHERE x.identity_id = ANY (erase_identity_rows.persons)
      AND NOT EXISTS (SELECT FROM access.email_changes AS c WHERE c.identity_id = x.identity_id AND c.recovery_code_id = x.id)
    FOR UPDATE OF x SKIP LOCKED
  );
  DELETE FROM access.reset_tokens AS t WHERE t.id IN (
    SELECT x.id FROM access.reset_tokens AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.known_devices AS d WHERE d.id IN (
    SELECT x.id FROM access.known_devices AS x
    WHERE x.identity_id = ANY (erase_identity_rows.persons)
      AND NOT EXISTS (SELECT FROM access.sessions AS s WHERE s.device_id = x.id)
    FOR UPDATE OF x SKIP LOCKED
  );
  DELETE FROM access.totp_secrets AS s WHERE s.id IN (
    SELECT x.id FROM access.totp_secrets AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.password_credentials AS p WHERE p.identity_id IN (
    SELECT x.identity_id FROM access.password_credentials AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.recent_companies AS r WHERE (r.identity_id, r.chosen_company_id) IN (
    SELECT x.identity_id, x.chosen_company_id FROM access.recent_companies AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
END
$erase$;

-- The identities' trigger on the update that deletes an identity: as the
-- person does it, and as a setup link does it to the unfinished identity it
-- replaces. It refuses while the identity holds an active or an inactive
-- membership (identity_has_memberships), which it reads through the owner's
-- policy on a deleted identity's memberships, whatever the transaction's
-- settings; and then erases the rest (above), but for a row that another
-- transaction holds, which the purge erases. Last, it erases the work e-mail
-- and phone of every membership of the identity, in the same transaction.
-- Those memberships are all removed or left by then, and the purge never
-- reads the memberships, so this delete waits for a row that another
-- transaction holds, and erases it then: no transaction that holds the
-- contacts of a membership that is no longer live waits for the identity's
-- row, so the wait closes no circle. A
-- change that makes the identity a member locks its row FOR SHARE (below),
-- which the update waits for: so the update either comes first, and the
-- change then finds the identity deleted, or waits, and then reads the
-- change's membership. It runs at READ COMMITTED only (read_committed_only),
-- so that read sees what is committed.
CREATE FUNCTION access.erase_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $erase$
BEGIN
  PERFORM ledger.assert_read_committed();
  IF EXISTS (SELECT FROM access.memberships AS m WHERE m.user_id = NEW.id AND m.status IN ('active', 'inactive')) THEN
    PERFORM ledger.refuse('identity_has_memberships');
  END IF;
  PERFORM access.erase_identity_rows(ARRAY[NEW.id]);
  DELETE FROM access.membership_contacts AS c WHERE (c.contact_company_id, c.membership_id) IN (
    SELECT x.contact_company_id, x.membership_id FROM access.membership_contacts AS x
    JOIN access.memberships AS m ON m.company_id = x.contact_company_id AND m.id = x.membership_id
    WHERE m.user_id = NEW.id
  );
  RETURN NULL;
END
$erase$;

CREATE TRIGGER identities_erase AFTER UPDATE ON access.identities
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'deleted') EXECUTE FUNCTION access.erase_identity();

-- What the deleting transaction itself writes after the update, such as the
-- idempotency key that the server keeps with deleteMe's answer before the
-- commit: erased at the commit, as the update erased the rest, so a deleted
-- identity keeps no key of its last write. It is deferred to the commit, so
-- it runs after every statement of the transaction; it erases with
-- erase_identity_rows alone, which never waits for a row that another
-- transaction holds.
CREATE FUNCTION access.erase_identity_at_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $erase$
BEGIN
  PERFORM access.erase_identity_rows(ARRAY[NEW.id]);
  RETURN NULL;
END
$erase$;

CREATE CONSTRAINT TRIGGER identities_erase_at_commit AFTER UPDATE ON access.identities
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'deleted') EXECUTE FUNCTION access.erase_identity_at_commit();

-- Kontoaktivitet ---------------------------------------------------------------------
--
-- A deleted identity gets no event: an insert of one adds no row, whoever
-- writes it, such as an MCP client's reuse of a refresh token, or a failed
-- sign-in's event after the answer, that comes after the deletion. An event
-- of an identity that does not exist is the foreign key's to refuse. The
-- rest is as 0006 made it: the database stamps the time, and refuses one
-- that is given. An insert at the same time as a deletion that has not
-- committed still adds its row, which the purge then erases.
CREATE OR REPLACE FUNCTION access.account_events_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
BEGIN
  IF NEW.at IS NOT NULL THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'at', 'operation', 'create'));
  END IF;
  IF EXISTS (SELECT FROM access.identities AS i WHERE i.id = NEW.identity_id AND i.status = 'deleted') THEN
    RETURN NULL;
  END IF;
  NEW.at := clock_timestamp();
  RETURN NEW;
END
$rules$;

-- An API token made and revoked, and a consent given and revoked, are events
-- of the token's and the consent's person (issue 12, The login identity 11):
-- the entries' triggers, as 0010 and 0011 made them, also write the event in
-- the person's Kontoaktivitet, in the same statement, whoever made or
-- revoked it: the person, a system administrator, a removal, a leave, a
-- disconnect, or a new consent that replaces the person's live one. The
-- events are api-token-created and api-token-revoked, with the company, the
-- token's id, its name and its scopes; and consent-given and
-- consent-revoked, with the company, the consent's id, its scopes, and the
-- client the typed way, as a sign-in's application names it: the
-- application mcp-client, with the client's public id and its name beside
-- it. The event's time is the database's clock.
CREATE OR REPLACE FUNCTION access.api_tokens_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $entries$
DECLARE
  heading text;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  heading := CASE TG_OP WHEN 'INSERT' THEN 'api-token-created' ELSE 'api-token-revoked' END;
  INSERT INTO access.events (company_id, program, heading, subject_id, details, at)
  VALUES (
    NEW.token_company_id,
    'users',
    heading,
    NEW.identity_id,
    jsonb_build_object('tokenId', NEW.id, 'name', NEW.name, 'scopes', to_jsonb(NEW.scopes)),
    CASE TG_OP WHEN 'INSERT' THEN NEW.created_at ELSE NEW.revoked_at END
  );
  INSERT INTO access.account_events (identity_id, kind, details)
  VALUES (
    NEW.identity_id,
    heading,
    jsonb_build_object('companyId', NEW.token_company_id, 'tokenId', NEW.id, 'name', NEW.name, 'scopes', to_jsonb(NEW.scopes))
  );
  RETURN NULL;
END
$entries$;

CREATE OR REPLACE FUNCTION access.consents_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $entries$
DECLARE
  client record;
  heading text;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  SELECT c.client_id, c.client_name INTO client FROM access.oauth_clients AS c WHERE c.id = NEW.oauth_client_id;
  heading := CASE TG_OP WHEN 'INSERT' THEN 'consent-given' ELSE 'consent-revoked' END;
  INSERT INTO access.events (company_id, program, heading, subject_id, details, at)
  VALUES (
    NEW.consent_company_id,
    'users',
    heading,
    NEW.identity_id,
    jsonb_build_object('consentId', NEW.id, 'clientId', client.client_id, 'clientName', client.client_name, 'scopes', to_jsonb(NEW.scopes)),
    CASE TG_OP WHEN 'INSERT' THEN NEW.approved_at ELSE NEW.revoked_at END
  );
  INSERT INTO access.account_events (identity_id, kind, details)
  VALUES (
    NEW.identity_id,
    heading,
    jsonb_build_object(
      'companyId', NEW.consent_company_id, 'consentId', NEW.id, 'scopes', to_jsonb(NEW.scopes),
      'application', 'mcp-client', 'clientId', client.client_id, 'clientName', client.client_name
    )
  );
  RETURN NULL;
END
$entries$;

-- A deleted identity never becomes a member: a membership that becomes
-- active or inactive with an identity, by an insert, an acceptance or a
-- change of its person, locks the identity's row FOR SHARE, and refuses
-- (identity_has_memberships) when it is deleted. An identity that does not
-- exist is the foreign key's to refuse. The lock waits for a deletion of the
-- identity that runs at the same time, and the deletion waits for the lock.
CREATE FUNCTION access.keep_member_identity_active() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $live$
DECLARE
  state text;
BEGIN
  IF NEW.user_id IS NOT NULL AND NEW.status IN ('active', 'inactive')
    AND (TG_OP = 'INSERT' OR OLD.user_id IS DISTINCT FROM NEW.user_id OR OLD.status NOT IN ('active', 'inactive')) THEN
    SELECT i.status INTO state FROM access.identities AS i WHERE i.id = NEW.user_id FOR SHARE;
    IF state = 'deleted' THEN
      PERFORM ledger.refuse('identity_has_memberships');
    END IF;
  END IF;
  RETURN NEW;
END
$live$;

CREATE TRIGGER memberships_identity_active BEFORE INSERT OR UPDATE ON access.memberships
  FOR EACH ROW EXECUTE FUNCTION access.keep_member_identity_active();

-- What the identities deleted before this migration still hold, such as one
-- that a setup link replaced (0008), whose counts of failed attempts and
-- Kontoaktivitet stayed: erased now, as their deletion erases them from now
-- on.
SELECT access.erase_identity_rows(ARRAY(SELECT i.id FROM access.identities AS i WHERE i.status = 'deleted'));
DELETE FROM access.membership_contacts AS c
WHERE EXISTS (
  SELECT FROM access.memberships AS m JOIN access.identities AS i ON i.id = m.user_id
  WHERE m.company_id = c.contact_company_id AND m.id = c.membership_id AND i.status = 'deleted'
);

-- The purge, as 0011 made it, and the rows of the profile after the rest: a
-- recovery code once it is used, with the e-mail change that waited on it;
-- the e-mail changes and the reset links at their end, used ones too. An
-- unused recovery code has no end: it stays until a new one replaces it, or
-- its identity is deleted. Last, it erases what each deleted identity still
-- holds, as the deletion erases it: what a request in flight held, or wrote
-- just after the deletion. Like the deletion, it never waits for such a row
-- that another transaction holds, and takes it at a later run. It deletes no
-- identity and no consent.
CREATE OR REPLACE FUNCTION access.purge_expired(at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $purge$
BEGIN
  DELETE FROM access.setup_tokens AS t WHERE t.expires_at <= purge_expired.at AND t.used_at IS NULL;
  DELETE FROM access.invitation_links AS l WHERE l.expires_at <= purge_expired.at;
  DELETE FROM access.login_challenges AS c WHERE c.expires_at <= purge_expired.at;
  DELETE FROM access.sessions AS s
  WHERE s.ended_at <= purge_expired.at - interval '30 days'
    OR (s.ended_at IS NULL AND s.started_at <= purge_expired.at - interval '30 days 12 hours');
  DELETE FROM access.attempt_counters AS a
  WHERE a.window_started_at <= purge_expired.at - interval '1 hour' AND (a.locked_until IS NULL OR a.locked_until <= purge_expired.at);
  DELETE FROM access.idempotency_keys AS k WHERE k.created_at <= purge_expired.at - interval '24 hours';
  DELETE FROM access.account_events AS e
  WHERE e.id IN (
    SELECT r.id FROM (
      SELECT x.id, x.kind, x.details, x.at, row_number() OVER (PARTITION BY x.identity_id ORDER BY x.at DESC, x.id DESC) AS place
      FROM access.account_events AS x
    ) AS r
    WHERE r.place > 100
      AND NOT (r.kind = 'sign-in' AND r.details ->> 'outcome' IS NOT DISTINCT FROM 'failed' AND r.at > clock_timestamp() - interval '1 hour')
  );
  DELETE FROM access.oauth_requests AS r WHERE r.expires_at <= purge_expired.at;
  DELETE FROM access.oauth_codes AS c WHERE c.expires_at <= purge_expired.at;
  DELETE FROM access.oauth_access_tokens AS t WHERE t.expires_at <= purge_expired.at;
  DELETE FROM access.oauth_refresh_tokens AS t WHERE t.expires_at <= purge_expired.at;
  DELETE FROM access.oauth_clients AS c
  WHERE c.first_consent_at IS NULL
    AND CASE WHEN c.last_request_at IS NULL THEN c.created_at <= purge_expired.at - interval '24 hours'
      ELSE c.last_request_at <= purge_expired.at - interval '30 days' END
    AND NOT EXISTS (SELECT FROM access.consents AS k WHERE k.oauth_client_id = c.id);
  DELETE FROM access.recovery_codes AS r WHERE r.used_at IS NOT NULL;
  DELETE FROM access.email_changes AS c WHERE c.expires_at <= purge_expired.at;
  DELETE FROM access.reset_tokens AS t WHERE t.expires_at <= purge_expired.at;
  PERFORM access.erase_identity_rows(ARRAY(SELECT i.id FROM access.identities AS i WHERE i.status = 'deleted'));
END
$purge$;
