-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0023 a first name and a last name (issue 243).
--
-- A person and an invitation get a first name, Förnamn, and a last name,
-- Efternamn, beside the whole name, which stays in the column name. The
-- history, the mails, the list of users and every other reader of the whole
-- name read it there, as before.
--
-- A name that is saved already is not split: in "Elin Sten Kilvant" nobody
-- but Elin knows where the last name starts. So no row that exists is
-- written here, no row of audit.history either: its two new columns are
-- empty, and it keeps the whole name alone until its person gives both.
--
-- The database holds, for every role, that the two are both there or both
-- absent, that each has 1 to 100 characters, and that the whole name is
-- exactly the two with one space between. So a wrong or forgotten whole name
-- is a refused write, never a silent difference. That a name stands on one
-- line (0009) is held on the whole name, which the two are part of.
--
-- See db/README.md, the schema access.

-- The identities -------------------------------------------------------------------
--
-- The app may change the two on the person's own row, as it changes the
-- name: its UPDATE is granted by column (0013), and the table guard knows
-- these two as columns that a later migration added.
ALTER TABLE access.identities
  ADD COLUMN first_name text CONSTRAINT identities_first_name_length CHECK (char_length(first_name) BETWEEN 1 AND 100),
  ADD COLUMN last_name text CONSTRAINT identities_last_name_length CHECK (char_length(last_name) BETWEEN 1 AND 100);
ALTER TABLE access.identities ADD CONSTRAINT identities_name_of_both
  CHECK ((first_name IS NULL AND last_name IS NULL) OR COALESCE(name = first_name || ' ' || last_name, false));
GRANT UPDATE (first_name, last_name) ON access.identities TO nortfox_app;

-- The invitations ------------------------------------------------------------------
--
-- The same two columns, with the same check. The whole name of two names of
-- 100 characters has 201, one more than an invitation's name had. An
-- invitation of a member whose own name was never split has the whole name
-- alone, so the database asks no new invitation for both. The table is a
-- company table, so it keeps no planner statistics of the new columns.
ALTER TABLE access.invitations
  ADD COLUMN first_name text CONSTRAINT invitations_first_name_length CHECK (char_length(first_name) BETWEEN 1 AND 100),
  ADD COLUMN last_name text CONSTRAINT invitations_last_name_length CHECK (char_length(last_name) BETWEEN 1 AND 100);
ALTER TABLE access.invitations DROP CONSTRAINT invitations_name_length;
ALTER TABLE access.invitations ADD CONSTRAINT invitations_name_length CHECK (char_length(name) BETWEEN 1 AND 201);
ALTER TABLE access.invitations ADD CONSTRAINT invitations_name_of_both
  CHECK ((first_name IS NULL AND last_name IS NULL) OR COALESCE(name = first_name || ' ' || last_name, false));
SELECT meta.hide_statistics('access.invitations');

-- The invitations' rules, as 0009 made them, but for one thing: the first
-- and the last name never change either, as the name never does.
CREATE OR REPLACE FUNCTION access.invitations_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', 'access.invitations', 'operation', 'DELETE'));
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.invited_by IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'invited_by', 'operation', 'create'));
    END IF;
    IF NEW.created_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'created_at', 'operation', 'create'));
    END IF;
    IF NEW.expires_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'expires_at', 'operation', 'create'));
    END IF;
    IF NEW.accepted_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'accepted_at', 'operation', 'create'));
    END IF;
    IF NEW.superseded_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'superseded_at', 'operation', 'create'));
    END IF;
    PERFORM FROM access.memberships AS m WHERE m.company_id = NEW.company_id AND m.id = NEW.membership_id FOR NO KEY UPDATE;
    SELECT a.actor_id INTO NEW.invited_by FROM ledger.current_actor() AS a;
    NEW.created_at := date_trunc('milliseconds', clock_timestamp());
    NEW.expires_at := NEW.created_at + make_interval(hours => 24 * 14);
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'id', 'operation', 'update'));
  END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'company_id', 'operation', 'update'));
  END IF;
  IF NEW.membership_id IS DISTINCT FROM OLD.membership_id THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'membership_id', 'operation', 'update'));
  END IF;
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'name', 'operation', 'update'));
  END IF;
  IF NEW.first_name IS DISTINCT FROM OLD.first_name THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'first_name', 'operation', 'update'));
  END IF;
  IF NEW.last_name IS DISTINCT FROM OLD.last_name THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'last_name', 'operation', 'update'));
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'email', 'operation', 'update'));
  END IF;
  IF NEW.invited_by IS DISTINCT FROM OLD.invited_by THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'invited_by', 'operation', 'update'));
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'created_at', 'operation', 'update'));
  END IF;
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'expires_at', 'operation', 'update'));
  END IF;
  RETURN NEW;
END
$rules$;

-- The invitation links -------------------------------------------------------------
--
-- What the link's page shows, now with the two names of its invitation. The
-- link copies them, so it holds no check of its own.
ALTER TABLE access.invitation_links
  ADD COLUMN first_name text,
  ADD COLUMN last_name text;

-- Makes the link of an open invitation, as 0009's does, and copies the two
-- names beside the whole name.
CREATE OR REPLACE FUNCTION access.issue_invitation_link(token_hash bytea, invitation uuid, company_name text, inviter_name text, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $issue$
DECLARE
  open record;
BEGIN
  SELECT i.name, i.first_name, i.last_name, i.email, i.expires_at INTO open
  FROM access.invitations AS i
  WHERE i.id = issue_invitation_link.invitation AND i.company_id = ledger.current_company_id() AND i.accepted_at IS NULL AND i.superseded_at IS NULL
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO access.invitation_links (token_hash, invited_company_id, invitation_id, name, first_name, last_name, email, company_name, inviter_name, created_at, expires_at)
  VALUES (
    issue_invitation_link.token_hash, ledger.current_company_id(), issue_invitation_link.invitation, open.name, open.first_name, open.last_name, open.email,
    issue_invitation_link.company_name, issue_invitation_link.inviter_name, issue_invitation_link.at, open.expires_at
  );
  RETURN true;
END
$issue$;

-- The functions that take or give a name -------------------------------------------
--
-- Four functions get other arguments or other columns. Each is dropped and
-- made again, and granted to the app again, since a function with other
-- arguments would stand beside the old one, which the app could still call.

-- A live link, as 0009's gives it, with the two names of its invitation:
-- both empty when it was sent to a whole name alone.
DROP FUNCTION access.invitation_by_token(bytea, timestamptz);
CREATE FUNCTION access.invitation_by_token(token_hash bytea, at timestamptz)
RETURNS TABLE (invited_company_id uuid, invitation_id uuid, name text, first_name text, last_name text, email text, company_name text, inviter_name text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT l.invited_company_id, l.invitation_id, l.name, l.first_name, l.last_name, l.email, l.company_name, l.inviter_name, l.expires_at
  FROM access.invitation_links AS l
  WHERE l.token_hash = invitation_by_token.token_hash AND l.used_at IS NULL AND l.superseded_at IS NULL AND l.expires_at > invitation_by_token.at;
END;

-- The people of a company, as 0009's gives them, with the two names beside
-- the whole name, so the new invitation of a disconnect keeps them. It
-- still gives no personnummer and no mobile number, and reads the
-- memberships only in the transaction's company. The catalog check of the
-- one membership function pins this definition.
DROP FUNCTION access.company_people(uuid[]);
CREATE FUNCTION access.company_people(ids uuid[])
RETURNS TABLE (id uuid, name text, first_name text, last_name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT i.id, i.name, i.first_name, i.last_name, i.email
  FROM access.identities AS i
  WHERE i.id = ANY (company_people.ids)
    AND EXISTS (SELECT FROM access.memberships AS m WHERE m.company_id = ledger.current_company_id() AND m.user_id = i.id)
  ORDER BY i.id;
END;

-- Uses a live setup link once, as 0008's does, but for one thing: it takes a
-- first and a last name in place of a whole name, and makes the whole name
-- of them. A missing one gives no whole name, which the identities refuse,
-- so no person is made here without both.
DROP FUNCTION access.complete_setup(bytea, timestamptz, uuid, text, text, text, uuid, bytea);
CREATE FUNCTION access.complete_setup(
  token_hash bytea, at timestamptz, person uuid, first_name text, last_name text, email text, password_hash text, totp_secret_id uuid, totp_secret bytea
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $complete$
DECLARE
  link uuid;
  replaced uuid;
BEGIN
  PERFORM ledger.assert_read_committed();
  LOCK TABLE access.setup_tokens IN SHARE ROW EXCLUSIVE MODE;
  SELECT t.id, t.replaces_identity_id INTO link, replaced
  FROM access.setup_tokens AS t
  WHERE t.token_hash = complete_setup.token_hash AND t.used_at IS NULL AND t.superseded_at IS NULL AND t.expires_at > complete_setup.at;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF replaced IS NULL THEN
    IF EXISTS (SELECT FROM access.identities) THEN
      PERFORM ledger.refuse('install_not_empty');
    END IF;
  ELSE
    PERFORM FROM access.identities AS i WHERE i.id = replaced FOR NO KEY UPDATE;
    DELETE FROM access.login_challenges AS c WHERE c.identity_id = replaced;
    PERFORM FROM access.totp_secrets AS s WHERE s.identity_id = replaced FOR UPDATE;
    IF access.unfinished_setup_identity() IS DISTINCT FROM replaced THEN
      PERFORM ledger.refuse('install_not_empty');
    END IF;
    DELETE FROM access.totp_secrets AS s WHERE s.identity_id = replaced;
    DELETE FROM access.password_credentials AS p WHERE p.identity_id = replaced;
    UPDATE access.identities AS i SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE i.id = replaced;
  END IF;
  INSERT INTO access.identities (id, name, first_name, last_name, email)
  VALUES (
    complete_setup.person, complete_setup.first_name || ' ' || complete_setup.last_name, complete_setup.first_name, complete_setup.last_name, complete_setup.email
  );
  INSERT INTO access.password_credentials (identity_id, password_hash, changed_at)
  VALUES (complete_setup.person, complete_setup.password_hash, complete_setup.at);
  INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at)
  VALUES (complete_setup.totp_secret_id, complete_setup.person, complete_setup.totp_secret, 'pending', complete_setup.at);
  UPDATE access.setup_tokens AS t SET used_at = complete_setup.at, identity_id = complete_setup.person WHERE t.id = link;
  RETURN true;
END
$complete$;

-- Uses a live link once, and makes a new identity with it, as 0014's does,
-- but for one thing: it takes a first and a last name in place of a whole
-- name, and makes the whole name of them, as access.complete_setup does.
DROP FUNCTION access.accept_invitation_as_new(bytea, timestamptz, text, text, uuid, bytea);
CREATE FUNCTION access.accept_invitation_as_new(
  token_hash bytea, at timestamptz, first_name text, last_name text, password_hash text, totp_secret_id uuid, totp_secret bytea
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $accept$
DECLARE
  person uuid := access.current_person_id();
  address text;
  holder uuid;
BEGIN
  IF person IS NULL THEN
    RETURN false;
  END IF;
  UPDATE access.invitation_links AS l SET used_at = accept_invitation_as_new.at
  WHERE l.token_hash = accept_invitation_as_new.token_hash AND l.used_at IS NULL AND l.superseded_at IS NULL AND l.expires_at > accept_invitation_as_new.at
    AND l.invited_company_id = ledger.current_company_id()
  RETURNING l.email INTO address;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  SELECT i.id INTO holder
  FROM access.identities AS i
  WHERE normalize(casefold(normalize(i.email, NFD) COLLATE pg_catalog.pg_unicode_fast), NFC)
      = normalize(casefold(normalize(address, NFD) COLLATE pg_catalog.pg_unicode_fast), NFC)
    AND i.status = 'active'
    AND EXISTS (SELECT FROM access.totp_secrets AS s WHERE s.identity_id = i.id AND s.state = 'pending' AND s.confirmed_at IS NULL)
    AND NOT EXISTS (SELECT FROM access.totp_secrets AS s WHERE s.identity_id = i.id AND (s.state <> 'pending' OR s.confirmed_at IS NOT NULL));
  IF holder IS NOT NULL THEN
    PERFORM FROM access.identities AS i WHERE i.id = holder FOR NO KEY UPDATE;
    DELETE FROM access.login_challenges AS c WHERE c.identity_id = holder;
    PERFORM FROM access.totp_secrets AS s WHERE s.identity_id = holder FOR UPDATE;
    -- A statement after the locks, so it reads what a step that came first left.
    IF EXISTS (SELECT FROM access.identities AS i WHERE i.id = holder AND i.status = 'active')
      AND NOT EXISTS (SELECT FROM access.totp_secrets AS s WHERE s.identity_id = holder AND (s.state <> 'pending' OR s.confirmed_at IS NOT NULL)) THEN
      BEGIN
        UPDATE access.identities AS i SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE i.id = holder;
      EXCEPTION WHEN SQLSTATE 'NF025' THEN
        -- identity_has_memberships: it is a member of a company, so it keeps its address.
        NULL;
      END;
    END IF;
  END IF;
  INSERT INTO access.identities (id, name, first_name, last_name, email)
  VALUES (
    person, accept_invitation_as_new.first_name || ' ' || accept_invitation_as_new.last_name, accept_invitation_as_new.first_name, accept_invitation_as_new.last_name, address
  );
  INSERT INTO access.password_credentials (identity_id, password_hash, changed_at) VALUES (person, accept_invitation_as_new.password_hash, accept_invitation_as_new.at);
  INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at)
  VALUES (accept_invitation_as_new.totp_secret_id, person, accept_invitation_as_new.totp_secret, 'pending', accept_invitation_as_new.at);
  RETURN true;
END
$accept$;

GRANT EXECUTE ON FUNCTION
  access.invitation_by_token(bytea, timestamptz),
  access.company_people(uuid[]),
  access.complete_setup(bytea, timestamptz, uuid, text, text, text, text, uuid, bytea),
  access.accept_invitation_as_new(bytea, timestamptz, text, text, text, uuid, bytea)
TO nortfox_app;
