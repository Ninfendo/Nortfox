-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0017 the clients of the compatible API, their secrets, their service
-- accounts and their consents, and a user number for every identity (slice
-- 2e, Clients; plan 2.11). See db/README.md, the schema access, and
-- decisions 0008 and 0009 in docs/decisions/.
--
-- A client is a program that logs in to the compatible API with its client
-- id and its secret. A system administrator registers it in one company, and
-- any company on the install may then activate it: a person's consent acts
-- as that person, and a service account's as the client itself. So a
-- consent in company B may name a client of company A. Company B never reads
-- company A's client: a lookup function gives B only the id, the name and
-- the deleted state of the clients its consents name (D55).
--
-- Every table here is install-wide (apps/server/src/db/table-guard.ts,
-- INSTALL_TABLES). The clients, the service accounts and the consents are of
-- the company class, each by its own company column. The secrets are
-- secret: the app reaches them only through the functions below. A secret
-- is kept only as the SHA-256 of the whole secret, 32 bytes, under a unique
-- key, and no column holds one in clear.

-- The user number ----------------------------------------------------------------------
--
-- Every person and every service account has a user number: a whole number
-- of the install, from one sequence, unique, and never given out again (open
-- point 6). The compatible API gives it as the user's Id. The database
-- stamps it when the row is made, refuses one that is given, and refuses a
-- change. The existing identities are numbered in the order they were made.
-- The app's UPDATE on access.identities is granted by column (0013) and
-- leaves the number out; the trigger holds it for every role.
CREATE SEQUENCE access.user_number_seq AS integer;

ALTER TABLE access.identities ADD COLUMN number integer;
UPDATE access.identities AS i SET number = n.number
FROM (SELECT x.id, row_number() OVER (ORDER BY x.created_at, x.id) AS number FROM access.identities AS x) AS n
WHERE n.id = i.id;
SELECT setval('access.user_number_seq', max(i.number)) FROM access.identities AS i HAVING count(*) > 0;
ALTER TABLE access.identities ALTER COLUMN number SET NOT NULL;
ALTER TABLE access.identities ADD CONSTRAINT identities_number_key UNIQUE (number);

-- Stamps a new row's user number from the sequence, and refuses a number
-- that is given or changed. A refusal is immutable_field, with the field.
-- The identities and the service accounts both call it.
CREATE FUNCTION access.stamp_user_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $number$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.number IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'number', 'operation', 'create'));
    END IF;
    NEW.number := nextval('access.user_number_seq');
    RETURN NEW;
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'number', 'operation', 'update'));
  END IF;
  RETURN NEW;
END
$number$;

CREATE TRIGGER identities_number BEFORE INSERT OR UPDATE ON access.identities
  FOR EACH ROW EXECUTE FUNCTION access.stamp_user_number();

-- The clients ----------------------------------------------------------------------------
--
-- A client of the compatible API (slice 2e, Clients 1): its client id, nfg_
-- and 8 letters and digits, which is public (the owner's choice B of
-- 2026-12-03), the company that registered it, its name, 1 to 100
-- characters on one line, its one redirect URI, in the form of an MCP
-- client's (0011): https, or http to a loopback host, with no fragment,
-- its scopes, one or more words of small letters, whether it requires
-- PKCE, whether it allows service accounts, when it was registered, and
-- when it was deleted. The server checks the list of
-- scopes, and keeps each once, in the list's order.
--
-- An install-wide table of the company class, by client_company_id: the app
-- reads, registers, changes and deletes only the transaction's company's.
-- A client is never deleted from the table: its deletion sets deleted_at,
-- once, and every lookup then finds it no more. So the consents and the
-- service accounts that name it keep their row, and the history can name
-- it. It keeps no history of its own: its trigger writes each registration,
-- change and deletion in its company's behandlingshistorik instead.
CREATE TABLE access.compatible_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL CONSTRAINT compatible_clients_client_id_form CHECK (client_id ~ '^nfg_[A-Za-z0-9]{8}$'),
  client_company_id uuid NOT NULL REFERENCES ledger.companies (company_id),
  name text NOT NULL
    CONSTRAINT compatible_clients_name_length CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT compatible_clients_name_one_line CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]'),
  -- The form of access.oauth_redirect_uris_form (0011), written out, since the app, which registers a client, may not call that function.
  redirect_uri text NOT NULL CONSTRAINT compatible_clients_redirect_uri_form CHECK (
    char_length(redirect_uri) <= 2000
    AND redirect_uri ~ '^(https://([A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])|http://(127\.0\.0\.1|\[::1\]|localhost))(:[0-9]{1,5})?([/?][\x21\x24-\x7e]*)?$'
  ),
  scopes text[] NOT NULL CONSTRAINT compatible_clients_scopes_form CHECK (scopes::text ~ '^\{[a-z]+(,[a-z]+)*\}$'),
  pkce_required boolean NOT NULL,
  service_accounts_allowed boolean NOT NULL,
  created_at timestamptz NOT NULL,
  deleted_at timestamptz,
  CONSTRAINT compatible_clients_client_id_key UNIQUE (client_id)
);
-- The clients of a company, which its system administrator lists.
CREATE INDEX compatible_clients_company ON access.compatible_clients (client_company_id, created_at);

-- The rules no policy keeps, for every role:
-- - no client is deleted from the table (append_only);
-- - the database stamps when a client was registered, to the millisecond,
--   as the API gives a time, and refuses one that is given, and a deletion,
--   with a new client;
-- - a client's id, its company and its registration never change;
-- - a client is deleted once: deleted_at, which the statement that deletes it
--   gives by the server's clock, is set once, and after it nothing of the
--   client changes;
-- - the statement that deletes a client changes nothing else of it, so each
--   change of a field writes its own client-changed entry (below).
-- A refusal of a given or changed field is immutable_field, with the field.
CREATE FUNCTION access.compatible_clients_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
DECLARE
  field text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', 'access.compatible_clients', 'operation', 'DELETE'));
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'created_at', 'operation', 'create'));
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'deleted_at', 'operation', 'create'));
    END IF;
    NEW.created_at := date_trunc('milliseconds', clock_timestamp());
    RETURN NEW;
  END IF;
  FOREACH field IN ARRAY ARRAY['id', 'client_id', 'client_company_id', 'created_at'] LOOP
    IF (to_jsonb(NEW) -> field) IS DISTINCT FROM (to_jsonb(OLD) -> field) THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'update'));
    END IF;
  END LOOP;
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
    FOREACH field IN ARRAY ARRAY['name', 'redirect_uri', 'scopes', 'pkce_required', 'service_accounts_allowed'] LOOP
      IF (to_jsonb(NEW) -> field) IS DISTINCT FROM (to_jsonb(OLD) -> field) THEN
        PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'update'));
      END IF;
    END LOOP;
  END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'deleted_at', 'operation', 'update'));
  END IF;
  RETURN NEW;
END
$rules$;

CREATE TRIGGER compatible_clients_rules BEFORE INSERT OR UPDATE OR DELETE ON access.compatible_clients
  FOR EACH ROW EXECUTE FUNCTION access.compatible_clients_rules();

-- A client's entries in the behandlingshistorik (issue 14, the law's table):
-- one when it is registered (client-registered, at its created_at), one
-- for each change of its name, its redirect URI, its scopes or its two
-- settings (client-changed, with each changed field's old and new value),
-- and one when it is deleted (client-deleted, at its deleted_at). The rules
-- above let the deleting statement change no other field, so a deletion
-- hides no change. Each is a row of access.events in the client's company,
-- in the program Användare (users), about no person. Its insert's history
-- row is the entry, with the transaction's actor, kind and via, and the
-- time. The entry goes through the owner's company policy on access.events,
-- so a client whose company is not the transaction's is refused here too,
-- also as the owner. A statement that changes nothing writes none. A
-- deletion writes in the registering company alone: the companies that
-- activated the client get no row (the owner's choice A of 2026-12-01, open
-- point 12). A new secret writes its entry in
-- access.renew_compatible_client_secret (below).
CREATE FUNCTION access.compatible_clients_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $entries$
DECLARE
  heading text;
  details jsonb;
  happened timestamptz;
  before jsonb := '{}';
  after jsonb := '{}';
BEGIN
  IF TG_OP = 'INSERT' THEN
    heading := 'client-registered';
    happened := NEW.created_at;
    details := jsonb_build_object(
      'clientId', NEW.client_id, 'name', NEW.name, 'redirectUri', NEW.redirect_uri, 'scopes', to_jsonb(NEW.scopes),
      'pkceRequired', NEW.pkce_required, 'serviceAccountsAllowed', NEW.service_accounts_allowed);
  ELSIF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    heading := 'client-deleted';
    happened := NEW.deleted_at;
    details := jsonb_build_object('clientId', NEW.client_id, 'name', NEW.name);
  ELSE
    IF NEW.name IS DISTINCT FROM OLD.name THEN
      before := before || jsonb_build_object('name', OLD.name);
      after := after || jsonb_build_object('name', NEW.name);
    END IF;
    IF NEW.redirect_uri IS DISTINCT FROM OLD.redirect_uri THEN
      before := before || jsonb_build_object('redirectUri', OLD.redirect_uri);
      after := after || jsonb_build_object('redirectUri', NEW.redirect_uri);
    END IF;
    IF NEW.scopes IS DISTINCT FROM OLD.scopes THEN
      before := before || jsonb_build_object('scopes', to_jsonb(OLD.scopes));
      after := after || jsonb_build_object('scopes', to_jsonb(NEW.scopes));
    END IF;
    IF NEW.pkce_required IS DISTINCT FROM OLD.pkce_required THEN
      before := before || jsonb_build_object('pkceRequired', OLD.pkce_required);
      after := after || jsonb_build_object('pkceRequired', NEW.pkce_required);
    END IF;
    IF NEW.service_accounts_allowed IS DISTINCT FROM OLD.service_accounts_allowed THEN
      before := before || jsonb_build_object('serviceAccountsAllowed', OLD.service_accounts_allowed);
      after := after || jsonb_build_object('serviceAccountsAllowed', NEW.service_accounts_allowed);
    END IF;
    IF after = '{}' THEN
      RETURN NULL;
    END IF;
    heading := 'client-changed';
    happened := date_trunc('milliseconds', clock_timestamp());
    details := jsonb_build_object('clientId', NEW.client_id, 'name', NEW.name, 'from', before, 'to', after);
  END IF;
  INSERT INTO access.events (company_id, program, heading, subject_id, details, at)
  VALUES (NEW.client_company_id, 'users', heading, NULL, details, happened);
  RETURN NULL;
END
$entries$;

CREATE TRIGGER compatible_clients_entries AFTER INSERT OR UPDATE ON access.compatible_clients
  FOR EACH ROW EXECUTE FUNCTION access.compatible_clients_entries();
SELECT meta.protect_install_table('access.compatible_clients');
CREATE POLICY company_select ON access.compatible_clients FOR SELECT TO nortfox_app USING (client_company_id = ledger.current_company_id());
CREATE POLICY company_insert ON access.compatible_clients FOR INSERT TO nortfox_app WITH CHECK (client_company_id = ledger.current_company_id());
CREATE POLICY company_update ON access.compatible_clients FOR UPDATE TO nortfox_app
  USING (client_company_id = ledger.current_company_id()) WITH CHECK (client_company_id = ledger.current_company_id());
-- A client is never deleted from the table, so the app may read, register and change them only.
GRANT SELECT, INSERT, UPDATE ON access.compatible_clients TO nortfox_app;

-- The secrets --------------------------------------------------------------------------
--
-- A client's secret, nfx_ and 28 letters and digits (the owner's choice B of
-- 2026-12-03), kept only as the SHA-256 of the whole secret, with when it
-- was made and when a new one replaced it, by the server's clock. A client
-- has one live secret: a unique index holds it. A replaced secret is kept,
-- and found by no lookup. A secret install-wide table: the app reaches it
-- only through the functions below, so no query of the app reads a hash.
CREATE TABLE access.compatible_client_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  secret_hash bytea NOT NULL CONSTRAINT compatible_client_secrets_secret_hash_form CHECK (octet_length(secret_hash) = 32),
  created_at timestamptz NOT NULL,
  replaced_at timestamptz,
  CONSTRAINT compatible_client_secrets_secret_hash_key UNIQUE (secret_hash)
);
CREATE UNIQUE INDEX compatible_client_secrets_one_live ON access.compatible_client_secrets (compatible_client_id) WHERE replaced_at IS NULL;
CREATE TRIGGER compatible_client_secrets_set_once BEFORE UPDATE ON access.compatible_client_secrets
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('replaced_at');
SELECT meta.protect_install_table('access.compatible_client_secrets');

-- The service accounts -----------------------------------------------------------------
--
-- A service account (slice 2e, Terms): a login of one client in one
-- company, tied to no person, which acts as the client itself. At most one
-- per client and company: a unique key holds it. It has a user number from
-- the same sequence as people (open point 6), and when it was made. It is
-- never deleted, and never changes: its consent is revoked or replaced, and
-- the account stays. The first activation of a client in a company makes it
-- (slice 2e, part 5).
--
-- An install-wide table of the company class, by account_company_id: the
-- app reads only the transaction's company's. A consent names its company's
-- service account of its client: the three-column key below lets the
-- consents' foreign key hold both.
CREATE TABLE access.service_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_company_id uuid NOT NULL REFERENCES ledger.companies (company_id),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  number integer NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT service_accounts_one_per_client UNIQUE (account_company_id, compatible_client_id),
  CONSTRAINT service_accounts_client_key UNIQUE (account_company_id, compatible_client_id, id),
  CONSTRAINT service_accounts_number_key UNIQUE (number)
);

-- The rules no policy keeps, for every role: no service account is deleted
-- (append_only); the database stamps when it was made, and refuses one that
-- is given; nothing of it ever changes. Its number is stamped by
-- access.stamp_user_number (above), whose trigger runs first.
CREATE FUNCTION access.service_accounts_rules() RETURNS trigger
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
    IF NEW.created_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'created_at', 'operation', 'create'));
    END IF;
    NEW.created_at := date_trunc('milliseconds', clock_timestamp());
    RETURN NEW;
  END IF;
  FOREACH field IN ARRAY ARRAY['id', 'account_company_id', 'compatible_client_id', 'created_at'] LOOP
    IF (to_jsonb(NEW) -> field) IS DISTINCT FROM (to_jsonb(OLD) -> field) THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', field, 'operation', 'update'));
    END IF;
  END LOOP;
  RETURN NEW;
END
$rules$;

CREATE TRIGGER service_accounts_number BEFORE INSERT OR UPDATE ON access.service_accounts
  FOR EACH ROW EXECUTE FUNCTION access.stamp_user_number();
CREATE TRIGGER service_accounts_rules BEFORE INSERT OR UPDATE OR DELETE ON access.service_accounts
  FOR EACH ROW EXECUTE FUNCTION access.service_accounts_rules();
SELECT meta.protect_install_table('access.service_accounts');
CREATE POLICY company_select ON access.service_accounts FOR SELECT TO nortfox_app USING (account_company_id = ledger.current_company_id());
GRANT SELECT ON access.service_accounts TO nortfox_app;

-- The consents ---------------------------------------------------------------------------
--
-- A consent of a compatible client (slice 2e, Terms): the scopes approved
-- for one client in one company, who approved them and when. Its kind is
-- user, a person's consent, which acts as that person, or serviceAccount,
-- which acts as the company's service account of the client and names it.
-- It belongs to its company and to the membership of the person who
-- approved it there, paired with the company, as an MCP client's consent
-- does (0011). Its client may be of any company. Its scopes are one or more
-- words of small letters, in the order the client asked for them. It is
-- revoked once, and then kept, so the history can name it. A person has one
-- live consent of a client in a company, and a company one live service
-- account's consent of a client: a new one revokes the live one it replaces
-- (below), and two unique indexes hold it.
--
-- An install-wide table of the company class, by consent_company_id: the
-- app reads, gives and revokes only the transaction's company's. It keeps no
-- history of its own: its trigger writes each consent's entries in its
-- company's behandlingshistorik instead.
CREATE TABLE access.compatible_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consent_company_id uuid NOT NULL,
  kind text NOT NULL CONSTRAINT compatible_consents_kind_known CHECK (kind IN ('user', 'serviceAccount')),
  membership_id uuid NOT NULL,
  identity_id uuid NOT NULL REFERENCES access.identities (id),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  service_account_id uuid,
  scopes text[] NOT NULL CONSTRAINT compatible_consents_scopes_form CHECK (scopes::text ~ '^\{[a-z]+(,[a-z]+)*\}$'),
  approved_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  CONSTRAINT compatible_consents_service_account_by_kind CHECK ((kind = 'serviceAccount') = (service_account_id IS NOT NULL)),
  CONSTRAINT compatible_consents_membership_fkey FOREIGN KEY (consent_company_id, membership_id) REFERENCES access.memberships (company_id, id),
  CONSTRAINT compatible_consents_service_account_fkey FOREIGN KEY (consent_company_id, compatible_client_id, service_account_id)
    REFERENCES access.service_accounts (account_company_id, compatible_client_id, id)
);
CREATE UNIQUE INDEX compatible_consents_one_live_user ON access.compatible_consents (consent_company_id, identity_id, compatible_client_id)
  WHERE kind = 'user' AND revoked_at IS NULL;
CREATE UNIQUE INDEX compatible_consents_one_live_service_account ON access.compatible_consents (consent_company_id, compatible_client_id)
  WHERE kind = 'serviceAccount' AND revoked_at IS NULL;
-- The consents of a person in a company, which the person lists.
CREATE INDEX compatible_consents_person ON access.compatible_consents (consent_company_id, identity_id, approved_at);

-- The rules no policy keeps, for every role:
-- - no consent is deleted (append_only);
-- - the database stamps the consent's person, the transaction's actor, and
--   when it was given, to the millisecond, and refuses each of them, and a
--   revoke, when they are given with a new consent;
-- - a new consent locks its client's row first, FOR NO KEY UPDATE, so the
--   new consents of one client take turns, and refuses a client that is
--   deleted; then it revokes the live consent it replaces, at its own time:
--   the person's of the same client in the same company for the kind user,
--   and the company's service account's of the same client for the kind
--   serviceAccount;
-- - a consent is revoked once: revoked_at, which the statement that revokes
--   it gives, is set once and never changes or clears again, and the
--   database stamps who revoked it, the transaction's actor, and refuses one
--   that is given;
-- - nothing else of a consent ever changes.
-- A refusal of a given or changed field is immutable_field, with the field.
CREATE FUNCTION access.compatible_consents_rules() RETURNS trigger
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
    FOREACH field IN ARRAY ARRAY['identity_id', 'approved_at', 'revoked_at', 'revoked_by'] LOOP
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
    UPDATE access.compatible_consents AS k SET revoked_at = NEW.approved_at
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
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'revoked_at', 'operation', 'update'));
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    SELECT a.actor_id INTO NEW.revoked_by FROM ledger.current_actor() AS a;
  END IF;
  RETURN NEW;
END
$rules$;

CREATE TRIGGER compatible_consents_rules BEFORE INSERT OR UPDATE OR DELETE ON access.compatible_consents
  FOR EACH ROW EXECUTE FUNCTION access.compatible_consents_rules();

-- A consent's entries in the behandlingshistorik (issue 14, the law's
-- table): one when it is given (client-consent-given, at its approved_at),
-- and one when it is revoked (client-consent-revoked, at its revoked_at).
-- Each is a row of access.events in the consent's company, in the program
-- Användare (users), about the person who approved it, with the consent's
-- id and kind, the client's id and name, and the scopes. Its insert's
-- history row is the entry, with the transaction's actor, kind and via. The
-- entry goes through the owner's company policy on access.events, so a
-- consent whose company is not the transaction's is refused here too, also
-- as the owner. A statement that revokes no consent writes none. The
-- revoke of a replaced consent, which the new one's rules make, writes its
-- entry before the new one's.
CREATE FUNCTION access.compatible_consents_entries() RETURNS trigger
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
  RETURN NULL;
END
$entries$;

CREATE TRIGGER compatible_consents_entries AFTER INSERT OR UPDATE ON access.compatible_consents
  FOR EACH ROW EXECUTE FUNCTION access.compatible_consents_entries();
SELECT meta.protect_install_table('access.compatible_consents');
CREATE POLICY company_select ON access.compatible_consents FOR SELECT TO nortfox_app USING (consent_company_id = ledger.current_company_id());
CREATE POLICY company_insert ON access.compatible_consents FOR INSERT TO nortfox_app WITH CHECK (consent_company_id = ledger.current_company_id());
CREATE POLICY company_update ON access.compatible_consents FOR UPDATE TO nortfox_app
  USING (consent_company_id = ledger.current_company_id()) WITH CHECK (consent_company_id = ledger.current_company_id());
-- A consent is never deleted, so the app may read, give and revoke them only.
GRANT SELECT, INSERT, UPDATE ON access.compatible_consents TO nortfox_app;

-- The lookup functions ---------------------------------------------------------------------
--
-- Each runs as the owner, with its search path pinned, and the app alone
-- may call it.

-- Gives a live client of the transaction's company a new secret, by its
-- client id: its live secret, if any, is replaced at `at`, by the server's
-- clock, and the new one, by its hash, is made at the same time. It holds
-- the client's row first, so two new secrets of one client take turns, and
-- a deletion waits for it. A client that had a secret gets an entry in its
-- company's behandlingshistorik (client-secret-renewed), with the client's
-- id and name; a new client's first secret gets none, since its
-- registration has its own. It answers false, and changes nothing, for a
-- client of another company, a deleted one and an id that names none.
CREATE FUNCTION access.renew_compatible_client_secret(client text, secret_hash bytea, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $renew$
DECLARE
  found_client record;
  replaced integer;
BEGIN
  SELECT c.id, c.client_id, c.name, c.client_company_id INTO found_client FROM access.compatible_clients AS c
  WHERE c.client_id = renew_compatible_client_secret.client AND c.client_company_id = ledger.current_company_id() AND c.deleted_at IS NULL
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE access.compatible_client_secrets AS s SET replaced_at = renew_compatible_client_secret.at
  WHERE s.compatible_client_id = found_client.id AND s.replaced_at IS NULL;
  GET DIAGNOSTICS replaced = ROW_COUNT;
  INSERT INTO access.compatible_client_secrets (compatible_client_id, secret_hash, created_at)
  VALUES (found_client.id, renew_compatible_client_secret.secret_hash, renew_compatible_client_secret.at);
  IF replaced > 0 THEN
    INSERT INTO access.events (company_id, program, heading, subject_id, details, at)
    VALUES (found_client.client_company_id, 'users', 'client-secret-renewed', NULL,
      jsonb_build_object('clientId', found_client.client_id, 'name', found_client.name), renew_compatible_client_secret.at);
  END IF;
  RETURN true;
END
$renew$;

-- A live client by its client id and the hash of its live secret, for the
-- token step and the revoke endpoint, before any company is known: its row
-- id, its client id, its name, its redirect URI, its scopes and its two
-- settings. One statement, with the same answer, no row, for an unknown
-- id, a wrong or replaced secret and a deleted client.
CREATE FUNCTION access.compatible_client_by_secret(client text, secret_hash bytea)
RETURNS TABLE (id uuid, client_id text, name text, redirect_uri text, scopes text[], pkce_required boolean, service_accounts_allowed boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, c.client_id, c.name, c.redirect_uri, c.scopes, c.pkce_required, c.service_accounts_allowed
  FROM access.compatible_clients AS c JOIN access.compatible_client_secrets AS s ON s.compatible_client_id = c.id
  WHERE c.client_id = compatible_client_by_secret.client AND c.deleted_at IS NULL
    AND s.secret_hash = compatible_client_by_secret.secret_hash AND s.replaced_at IS NULL;
END;

-- The clients that the transaction's company's consents name, of any
-- company (D55): each one's row id, its client id, its name and whether it
-- is deleted, and nothing else of it, so a company that activated another
-- company's client lists its consent with the client's name, and learns
-- nothing more of that company or its other clients. No company gives none.
CREATE FUNCTION access.compatible_consent_clients()
RETURNS TABLE (id uuid, client_id text, name text, deleted boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, c.client_id, c.name, c.deleted_at IS NOT NULL
  FROM access.compatible_clients AS c
  WHERE EXISTS (
    SELECT FROM access.compatible_consents AS k
    WHERE k.compatible_client_id = c.id AND k.consent_company_id = ledger.current_company_id()
  );
END;

GRANT EXECUTE ON FUNCTION
  access.renew_compatible_client_secret(text, bytea, timestamptz),
  access.compatible_client_by_secret(text, bytea),
  access.compatible_consent_clients()
TO nortfox_app;
