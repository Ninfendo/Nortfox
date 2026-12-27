-- SPDX-License-Identifier: AGPL-3.0-only
--
-- The tokens of the compatible API, what ends them, and the client that a
-- request came through (slice 2e, Tokens and Actors; plan 2.11, 2.14 to 2.16
-- and 2.18). See db/README.md, the schema access, and decisions 0002, 0007
-- and 0008 in docs/decisions/.
--
-- A program trades a code (0024) for an access token and a refresh token,
-- and the refresh token for a new pair. Both are secret install-wide tables:
-- the app reaches them only through the functions below, and each token is
-- kept only as the SHA-256 of the whole of it. An access token is a JWT, but
-- the server never reads one back: it looks its hash up on every request.
--
-- The functions run as the owner, with their search path pinned, and only
-- the app may call them.

-- The client that an integration acts through ------------------------------------------
--
-- A person's consent of a compatible client acts as that person, an
-- integration through the client, as an MCP client's does. So the via of a
-- write may be compatible-client, with the client's row id. No row of the
-- history is changed: every row passes the wider check.
ALTER TABLE audit.history DROP CONSTRAINT history_via_known;
ALTER TABLE audit.history ADD CONSTRAINT history_via_known CHECK (via_kind IN ('api-token', 'mcp-client', 'compatible-client'));

-- The transaction's actor, its kind, its channel and its via, as 0010 made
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
    IF via_kind_setting IS NULL OR via_kind_setting NOT IN ('api-token', 'mcp-client', 'compatible-client') THEN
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

-- The consent that took another's place ---------------------------------------------------
--
-- A new consent revokes the live one it replaces (0017). The old one's
-- refresh tokens and codes then stop, but its access tokens live to the end
-- of their hour, as a program expects while it changes to the new ones: a
-- replacement takes no access away. A revocation by a person does, and stops
-- every token at once. replaced_by tells the two apart: a replaced consent
-- names the one that took its place, so an old access token is good only
-- while the last consent of its chain lives. A consent from before this
-- migration names none, and gave no token.
--
-- The replacement runs before the new consent's row is there, so the key is
-- checked at the transaction's end.
ALTER TABLE access.compatible_consents
  ADD COLUMN replaced_by uuid,
  ADD CONSTRAINT compatible_consents_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES access.compatible_consents (id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT compatible_consents_replaced_is_revoked CHECK (replaced_by IS NULL OR revoked_at IS NOT NULL),
  ADD CONSTRAINT compatible_consents_replaced_by_another CHECK (replaced_by <> id);

-- The consents' rules, as 0017 made them, and one more: only the
-- replacement, which a new consent makes from this trigger as it revokes the
-- live one, sets replaced_by, in that same update. It is refused when it is
-- given with a new consent, with a revoke or later, and it never changes or
-- clears (immutable_field).
CREATE OR REPLACE FUNCTION access.compatible_consents_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
DECLARE
  field text;
  deleted timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', 'access.compatible_consents', 'operation', 'DELETE'));
  END IF;
  IF TG_OP = 'INSERT' THEN
    FOREACH field IN ARRAY ARRAY['identity_id', 'approved_at', 'revoked_at', 'revoked_by', 'replaced_by'] LOOP
      IF (to_jsonb(NEW) -> field) <> 'null'::jsonb THEN
        PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'create'));
      END IF;
    END LOOP;
    SELECT a.actor_id INTO NEW.identity_id FROM ledger.current_actor() AS a;
    NEW.approved_at := date_trunc('milliseconds', clock_timestamp());
    SELECT c.deleted_at INTO deleted FROM access.compatible_clients AS c WHERE c.id = NEW.compatible_client_id FOR NO KEY UPDATE;
    IF deleted IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = 'foreign_key_violation',
        MESSAGE = 'A consent names a client that is deleted.';
    END IF;
    UPDATE access.compatible_consents AS k SET revoked_at = NEW.approved_at, replaced_by = NEW.id
    WHERE k.consent_company_id = NEW.consent_company_id AND k.compatible_client_id = NEW.compatible_client_id
      AND k.kind = NEW.kind AND k.revoked_at IS NULL
      AND (NEW.kind = 'serviceAccount' OR k.identity_id = NEW.identity_id);
    RETURN NEW;
  END IF;
  FOREACH field IN ARRAY ARRAY['id', 'consent_company_id', 'kind', 'membership_id', 'identity_id', 'compatible_client_id', 'service_account_id', 'scopes', 'approved_at', 'revoked_by'] LOOP
    IF (to_jsonb(NEW) -> field) IS DISTINCT FROM (to_jsonb(OLD) -> field) THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'update'));
    END IF;
  END LOOP;
  IF NEW.replaced_by IS DISTINCT FROM OLD.replaced_by
    AND (pg_trigger_depth() < 2 OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL) THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'replaced_by', 'operation', 'update'));
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'revoked_at', 'operation', 'update'));
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    SELECT a.actor_id INTO NEW.revoked_by FROM ledger.current_actor() AS a;
  END IF;
  RETURN NEW;
END
$rules$;

-- A consent's entries, as 0017 made them, and the person's own events. A
-- person's consent given and revoked is in the person's Kontoaktivitet too,
-- as an MCP client's is (0012), with the application compatible-client and
-- the client's id and name (plan D46). A replacement writes both, the
-- revoke first. A service account's consent is the company's: it writes the
-- entry alone.
CREATE OR REPLACE FUNCTION access.compatible_consents_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $entries$
DECLARE
  client record;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  SELECT c.client_id, c.name INTO client FROM access.compatible_clients AS c WHERE c.id = NEW.compatible_client_id;
  INSERT INTO access.events (company_id, program, heading, subject_id, details, at)
  VALUES (
    NEW.consent_company_id,
    'users',
    CASE TG_OP WHEN 'INSERT' THEN 'client-consent-given' ELSE 'client-consent-revoked' END,
    NEW.identity_id,
    jsonb_build_object('consentId', NEW.id, 'kind', NEW.kind, 'clientId', client.client_id, 'clientName', client.name, 'scopes', to_jsonb(NEW.scopes)),
    CASE TG_OP WHEN 'INSERT' THEN NEW.approved_at ELSE NEW.revoked_at END
  );
  IF NEW.kind = 'user' THEN
    INSERT INTO access.account_events (identity_id, kind, details)
    VALUES (
      NEW.identity_id,
      CASE TG_OP WHEN 'INSERT' THEN 'consent-given' ELSE 'consent-revoked' END,
      jsonb_build_object(
        'companyId', NEW.consent_company_id, 'consentId', NEW.id, 'scopes', to_jsonb(NEW.scopes),
        'application', 'compatible-client', 'clientId', client.client_id, 'clientName', client.name
      )
    );
  END IF;
  RETURN NULL;
END
$entries$;

-- The tokens --------------------------------------------------------------------------------
--
-- An access token: its hash; the consent it acts under and that consent's
-- client; its grant, the id of the code that it goes back to; its scopes,
-- the consent's in their order; when it was issued, its end, and when it was
-- revoked. It works until its end, and use moves nothing. A token of a
-- client's own credentials goes back to no code, so it will have no grant.
--
-- A refresh token (nfh_): the same, but its scopes, which are always its
-- consent's, and when it was first used. A used one is taken again for a
-- short time after that, for a program whose answer was lost, and stays
-- until its own end.
--
-- The grant is a plain id, with no foreign key, as a code names its request.
-- The purge keeps a used code while a token of its grant is there (below).
CREATE TABLE access.compatible_access_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL CONSTRAINT compatible_access_tokens_token_hash_form CHECK (octet_length(token_hash) = 32),
  consent_id uuid NOT NULL REFERENCES access.compatible_consents (id),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  grant_id uuid,
  scopes text[] NOT NULL CONSTRAINT compatible_access_tokens_scopes_form CHECK (scopes::text ~ '^\{[a-z]+(,[a-z]+)*\}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT compatible_access_tokens_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX compatible_access_tokens_grant ON access.compatible_access_tokens (grant_id);
CREATE TRIGGER compatible_access_tokens_set_once BEFORE UPDATE ON access.compatible_access_tokens
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('revoked_at');
SELECT meta.protect_install_table('access.compatible_access_tokens');

CREATE TABLE access.compatible_refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL CONSTRAINT compatible_refresh_tokens_token_hash_form CHECK (octet_length(token_hash) = 32),
  consent_id uuid NOT NULL REFERENCES access.compatible_consents (id),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  grant_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT compatible_refresh_tokens_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX compatible_refresh_tokens_grant ON access.compatible_refresh_tokens (grant_id);
CREATE TRIGGER compatible_refresh_tokens_set_once BEFORE UPDATE ON access.compatible_refresh_tokens
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at', 'revoked_at');
SELECT meta.protect_install_table('access.compatible_refresh_tokens');

-- The token step -----------------------------------------------------------------------------
--
-- The token step first authenticates the client (0017), and then each of
-- these functions takes the client's row id, so it finds nothing of another
-- client's. A code or a refresh token is redeemed in two steps in one
-- transaction. The first function reads what the access token's claims need.
-- The server then asks the one membership function, signs the token, and
-- the second function redeems it, which judges everything again.
--
-- Each use of a grant takes the grant's turn first: an advisory lock of the
-- class 4646214 on the hash of its id, to the transaction's end. So of two
-- uses at once, the second reads what the first committed, at READ COMMITTED
-- only (read_committed_only).
--
-- Only a person's consent gives tokens here. A service account's would act
-- as the person who approved it, so its code gives nothing until its own
-- way in is built.

-- The grant of a code of the client: the consent's person with the user
-- number, its company and membership, and its scopes; whether the code is
-- used; and whether its request sent a code challenge. A used code is given
-- whatever became of its consent and its end, since its return stops the
-- tokens that it gave. Nothing for an unknown code, another client's, an
-- unused one past its end, or one of a revoked consent or a deleted client.
CREATE FUNCTION access.compatible_code_grant(token_hash bytea, compatible_client uuid, at timestamptz)
RETURNS TABLE (
  identity_id uuid, user_number integer, consent_company_id uuid, membership_id uuid, scopes text[], used boolean, challenged boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT k.identity_id, i.number, k.consent_company_id, k.membership_id, k.scopes, c.used_at IS NOT NULL, c.code_challenge IS NOT NULL
  FROM access.compatible_codes AS c
  JOIN access.compatible_consents AS k ON k.id = c.consent_id
  JOIN access.compatible_clients AS l ON l.id = c.compatible_client_id
  JOIN access.identities AS i ON i.id = k.identity_id
  WHERE c.token_hash = compatible_code_grant.token_hash AND c.compatible_client_id = compatible_code_grant.compatible_client AND k.kind = 'user'
    AND (c.used_at IS NOT NULL OR (c.expires_at > compatible_code_grant.at AND k.revoked_at IS NULL AND l.deleted_at IS NULL));
END;

-- Stops every live token of a grant, a used refresh token too, since it is
-- taken again within its time. The caller holds the grant's turn. No role
-- but the owner may run it.
CREATE FUNCTION access.stop_compatible_grant(grant_id uuid, at timestamptz) RETURNS void
LANGUAGE sql
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE access.compatible_access_tokens AS t SET revoked_at = stop_compatible_grant.at
  WHERE t.grant_id = stop_compatible_grant.grant_id AND t.revoked_at IS NULL AND t.expires_at > stop_compatible_grant.at;
  UPDATE access.compatible_refresh_tokens AS t SET revoked_at = stop_compatible_grant.at
  WHERE t.grant_id = stop_compatible_grant.grant_id AND t.revoked_at IS NULL AND t.expires_at > stop_compatible_grant.at;
END;

-- Redeems a code of the client, as the token step does. `redirect_uri` is
-- the one that the program sent now, or NULL. It must be the request's when
-- the request sent one (RFC 6749, 4.1.3); when it sent none, the program may
-- leave it out here too, and one that it sends must be the registered one,
-- which the code holds. `code_challenge` is the challenge of the verifier
-- that the program sent, or NULL, and must be the request's. It takes the
-- grant's turn, locks the code's row and reads it after the lock. A live
-- code of a live consent is used, and gives an access token and a refresh
-- token with the hashes given: issued. A used code stops every live token of
-- its grant: reused. NULL for any other, which stays as it is.
CREATE FUNCTION access.redeem_compatible_code(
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
  WHERE c.id = found_code AND k.kind = 'user'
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

-- A used code of the client that comes back: it may be stolen, so every live
-- token of its grant stops (RFC 6749, 4.1.2), whatever else came with it. It
-- takes the grant's turn, so it also stops what a use at the same time gave.
-- The consent stays. Nothing for any other code.
CREATE FUNCTION access.reuse_compatible_code(token_hash bytea, compatible_client uuid, at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $reuse$
DECLARE
  found_code uuid;
BEGIN
  PERFORM ledger.assert_read_committed();
  SELECT c.id INTO found_code FROM access.compatible_codes AS c
  WHERE c.token_hash = reuse_compatible_code.token_hash AND c.compatible_client_id = reuse_compatible_code.compatible_client AND c.used_at IS NOT NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(4646214, hashtext(found_code::text));
  PERFORM access.stop_compatible_grant(found_code, reuse_compatible_code.at);
END
$reuse$;

-- Whether a refresh token is still taken at `at`: it is not revoked, it is
-- before its end, and it is unused, or its first use was after
-- `window_began`, the time of the server's clock less the time for which it
-- takes a used one again. A later use moves nothing. It is the one rule of
-- the two functions below. No role but the owner may run it.
CREATE FUNCTION access.compatible_refresh_token_lives(token access.compatible_refresh_tokens, window_began timestamptz, at timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT (compatible_refresh_token_lives.token).revoked_at IS NULL
    AND (compatible_refresh_token_lives.token).expires_at > compatible_refresh_token_lives.at
    AND ((compatible_refresh_token_lives.token).used_at IS NULL
      OR (compatible_refresh_token_lives.token).used_at > compatible_refresh_token_lives.window_began);
END;

-- The grant of a refresh token of the client that is still taken, as
-- access.compatible_code_grant gives a code's. Nothing for any other, or for
-- one of a revoked or replaced consent or a deleted client.
CREATE FUNCTION access.compatible_refresh_grant(token_hash bytea, compatible_client uuid, window_began timestamptz, at timestamptz)
RETURNS TABLE (identity_id uuid, user_number integer, consent_company_id uuid, membership_id uuid, scopes text[])
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT k.identity_id, i.number, k.consent_company_id, k.membership_id, k.scopes
  FROM access.compatible_refresh_tokens AS t
  JOIN access.compatible_consents AS k ON k.id = t.consent_id
  JOIN access.compatible_clients AS l ON l.id = t.compatible_client_id
  JOIN access.identities AS i ON i.id = k.identity_id
  WHERE t.token_hash = compatible_refresh_grant.token_hash AND t.compatible_client_id = compatible_refresh_grant.compatible_client
    AND access.compatible_refresh_token_lives(t, compatible_refresh_grant.window_began, compatible_refresh_grant.at)
    AND k.kind = 'user' AND k.revoked_at IS NULL AND l.deleted_at IS NULL;
END;

-- Uses a refresh token of the client, as the token step does, and tells
-- whether it gave a new pair. It takes the grant's turn, locks the token's
-- row and reads it after the lock. One that is still taken gives an access
-- token and a refresh token of the same grant, with the hashes given; its
-- first use stamps used_at, and a later one leaves it. The pairs that it
-- gave before keep working. Any other gives nothing and changes nothing.
CREATE FUNCTION access.redeem_compatible_refresh_token(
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
      AND k.kind = 'user' AND k.revoked_at IS NULL AND l.deleted_at IS NULL AS taken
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

-- Revokes one refresh token of the client that is live and unused. Any other
-- stays as it is, a used one too, whose short time runs out by itself. The
-- access tokens live on to their end. A use at the same time holds the row,
-- and this then finds the token used.
CREATE FUNCTION access.revoke_compatible_refresh_token(token_hash bytea, compatible_client uuid, at timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE access.compatible_refresh_tokens AS t SET revoked_at = revoke_compatible_refresh_token.at
  WHERE t.token_hash = revoke_compatible_refresh_token.token_hash
    AND t.compatible_client_id = revoke_compatible_refresh_token.compatible_client
    AND t.used_at IS NULL AND t.revoked_at IS NULL AND t.expires_at > revoke_compatible_refresh_token.at;
END;

-- A live access token by its hash, at `at`: not revoked, before its end, of
-- a client that is not deleted, and of a consent that lives, or that others
-- replaced, one after the other, while the last of them lives. So a
-- replacement stops no access token, and a revoke of the last consent stops
-- those of the whole chain. It gives the token's id, the consent's person
-- with the identity's status, the token's own consent with its company and
-- membership, the client, the token's scopes, and the person's language, as
-- access.oauth_access_token_by_token does (0015), for the same use.
CREATE FUNCTION access.compatible_access_token_by_token(token_hash bytea, at timestamptz)
RETURNS TABLE (
  token_id uuid, identity_id uuid, status text, consent_id uuid, consent_company_id uuid, membership_id uuid,
  compatible_client_id uuid, client_id text, client_name text, scopes text[], language text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, k.identity_id, i.status, k.id, k.consent_company_id, k.membership_id, l.id, l.client_id, l.name, t.scopes, i.language
  FROM access.compatible_access_tokens AS t
  JOIN access.compatible_consents AS k ON k.id = t.consent_id
  JOIN access.compatible_clients AS l ON l.id = t.compatible_client_id
  JOIN access.identities AS i ON i.id = k.identity_id
  WHERE t.token_hash = compatible_access_token_by_token.token_hash AND t.revoked_at IS NULL
    AND t.expires_at > compatible_access_token_by_token.at AND l.deleted_at IS NULL AND k.kind = 'user'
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
  access.compatible_code_grant(bytea, uuid, timestamptz),
  access.redeem_compatible_code(bytea, uuid, text, text, bytea, bytea, timestamptz, timestamptz, timestamptz),
  access.reuse_compatible_code(bytea, uuid, timestamptz),
  access.compatible_refresh_grant(bytea, uuid, timestamptz, timestamptz),
  access.redeem_compatible_refresh_token(bytea, uuid, timestamptz, bytea, bytea, timestamptz, timestamptz, timestamptz),
  access.revoke_compatible_refresh_token(bytea, uuid, timestamptz),
  access.compatible_access_token_by_token(bytea, timestamptz)
TO nortfox_app;

-- Deleting an identity ------------------------------------------------------------------------
--
-- The erasure, as 0015 made it, and the tokens of the person's own consents
-- of the compatible API's clients, revoked, used refresh tokens too. A
-- service account's consent that the person approved is the company's, so
-- its tokens stay. Like the rest, it skips a row that another transaction
-- holds (SKIP LOCKED), which the purge erases later.
CREATE OR REPLACE FUNCTION access.erase_identity_rows(persons uuid[]) RETURNS void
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
  UPDATE access.compatible_access_tokens AS t SET revoked_at = clock_timestamp() WHERE t.id IN (
    SELECT x.id FROM access.compatible_access_tokens AS x JOIN access.compatible_consents AS k ON k.id = x.consent_id
    WHERE k.identity_id = ANY (erase_identity_rows.persons) AND k.kind = 'user' AND x.revoked_at IS NULL
    FOR UPDATE OF x SKIP LOCKED
  );
  UPDATE access.compatible_refresh_tokens AS t SET revoked_at = clock_timestamp() WHERE t.id IN (
    SELECT x.id FROM access.compatible_refresh_tokens AS x JOIN access.compatible_consents AS k ON k.id = x.consent_id
    WHERE k.identity_id = ANY (erase_identity_rows.persons) AND k.kind = 'user' AND x.revoked_at IS NULL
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
  DELETE FROM access.oidc_links AS l WHERE l.id IN (
    SELECT x.id FROM access.oidc_links AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.oidc_requests AS o WHERE o.id IN (
    SELECT x.id FROM access.oidc_requests AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.bankid_orders AS o WHERE o.id IN (
    SELECT x.id FROM access.bankid_orders AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
  DELETE FROM access.appearances AS a WHERE a.identity_id IN (
    SELECT x.identity_id FROM access.appearances AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
END
$erase$;

-- The purge -----------------------------------------------------------------------------------
--
-- The purge, as 0024 made it, and the compatible API's access and refresh
-- tokens, each at its own end, used and revoked ones too. A code that was
-- not used goes at its end, as before. A used one stays past it while a token
-- of its grant is left, so whenever it comes back it is found and stops them.
--
-- The tokens go first, so a refresh in its last moment has committed its new
-- pair, or never will, before the codes are read. The unused codes and the
-- used ones are two statements: the first waits for a login that uses a code
-- in its last moment and then leaves that code, and the second reads the
-- tokens that the login gave.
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
  DELETE FROM access.compatible_requests AS r WHERE r.expires_at <= purge_expired.at;
  DELETE FROM access.compatible_access_tokens AS t WHERE t.expires_at <= purge_expired.at;
  DELETE FROM access.compatible_refresh_tokens AS t WHERE t.expires_at <= purge_expired.at;
  DELETE FROM access.compatible_codes AS c WHERE c.expires_at <= purge_expired.at AND c.used_at IS NULL;
  DELETE FROM access.compatible_codes AS c
  WHERE c.expires_at <= purge_expired.at AND c.used_at IS NOT NULL
    AND NOT EXISTS (SELECT FROM access.compatible_access_tokens AS t WHERE t.grant_id = c.id)
    AND NOT EXISTS (SELECT FROM access.compatible_refresh_tokens AS t WHERE t.grant_id = c.id);
  DELETE FROM access.recovery_codes AS r WHERE r.used_at IS NOT NULL;
  DELETE FROM access.email_changes AS c WHERE c.expires_at <= purge_expired.at;
  DELETE FROM access.reset_tokens AS t WHERE t.expires_at <= purge_expired.at;
  DELETE FROM access.bankid_orders AS o WHERE o.expires_at <= purge_expired.at;
  DELETE FROM access.oidc_requests AS o WHERE o.expires_at <= purge_expired.at;
  PERFORM access.erase_identity_rows(ARRAY(SELECT i.id FROM access.identities AS i WHERE i.status = 'deleted'));
END
$purge$;

-- The consents whose membership has ended ------------------------------------------------------
--
-- From this version the server revokes a person's consents of the
-- compatible API's clients when the person is removed, leaves or is
-- disconnected, as it does an MCP client's. Before it, nothing did. So a
-- consent whose membership ended may still be live here, and it would give
-- tokens again if the person came back. Each is ended now, with the entries
-- that every revoke writes:
--
-- - one whose membership is no longer the active or inactive membership of
--   the person who gave it;
-- - one whose membership was disconnected after it was given, and then
--   accepted again, also by the same person. The membership's row does not
--   tell it, but its behandlingshistorik does: a row with the status
--   invited, later than the consent. That is only read here.
--
-- A service account's consent is the company's, and outlives the member who
-- gave it. A consent of a deleted client ended with the client and has no
-- entry of its own, so it stays as it is. No event says afterwards that an
-- older consent was given: the database stamps an event's time, so it would
-- be a wrong one.
--
-- No person does this, so its actor is the internal system user, by an id of
-- its own. The company is set for one company at a time, so each entry is
-- written, and each membership and history row is read, under that
-- company's policies. All of it is a DO block, since no routine that stays
-- may set a setting.
DO $ended$
DECLARE
  company uuid;
BEGIN
  PERFORM set_config('nortfox.actor_id', '00000000-0000-4000-8000-000000000001', true), set_config('nortfox.actor_kind', 'system', true);
  FOR company IN
    SELECT DISTINCT k.consent_company_id
    FROM access.compatible_consents AS k JOIN access.compatible_clients AS c ON c.id = k.compatible_client_id
    WHERE k.kind = 'user' AND k.revoked_at IS NULL AND c.deleted_at IS NULL
    ORDER BY k.consent_company_id
  LOOP
    PERFORM set_config('nortfox.company_id', company::text, true);
    UPDATE access.compatible_consents AS k SET revoked_at = date_trunc('milliseconds', clock_timestamp())
    WHERE k.consent_company_id = company AND k.kind = 'user' AND k.revoked_at IS NULL
      AND EXISTS (SELECT FROM access.compatible_clients AS c WHERE c.id = k.compatible_client_id AND c.deleted_at IS NULL)
      AND (
        NOT EXISTS (
          SELECT FROM access.memberships AS m
          WHERE m.company_id = company AND m.id = k.membership_id AND m.user_id = k.identity_id AND m.status IN ('active', 'inactive')
        )
        OR EXISTS (
          SELECT FROM audit.history AS h
          WHERE h.company_id = company AND h.table_name = 'access.memberships' AND h.row_id = k.membership_id
            AND h.new_values ->> 'status' = 'invited' AND h.at > k.approved_at
        )
      );
  END LOOP;
  PERFORM set_config('nortfox.company_id', '', true), set_config('nortfox.actor_id', '', true), set_config('nortfox.actor_kind', '', true);
END
$ended$;
