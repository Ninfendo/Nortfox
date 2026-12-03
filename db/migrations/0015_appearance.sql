-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0015 the appearance (slice 2d).
--
-- A person's own appearance values, Utseende: the style, the colours, the
-- mode, the corners, the menu, the fonts, the tables and Talformat (issue
-- #13, the theme switcher; docs/design/theming.md). One row per identity, in
-- an install-wide table of the class person: a person's look belongs to no
-- company, and holds the same in every company. Each value is a short id
-- of the catalogue, never CSS: a check of each column's form holds that even
-- against a bug of the server, which checks the catalogue itself. A person
-- with no row has the default look. resetMyAppearance deletes the row, so
-- the app may delete too. Deleting an identity erases its row.
--
-- The four lookup functions that find a session or a token give the
-- identity's language with the rest (issue #126), so the server reads a
-- request's language in the lookup it runs anyway, with no query of its own.
-- Each is made again from its last body, with the language after its other
-- columns: a function's columns change only with a new function.
--
-- See db/README.md, the schema access, and decision 0009 in docs/decisions/.

-- The appearance ------------------------------------------------------------------
CREATE TABLE access.appearances (
  identity_id uuid NOT NULL REFERENCES access.identities (id),
  style text NOT NULL CONSTRAINT appearances_style_form CHECK (style ~ '^[a-z0-9-]{1,40}$'),
  base text NOT NULL CONSTRAINT appearances_base_form CHECK (base ~ '^[a-z0-9-]{1,40}$'),
  accent text NOT NULL CONSTRAINT appearances_accent_form CHECK (accent ~ '^[a-z0-9-]{1,40}$'),
  chart text NOT NULL CONSTRAINT appearances_chart_form CHECK (chart ~ '^[a-z0-9-]{1,40}$'),
  mode text NOT NULL CONSTRAINT appearances_mode_form CHECK (mode ~ '^[a-z0-9-]{1,40}$'),
  radius text NOT NULL CONSTRAINT appearances_radius_form CHECK (radius ~ '^[a-z0-9-]{1,40}$'),
  menu text NOT NULL CONSTRAINT appearances_menu_form CHECK (menu ~ '^[a-z0-9-]{1,40}$'),
  menu_accent text NOT NULL CONSTRAINT appearances_menu_accent_form CHECK (menu_accent ~ '^[a-z0-9-]{1,40}$'),
  body text NOT NULL CONSTRAINT appearances_body_form CHECK (body ~ '^[a-z0-9-]{1,40}$'),
  heading text NOT NULL CONSTRAINT appearances_heading_form CHECK (heading ~ '^[a-z0-9-]{1,40}$'),
  density text NOT NULL CONSTRAINT appearances_density_form CHECK (density ~ '^[a-z0-9-]{1,40}$'),
  row_tint text NOT NULL CONSTRAINT appearances_row_tint_form CHECK (row_tint ~ '^[a-z0-9-]{1,40}$'),
  number_format text NOT NULL CONSTRAINT appearances_number_format_form CHECK (number_format ~ '^[a-z0-9-]{1,40}$'),
  updated_at timestamptz NOT NULL,
  CONSTRAINT appearances_pkey PRIMARY KEY (identity_id)
);
SELECT meta.protect_install_table('access.appearances');
CREATE POLICY person_select ON access.appearances FOR SELECT TO nortfox_app USING (identity_id = access.current_person_id());
CREATE POLICY person_insert ON access.appearances FOR INSERT TO nortfox_app WITH CHECK (identity_id = access.current_person_id());
CREATE POLICY person_update ON access.appearances FOR UPDATE TO nortfox_app
  USING (identity_id = access.current_person_id()) WITH CHECK (identity_id = access.current_person_id());
CREATE POLICY person_delete ON access.appearances FOR DELETE TO nortfox_app USING (identity_id = access.current_person_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON access.appearances TO nortfox_app;

-- The language in the lookups --------------------------------------------------------
--
-- 0007's access.session_by_token and access.lock_session, 0010's
-- access.api_token_by_token and 0011's access.oauth_access_token_by_token,
-- each with the identity's language as its last column.

-- A session that has not ended, by its hash, with the identity's status, its
-- second step, the idle time it was last seen under, and its company,
-- membership and permissions when it chose a company. The server ends one
-- that is past its time, or whose membership is no longer the person's
-- active one. Since 0015 it gives the identity's language too.
DROP FUNCTION access.session_by_token(bytea);
CREATE FUNCTION access.session_by_token(token_hash bytea)
RETURNS TABLE (
  session_id uuid, identity_id uuid, status text, method text, second_step text, device_id uuid, started_at timestamptz, last_seen_at timestamptz,
  idle_timeout_minutes integer, current_company_id uuid, current_membership_id uuid, permissions jsonb, language text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT s.id, s.identity_id, i.status, s.method, s.second_step, s.device_id, s.started_at, s.last_seen_at,
    s.idle_timeout_minutes, s.current_company_id, s.current_membership_id, s.permissions, i.language
  FROM access.sessions AS s JOIN access.identities AS i ON i.id = s.identity_id
  WHERE s.token_hash = session_by_token.token_hash AND s.ended_at IS NULL;
END;

-- The same session as access.session_by_token gives, with its row locked
-- FOR NO KEY UPDATE until the transaction ends, read after the lock: a
-- session that ended while the caller waited is not given. The server reads
-- a session so before each write of its lookup, ends or notes it, and judges
-- it again on that row. So the requests of one session that write take
-- turns, and none writes from what it read before another one's write: a
-- burst past the idle time ends the session once and is refused whole.
-- Since 0015 it gives the identity's language too.
DROP FUNCTION access.lock_session(bytea);
CREATE FUNCTION access.lock_session(token_hash bytea)
RETURNS TABLE (
  session_id uuid, identity_id uuid, status text, method text, second_step text, device_id uuid, started_at timestamptz, last_seen_at timestamptz,
  idle_timeout_minutes integer, current_company_id uuid, current_membership_id uuid, permissions jsonb, language text
)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT s.id, s.identity_id, i.status, s.method, s.second_step, s.device_id, s.started_at, s.last_seen_at,
    s.idle_timeout_minutes, s.current_company_id, s.current_membership_id, s.permissions, i.language
  FROM access.sessions AS s JOIN access.identities AS i ON i.id = s.identity_id
  WHERE s.token_hash = lock_session.token_hash AND s.ended_at IS NULL
  FOR NO KEY UPDATE OF s;
END;

-- A live token by its hash: not revoked. It gives the token's person, the
-- identity's status, the company and the membership, and the scopes. The
-- resolver reads it before it knows any company, so it runs as the owner.
-- The resolver then acts as the person, and takes the token only while the
-- one membership function gives the token's membership as the person's
-- active one in the token's company. Since 0015 it gives the identity's
-- language too.
DROP FUNCTION access.api_token_by_token(bytea);
CREATE FUNCTION access.api_token_by_token(token_hash bytea)
RETURNS TABLE (token_id uuid, identity_id uuid, status text, token_company_id uuid, membership_id uuid, scopes text[], language text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, t.identity_id, i.status, t.token_company_id, t.membership_id, t.scopes, i.language
  FROM access.api_tokens AS t JOIN access.identities AS i ON i.id = t.identity_id
  WHERE t.token_hash = api_token_by_token.token_hash AND t.revoked_at IS NULL;
END;

-- A live access token by its hash, at `at`: not revoked, before its end, of a
-- consent that is not revoked. It gives the token's id, the consent's person
-- with the identity's status, the consent, its company and membership, the
-- client, and the token's scopes. The resolver reads it before it knows any
-- company, then acts as the person, an integration through the client, and
-- takes the token only while the one membership function gives the
-- consent's membership as the person's active one in its company. Since 0015
-- it gives the identity's language too.
DROP FUNCTION access.oauth_access_token_by_token(bytea, timestamptz);
CREATE FUNCTION access.oauth_access_token_by_token(token_hash bytea, at timestamptz)
RETURNS TABLE (
  token_id uuid, identity_id uuid, status text, consent_id uuid, consent_company_id uuid, membership_id uuid,
  oauth_client_id uuid, client_id text, client_name text, scopes text[], language text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, k.identity_id, i.status, k.id, k.consent_company_id, k.membership_id, l.id, l.client_id, l.client_name, t.scopes, i.language
  FROM access.oauth_access_tokens AS t
  JOIN access.consents AS k ON k.id = t.consent_id
  JOIN access.oauth_clients AS l ON l.id = k.oauth_client_id
  JOIN access.identities AS i ON i.id = k.identity_id
  WHERE t.token_hash = oauth_access_token_by_token.token_hash AND t.revoked_at IS NULL
    AND t.expires_at > oauth_access_token_by_token.at AND k.revoked_at IS NULL;
END;

GRANT EXECUTE ON FUNCTION
  access.session_by_token(bytea),
  access.lock_session(bytea),
  access.api_token_by_token(bytea),
  access.oauth_access_token_by_token(bytea, timestamptz)
TO nortfox_app;

-- Deleting an identity ------------------------------------------------------------------
--
-- The erasure, as 0013 made it, and the person's appearance. Like the rest,
-- it skips a row that another transaction holds (SKIP LOCKED), which the
-- purge erases later.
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
  DELETE FROM access.appearances AS a WHERE a.identity_id IN (
    SELECT x.identity_id FROM access.appearances AS x WHERE x.identity_id = ANY (erase_identity_rows.persons) FOR UPDATE SKIP LOCKED
  );
END
$erase$;
