-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0013 BankID and OIDC: the BankID orders, the requests to an OIDC provider
-- and the provider accounts linked to an identity; the time an identity's
-- first BankID login turned BankID on; the authorization request that a
-- sign-in serves; and the deletion and the purge of what they hold. See
-- db/README.md, the schema access, and decisions 0008 and 0009 in
-- docs/decisions/.
--
-- Two new tables are install-wide and secret, and the app reaches them only
-- through the functions below: access.bankid_orders and access.oidc_requests
-- (apps/server/src/db/table-guard.ts, INSTALL_TABLES). NortFox's own order id
-- (nfb_) and an OIDC request's state (nff_) are kept only as the SHA-256 of
-- the token. The provider's QR start secret, the code verifier and an
-- authorization request's nfq_ id are kept only sealed, under a key that the
-- install secret gives, with the key's id in the sealed form. The third,
-- access.oidc_links, is a person table: the app reads the person's own links,
-- and the functions below link and unlink one.
--
-- The lock rule of 0012: the erasure of a deleted identity and the purge
-- skip a row that another transaction holds, so no row that they delete may
-- be one that a skipped row points to, or the delete waits for the held row.
-- So no new table and no new column has a foreign key to access.sessions or
-- access.oauth_requests: a row names a session or an authorization request
-- by a plain id, which a lookup reads only joined to a live row, and nothing
-- points to the new tables. Each function that writes a person's login rows
-- locks the identity's row first, and acts only for an active identity.
--
-- The times come from the server's clock, which the server passes in, so a
-- test can move it, but when the rekey command retires a key id's check
-- value: the database stamps that, as it stamps when the value was stored.
--
-- A change of install secret (the end of this file): access.install_key
-- stores the check value of a new key id once the server gives a key for
-- every key id that is not retired, and the rekey command moves each sealed
-- value to the current key and retires an old key id once no row needs it.

-- The time BankID was turned on ------------------------------------------------------
--
-- The identity's first BankID login asks for its password once, and the
-- right password turns BankID on (the owner's choice C of 2026-12-01): a
-- later BankID login gives the session at once. bankid_enabled_at is when
-- that happened. It goes from none to a time once, only while the identity
-- has a personnummer, and only through access.confirm_bankid_login (below).
-- The update that deletes the identity empties it, as it empties the
-- personnummer.
ALTER TABLE access.identities ADD COLUMN bankid_enabled_at timestamptz;
ALTER TABLE access.identities DROP CONSTRAINT identities_deleted_holds_nothing;
ALTER TABLE access.identities ADD CONSTRAINT identities_deleted_holds_nothing
  CHECK (status = 'active' OR (personal_identity_number IS NULL AND mobile IS NULL AND bankid_enabled_at IS NULL));

-- The rules no policy keeps, as 0006 made them, and the time BankID was
-- turned on: no identity is made with it; it is set once, from none to a
-- time, only on an identity that has its personnummer already, and never
-- changes or clears after; and the update that deletes the identity empties
-- it itself, as it stamps deleted_at, so no deleting update needs to name
-- it. The trigger runs as the owner, so it cannot tell the owner's function
-- that sets the time from the app: the app's UPDATE is granted by column
-- (below), and leaves this one out.
CREATE OR REPLACE FUNCTION access.identities_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM ledger.refuse('append_only', jsonb_build_object('table', 'access.identities', 'operation', 'DELETE'));
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'created_at', 'operation', 'create'));
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'deleted_at', 'operation', 'create'));
    END IF;
    IF NEW.status IS DISTINCT FROM 'active' THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'status', 'operation', 'create'));
    END IF;
    IF NEW.bankid_enabled_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'bankid_enabled_at', 'operation', 'create'));
    END IF;
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'id', 'operation', 'update'));
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'created_at', 'operation', 'update'));
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'deleted_at', 'operation', 'update'));
  END IF;
  IF OLD.status = 'deleted' AND NEW.status IS DISTINCT FROM 'deleted' THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'status', 'operation', 'update'));
  END IF;
  IF OLD.personal_identity_number IS NOT NULL AND NEW.personal_identity_number IS DISTINCT FROM OLD.personal_identity_number
    AND NOT (NEW.personal_identity_number IS NULL AND OLD.status = 'active' AND NEW.status = 'deleted') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'personal_identity_number', 'operation', 'update'));
  END IF;
  IF NEW.bankid_enabled_at IS DISTINCT FROM OLD.bankid_enabled_at AND NOT (OLD.status = 'active' AND NEW.status = 'deleted')
    AND (OLD.bankid_enabled_at IS NOT NULL OR OLD.personal_identity_number IS NULL) THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'bankid_enabled_at', 'operation', 'update'));
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'deleted' THEN
    NEW.deleted_at := clock_timestamp();
    NEW.bankid_enabled_at := NULL;
  END IF;
  RETURN NEW;
END
$rules$;

-- The app changes the person's own row, under the person policy of 0006,
-- in every column but the time BankID was turned on: its UPDATE is granted
-- by column. The identities' trigger keeps the rules of each column.
REVOKE UPDATE ON access.identities FROM nortfox_app;
GRANT UPDATE (id, name, email, personal_identity_number, mobile, language, two_step, status, created_at, deleted_at) ON access.identities TO nortfox_app;

-- The authorization request that a sign-in serves ------------------------------------
--
-- A sign-in that an MCP client's authorization step started names the
-- client as its application (the owner's choice B of 2026-12-01): the step's
-- page passes the request's id, the server finds the live request bound to
-- the browser's login cookie, and the login challenge, the BankID order or
-- the OIDC request keeps that request's row id, never its nfq_ id in clear.
-- A plain id with no foreign key, so the purge of the request never waits
-- for a held row that names it; a lookup gives it only joined to a live
-- request.
ALTER TABLE access.login_challenges ADD COLUMN oauth_request_id uuid;

-- Opens a login challenge after a right password, as 0008's does, under a
-- share lock on the identity's row, and keeps the authorization request the
-- sign-in serves, if any. It takes the place of 0008's; a call with its six
-- arguments names none.
DROP FUNCTION access.open_challenge(bytea, uuid, text, bytea, timestamptz, timestamptz);
CREATE FUNCTION access.open_challenge(
  token_hash bytea, person uuid, method text, device_hash bytea, at timestamptz, expires_at timestamptz, oauth_request uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.login_challenges (token_hash, identity_id, method, device_hash, created_at, expires_at, oauth_request_id)
  SELECT open_challenge.token_hash, i.id, open_challenge.method, open_challenge.device_hash, open_challenge.at, open_challenge.expires_at, open_challenge.oauth_request
  FROM access.identities AS i
  WHERE i.id = open_challenge.person AND i.status = 'active'
  FOR SHARE OF i
  RETURNING id;
END;

-- A live challenge by its hash, as 0006's gives it, with the person's TOTP
-- secret, and the authorization request it serves while that request lives:
-- not used and before its end. It takes the place of 0006's.
DROP FUNCTION access.challenge_by_token(bytea, timestamptz);
CREATE FUNCTION access.challenge_by_token(token_hash bytea, at timestamptz)
RETURNS TABLE (
  challenge_id uuid, identity_id uuid, status text, method text, device_hash bytea, wrong_attempts smallint,
  totp_secret_id uuid, totp_secret bytea, totp_state text, totp_last_used_step bigint, oauth_request_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, i.id, i.status, c.method, c.device_hash, c.wrong_attempts, s.id, s.secret, s.state, s.last_used_step, r.id
  FROM access.login_challenges AS c
  JOIN access.identities AS i ON i.id = c.identity_id
  LEFT JOIN LATERAL (
    SELECT t.id, t.secret, t.state, t.last_used_step
    FROM access.totp_secrets AS t
    WHERE t.identity_id = i.id AND t.state IN ('active', 'pending')
    ORDER BY t.state = 'active' DESC
    LIMIT 1
  ) AS s ON true
  LEFT JOIN access.oauth_requests AS r ON r.id = c.oauth_request_id AND r.used_at IS NULL AND r.expires_at > challenge_by_token.at
  WHERE c.token_hash = challenge_by_token.token_hash AND c.used_at IS NULL
    AND c.expires_at > challenge_by_token.at AND c.wrong_attempts < 5;
END;

-- The client of the live authorization request `request`, its public id and
-- its name, while the request is bound to the login cookie whose hash is
-- `binding_hash`: not used, before its end. A sign-in names it as its
-- application. Nothing for any other request or cookie. It takes the place
-- of 0011's lookup by the login cookie alone, which a hostile page could
-- point at its own client's request: the cookie alone names no client now.
DROP FUNCTION access.oauth_client_of_binding(bytea, timestamptz);
CREATE FUNCTION access.oauth_client_of_request(request uuid, binding_hash bytea, at timestamptz)
RETURNS TABLE (client_id text, client_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.client_id, c.client_name
  FROM access.oauth_requests AS r JOIN access.oauth_clients AS c ON c.id = r.oauth_client_id
  WHERE r.id = oauth_client_of_request.request AND r.binding_hash = oauth_client_of_request.binding_hash
    AND r.used_at IS NULL AND r.expires_at > oauth_client_of_request.at;
END;

-- The path of a statement ----------------------------------------------------------
--
-- Whether the statement that fired the calling trigger runs in the function
-- named `function_name` (such as access.retire_install_key), called by
-- itself: the outermost frame of the call stack is that function's. A
-- trigger lets the one change that only that function makes. A statement
-- that a role sends itself, a DO block, or another function has another
-- outermost frame. The frame names the function with its schema, since
-- the search path of every function here leaves the schema access out.
CREATE FUNCTION access.called_from(function_name text) RETURNS boolean
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $called$
DECLARE
  stack text;
BEGIN
  GET DIAGNOSTICS stack = PG_CONTEXT;
  -- The last line of the stack is its outermost frame: the greedy .* takes every line before it.
  RETURN strpos(' ' || regexp_replace(stack, '^.*\n', ''), ' ' || function_name || '(') > 0;
END
$called$;

-- The BankID orders -----------------------------------------------------------------
--
-- A BankID order (plan 2.16): NortFox's own order id (nfb_), kept only as
-- its hash, which the browser holds; its purpose, a login or a verification;
-- the provider's order reference, its qrStartToken, the time the provider
-- answered the start, and its QR start secret, sealed (the server computes
-- fresh QR data from those three at each collect, so none ever changes);
-- its end; its status; and when it was used.
--
-- A login order is bound to the login cookie of the browser that started
-- it, by the cookie's hash, and may serve an authorization request, by its
-- row id. It names its identity only once it completes, together with the
-- personnummer it completed with, so the erasure of a deleted identity finds
-- it. An order whose personnummer no active identity has completes nothing,
-- and keeps the number nowhere. A verification order names its identity,
-- the operation, and the SHA-256 of the change's canonical JSON. The
-- personnummer is kept only on a complete order.
--
-- An order is made pending, and moves once: to failed, to complete, or, for
-- a login of an identity that has not turned BankID on, to the password
-- step, where it waits, unused, for confirmBankIdLogin. It works once: a
-- complete login is used as its session opens, the password step as its
-- password gives the session, and a verification by the change it was
-- started for, in the change's own transaction. A secret install-wide table.
CREATE TABLE access.bankid_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL CONSTRAINT bankid_orders_token_hash_form CHECK (octet_length(token_hash) = 32),
  purpose text NOT NULL CONSTRAINT bankid_orders_purpose_known CHECK (purpose IN ('login', 'verification')),
  identity_id uuid CONSTRAINT bankid_orders_identity_id_fkey REFERENCES access.identities (id),
  operation text CONSTRAINT bankid_orders_operation_form CHECK (operation ~ '^[a-z][A-Za-z0-9]{0,99}$'),
  change_hash bytea CONSTRAINT bankid_orders_change_hash_form CHECK (octet_length(change_hash) = 32),
  binding_hash bytea CONSTRAINT bankid_orders_binding_hash_form CHECK (octet_length(binding_hash) = 32),
  oauth_request_id uuid,
  order_ref text NOT NULL CONSTRAINT bankid_orders_order_ref_form CHECK (order_ref ~ '^[\x21-\x7e]{1,255}$'),
  qr_start_token text NOT NULL CONSTRAINT bankid_orders_qr_start_token_form CHECK (qr_start_token ~ '^[\x21-\x7e]{1,255}$'),
  -- The sealed form of a secret of 16 to 256 bytes: the version (1), the key id (1 to 255), the nonce (12), the secret and the tag (16).
  qr_start_secret bytea NOT NULL CONSTRAINT bankid_orders_qr_start_secret_sealed
    CHECK (octet_length(qr_start_secret) BETWEEN 46 AND 286 AND get_byte(qr_start_secret, 0) = 1 AND get_byte(qr_start_secret, 1) <> 0),
  started_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CONSTRAINT bankid_orders_status_known CHECK (status IN ('pending', 'failed', 'complete', 'password-step')),
  personal_identity_number text CONSTRAINT bankid_orders_personal_identity_number_form CHECK (personal_identity_number ~ '^[0-9]{8}-[0-9]{4}$'),
  used_at timestamptz,
  CONSTRAINT bankid_orders_token_hash_key UNIQUE (token_hash),
  CONSTRAINT bankid_orders_login_form CHECK (purpose <> 'login' OR (
    binding_hash IS NOT NULL AND operation IS NULL AND change_hash IS NULL AND (identity_id IS NULL) = (personal_identity_number IS NULL)
  )),
  CONSTRAINT bankid_orders_verification_form CHECK (purpose <> 'verification' OR (
    identity_id IS NOT NULL AND operation IS NOT NULL AND change_hash IS NOT NULL AND binding_hash IS NULL AND oauth_request_id IS NULL
    AND status <> 'password-step'
  )),
  CONSTRAINT bankid_orders_number_when_complete CHECK ((personal_identity_number IS NOT NULL) = (status IN ('complete', 'password-step'))),
  CONSTRAINT bankid_orders_used_when_complete CHECK (used_at IS NULL OR status IN ('complete', 'password-step'))
);
CREATE INDEX bankid_orders_identity ON access.bankid_orders (identity_id) WHERE identity_id IS NOT NULL;

-- An order is made pending, and its status moves once, from pending; an
-- order made with another status, or a move from another, is refused. Its
-- QR start secret changes only when the rekey command moves it to the
-- current key (access.move_sealed_value, at the end of this file), for every
-- role: the secret stays the same, sealed anew.
CREATE FUNCTION access.bankid_orders_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status IS DISTINCT FROM 'pending' THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'status', 'operation', 'create'));
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND OLD.status <> 'pending' THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'status', 'operation', 'update'));
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.qr_start_secret IS DISTINCT FROM OLD.qr_start_secret AND NOT access.called_from('access.move_sealed_value') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'qr_start_secret', 'operation', 'update'));
  END IF;
  RETURN NEW;
END
$rules$;

CREATE TRIGGER bankid_orders_rules BEFORE INSERT OR UPDATE ON access.bankid_orders
  FOR EACH ROW EXECUTE FUNCTION access.bankid_orders_rules();
CREATE TRIGGER bankid_orders_set_once BEFORE UPDATE ON access.bankid_orders
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once(
    'order_ref', 'qr_start_token', 'started_at', 'identity_id', 'personal_identity_number', 'used_at'
  );
SELECT meta.protect_install_table('access.bankid_orders');

-- The requests to an OIDC provider ----------------------------------------------------
--
-- A request to an OIDC provider (plan 2.17): its state, a NortFox token
-- (nff_) that the browser carries to the provider and back, kept only as
-- its hash; the nonce, which the provider's ID token must carry; the PKCE
-- code verifier, sealed (43 to 128 characters); the provider, by its id in
-- the install's providers file; its purpose; when it was made, its end, and
-- when it was used.
--
-- A login request is bound to the login cookie, by the cookie's hash, and
-- may serve an authorization request: its row id, with its nfq_ id sealed,
-- both or neither, so the sign-in can send the browser back to the
-- request's consent page. A link request names its identity and the session
-- that started it, a plain id, and nothing else. It works once. A secret
-- install-wide table.
CREATE TABLE access.oidc_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash bytea NOT NULL CONSTRAINT oidc_requests_state_hash_form CHECK (octet_length(state_hash) = 32),
  nonce text NOT NULL CONSTRAINT oidc_requests_nonce_form CHECK (nonce ~ '^[A-Za-z0-9_-]{43}$'),
  code_verifier bytea NOT NULL CONSTRAINT oidc_requests_code_verifier_sealed
    CHECK (octet_length(code_verifier) BETWEEN 73 AND 158 AND get_byte(code_verifier, 0) = 1 AND get_byte(code_verifier, 1) <> 0),
  provider text NOT NULL CONSTRAINT oidc_requests_provider_form CHECK (provider ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(provider) <= 64),
  purpose text NOT NULL CONSTRAINT oidc_requests_purpose_known CHECK (purpose IN ('login', 'link')),
  identity_id uuid CONSTRAINT oidc_requests_identity_id_fkey REFERENCES access.identities (id),
  session_id uuid,
  binding_hash bytea CONSTRAINT oidc_requests_binding_hash_form CHECK (octet_length(binding_hash) = 32),
  oauth_request_id uuid,
  -- An nfq_ id of 47 characters, sealed: 77 bytes.
  oauth_request_token bytea CONSTRAINT oidc_requests_oauth_request_token_sealed
    CHECK (octet_length(oauth_request_token) = 77 AND get_byte(oauth_request_token, 0) = 1 AND get_byte(oauth_request_token, 1) <> 0),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT oidc_requests_state_hash_key UNIQUE (state_hash),
  CONSTRAINT oidc_requests_login_form CHECK (purpose <> 'login' OR (binding_hash IS NOT NULL AND identity_id IS NULL AND session_id IS NULL)),
  CONSTRAINT oidc_requests_link_form CHECK (purpose <> 'link' OR (
    identity_id IS NOT NULL AND session_id IS NOT NULL AND binding_hash IS NULL AND oauth_request_id IS NULL AND oauth_request_token IS NULL
  )),
  CONSTRAINT oidc_requests_oauth_request_whole CHECK ((oauth_request_id IS NULL) = (oauth_request_token IS NULL))
);
CREATE INDEX oidc_requests_identity ON access.oidc_requests (identity_id) WHERE identity_id IS NOT NULL;
CREATE TRIGGER oidc_requests_set_once BEFORE UPDATE ON access.oidc_requests
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at');
SELECT meta.protect_install_table('access.oidc_requests');

-- The linked accounts --------------------------------------------------------------------
--
-- A provider account linked to an identity: the provider, the account's
-- subject, and for the microsoft preset the token's tenant (tid), since a
-- subject is unique only within its issuer (OIDC Core 5.7), and the
-- multi-tenant endpoint has an issuer per tenant. An account links to one
-- identity: unique on the provider, the subject and the tenant, with no
-- tenant as one value (NULLS NOT DISTINCT), so a google or apple subject
-- links once, and a microsoft subject once per tenant. The key's columns
-- are in the order a sign-in finds an account by, the provider and the
-- subject first. An identity links one account of a provider, since
-- linkOidc and unlinkOidc name only the provider.
--
-- The account's label (2g's need 1): the ID token's email claim at link
-- time, or else its preferred_username, or else the subject, which the
-- person sees in their own links. It is personal data: no index, key,
-- policy or lookup matches on it, so it never finds an account. It goes with
-- the link, at an unlink and at the identity's deletion. Nothing of a link
-- ever changes. A person install-wide table: the app reads the person's own
-- links.
CREATE TABLE access.oidc_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL CONSTRAINT oidc_links_identity_id_fkey REFERENCES access.identities (id),
  provider text NOT NULL CONSTRAINT oidc_links_provider_form CHECK (provider ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(provider) <= 64),
  tid uuid,
  subject text NOT NULL CONSTRAINT oidc_links_subject_form CHECK (subject ~ '^[\x20-\x7e]{1,255}$'),
  account_label text NOT NULL CONSTRAINT oidc_links_account_label_form CHECK (
    char_length(account_label) BETWEEN 1 AND 320
    AND account_label !~ '[\x0001-\x001f\x007f-\x009f\x2028\x2029\x061c\x200e\x200f\x202a-\x202e\x2066-\x2069]'
  ),
  linked_at timestamptz NOT NULL,
  CONSTRAINT oidc_links_tid_of_microsoft CHECK ((provider = 'microsoft') = (tid IS NOT NULL)),
  CONSTRAINT oidc_links_account_key UNIQUE NULLS NOT DISTINCT (provider, subject, tid),
  CONSTRAINT oidc_links_one_per_provider UNIQUE (identity_id, provider)
);
CREATE TRIGGER oidc_links_set_once BEFORE UPDATE ON access.oidc_links
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('identity_id', 'provider', 'tid', 'subject', 'account_label', 'linked_at');
SELECT meta.protect_install_table('access.oidc_links');
CREATE POLICY person_select ON access.oidc_links FOR SELECT TO nortfox_app USING (identity_id = access.current_person_id());
GRANT SELECT ON access.oidc_links TO nortfox_app;

-- The functions of BankID --------------------------------------------------------------------
--
-- The app's only way to the BankID orders. Each runs as the owner, with its
-- search path pinned, and only the app may call it. One that writes a
-- person's order locks the identity's row first, and reads the identity
-- after the lock: so a deletion of the identity at the same time waits for
-- it, and then erases what it made, or it waits for the deletion, and then
-- does nothing. One that acts for a person reads the person from the
-- transaction's settings (access.current_person_id); a login runs before the
-- person is known.

-- Opens a login order, once the provider has answered its start, bound to
-- the login cookie whose hash is `binding_hash`, for the authorization
-- request `oauth_request` or none, and gives its id.
CREATE FUNCTION access.open_bankid_login(
  token_hash bytea, binding_hash bytea, oauth_request uuid, order_ref text, qr_start_token text, qr_start_secret bytea,
  at timestamptz, expires_at timestamptz
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, oauth_request_id, order_ref, qr_start_token, qr_start_secret, started_at, expires_at)
  VALUES (
    open_bankid_login.token_hash, 'login', open_bankid_login.binding_hash, open_bankid_login.oauth_request, open_bankid_login.order_ref,
    open_bankid_login.qr_start_token, open_bankid_login.qr_start_secret, open_bankid_login.at, open_bankid_login.expires_at
  )
  RETURNING id;
END;

-- A live login order, by its hash and the hash of the login cookie it is
-- bound to: not used, before its end, whatever its status. With it, its
-- identity, with the identity's status, and the personnummer once it has
-- completed, and the authorization request it serves while that request
-- lives and is bound to the same cookie. Nothing for any other.
CREATE FUNCTION access.bankid_login_order(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, order_ref text, qr_start_token text, qr_start_secret bytea, started_at timestamptz, expires_at timestamptz,
  identity_id uuid, identity_status text, personal_identity_number text, oauth_request_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at,
    o.identity_id, i.status, o.personal_identity_number, r.id
  FROM access.bankid_orders AS o
  LEFT JOIN access.identities AS i ON i.id = o.identity_id
  LEFT JOIN access.oauth_requests AS r ON r.id = o.oauth_request_id AND r.binding_hash = o.binding_hash
    AND r.used_at IS NULL AND r.expires_at > bankid_login_order.at
  WHERE o.token_hash = bankid_login_order.token_hash AND o.binding_hash = bankid_login_order.binding_hash AND o.purpose = 'login'
    AND o.used_at IS NULL AND o.expires_at > bankid_login_order.at;
END;

-- Completes a pending login order, before its end, with the personnummer
-- that the provider's collect gave. It locks the row of the active identity
-- that has the number first (FOR SHARE), as the session that follows needs
-- it; then the order names that identity and keeps the number. When the
-- identity has turned BankID on, the order is complete and used at once,
-- as its session opens in the same transaction; otherwise it waits, unused,
-- at the password step. It gives the identity and whether BankID is on; a
-- row with no identity when no active identity has the number, which then
-- is kept nowhere and leaves the order pending; and no row for an order that
-- is not a live, pending login order. Of two at once, the second finds the
-- order no longer pending.
CREATE FUNCTION access.complete_bankid_login(order_id uuid, personal_identity_number text, at timestamptz)
RETURNS TABLE (identity_id uuid, bankid_enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $complete$
DECLARE
  person uuid;
  enabled boolean;
BEGIN
  SELECT i.id, i.bankid_enabled_at IS NOT NULL INTO person, enabled
  FROM access.identities AS i
  WHERE i.personal_identity_number = complete_bankid_login.personal_identity_number AND i.status = 'active'
  FOR SHARE;
  IF NOT EXISTS (
    SELECT FROM access.bankid_orders AS o
    WHERE o.id = complete_bankid_login.order_id AND o.purpose = 'login' AND o.status = 'pending'
      AND o.used_at IS NULL AND o.expires_at > complete_bankid_login.at
  ) THEN
    RETURN;
  END IF;
  IF person IS NULL THEN
    RETURN QUERY SELECT NULL::uuid, false;
    RETURN;
  END IF;
  UPDATE access.bankid_orders AS o SET
    status = CASE WHEN enabled THEN 'complete' ELSE 'password-step' END,
    identity_id = person,
    personal_identity_number = complete_bankid_login.personal_identity_number,
    used_at = CASE WHEN enabled THEN complete_bankid_login.at END
  WHERE o.id = complete_bankid_login.order_id AND o.purpose = 'login' AND o.status = 'pending'
    AND o.used_at IS NULL AND o.expires_at > complete_bankid_login.at;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT person, enabled;
END
$complete$;

-- The first BankID login's password step: uses a login order of the
-- transaction's person that waits at the step, bound to the login cookie
-- whose hash is `binding_hash`, before its end, once; turns BankID on, once;
-- and gives 'confirmed'. The server checks the password first, outside any
-- transaction, against the hash it read, `password_hash`. This locks the
-- identity's row first, FOR NO KEY UPDATE, and then reads, in a statement of
-- its own, that the identity is active with its personnummer and that its
-- password is still that hash: so a change of the password, a deletion or
-- another confirm at the same time either comes first, and this finds the
-- login changed or the order used, and does nothing, or waits for this.
-- Otherwise nothing changes, and it says why: 'login-changed' when the
-- transaction's person is not the active identity with its personnummer
-- and that password hash, and 'no-step' when the login holds but the order
-- does not wait at the step for this person and this cookie, such as one
-- that another confirm used first. The server gives a right password's
-- counts back after 'no-step', since the password was the identity's. A
-- later order of the identity at the step gives its session too, and
-- BankID stays on from the first.
CREATE FUNCTION access.confirm_bankid_login(order_id uuid, binding_hash bytea, password_hash text, at timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $confirm$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN 'login-changed';
  END IF;
  -- A statement after the lock, so it reads the identity and its password as a change that came first left them.
  PERFORM FROM access.identities AS i JOIN access.password_credentials AS p ON p.identity_id = i.id
  WHERE i.id = person AND i.status = 'active' AND i.personal_identity_number IS NOT NULL
    AND p.password_hash = confirm_bankid_login.password_hash;
  IF NOT FOUND THEN
    RETURN 'login-changed';
  END IF;
  UPDATE access.bankid_orders AS o SET used_at = confirm_bankid_login.at
  WHERE o.id = confirm_bankid_login.order_id AND o.purpose = 'login' AND o.status = 'password-step' AND o.identity_id = person
    AND o.binding_hash = confirm_bankid_login.binding_hash AND o.used_at IS NULL AND o.expires_at > confirm_bankid_login.at;
  IF NOT FOUND THEN
    RETURN 'no-step';
  END IF;
  UPDATE access.identities AS i SET bankid_enabled_at = confirm_bankid_login.at WHERE i.id = person AND i.bankid_enabled_at IS NULL;
  RETURN 'confirmed';
END
$confirm$;

-- Opens a verification order of the transaction's person, whose identity is
-- active and has a personnummer, once the provider has answered its start,
-- for the operation and the SHA-256 of the change, and gives its id; NULL
-- otherwise. It locks the identity's row first (FOR SHARE).
CREATE FUNCTION access.open_bankid_verification(
  token_hash bytea, operation text, change_hash bytea, order_ref text, qr_start_token text, qr_start_secret bytea,
  at timestamptz, expires_at timestamptz
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $open$
DECLARE
  person uuid := access.current_person_id();
  made uuid;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' AND i.personal_identity_number IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, order_ref, qr_start_token, qr_start_secret, started_at, expires_at)
  VALUES (
    open_bankid_verification.token_hash, 'verification', person, open_bankid_verification.operation, open_bankid_verification.change_hash,
    open_bankid_verification.order_ref, open_bankid_verification.qr_start_token, open_bankid_verification.qr_start_secret,
    open_bankid_verification.at, open_bankid_verification.expires_at
  )
  RETURNING id INTO made;
  RETURN made;
END
$open$;

-- A live verification order of the transaction's person, whose identity is
-- active, by its hash: not used, before its end, whatever its status. It
-- gives what a collect needs, and the operation and the change's hash that
-- a verification checks. Nothing for any other, or another person's.
CREATE FUNCTION access.bankid_verification_order(token_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, operation text, change_hash bytea, order_ref text, qr_start_token text, qr_start_secret bytea,
  started_at timestamptz, expires_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.operation, o.change_hash, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at
  FROM access.bankid_orders AS o JOIN access.identities AS i ON i.id = o.identity_id
  WHERE o.token_hash = bankid_verification_order.token_hash AND o.purpose = 'verification'
    AND o.identity_id = access.current_person_id() AND i.status = 'active'
    AND o.used_at IS NULL AND o.expires_at > bankid_verification_order.at;
END;

-- Completes a pending verification order of the transaction's person,
-- before its end, with the personnummer that the provider's collect gave:
-- complete, keeping the number, when it is the identity's own, and failed,
-- keeping it nowhere, when it is not. It locks the identity's row first
-- (FOR SHARE), and gives the new status; NULL for an order that is not a
-- live, pending verification of the person's, or an identity that is not
-- active.
CREATE FUNCTION access.complete_bankid_verification(order_id uuid, personal_identity_number text, at timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $complete$
DECLARE
  person uuid := access.current_person_id();
  number text;
  done text;
BEGIN
  SELECT i.personal_identity_number INTO number FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  UPDATE access.bankid_orders AS o SET
    status = CASE WHEN number = complete_bankid_verification.personal_identity_number THEN 'complete' ELSE 'failed' END,
    personal_identity_number = CASE WHEN number = complete_bankid_verification.personal_identity_number THEN number END
  WHERE o.id = complete_bankid_verification.order_id AND o.purpose = 'verification' AND o.identity_id = person AND o.status = 'pending'
    AND o.used_at IS NULL AND o.expires_at > complete_bankid_verification.at
  RETURNING o.status INTO done;
  RETURN done;
END
$complete$;

-- Fails a pending order, before its end, as a collect that the provider
-- answered failed does, and gives true; false otherwise. A login order is
-- failed in any transaction; a verification order only as its person, whose
-- identity is active, and whose row it locks first (FOR SHARE).
CREATE FUNCTION access.fail_bankid_order(order_id uuid, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fail$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  IF person IS NOT NULL THEN
    PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
  END IF;
  UPDATE access.bankid_orders AS o SET status = 'failed'
  WHERE o.id = fail_bankid_order.order_id AND o.status = 'pending' AND o.used_at IS NULL AND o.expires_at > fail_bankid_order.at
    AND (o.purpose = 'login' OR o.identity_id = person);
  RETURN FOUND;
END
$fail$;

-- Uses a complete verification order of the transaction's person once, by
-- its hash, for exactly the operation and the change it was started for,
-- before its end, in the change's own transaction, and gives true; false
-- otherwise: a pending or failed order, another operation or change, or an
-- identity that is not active. It locks the identity's row first, with the
-- lock that the change of the row takes too (FOR NO KEY UPDATE), so of two
-- uses at once the second waits for the first, and then finds the order
-- used.
CREATE FUNCTION access.use_bankid_verification(token_hash bytea, operation text, change_hash bytea, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE access.bankid_orders AS o SET used_at = use_bankid_verification.at
  WHERE o.token_hash = use_bankid_verification.token_hash AND o.purpose = 'verification' AND o.identity_id = person
    AND o.status = 'complete' AND o.operation = use_bankid_verification.operation AND o.change_hash = use_bankid_verification.change_hash
    AND o.used_at IS NULL AND o.expires_at > use_bankid_verification.at;
  RETURN FOUND;
END
$use$;

-- The functions of OIDC ------------------------------------------------------------------
--
-- The app's only way to the OIDC requests, and to link and unlink an
-- account. As those of BankID: each runs as the owner, with its search path
-- pinned, and only the app may call it; one that writes a person's rows
-- locks the identity's row first and acts only for an active identity; one
-- that acts for a person reads the person from the settings.

-- Opens a login request, bound to the login cookie whose hash is
-- `binding_hash`, for the authorization request `oauth_request`, with its
-- sealed nfq_ id, or none, and gives its id.
CREATE FUNCTION access.open_oidc_login(
  state_hash bytea, nonce text, code_verifier bytea, provider text, binding_hash bytea, oauth_request uuid, oauth_request_token bytea,
  at timestamptz, expires_at timestamptz
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.oidc_requests (
    state_hash, nonce, code_verifier, provider, purpose, binding_hash, oauth_request_id, oauth_request_token, created_at, expires_at
  )
  VALUES (
    open_oidc_login.state_hash, open_oidc_login.nonce, open_oidc_login.code_verifier, open_oidc_login.provider, 'login',
    open_oidc_login.binding_hash, open_oidc_login.oauth_request, open_oidc_login.oauth_request_token, open_oidc_login.at, open_oidc_login.expires_at
  )
  RETURNING id;
END;

-- Uses a live login request once, by its state, the hash of the login
-- cookie it is bound to and its provider, before its end, and gives what the
-- exchange of the provider's code needs; with the authorization request it
-- serves, and that request's sealed nfq_ id, only while that request lives
-- and is bound to the same cookie. Nothing for any other, or a link request.
CREATE FUNCTION access.use_oidc_login(state_hash bytea, binding_hash bytea, provider text, at timestamptz)
RETURNS TABLE (request_id uuid, nonce text, code_verifier bytea, oauth_request_id uuid, oauth_request_token bytea)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH used AS (
    UPDATE access.oidc_requests AS o SET used_at = use_oidc_login.at
    WHERE o.state_hash = use_oidc_login.state_hash AND o.binding_hash = use_oidc_login.binding_hash AND o.purpose = 'login'
      AND o.provider = use_oidc_login.provider AND o.used_at IS NULL AND o.expires_at > use_oidc_login.at
    RETURNING o.id, o.nonce, o.code_verifier, o.binding_hash, o.oauth_request_id, o.oauth_request_token
  )
  SELECT u.id, u.nonce, u.code_verifier, r.id, CASE WHEN r.id IS NOT NULL THEN u.oauth_request_token END
  FROM used AS u
  LEFT JOIN access.oauth_requests AS r ON r.id = u.oauth_request_id AND r.binding_hash = u.binding_hash
    AND r.used_at IS NULL AND r.expires_at > use_oidc_login.at;
END;

-- Opens a link request of the transaction's person, whose identity is
-- active, from the person's live session `session`, and gives its id; NULL
-- otherwise. It locks the identity's row first (FOR SHARE).
CREATE FUNCTION access.open_oidc_link(state_hash bytea, nonce text, code_verifier bytea, provider text, session uuid, at timestamptz, expires_at timestamptz)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $open$
DECLARE
  person uuid := access.current_person_id();
  made uuid;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT FROM access.sessions AS s WHERE s.id = open_oidc_link.session AND s.identity_id = person AND s.ended_at IS NULL) THEN
    RETURN NULL;
  END IF;
  INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, identity_id, session_id, created_at, expires_at)
  VALUES (
    open_oidc_link.state_hash, open_oidc_link.nonce, open_oidc_link.code_verifier, open_oidc_link.provider, 'link', person,
    open_oidc_link.session, open_oidc_link.at, open_oidc_link.expires_at
  )
  RETURNING id INTO made;
  RETURN made;
END
$open$;

-- A live link request of the transaction's person, whose identity is
-- active, by its state, its provider and the session that started it: not
-- used, before its end. It gives what the exchange of the provider's code
-- needs, and uses nothing: linkOidc checks the password first, and only the
-- call that links uses the request (access.link_oidc).
CREATE FUNCTION access.oidc_link_request(state_hash bytea, provider text, session uuid, at timestamptz)
RETURNS TABLE (request_id uuid, nonce text, code_verifier bytea)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.nonce, o.code_verifier
  FROM access.oidc_requests AS o JOIN access.identities AS i ON i.id = o.identity_id
  WHERE o.state_hash = oidc_link_request.state_hash AND o.purpose = 'link' AND o.provider = oidc_link_request.provider
    AND o.identity_id = access.current_person_id() AND o.session_id = oidc_link_request.session AND i.status = 'active'
    AND o.used_at IS NULL AND o.expires_at > oidc_link_request.at;
END;

-- Links the account `subject` (with its tenant `tid` for microsoft, NULL
-- otherwise) of `provider` to the transaction's person, whose identity is
-- active, with its label, and uses the link request once: the person's own,
-- of that provider and session, by its state, before its end. It gives the
-- link's id; NULL when the request is not such a request, or the identity is
-- not active. It locks the identity's row first (FOR NO KEY UPDATE), so of
-- two links at once the second waits, and then finds the request used, or
-- the link that the first made. A link of a provider that the person has an
-- account of linked already, the same account too, is refused by the key of
-- one link per provider: it is checked after the lock, before the insert,
-- since the insert of the same account would break the account's key first,
-- which names another identity. An account that another identity has linked
-- is refused by the account's key. The request then stays unused.
CREATE FUNCTION access.link_oidc(state_hash bytea, provider text, session uuid, tid uuid, subject text, account_label text, at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $link$
DECLARE
  person uuid := access.current_person_id();
  made uuid;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  UPDATE access.oidc_requests AS o SET used_at = link_oidc.at
  WHERE o.state_hash = link_oidc.state_hash AND o.purpose = 'link' AND o.provider = link_oidc.provider AND o.identity_id = person
    AND o.session_id = link_oidc.session AND o.used_at IS NULL AND o.expires_at > link_oidc.at;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT FROM access.oidc_links AS l WHERE l.identity_id = person AND l.provider = link_oidc.provider) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'unique_violation',
      CONSTRAINT = 'oidc_links_one_per_provider',
      SCHEMA = 'access',
      TABLE = 'oidc_links',
      MESSAGE = 'duplicate key value violates unique constraint "oidc_links_one_per_provider"',
      DETAIL = 'The identity has an account of this provider linked already.';
  END IF;
  INSERT INTO access.oidc_links (identity_id, provider, tid, subject, account_label, linked_at)
  VALUES (person, link_oidc.provider, link_oidc.tid, link_oidc.subject, link_oidc.account_label, link_oidc.at)
  RETURNING id INTO made;
  RETURN made;
END
$link$;

-- Unlinks the transaction's person's account of `provider`, whose identity
-- is active, and gives its label, which Kontoaktivitet names; NULL when
-- there is none. It locks the identity's row first (FOR NO KEY UPDATE).
CREATE FUNCTION access.unlink_oidc(provider text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $unlink$
DECLARE
  person uuid := access.current_person_id();
  label text;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  DELETE FROM access.oidc_links AS l WHERE l.identity_id = person AND l.provider = unlink_oidc.provider
  RETURNING l.account_label INTO label;
  RETURN label;
END
$unlink$;

-- The active identity that linked the account `subject` (with its tenant
-- `tid` for microsoft, NULL otherwise) of `provider`, with the link's label,
-- which the sign-in's Kontoaktivitet names. It finds an account only by the
-- provider, the subject and the tenant, never by an address or a label. It
-- locks the identity's row (FOR SHARE) for the session that follows, so a
-- deletion at the same time comes first, and this finds no one, or waits.
CREATE FUNCTION access.oidc_login_identity(provider text, tid uuid, subject text)
RETURNS TABLE (identity_id uuid, account_label text)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT i.id, l.account_label
  FROM access.oidc_links AS l JOIN access.identities AS i ON i.id = l.identity_id
  WHERE l.provider = oidc_login_identity.provider AND l.subject = oidc_login_identity.subject
    AND l.tid IS NOT DISTINCT FROM oidc_login_identity.tid AND i.status = 'active'
  FOR SHARE OF i;
END;

GRANT EXECUTE ON FUNCTION
  access.open_challenge(bytea, uuid, text, bytea, timestamptz, timestamptz, uuid),
  access.challenge_by_token(bytea, timestamptz),
  access.oauth_client_of_request(uuid, bytea, timestamptz),
  access.open_bankid_login(bytea, bytea, uuid, text, text, bytea, timestamptz, timestamptz),
  access.bankid_login_order(bytea, bytea, timestamptz),
  access.complete_bankid_login(uuid, text, timestamptz),
  access.confirm_bankid_login(uuid, bytea, text, timestamptz),
  access.open_bankid_verification(bytea, text, bytea, text, text, bytea, timestamptz, timestamptz),
  access.bankid_verification_order(bytea, timestamptz),
  access.complete_bankid_verification(uuid, text, timestamptz),
  access.fail_bankid_order(uuid, timestamptz),
  access.use_bankid_verification(bytea, text, bytea, timestamptz),
  access.open_oidc_login(bytea, text, bytea, text, bytea, uuid, bytea, timestamptz, timestamptz),
  access.use_oidc_login(bytea, bytea, text, timestamptz),
  access.open_oidc_link(bytea, text, bytea, text, uuid, timestamptz, timestamptz),
  access.oidc_link_request(bytea, text, uuid, timestamptz),
  access.link_oidc(bytea, text, uuid, uuid, text, text, timestamptz),
  access.unlink_oidc(text),
  access.oidc_login_identity(text, uuid, text)
TO nortfox_app;

-- Deleting an identity ------------------------------------------------------------------
--
-- The erasure, as 0012 made it, and the rows of BankID and OIDC that name
-- the identity: its OIDC links with their labels, its requests to link one,
-- and its BankID orders (its verifications, and a login that completed for
-- it). Like the rest, it skips a row that another transaction holds (SKIP
-- LOCKED), which the purge erases later. No row points to these, and none of
-- these has a foreign key to a session or an authorization request, so
-- erasing a session that a held link request names never waits for it.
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
END
$erase$;

-- The purge, as 0012 made it, and the BankID orders and the OIDC requests
-- at their end, used ones too, before the erasure of what each deleted
-- identity still holds, which takes their links and the rows of theirs
-- that a request in flight held or wrote. A login challenge, a BankID order
-- or an OIDC request names a session or an authorization request by a plain
-- id, so the purge deletes a session or a request past its end with no wait
-- while such a row is held. It deletes no identity and no consent.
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
  DELETE FROM access.bankid_orders AS o WHERE o.expires_at <= purge_expired.at;
  DELETE FROM access.oidc_requests AS o WHERE o.expires_at <= purge_expired.at;
  PERFORM access.erase_identity_rows(ARRAY(SELECT i.id FROM access.identities AS i WHERE i.status = 'deleted'));
END
$purge$;

-- A change of install secret ------------------------------------------------------------
--
-- After a change of install secret (plan 2.5), the server starts with the
-- new key and the old keys' files. A value sealed under an old key still
-- opens, and a recovery code's or an e-mail code's HMAC is checked under its
-- row's key id. The rekey command (apps/server/src/rekey.ts) moves every
-- sealed value to the current key, and retires an old key id's check value
-- once no row needs that key, so its file can go. A start needs no key for a
-- retired key id, and a retired key id is never the install secret again.

-- When the rekey command retired the key id's check value, by the
-- database's clock, or none.
ALTER TABLE access.install_keys ADD COLUMN retired_at timestamptz;

-- The rules of the check values, in the place of 0006's, which refused
-- every change and every deletion. A check value is stored with no
-- retirement. It never changes and is never deleted, by any role, the owner
-- too, but for its retirement: retired_at goes from none to a time once, on
-- the path of access.retire_install_key alone, and nothing else of the row
-- changes with it.
CREATE OR REPLACE FUNCTION access.install_keys_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.retired_at IS NOT NULL THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'retired_at', 'operation', 'create'));
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL
    AND NEW.key_id = OLD.key_id AND NEW.check_value = OLD.check_value AND NEW.created_at = OLD.created_at
    AND access.called_from('access.retire_install_key') THEN
    RETURN NEW;
  END IF;
  PERFORM ledger.refuse('append_only', jsonb_build_object('table', 'access.install_keys', 'operation', TG_OP));
  RETURN NULL;
END
$rules$;

DROP TRIGGER install_keys_rules ON access.install_keys;
CREATE TRIGGER install_keys_rules BEFORE INSERT OR UPDATE OR DELETE ON access.install_keys
  FOR EACH ROW EXECUTE FUNCTION access.install_keys_rules();

-- Stores the check value of a key id, and gives every stored key id with
-- its check value and whether it is retired. It takes the place of 0006's,
-- which stored one only on an install that had none. It stores the value of
-- `key_id` when the install has none for that key id, and every check value
-- that is not retired is of a key id in `old_key_ids`: the old keys' files
-- that the start gives. The start checks after the call, in the same
-- transaction, that each value opens with its key (auth/install-key.ts), so
-- a wrong old key file rolls the new value back. So an install's first
-- start stores its value, and a start with a new key id stores its value
-- only beside the old keys' files: a key made again by mistake, with a new
-- key id and no old key file, stores nothing. The function takes the
-- install keys' table lock, so of two starts at once the second waits for
-- the first, and gets what it stored. A call with two arguments gives no
-- old key.
DROP FUNCTION access.install_key(integer, bytea);
CREATE FUNCTION access.install_key(key_id integer, check_value bytea, old_key_ids integer[] DEFAULT '{}')
RETURNS TABLE (kept_key_id integer, kept bytea, retired boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $key$
BEGIN
  LOCK TABLE access.install_keys IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT FROM access.install_keys AS k WHERE k.key_id = install_key.key_id)
    AND NOT EXISTS (
      SELECT FROM access.install_keys AS k
      WHERE k.retired_at IS NULL AND k.key_id <> ALL (COALESCE(install_key.old_key_ids, '{}'))
    ) THEN
    INSERT INTO access.install_keys (key_id, check_value) VALUES (install_key.key_id, install_key.check_value);
  END IF;
  RETURN QUERY SELECT k.key_id::integer, k.check_value, k.retired_at IS NOT NULL FROM access.install_keys AS k ORDER BY k.key_id;
END
$key$;

-- For each key id that the install stored a check value for: whether it is
-- retired, and how many rows need its key. A recovery code that can still
-- be used, and an e-mail change that is not used and has not ended at `at`,
-- keep their code only as an HMAC under the key of their key id, which no
-- command can make again without the code. A recovery code can be used
-- while it is not used and its identity is active and has no personnummer,
-- as access.recovery_code_for reads it: a person who adds a number keeps
-- the code's row, which no function uses, replaces or ends after, and a
-- number is never taken away, so that row needs no key. A sealed value
-- needs the key of the key id in its header until the rekey command moves
-- it: a TOTP secret, a BankID order's QR start secret, and an OIDC
-- request's code verifier and sealed authorization request id. The rekey
-- command says so for each old key id, and retires one that no row needs.
CREATE FUNCTION access.install_key_needs(at timestamptz)
RETURNS TABLE (key_id integer, retired boolean, recovery_codes integer, email_changes integer, sealed integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT k.key_id::integer, k.retired_at IS NOT NULL,
    (SELECT count(*) FROM access.recovery_codes AS r JOIN access.identities AS i ON i.id = r.identity_id
      WHERE r.key_id = k.key_id AND r.used_at IS NULL AND i.status = 'active' AND i.personal_identity_number IS NULL)::integer,
    (SELECT count(*) FROM access.email_changes AS c WHERE c.key_id = k.key_id AND c.used_at IS NULL AND c.expires_at > install_key_needs.at)::integer,
    ((SELECT count(*) FROM access.totp_secrets AS t WHERE get_byte(t.secret, 1) = k.key_id)
      + (SELECT count(*) FROM access.bankid_orders AS o WHERE get_byte(o.qr_start_secret, 1) = k.key_id)
      + (SELECT count(*) FROM access.oidc_requests AS o WHERE get_byte(o.code_verifier, 1) = k.key_id)
      + (SELECT count(*) FROM access.oidc_requests AS o WHERE get_byte(o.oauth_request_token, 1) = k.key_id))::integer
  FROM access.install_keys AS k
  ORDER BY k.key_id;
END;

-- Every sealed value whose key id is not `key_id`, the current one, with
-- what it is sealed for: a TOTP secret with its identity, a BankID order's
-- QR start secret with its order reference, and an OIDC request's code
-- verifier and sealed authorization request id with the request's state
-- hash. The rekey command opens each with the key of its key id, and seals
-- it again under the current key.
CREATE FUNCTION access.sealed_values_to_move(key_id integer)
RETURNS TABLE (kind text, row_id uuid, identity_id uuid, order_ref text, state_hash bytea, sealed bytea)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT v.kind, v.row_id, v.identity_id, v.order_ref, v.state_hash, v.sealed
  FROM (
    SELECT 'totp-secret' AS kind, t.id AS row_id, t.identity_id, NULL::text AS order_ref, NULL::bytea AS state_hash, t.secret AS sealed
    FROM access.totp_secrets AS t
    UNION ALL
    SELECT 'bankid-qr-start-secret', o.id, o.identity_id, o.order_ref, NULL, o.qr_start_secret FROM access.bankid_orders AS o
    UNION ALL
    SELECT 'oidc-code-verifier', o.id, o.identity_id, NULL, o.state_hash, o.code_verifier FROM access.oidc_requests AS o
    UNION ALL
    SELECT 'oidc-authorization-request', o.id, o.identity_id, NULL, o.state_hash, o.oauth_request_token
    FROM access.oidc_requests AS o WHERE o.oauth_request_token IS NOT NULL
  ) AS v
  WHERE get_byte(v.sealed, 1) <> sealed_values_to_move.key_id
  ORDER BY v.kind, v.row_id;
END;

-- Moves one sealed value of the kind `kind` in the row `row_id` from
-- `sealed`, as the row holds it, to `moved`, the same secret sealed under
-- the current key, and gives whether it did. It changes nothing, and gives
-- false, unless `moved` is a sealed value of the same length as `sealed`, of
-- the format's version 1, under another key id than `sealed`, whose check
-- value is stored and not retired, and the row still holds `sealed`: a
-- value that a request used, replaced or deleted since the rekey command
-- read it stays as it is. The database cannot open either, so the command
-- answers for what `moved` holds. The function takes the install keys'
-- table in SHARE mode, so a retirement waits for it, and then counts the
-- value it moved. A BankID order's QR start secret changes on this path
-- alone (access.bankid_orders_rules).
CREATE FUNCTION access.move_sealed_value(kind text, row_id uuid, sealed bytea, moved bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $move$
BEGIN
  LOCK TABLE access.install_keys IN SHARE MODE;
  IF move_sealed_value.moved IS NULL OR move_sealed_value.sealed IS NULL
    OR octet_length(move_sealed_value.moved) <> octet_length(move_sealed_value.sealed) OR octet_length(move_sealed_value.moved) < 2 THEN
    RETURN false;
  END IF;
  IF get_byte(move_sealed_value.moved, 0) <> 1 OR get_byte(move_sealed_value.moved, 1) = get_byte(move_sealed_value.sealed, 1)
    OR NOT EXISTS (SELECT FROM access.install_keys AS k WHERE k.key_id = get_byte(move_sealed_value.moved, 1) AND k.retired_at IS NULL) THEN
    RETURN false;
  END IF;
  CASE move_sealed_value.kind
    WHEN 'totp-secret' THEN
      UPDATE access.totp_secrets AS t SET secret = move_sealed_value.moved
      WHERE t.id = move_sealed_value.row_id AND t.secret = move_sealed_value.sealed;
    WHEN 'bankid-qr-start-secret' THEN
      UPDATE access.bankid_orders AS o SET qr_start_secret = move_sealed_value.moved
      WHERE o.id = move_sealed_value.row_id AND o.qr_start_secret = move_sealed_value.sealed;
    WHEN 'oidc-code-verifier' THEN
      UPDATE access.oidc_requests AS o SET code_verifier = move_sealed_value.moved
      WHERE o.id = move_sealed_value.row_id AND o.code_verifier = move_sealed_value.sealed;
    WHEN 'oidc-authorization-request' THEN
      UPDATE access.oidc_requests AS o SET oauth_request_token = move_sealed_value.moved
      WHERE o.id = move_sealed_value.row_id AND o.oauth_request_token = move_sealed_value.sealed;
    ELSE
      RETURN false;
  END CASE;
  RETURN FOUND;
END
$move$;

-- Retires the check value of the old key id `key_id` once no row needs its
-- key, and gives whether it did: a start then needs no key for it, and its
-- file can go. It retires nothing, and gives false, when `key_id` is
-- `current_key_id`, the key id of the rekey command's install secret; when
-- that one has no check value that is not retired; when `key_id` has none
-- that is not retired; or when a row still needs its key
-- (access.install_key_needs, with the end of an e-mail change at `at`). It
-- takes the install keys' table lock first, so a start or a move at the
-- same time waits for it, or it for them, and then it counts what they
-- wrote. The database stamps the retirement with its own clock.
CREATE FUNCTION access.retire_install_key(key_id integer, current_key_id integer, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $retire$
BEGIN
  LOCK TABLE access.install_keys IN SHARE ROW EXCLUSIVE MODE;
  IF retire_install_key.key_id = retire_install_key.current_key_id
    OR NOT EXISTS (SELECT FROM access.install_keys AS k WHERE k.key_id = retire_install_key.current_key_id AND k.retired_at IS NULL)
    OR NOT EXISTS (SELECT FROM access.install_keys AS k WHERE k.key_id = retire_install_key.key_id AND k.retired_at IS NULL)
    OR EXISTS (
      SELECT FROM access.install_key_needs(retire_install_key.at) AS n
      WHERE n.key_id = retire_install_key.key_id AND n.recovery_codes + n.email_changes + n.sealed > 0
    ) THEN
    RETURN false;
  END IF;
  UPDATE access.install_keys AS k SET retired_at = clock_timestamp() WHERE k.key_id = retire_install_key.key_id;
  RETURN true;
END
$retire$;

GRANT EXECUTE ON FUNCTION
  access.install_key(integer, bytea, integer[]),
  access.install_key_needs(timestamptz),
  access.sealed_values_to_move(integer),
  access.move_sealed_value(text, uuid, bytea, bytea),
  access.retire_install_key(integer, integer, timestamptz)
TO nortfox_app;
