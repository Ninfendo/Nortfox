-- SPDX-License-Identifier: AGPL-3.0-only
--
-- The authorization requests and the codes of the compatible API's login,
-- and the compatible request that a sign-in serves (slice 2e, Clients and
-- Tokens; plan 2.11, 2.13 and 2.21). See db/README.md, the schema access,
-- and decision 0008 in docs/decisions/.
--
-- A program sends a person's browser to the authorization step with its
-- client id. The step stores the request, bound to the browser's login
-- cookie, and the person signs in, picks a company and approves or denies.
-- An approval gives a consent (0017) and a code, which the program trades
-- for its tokens. Requests and codes are secret install-wide tables: the app
-- reaches them only through the functions below, and each is kept only as
-- the SHA-256 of the whole token.
--
-- The functions run as the owner, with their search path pinned, and only
-- the app may call them.

-- The authorization requests -------------------------------------------------------
--
-- A request of the authorization step (nfw_): the client; the redirect URI,
-- where the browser goes back, which is always the client's registered one,
-- and whether the program sent it, since the token step then wants the same
-- one (RFC 6749, 4.1.3); the scopes it asks for, in its order; its state,
-- which goes back to the program as it came, of any length, so any text but
-- an empty one; the code challenge, if any (S256: 43 characters of
-- base64url); the account type, service when the program asks for a service
-- account; the hash of the login cookie that binds it to the browser that
-- started it; when it was made, its end, and when it was used, by an approval
-- or a denial. It works once.
--
-- A client is never deleted from its table (0017), so the foreign key keeps
-- no row from the purge, which deletes a request at its end.
CREATE TABLE access.compatible_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL CONSTRAINT compatible_requests_token_hash_form CHECK (octet_length(token_hash) = 32),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  redirect_uri text NOT NULL CONSTRAINT compatible_requests_redirect_uri_form CHECK (access.oauth_redirect_uris_form(ARRAY[redirect_uri])),
  redirect_uri_sent boolean NOT NULL,
  scopes text[] NOT NULL CONSTRAINT compatible_requests_scopes_form CHECK (scopes::text ~ '^\{[a-z]+(,[a-z]+)*\}$'),
  state text NOT NULL CONSTRAINT compatible_requests_state_there CHECK (state <> ''),
  code_challenge text CONSTRAINT compatible_requests_code_challenge_form CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  account_type text CONSTRAINT compatible_requests_account_type_known CHECK (account_type = 'service'),
  binding_hash bytea NOT NULL CONSTRAINT compatible_requests_binding_hash_form CHECK (octet_length(binding_hash) = 32),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT compatible_requests_token_hash_key UNIQUE (token_hash),
  CONSTRAINT compatible_requests_binding_hash_key UNIQUE (binding_hash)
);
CREATE TRIGGER compatible_requests_set_once BEFORE UPDATE ON access.compatible_requests
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at');
SELECT meta.protect_install_table('access.compatible_requests');

-- The codes ------------------------------------------------------------------------
--
-- A code of an approved request (nfe_): its request, one code each; the
-- consent it stands for and that consent's client; the request's redirect
-- URI, whether the program sent it, and its code challenge, if any, which the
-- token step checks; when it was made, its end, and when it was used. It
-- works once. It names its request by a plain id, since the purge deletes a
-- request before its code. A consent is never deleted from its table (0017).
CREATE TABLE access.compatible_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL CONSTRAINT compatible_codes_token_hash_form CHECK (octet_length(token_hash) = 32),
  request_id uuid NOT NULL,
  consent_id uuid NOT NULL REFERENCES access.compatible_consents (id),
  compatible_client_id uuid NOT NULL REFERENCES access.compatible_clients (id),
  redirect_uri text NOT NULL CONSTRAINT compatible_codes_redirect_uri_form CHECK (access.oauth_redirect_uris_form(ARRAY[redirect_uri])),
  redirect_uri_sent boolean NOT NULL,
  code_challenge text CONSTRAINT compatible_codes_code_challenge_form CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CONSTRAINT compatible_codes_token_hash_key UNIQUE (token_hash),
  CONSTRAINT compatible_codes_request_key UNIQUE (request_id)
);
CREATE TRIGGER compatible_codes_set_once BEFORE UPDATE ON access.compatible_codes
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('used_at');
SELECT meta.protect_install_table('access.compatible_codes');

-- The functions of the step ----------------------------------------------------------

-- Whether a request of the client lives at `at`: it is not used, it is
-- before its end, its client is not deleted, and the client as it is now
-- would still be given it. So its redirect URI is still the client's
-- registered one, and a browser is never sent to an address that the client
-- no longer has; each scope it asks for is still registered for the client,
-- so no new consent holds another; it has a challenge when the client
-- requires PKCE; and the client allows service accounts when it is for one.
-- A consent given before a change of the client stays as it was given
-- (0017). The one rule of every function here that finds a request. It takes
-- the two rows, and not their ids, so a function that locks them holds the
-- rule against what the rows say after the locks. No role but the owner may
-- run it.
CREATE FUNCTION access.compatible_request_lives(request access.compatible_requests, client access.compatible_clients, at timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT (compatible_request_lives.request).used_at IS NULL
    AND (compatible_request_lives.request).expires_at > compatible_request_lives.at
    AND (compatible_request_lives.client).deleted_at IS NULL
    AND (compatible_request_lives.client).redirect_uri = (compatible_request_lives.request).redirect_uri
    AND (compatible_request_lives.request).scopes <@ (compatible_request_lives.client).scopes
    AND ((compatible_request_lives.request).code_challenge IS NOT NULL OR NOT (compatible_request_lives.client).pkce_required)
    AND ((compatible_request_lives.request).account_type IS NULL OR (compatible_request_lives.client).service_accounts_allowed);
END;

-- A live client by its client id alone, for the authorization step, before
-- any sign-in and any company: its row id, its client id, its name, its
-- redirect URI, its scopes and its two settings. No row for an unknown id
-- or a deleted client.
CREATE FUNCTION access.compatible_client_by_id(client text)
RETURNS TABLE (id uuid, client_id text, name text, redirect_uri text, scopes text[], pkce_required boolean, service_accounts_allowed boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, c.client_id, c.name, c.redirect_uri, c.scopes, c.pkce_required, c.service_accounts_allowed
  FROM access.compatible_clients AS c
  WHERE c.client_id = compatible_client_by_id.client AND c.deleted_at IS NULL;
END;

-- Opens a request of a live client, by the client's row id, and gives its
-- id. `redirect_uri` is the one that the program sent, which must be the
-- client's registered one, character for character, or NULL when it sent
-- none: the request then holds the registered one. NULL for a client that is
-- not there or is deleted, and for a request that the client may not make:
-- with another redirect URI, a scope it is not registered for, no challenge
-- when it requires PKCE, or for a service account when it allows none.
CREATE FUNCTION access.open_compatible_request(
  token_hash bytea, compatible_client uuid, redirect_uri text, scopes text[], state text, code_challenge text, account_type text,
  binding_hash bytea, at timestamptz, expires_at timestamptz
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.compatible_requests (
    token_hash, compatible_client_id, redirect_uri, redirect_uri_sent, scopes, state, code_challenge, account_type, binding_hash, created_at, expires_at
  )
  SELECT open_compatible_request.token_hash, c.id, c.redirect_uri, open_compatible_request.redirect_uri IS NOT NULL, open_compatible_request.scopes,
    open_compatible_request.state, open_compatible_request.code_challenge, open_compatible_request.account_type, open_compatible_request.binding_hash,
    open_compatible_request.at, open_compatible_request.expires_at
  FROM access.compatible_clients AS c
  WHERE c.id = open_compatible_request.compatible_client AND c.deleted_at IS NULL
    AND c.redirect_uri = COALESCE(open_compatible_request.redirect_uri, c.redirect_uri)
    AND open_compatible_request.scopes <@ c.scopes
    AND (open_compatible_request.code_challenge IS NOT NULL OR NOT c.pkce_required)
    AND (open_compatible_request.account_type IS NULL OR c.service_accounts_allowed)
  RETURNING id;
END;

-- A live request, by its hash and the hash of the login cookie it is bound
-- to, with its client. Nothing for any other.
CREATE FUNCTION access.compatible_request_by_token(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  request_id uuid, compatible_client_id uuid, client_id text, client_name text, redirect_uri text, scopes text[], state text, account_type text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT r.id, c.id, c.client_id, c.name, r.redirect_uri, r.scopes, r.state, r.account_type
  FROM access.compatible_requests AS r JOIN access.compatible_clients AS c ON c.id = r.compatible_client_id
  WHERE r.token_hash = compatible_request_by_token.token_hash AND r.binding_hash = compatible_request_by_token.binding_hash
    AND access.compatible_request_lives(r, c, compatible_request_by_token.at);
END;

-- Uses a live request once, as an approval or a denial does, and gives it as
-- access.compatible_request_by_token does; nothing when it is not live. It
-- locks the request's row and its client's, FOR NO KEY UPDATE, and holds
-- them against the rule after the locks: of two uses at once, the second
-- finds the request used; a use that waited for the client's deletion, or
-- for a change that ends the request, finds it dead; and a deletion or a
-- change that comes later waits for the use's transaction, so the consent
-- that the approval gives finds its client live (0017) and as the rule read
-- it. An approval locks the person's membership before it calls this (plan
-- D47).
CREATE FUNCTION access.use_compatible_request(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  request_id uuid, compatible_client_id uuid, client_id text, client_name text, redirect_uri text, scopes text[], state text, account_type text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  found_request uuid;
BEGIN
  SELECT r.id INTO found_request
  FROM access.compatible_requests AS r JOIN access.compatible_clients AS c ON c.id = r.compatible_client_id
  WHERE r.token_hash = use_compatible_request.token_hash AND r.binding_hash = use_compatible_request.binding_hash
    AND access.compatible_request_lives(r, c, use_compatible_request.at)
  FOR NO KEY UPDATE OF r, c;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  UPDATE access.compatible_requests AS r SET used_at = use_compatible_request.at WHERE r.id = found_request;
  RETURN QUERY
    SELECT r.id, c.id, c.client_id, c.name, r.redirect_uri, r.scopes, r.state, r.account_type
    FROM access.compatible_requests AS r JOIN access.compatible_clients AS c ON c.id = r.compatible_client_id
    WHERE r.id = found_request;
END
$use$;

-- The client of the live request `request`, its client id and its name,
-- while the request is bound to the login cookie whose hash is
-- `binding_hash`. A sign-in names it as its application, as it names an MCP
-- client through access.oauth_client_of_request (0013). Nothing for any
-- other request or cookie.
CREATE FUNCTION access.compatible_client_of_request(request uuid, binding_hash bytea, at timestamptz)
RETURNS TABLE (client_id text, client_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.client_id, c.name
  FROM access.compatible_requests AS r JOIN access.compatible_clients AS c ON c.id = r.compatible_client_id
  WHERE r.id = compatible_client_of_request.request AND r.binding_hash = compatible_client_of_request.binding_hash
    AND access.compatible_request_lives(r, c, compatible_client_of_request.at);
END;

-- Issues the code of a used request, for a live consent of the transaction's
-- person in the transaction's company for the request's client, and gives its
-- id. The consent is of the kind that the request asked for, a service
-- account's when its account type is service and a person's otherwise, and
-- has the request's own scopes, in its order: a person approves a compatible
-- request as it was asked. The code takes the request's redirect URI,
-- whether the program sent it, and its challenge. NULL otherwise, and for a
-- request that has a code already.
CREATE FUNCTION access.issue_compatible_code(token_hash bytea, request uuid, consent uuid, at timestamptz, expires_at timestamptz) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.compatible_codes (
    token_hash, request_id, consent_id, compatible_client_id, redirect_uri, redirect_uri_sent, code_challenge, created_at, expires_at
  )
  SELECT issue_compatible_code.token_hash, r.id, k.id, r.compatible_client_id, r.redirect_uri, r.redirect_uri_sent, r.code_challenge,
    issue_compatible_code.at, issue_compatible_code.expires_at
  FROM access.compatible_requests AS r JOIN access.compatible_consents AS k ON k.compatible_client_id = r.compatible_client_id
  WHERE r.id = issue_compatible_code.request AND r.used_at IS NOT NULL
    AND k.id = issue_compatible_code.consent AND k.revoked_at IS NULL
    AND k.consent_company_id = ledger.current_company_id() AND k.identity_id = access.current_person_id()
    AND k.kind = CASE WHEN r.account_type IS NULL THEN 'user' ELSE 'serviceAccount' END
    AND k.scopes = r.scopes
  ON CONFLICT ON CONSTRAINT compatible_codes_request_key DO NOTHING
  RETURNING id;
END;

GRANT EXECUTE ON FUNCTION
  access.compatible_client_by_id(text),
  access.open_compatible_request(bytea, uuid, text, text[], text, text, text, bytea, timestamptz, timestamptz),
  access.compatible_request_by_token(bytea, bytea, timestamptz),
  access.use_compatible_request(bytea, bytea, timestamptz),
  access.compatible_client_of_request(uuid, bytea, timestamptz),
  access.issue_compatible_code(bytea, uuid, uuid, timestamptz, timestamptz)
TO nortfox_app;

-- The compatible request that a sign-in serves -------------------------------------------
--
-- A sign-in at the consent page serves the request that the page passes, so
-- it names the request's client as its application (0013). Now the request
-- may be a compatible client's too. A login challenge, a BankID login order
-- and an OIDC login request each keep its row id in a column of its own
-- beside the MCP client's, a plain id with no foreign key as that one is,
-- and never both. An OIDC request keeps the nfw_ id sealed in the column
-- that held an nfq_ one, sealed in the same way, so the rekey command moves
-- it with no change of its own. The rows from before this migration serve no
-- compatible request.
ALTER TABLE access.login_challenges
  ADD COLUMN compatible_request_id uuid,
  ADD CONSTRAINT login_challenges_one_request CHECK (oauth_request_id IS NULL OR compatible_request_id IS NULL);

-- A verification order serves no request of either kind; the rest of the
-- form is 0018's.
ALTER TABLE access.bankid_orders
  ADD COLUMN compatible_request_id uuid,
  ADD CONSTRAINT bankid_orders_one_request CHECK (oauth_request_id IS NULL OR compatible_request_id IS NULL),
  DROP CONSTRAINT bankid_orders_verification_form,
  ADD CONSTRAINT bankid_orders_verification_form CHECK (purpose <> 'verification' OR (
    identity_id IS NOT NULL AND operation IS NOT NULL AND change_hash IS NOT NULL AND binding_hash IS NOT NULL AND oauth_request_id IS NULL
    AND compatible_request_id IS NULL AND status <> 'password-step'
  ));

-- A link request serves no request of either kind, and a login request has
-- the sealed id exactly when it has one of the two row ids; the rest of the
-- two forms is 0013's.
ALTER TABLE access.oidc_requests
  ADD COLUMN compatible_request_id uuid,
  ADD CONSTRAINT oidc_requests_one_request CHECK (oauth_request_id IS NULL OR compatible_request_id IS NULL),
  DROP CONSTRAINT oidc_requests_link_form,
  ADD CONSTRAINT oidc_requests_link_form CHECK (purpose <> 'link' OR (
    identity_id IS NOT NULL AND session_id IS NOT NULL AND binding_hash IS NULL AND oauth_request_id IS NULL AND compatible_request_id IS NULL
    AND oauth_request_token IS NULL
  )),
  DROP CONSTRAINT oidc_requests_oauth_request_whole,
  ADD CONSTRAINT oidc_requests_oauth_request_whole CHECK (
    (oauth_request_id IS NULL AND compatible_request_id IS NULL) = (oauth_request_token IS NULL)
  );

-- Opens a login challenge after a right password, as 0013's does, under a
-- share lock on the identity's row, and keeps the request the sign-in
-- serves, an MCP client's or a compatible one's, if any. It takes the place
-- of 0013's; a call without the last argument names no compatible one.
DROP FUNCTION access.open_challenge(bytea, uuid, text, bytea, timestamptz, timestamptz, uuid);
CREATE FUNCTION access.open_challenge(
  token_hash bytea, person uuid, method text, device_hash bytea, at timestamptz, expires_at timestamptz, oauth_request uuid DEFAULT NULL,
  compatible_request uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.login_challenges (token_hash, identity_id, method, device_hash, created_at, expires_at, oauth_request_id, compatible_request_id)
  SELECT open_challenge.token_hash, i.id, open_challenge.method, open_challenge.device_hash, open_challenge.at, open_challenge.expires_at,
    open_challenge.oauth_request, open_challenge.compatible_request
  FROM access.identities AS i
  WHERE i.id = open_challenge.person AND i.status = 'active'
  FOR SHARE OF i
  RETURNING id;
END;

-- A live challenge by its hash, as 0013's gives it, and the compatible
-- request it serves while that request lives. It takes the place of 0013's.
DROP FUNCTION access.challenge_by_token(bytea, timestamptz);
CREATE FUNCTION access.challenge_by_token(token_hash bytea, at timestamptz)
RETURNS TABLE (
  challenge_id uuid, identity_id uuid, status text, method text, device_hash bytea, wrong_attempts smallint,
  totp_secret_id uuid, totp_secret bytea, totp_state text, totp_last_used_step bigint, oauth_request_id uuid, compatible_request_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT c.id, i.id, i.status, c.method, c.device_hash, c.wrong_attempts, s.id, s.secret, s.state, s.last_used_step, r.id, q.id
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
  LEFT JOIN (access.compatible_requests AS q JOIN access.compatible_clients AS p ON p.id = q.compatible_client_id)
    ON q.id = c.compatible_request_id AND access.compatible_request_lives(q, p, challenge_by_token.at)
  WHERE c.token_hash = challenge_by_token.token_hash AND c.used_at IS NULL
    AND c.expires_at > challenge_by_token.at AND c.wrong_attempts < 5;
END;

-- Opens a login order as 0019's does, for the request the sign-in serves, an
-- MCP client's or a compatible one's, or none. It takes the place of
-- 0019's; a call without the last argument names no compatible one.
DROP FUNCTION access.open_bankid_login(bytea, bytea, uuid, text, bytea, bytea, text, text, bytea, timestamptz, timestamptz);
CREATE FUNCTION access.open_bankid_login(
  token_hash bytea, binding_hash bytea, oauth_request uuid, kind text, nonce_hash bytea, start_address bytea,
  order_ref text, qr_start_token text, qr_start_secret bytea, at timestamptz, expires_at timestamptz, compatible_request uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.bankid_orders (
    token_hash, purpose, binding_hash, oauth_request_id, compatible_request_id, kind, nonce_hash, start_address, order_ref, qr_start_token,
    qr_start_secret, started_at, collected_at, expires_at
  )
  VALUES (
    open_bankid_login.token_hash, 'login', open_bankid_login.binding_hash, open_bankid_login.oauth_request, open_bankid_login.compatible_request,
    open_bankid_login.kind, open_bankid_login.nonce_hash, open_bankid_login.start_address, open_bankid_login.order_ref,
    open_bankid_login.qr_start_token, open_bankid_login.qr_start_secret, open_bankid_login.at, open_bankid_login.at, open_bankid_login.expires_at
  )
  RETURNING id;
END;

-- A live login order as 0019's gives it, and the compatible request it
-- serves while that request lives and is bound to the same cookie. It takes
-- the place of 0019's.
DROP FUNCTION access.bankid_login_order(bytea, bytea, timestamptz);
CREATE FUNCTION access.bankid_login_order(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, order_ref text, qr_start_token text, qr_start_secret bytea, started_at timestamptz, expires_at timestamptz,
  identity_id uuid, identity_status text, personal_identity_number text, oauth_request_id uuid,
  kind text, nonce_hash bytea, start_address bytea, unknown_person boolean,
  hint_code text, failed_on_own_error boolean, compatible_request_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at,
    o.identity_id, i.status, o.personal_identity_number, r.id,
    o.kind, o.nonce_hash, o.start_address, o.unknown_person,
    o.hint_code, o.failed_on_own_error, q.id
  FROM access.bankid_orders AS o
  LEFT JOIN access.identities AS i ON i.id = o.identity_id
  LEFT JOIN access.oauth_requests AS r ON r.id = o.oauth_request_id AND r.binding_hash = o.binding_hash
    AND r.used_at IS NULL AND r.expires_at > bankid_login_order.at
  LEFT JOIN (access.compatible_requests AS q JOIN access.compatible_clients AS p ON p.id = q.compatible_client_id)
    ON q.id = o.compatible_request_id AND q.binding_hash = o.binding_hash AND access.compatible_request_lives(q, p, bankid_login_order.at)
  WHERE o.token_hash = bankid_login_order.token_hash AND o.binding_hash = bankid_login_order.binding_hash AND o.purpose = 'login'
    AND o.used_at IS NULL AND o.expires_at > bankid_login_order.at;
END;

-- Opens a login request to an OIDC provider as 0013's does, for the request
-- the sign-in serves, an MCP client's or a compatible one's, with that
-- request's sealed id, `oauth_request_token`, or none. It takes the place of
-- 0013's; a call without the last argument names no compatible one.
DROP FUNCTION access.open_oidc_login(bytea, text, bytea, text, bytea, uuid, bytea, timestamptz, timestamptz);
CREATE FUNCTION access.open_oidc_login(
  state_hash bytea, nonce text, code_verifier bytea, provider text, binding_hash bytea, oauth_request uuid, oauth_request_token bytea,
  at timestamptz, expires_at timestamptz, compatible_request uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.oidc_requests (
    state_hash, nonce, code_verifier, provider, purpose, binding_hash, oauth_request_id, compatible_request_id, oauth_request_token,
    created_at, expires_at
  )
  VALUES (
    open_oidc_login.state_hash, open_oidc_login.nonce, open_oidc_login.code_verifier, open_oidc_login.provider, 'login',
    open_oidc_login.binding_hash, open_oidc_login.oauth_request, open_oidc_login.compatible_request, open_oidc_login.oauth_request_token,
    open_oidc_login.at, open_oidc_login.expires_at
  )
  RETURNING id;
END;

-- Uses a live login request once, as 0013's does, and gives the request the
-- sign-in serves, an MCP client's or a compatible one's, with its sealed id,
-- only while that request lives and is bound to the same cookie. It takes
-- the place of 0013's.
DROP FUNCTION access.use_oidc_login(bytea, bytea, text, timestamptz);
CREATE FUNCTION access.use_oidc_login(state_hash bytea, binding_hash bytea, provider text, at timestamptz)
RETURNS TABLE (request_id uuid, nonce text, code_verifier bytea, oauth_request_id uuid, oauth_request_token bytea, compatible_request_id uuid)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH used AS (
    UPDATE access.oidc_requests AS o SET used_at = use_oidc_login.at
    WHERE o.state_hash = use_oidc_login.state_hash AND o.binding_hash = use_oidc_login.binding_hash AND o.purpose = 'login'
      AND o.provider = use_oidc_login.provider AND o.used_at IS NULL AND o.expires_at > use_oidc_login.at
    RETURNING o.id, o.nonce, o.code_verifier, o.binding_hash, o.oauth_request_id, o.oauth_request_token, o.compatible_request_id
  )
  SELECT u.id, u.nonce, u.code_verifier, r.id, CASE WHEN r.id IS NOT NULL OR q.id IS NOT NULL THEN u.oauth_request_token END, q.id
  FROM used AS u
  LEFT JOIN access.oauth_requests AS r ON r.id = u.oauth_request_id AND r.binding_hash = u.binding_hash
    AND r.used_at IS NULL AND r.expires_at > use_oidc_login.at
  LEFT JOIN (access.compatible_requests AS q JOIN access.compatible_clients AS p ON p.id = q.compatible_client_id)
    ON q.id = u.compatible_request_id AND q.binding_hash = u.binding_hash AND access.compatible_request_lives(q, p, use_oidc_login.at);
END;

GRANT EXECUTE ON FUNCTION
  access.open_challenge(bytea, uuid, text, bytea, timestamptz, timestamptz, uuid, uuid),
  access.challenge_by_token(bytea, timestamptz),
  access.open_bankid_login(bytea, bytea, uuid, text, bytea, bytea, text, text, bytea, timestamptz, timestamptz, uuid),
  access.bankid_login_order(bytea, bytea, timestamptz),
  access.open_oidc_login(bytea, text, bytea, text, bytea, uuid, bytea, timestamptz, timestamptz, uuid),
  access.use_oidc_login(bytea, bytea, text, timestamptz)
TO nortfox_app;

-- The purge ----------------------------------------------------------------------------
--
-- The purge, as 0013 made it, and the compatible requests and codes at their
-- end, used ones too. A sign-in's row names a request by a plain id, so the
-- purge deletes a request with no wait while such a row is held. It deletes
-- no client and no consent of the compatible API.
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
  DELETE FROM access.compatible_codes AS c WHERE c.expires_at <= purge_expired.at;
  DELETE FROM access.recovery_codes AS r WHERE r.used_at IS NOT NULL;
  DELETE FROM access.email_changes AS c WHERE c.expires_at <= purge_expired.at;
  DELETE FROM access.reset_tokens AS t WHERE t.expires_at <= purge_expired.at;
  DELETE FROM access.bankid_orders AS o WHERE o.expires_at <= purge_expired.at;
  DELETE FROM access.oidc_requests AS o WHERE o.expires_at <= purge_expired.at;
  PERFORM access.erase_identity_rows(ARRAY(SELECT i.id FROM access.identities AS i WHERE i.status = 'deleted'));
END
$purge$;
