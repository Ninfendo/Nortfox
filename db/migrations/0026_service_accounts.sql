-- SPDX-License-Identifier: AGPL-3.0-only
--
-- The service accounts of the compatible API's clients at work (slice 2e,
-- Tokens 6 and Actors; plan 2.11, 2.14 and 2.17). See db/README.md, the
-- schema access, and decisions 0002, 0007 and 0009 in docs/decisions/.
--
-- 0017 made the table of the service accounts and their consents, and 0025
-- the tokens, for a person's consent alone. This migration lets a service
-- account in: how its row is made, whose number its token names, what its
-- code, its refresh token and its access token give, how a client's own
-- credentials find it, and how the history names it. A service account is
-- nobody's person: no function here gives anything of the person who
-- approved it, so it lives on when that person leaves.
--
-- The functions run as the owner, with their search path pinned, and only
-- the app may call them.

-- The client that a service account acts through --------------------------------------------
--
-- A service account's write is an integration's, as a person's through a
-- client is. Its actor is the service account, and its via is
-- service-account with the client's row id. No row of the history is
-- changed: every row passes the wider check.
ALTER TABLE audit.history DROP CONSTRAINT history_via_known;
ALTER TABLE audit.history ADD CONSTRAINT history_via_known CHECK (via_kind IN ('api-token', 'mcp-client', 'compatible-client', 'service-account'));

-- The transaction's actor, its kind, its channel and its via, as 0025 made
-- it, with the one more kind of via that it knows.
CREATE OR REPLACE FUNCTION ledger.current_actor(OUT actor_id uuid, OUT actor_kind text, OUT channel text, OUT via_kind text, OUT via_id uuid)
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $actor$
DECLARE
  id_setting text := NULLIF(current_setting('nortfox.actor_id', true), '');
  kind_setting text := NULLIF(current_setting('nortfox.actor_kind', true), '');
  via_kind_setting text := NULLIF(current_setting('nortfox.via_kind', true), '');
  via_id_setting text := NULLIF(current_setting('nortfox.via_id', true), '');
  kept_transaction xid8;
  kept_began timestamptz;
  kept_id uuid;
  kept_kind text;
  kept_channel text;
  kept_via_kind text;
  kept_via_id uuid;
BEGIN
  IF id_setting IS NULL THEN
    PERFORM ledger.refuse('actor_missing', jsonb_build_object('setting', 'nortfox.actor_id'));
  END IF;
  IF kind_setting IS NULL OR kind_setting NOT IN ('user', 'system', 'integration') THEN
    PERFORM ledger.refuse('actor_missing', jsonb_build_object('setting', 'nortfox.actor_kind'));
  END IF;
  IF kind_setting = 'integration' THEN
    IF via_kind_setting IS NULL OR via_kind_setting NOT IN ('api-token', 'mcp-client', 'compatible-client', 'service-account') THEN
      PERFORM ledger.refuse('actor_missing', jsonb_build_object('setting', 'nortfox.via_kind'));
    END IF;
    IF via_id_setting IS NULL THEN
      PERFORM ledger.refuse('actor_missing', jsonb_build_object('setting', 'nortfox.via_id'));
    END IF;
  ELSIF via_kind_setting IS NOT NULL THEN
    PERFORM ledger.refuse('actor_missing', jsonb_build_object('setting', 'nortfox.via_kind'));
  ELSIF via_id_setting IS NOT NULL THEN
    PERFORM ledger.refuse('actor_missing', jsonb_build_object('setting', 'nortfox.via_id'));
  END IF;
  actor_id := id_setting::uuid;
  actor_kind := kind_setting;
  channel := NULLIF(current_setting('nortfox.channel', true), '');
  via_kind := via_kind_setting;
  via_id := via_id_setting::uuid;
  SELECT t.transaction_id, t.transaction_began, t.actor_id, t.actor_kind, t.channel, t.via_kind, t.via_id
  INTO kept_transaction, kept_began, kept_id, kept_kind, kept_channel, kept_via_kind, kept_via_id
  FROM ledger.transaction_actors AS t
  WHERE t.backend_pid = pg_backend_pid();
  IF ledger.in_this_transaction(kept_transaction, kept_began) THEN
    IF kept_id IS DISTINCT FROM current_actor.actor_id OR kept_kind IS DISTINCT FROM current_actor.actor_kind THEN
      RAISE EXCEPTION USING
        ERRCODE = 'insufficient_privilege',
        MESSAGE = 'The transaction''s actor changed after its first write. A transaction keeps one actor.';
    END IF;
    IF kept_via_kind IS DISTINCT FROM current_actor.via_kind OR kept_via_id IS DISTINCT FROM current_actor.via_id THEN
      RAISE EXCEPTION USING
        ERRCODE = 'insufficient_privilege',
        MESSAGE = 'The transaction''s via changed after its first write. A transaction keeps the token or the client it acts through.';
    END IF;
    IF kept_channel IS DISTINCT FROM current_actor.channel THEN
      RAISE EXCEPTION USING
        ERRCODE = 'insufficient_privilege',
        MESSAGE = 'The transaction''s channel changed after its first write. A transaction keeps one channel.';
    END IF;
    RETURN;
  END IF;
  INSERT INTO ledger.transaction_actors AS t (backend_pid, transaction_id, transaction_began, actor_id, actor_kind, channel, via_kind, via_id)
  VALUES (
    pg_backend_pid(), pg_current_xact_id(), transaction_timestamp(),
    current_actor.actor_id, current_actor.actor_kind, current_actor.channel, current_actor.via_kind, current_actor.via_id
  )
  ON CONFLICT (backend_pid) DO UPDATE
  SET transaction_id = excluded.transaction_id, transaction_began = excluded.transaction_began,
    actor_id = excluded.actor_id, actor_kind = excluded.actor_kind, channel = excluded.channel,
    via_kind = excluded.via_kind, via_id = excluded.via_id;
END
$actor$;

-- The transaction's person, as 0006 made it, but for a service account: it
-- is an integration that acts for a company, so it is nobody's person, and
-- the person policies show it nothing.
CREATE OR REPLACE FUNCTION access.current_person_id() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
RETURN CASE
  WHEN current_setting('nortfox.via_kind', true) = 'service-account' THEN NULL
  WHEN current_setting('nortfox.actor_kind', true) IN ('user', 'integration') THEN NULLIF(current_setting('nortfox.actor_id', true), '')::uuid
END;

-- The company's number of a service account ---------------------------------------------------
--
-- A client's own credentials name the company by its number, the tenant id
-- of the established login, and no function of the app's may look a company
-- up by it: row level security shows the owner a company only in the
-- company's own transaction, or by a person's membership. So each service
-- account holds its company's number, which never changes. A client has one
-- account under one number.
ALTER TABLE access.service_accounts ADD COLUMN database_number integer;

-- The accounts that are there get their company's number, one company at a
-- time, since the owner reads a company in its own transaction alone. The
-- table keeps no history, so this writes none.
DO $backfill$
DECLARE
  company uuid;
BEGIN
  FOR company IN SELECT DISTINCT a.account_company_id FROM access.service_accounts AS a LOOP
    PERFORM set_config('nortfox.company_id', company::text, true);
    UPDATE access.service_accounts AS a SET database_number = c.database_number
    FROM ledger.companies AS c
    WHERE a.account_company_id = company AND c.company_id = company;
  END LOOP;
  PERFORM set_config('nortfox.company_id', '', true);
END
$backfill$;

ALTER TABLE access.service_accounts
  ALTER COLUMN database_number SET NOT NULL,
  ADD CONSTRAINT service_accounts_client_database_number_key UNIQUE (compatible_client_id, database_number);

-- The service accounts' rules, as 0017 made them, and the company's number:
-- the database stamps it from the company's row and refuses one that is
-- given, and it never changes. The company's row is read only in the
-- company's own transaction, so an account is made there alone.
CREATE OR REPLACE FUNCTION access.service_accounts_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
DECLARE
  field text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', 'access.service_accounts', 'operation', 'DELETE'));
  END IF;
  IF TG_OP = 'INSERT' THEN
    FOREACH field IN ARRAY ARRAY['database_number', 'created_at'] LOOP
      IF (to_jsonb(NEW) -> field) <> 'null'::jsonb THEN
        PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'create'));
      END IF;
    END LOOP;
    SELECT c.database_number INTO NEW.database_number FROM ledger.companies AS c
    WHERE c.company_id = NEW.account_company_id AND c.company_id = ledger.current_company_id();
    IF NOT FOUND THEN
      RAISE EXCEPTION USING
        ERRCODE = 'insufficient_privilege',
        MESSAGE = 'A service account is made in its own company''s transaction.';
    END IF;
    NEW.created_at := date_trunc('milliseconds', clock_timestamp());
    RETURN NEW;
  END IF;
  FOREACH field IN ARRAY ARRAY['id', 'account_company_id', 'compatible_client_id', 'database_number', 'created_at'] LOOP
    IF (to_jsonb(NEW) -> field) IS DISTINCT FROM (to_jsonb(OLD) -> field) THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'update'));
    END IF;
  END LOOP;
  RETURN NEW;
END
$rules$;

-- The activation ---------------------------------------------------------------------------------
--
-- The service account of a client in the transaction's company, as the
-- approval of a request for one needs it: the one that is there, or a new
-- one, with the next user number. A later activation keeps the account and
-- its number, and burns none. It locks the client's row first, as an
-- approval does (0024), so two activations at once take turns, and judges
-- the client after the lock. NULL for a client that is unknown, deleted or
-- allows no service accounts, also when an account is there.
CREATE FUNCTION access.activate_service_account(compatible_client uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $activate$
DECLARE
  company uuid := ledger.current_company_id();
  account uuid;
BEGIN
  PERFORM ledger.assert_read_committed();
  PERFORM FROM access.compatible_clients AS c
  WHERE c.id = activate_service_account.compatible_client AND c.deleted_at IS NULL AND c.service_accounts_allowed
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT a.id INTO account FROM access.service_accounts AS a
  WHERE a.account_company_id = company AND a.compatible_client_id = activate_service_account.compatible_client;
  IF NOT FOUND THEN
    INSERT INTO access.service_accounts AS a (account_company_id, compatible_client_id)
    VALUES (company, activate_service_account.compatible_client)
    RETURNING a.id INTO account;
  END IF;
  RETURN account;
END
$activate$;

-- The token step ------------------------------------------------------------------------------------
--
-- A service account's code and refresh token work as a person's do. What the
-- token step reads first tells the two apart by the consent's kind: a
-- person's gives the person, with the user number, and the membership; a
-- service account's gives its own user number and its company's number, and
-- neither a person nor a membership.

-- The grant of a code of the client, as 0025 made it, for both kinds.
DROP FUNCTION access.compatible_code_grant(bytea, uuid, timestamptz);
CREATE FUNCTION access.compatible_code_grant(token_hash bytea, compatible_client uuid, at timestamptz)
RETURNS TABLE (
  kind text, identity_id uuid, user_number integer, consent_company_id uuid, membership_id uuid, database_number integer,
  scopes text[], used boolean, challenged boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT k.kind, i.id, COALESCE(a.number, i.number), k.consent_company_id, CASE WHEN k.kind = 'user' THEN k.membership_id END, a.database_number,
    k.scopes, c.used_at IS NOT NULL, c.code_challenge IS NOT NULL
  FROM access.compatible_codes AS c
  JOIN access.compatible_consents AS k ON k.id = c.consent_id
  JOIN access.compatible_clients AS l ON l.id = c.compatible_client_id
  LEFT JOIN access.identities AS i ON i.id = k.identity_id AND k.kind = 'user'
  LEFT JOIN access.service_accounts AS a ON a.id = k.service_account_id
  WHERE c.token_hash = compatible_code_grant.token_hash AND c.compatible_client_id = compatible_code_grant.compatible_client
    AND (c.used_at IS NOT NULL OR (c.expires_at > compatible_code_grant.at AND k.revoked_at IS NULL AND l.deleted_at IS NULL));
END;

-- The grant of a refresh token of the client that is still taken, as 0025
-- made it, for both kinds.
DROP FUNCTION access.compatible_refresh_grant(bytea, uuid, timestamptz, timestamptz);
CREATE FUNCTION access.compatible_refresh_grant(token_hash bytea, compatible_client uuid, window_began timestamptz, at timestamptz)
RETURNS TABLE (
  kind text, identity_id uuid, user_number integer, consent_company_id uuid, membership_id uuid, database_number integer, scopes text[]
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT k.kind, i.id, COALESCE(a.number, i.number), k.consent_company_id, CASE WHEN k.kind = 'user' THEN k.membership_id END, a.database_number,
    k.scopes
  FROM access.compatible_refresh_tokens AS t
  JOIN access.compatible_consents AS k ON k.id = t.consent_id
  JOIN access.compatible_clients AS l ON l.id = t.compatible_client_id
  LEFT JOIN access.identities AS i ON i.id = k.identity_id AND k.kind = 'user'
  LEFT JOIN access.service_accounts AS a ON a.id = k.service_account_id
  WHERE t.token_hash = compatible_refresh_grant.token_hash AND t.compatible_client_id = compatible_refresh_grant.compatible_client
    AND access.compatible_refresh_token_lives(t, compatible_refresh_grant.window_began, compatible_refresh_grant.at)
    AND k.revoked_at IS NULL AND l.deleted_at IS NULL;
END;

-- Redeems a code of the client, as 0025 made it, of a consent of either
-- kind.
CREATE OR REPLACE FUNCTION access.redeem_compatible_code(
  token_hash bytea, compatible_client uuid, redirect_uri text, code_challenge text, access_hash bytea, refresh_hash bytea,
  at timestamptz, access_expires_at timestamptz, refresh_expires_at timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $redeem$
DECLARE
  found_code uuid;
  code record;
BEGIN
  PERFORM ledger.assert_read_committed();
  SELECT c.id INTO found_code FROM access.compatible_codes AS c
  WHERE c.token_hash = redeem_compatible_code.token_hash AND c.compatible_client_id = redeem_compatible_code.compatible_client;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(4646214, hashtext(found_code::text));
  SELECT c.id, c.used_at, c.expires_at, c.redirect_uri, c.redirect_uri_sent, c.code_challenge, c.compatible_client_id,
    k.id AS consent, k.revoked_at AS consent_revoked_at, k.scopes, l.deleted_at AS client_deleted_at
  INTO code
  FROM access.compatible_codes AS c
  JOIN access.compatible_consents AS k ON k.id = c.consent_id
  JOIN access.compatible_clients AS l ON l.id = c.compatible_client_id
  WHERE c.id = found_code
  FOR NO KEY UPDATE OF c;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF code.used_at IS NOT NULL THEN
    PERFORM access.stop_compatible_grant(code.id, redeem_compatible_code.at);
    RETURN 'reused';
  END IF;
  IF code.expires_at <= redeem_compatible_code.at OR code.consent_revoked_at IS NOT NULL OR code.client_deleted_at IS NOT NULL
    OR COALESCE(redeem_compatible_code.redirect_uri, CASE WHEN NOT code.redirect_uri_sent THEN code.redirect_uri END) IS DISTINCT FROM code.redirect_uri
    OR redeem_compatible_code.code_challenge IS DISTINCT FROM code.code_challenge THEN
    RETURN NULL;
  END IF;
  UPDATE access.compatible_codes AS c SET used_at = redeem_compatible_code.at WHERE c.id = code.id;
  INSERT INTO access.compatible_access_tokens (token_hash, consent_id, compatible_client_id, grant_id, scopes, created_at, expires_at)
  VALUES (
    redeem_compatible_code.access_hash, code.consent, code.compatible_client_id, code.id, code.scopes,
    redeem_compatible_code.at, redeem_compatible_code.access_expires_at
  );
  INSERT INTO access.compatible_refresh_tokens (token_hash, consent_id, compatible_client_id, grant_id, created_at, expires_at)
  VALUES (
    redeem_compatible_code.refresh_hash, code.consent, code.compatible_client_id, code.id,
    redeem_compatible_code.at, redeem_compatible_code.refresh_expires_at
  );
  RETURN 'issued';
END
$redeem$;

-- Uses a refresh token of the client, as 0025 made it, of a consent of
-- either kind.
CREATE OR REPLACE FUNCTION access.redeem_compatible_refresh_token(
  token_hash bytea, compatible_client uuid, window_began timestamptz, access_hash bytea, refresh_hash bytea,
  at timestamptz, access_expires_at timestamptz, refresh_expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $redeem$
DECLARE
  found_grant uuid;
  kept record;
BEGIN
  PERFORM ledger.assert_read_committed();
  SELECT t.grant_id INTO found_grant FROM access.compatible_refresh_tokens AS t
  WHERE t.token_hash = redeem_compatible_refresh_token.token_hash AND t.compatible_client_id = redeem_compatible_refresh_token.compatible_client;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(4646214, hashtext(found_grant::text));
  SELECT t.id, t.used_at, t.compatible_client_id, k.id AS consent, k.scopes,
    access.compatible_refresh_token_lives(t, redeem_compatible_refresh_token.window_began, redeem_compatible_refresh_token.at)
      AND k.revoked_at IS NULL AND l.deleted_at IS NULL AS taken
  INTO kept
  FROM access.compatible_refresh_tokens AS t
  JOIN access.compatible_consents AS k ON k.id = t.consent_id
  JOIN access.compatible_clients AS l ON l.id = t.compatible_client_id
  WHERE t.token_hash = redeem_compatible_refresh_token.token_hash
  FOR NO KEY UPDATE OF t;
  IF kept.taken IS NOT TRUE THEN
    RETURN false;
  END IF;
  IF kept.used_at IS NULL THEN
    UPDATE access.compatible_refresh_tokens AS t SET used_at = redeem_compatible_refresh_token.at WHERE t.id = kept.id;
  END IF;
  INSERT INTO access.compatible_access_tokens (token_hash, consent_id, compatible_client_id, grant_id, scopes, created_at, expires_at)
  VALUES (
    redeem_compatible_refresh_token.access_hash, kept.consent, kept.compatible_client_id, found_grant, kept.scopes,
    redeem_compatible_refresh_token.at, redeem_compatible_refresh_token.access_expires_at
  );
  INSERT INTO access.compatible_refresh_tokens (token_hash, consent_id, compatible_client_id, grant_id, created_at, expires_at)
  VALUES (
    redeem_compatible_refresh_token.refresh_hash, kept.consent, kept.compatible_client_id, found_grant,
    redeem_compatible_refresh_token.at, redeem_compatible_refresh_token.refresh_expires_at
  );
  RETURN true;
END
$redeem$;

-- The live consent of a client's service account in the company with the
-- number `database_number`, as the client's own credentials ask for it: the
-- consent, the account's user number and the consent's scopes. Nothing for a
-- number that names no company, for a company where the client has no
-- account or no live consent, and for a deleted client. Whether the client
-- still allows service accounts decides new activations alone, so it does
-- not matter here.
CREATE FUNCTION access.compatible_service_account_consent(compatible_client uuid, database_number integer)
RETURNS TABLE (consent_id uuid, user_number integer, scopes text[])
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT k.id, a.number, k.scopes
  FROM access.service_accounts AS a
  JOIN access.compatible_consents AS k
    ON k.consent_company_id = a.account_company_id AND k.compatible_client_id = a.compatible_client_id AND k.service_account_id = a.id
  JOIN access.compatible_clients AS l ON l.id = a.compatible_client_id
  WHERE a.compatible_client_id = compatible_service_account_consent.compatible_client
    AND a.database_number = compatible_service_account_consent.database_number
    AND k.kind = 'serviceAccount' AND k.revoked_at IS NULL AND l.deleted_at IS NULL;
END;

-- Issues an access token of the client's own credentials, with the hash
-- given, and tells whether it did: only for a live service account's consent
-- of that client, and only with scopes that the consent holds. The token
-- goes back to no code, so it has no grant, and no refresh token comes with
-- it. It judges and inserts in one statement. A consent that ends at the
-- same time ends the token too, on the token's next use.
CREATE FUNCTION access.issue_compatible_service_account_token(
  token_hash bytea, compatible_client uuid, consent uuid, scopes text[], at timestamptz, expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $issue$
BEGIN
  INSERT INTO access.compatible_access_tokens (token_hash, consent_id, compatible_client_id, scopes, created_at, expires_at)
  SELECT issue_compatible_service_account_token.token_hash, k.id, k.compatible_client_id, issue_compatible_service_account_token.scopes,
    issue_compatible_service_account_token.at, issue_compatible_service_account_token.expires_at
  FROM access.compatible_consents AS k JOIN access.compatible_clients AS l ON l.id = k.compatible_client_id
  WHERE k.id = issue_compatible_service_account_token.consent
    AND k.compatible_client_id = issue_compatible_service_account_token.compatible_client
    AND k.kind = 'serviceAccount' AND k.revoked_at IS NULL AND l.deleted_at IS NULL
    AND issue_compatible_service_account_token.scopes <@ k.scopes;
  RETURN FOUND;
END
$issue$;

-- A live access token by its hash, as 0025 made it, for both kinds of
-- consent. A person's gives the person, with the status and the language,
-- and the membership. A service account's gives the account, its user number
-- and its company's number, and nothing of the person who approved it.
DROP FUNCTION access.compatible_access_token_by_token(bytea, timestamptz);
CREATE FUNCTION access.compatible_access_token_by_token(token_hash bytea, at timestamptz)
RETURNS TABLE (
  token_id uuid, kind text, identity_id uuid, status text, consent_id uuid, consent_company_id uuid, membership_id uuid,
  service_account_id uuid, account_number integer, database_number integer,
  compatible_client_id uuid, client_id text, client_name text, scopes text[], language text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, k.kind, i.id, i.status, k.id, k.consent_company_id, CASE WHEN k.kind = 'user' THEN k.membership_id END,
    a.id, a.number, a.database_number, l.id, l.client_id, l.name, t.scopes, i.language
  FROM access.compatible_access_tokens AS t
  JOIN access.compatible_consents AS k ON k.id = t.consent_id
  JOIN access.compatible_clients AS l ON l.id = t.compatible_client_id
  LEFT JOIN access.identities AS i ON i.id = k.identity_id AND k.kind = 'user'
  LEFT JOIN access.service_accounts AS a ON a.id = k.service_account_id
  WHERE t.token_hash = compatible_access_token_by_token.token_hash AND t.revoked_at IS NULL
    AND t.expires_at > compatible_access_token_by_token.at AND l.deleted_at IS NULL
    AND EXISTS (
      WITH RECURSIVE chain AS (
        SELECT k.revoked_at, k.replaced_by
        UNION
        SELECT n.revoked_at, n.replaced_by FROM chain AS c JOIN access.compatible_consents AS n ON n.id = c.replaced_by
      )
      SELECT FROM chain AS last WHERE last.revoked_at IS NULL
    );
END;

GRANT EXECUTE ON FUNCTION
  access.activate_service_account(uuid),
  access.compatible_code_grant(bytea, uuid, timestamptz),
  access.compatible_refresh_grant(bytea, uuid, timestamptz, timestamptz),
  access.compatible_service_account_consent(uuid, integer),
  access.issue_compatible_service_account_token(bytea, uuid, uuid, text[], timestamptz, timestamptz),
  access.compatible_access_token_by_token(bytea, timestamptz)
TO nortfox_app;
