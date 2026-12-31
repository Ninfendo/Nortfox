-- SPDX-License-Identifier: AGPL-3.0-only
--
-- A device at every sign-in, and which events Kontoaktivitet's page lists
-- (issue 247, points 1 to 9 and 24 to 29). See db/README.md, the schema
-- access, and decision 0008 in docs/decisions/.
--
-- A device is one browser for one person: a row of access.known_devices. Until
-- now only a right TOTP code made one. From this version each sign-in is on
-- one, also one with BankID or a linked account, where no code passes.
--
-- The functions run as the owner, with their search path pinned, and only
-- the app may call them.

-- The server of the version before may still run while this does, and it locks
-- the sessions and the devices in both orders. A sign-in with a password takes
-- the devices first. A sign-in with BankID or a linked account, the purge, a
-- password reset and the deletion of an identity take the sessions first. So
-- this never holds one of the two while it waits for the other: PostgreSQL
-- would end one of the two transactions (40P01). It waits for the sessions,
-- and takes the devices only when they are free at once. Otherwise it lets go
-- of the sessions, and tries again. It locks the login requests of a linked
-- account further down, and nobody locks those before these two.
--
-- EXCLUSIVE lets others read the sessions, and do nothing else. A weaker lock
-- would let a request lock the row of its session, which the DELETE below
-- needs, and then wait for this to write it.
DO $locks$
BEGIN
  LOOP
    BEGIN
      LOCK TABLE access.sessions IN EXCLUSIVE MODE;
      LOCK TABLE access.known_devices IN ACCESS EXCLUSIVE MODE NOWAIT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      -- The block is undone by now, and its lock on the sessions with it.
      PERFORM pg_catalog.pg_sleep(0.01);
    END;
  END LOOP;
END
$locks$;

-- The devices -------------------------------------------------------------------------
--
-- What is kept of a device besides its token's hash: its browser and its
-- platform, each a code of a fixed list, when it was last signed in on, and
-- when a TOTP code last passed on it. That time is NULL on a device that only
-- BankID or a linked account has signed in on, and such a device never lets a
-- password sign-in skip the code. The two lists are the contract's
-- (packages/contract/src/device-codes.ts). The browser's own description of
-- itself, which the server reads the two codes from, is kept nowhere.
ALTER TABLE access.known_devices
  ALTER COLUMN last_totp_at DROP NOT NULL,
  ADD COLUMN browser text NOT NULL DEFAULT 'unknown' CONSTRAINT known_devices_browser_known CHECK (browser IN
    ('edge', 'opera', 'samsung', 'firefox', 'chrome', 'safari', 'unknown')),
  ADD COLUMN platform text NOT NULL DEFAULT 'unknown' CONSTRAINT known_devices_platform_known CHECK (platform IN
    ('iphone', 'ipad', 'android-phone', 'android-tablet', 'windows', 'chromeos', 'mac', 'linux', 'unknown')),
  ADD COLUMN last_used_at timestamptz;

-- A device that is known already was last used at its last code, or when one of
-- its sessions was last seen, an ended one too, whichever is later. The index
-- comes first: without it the update would read every session once for each
-- device.
CREATE INDEX sessions_device ON access.sessions (device_id);
UPDATE access.known_devices AS d
SET last_used_at = GREATEST(d.last_totp_at, (SELECT max(s.last_seen_at) FROM access.sessions AS s WHERE s.device_id = d.id));
ALTER TABLE access.known_devices ALTER COLUMN last_used_at SET NOT NULL;

-- A session of a BankID login or a linked account that lives now is on no
-- device, and nobody can tell which it was. It is deleted, as 0007 deleted
-- every session, and its person signs in again. It would have lived for at
-- most 12 hours. An ended one stays until the purge takes it.
DELETE FROM access.sessions WHERE device_id IS NULL AND ended_at IS NULL;

-- A device the person knows, by its hash, with the identity's status, as
-- 0006's gives it. last_totp_at is NULL when no code has passed on it. It
-- locks the device's row until the transaction ends: a sign-in on a device
-- that is just being removed waits, and then finds none, and a removal waits
-- for the sign-in, and then sees its session. A sign-in locks the identity
-- first, then the device, and then adds its session, and waits for no session
-- that is there already. The TOTP step does not hold the identity: it needs no
-- more than a key share of it after the device. That goes together with the
-- others' locks, but not with FOR UPDATE, so nothing may lock an identity FOR
-- UPDATE and then wait for its device.
CREATE OR REPLACE FUNCTION access.known_device(person uuid, device_hash bytea)
RETURNS TABLE (device_id uuid, status text, last_totp_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT d.id, i.status, d.last_totp_at
  FROM access.known_devices AS d JOIN access.identities AS i ON i.id = d.identity_id
  WHERE d.identity_id = known_device.person AND d.device_hash = known_device.device_hash
  FOR NO KEY UPDATE OF d;
END;

-- Remembers a sign-in on a device: makes the device known to the person when
-- it is not, and notes its browser, its platform and the time. Only a
-- sign-in with a right code, `totp`, sets or moves the time of the last code.
-- No time goes back. It gives the device's id and whether this call made the
-- device: of two calls at once on one token, one did. It gives no row for an
-- identity that is not active. It takes the place of 0006's, which only a
-- code called.
DROP FUNCTION access.remember_device(uuid, bytea, timestamptz);
CREATE FUNCTION access.remember_device(person uuid, device_hash bytea, browser text, platform text, totp boolean, at timestamptz)
RETURNS TABLE (device_id uuid, made boolean)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.known_devices AS d (identity_id, device_hash, browser, platform, last_totp_at, last_used_at, created_at)
  SELECT i.id, remember_device.device_hash, remember_device.browser, remember_device.platform,
    CASE WHEN remember_device.totp THEN remember_device.at END, remember_device.at, remember_device.at
  FROM access.identities AS i
  WHERE i.id = remember_device.person AND i.status = 'active'
  ON CONFLICT ON CONSTRAINT known_devices_once DO UPDATE SET
    browser = excluded.browser,
    platform = excluded.platform,
    last_totp_at = GREATEST(d.last_totp_at, excluded.last_totp_at),
    last_used_at = GREATEST(d.last_used_at, excluded.last_used_at)
  RETURNING new.id, old.id IS NULL;
END;

-- The login requests of a linked account --------------------------------------------------
--
-- A sign-in with a linked account leaves the site and comes back, and the
-- device cookie, which is SameSite=Strict, does not come back with it. So the
-- start keeps the cookie's hash in the login request, for the request's 10
-- minutes, and the return reads it there. When the browser held none at the
-- start, another sign-in there may set one before the return, and then keeps
-- its hash in the request (access.keep_oidc_device, below). A link request
-- keeps none: nobody signs in with it. The rest of the link's form is 0024's.
ALTER TABLE access.oidc_requests
  ADD COLUMN device_hash bytea CONSTRAINT oidc_requests_device_hash_form CHECK (octet_length(device_hash) = 32),
  DROP CONSTRAINT oidc_requests_link_form,
  ADD CONSTRAINT oidc_requests_link_form CHECK (purpose <> 'link' OR (
    identity_id IS NOT NULL AND session_id IS NOT NULL AND binding_hash IS NULL AND oauth_request_id IS NULL AND compatible_request_id IS NULL
    AND oauth_request_token IS NULL AND device_hash IS NULL
  ));

-- No hash means that the browser has had no device cookie since the start, and
-- then the return sets one. A sign-in that is on its way now kept nothing, and its
-- browser may hold a cookie that must not be replaced. So it gets a hash that
-- no cookie has: it ends on a new device, and sets no cookie.
UPDATE access.oidc_requests SET device_hash = sha256(uuid_send(gen_random_uuid())) WHERE purpose = 'login' AND used_at IS NULL;

-- Opens a login request to an OIDC provider as 0024's does, and keeps the hash
-- of the device cookie that the browser held at the start, or none. It takes
-- the place of 0024's; a call without the last argument names none.
DROP FUNCTION access.open_oidc_login(bytea, text, bytea, text, bytea, uuid, bytea, timestamptz, timestamptz, uuid);
CREATE FUNCTION access.open_oidc_login(
  state_hash bytea, nonce text, code_verifier bytea, provider text, binding_hash bytea, oauth_request uuid, oauth_request_token bytea,
  at timestamptz, expires_at timestamptz, compatible_request uuid DEFAULT NULL, device_hash bytea DEFAULT NULL
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.oidc_requests (
    state_hash, nonce, code_verifier, provider, purpose, binding_hash, oauth_request_id, compatible_request_id, oauth_request_token,
    device_hash, created_at, expires_at
  )
  VALUES (
    open_oidc_login.state_hash, open_oidc_login.nonce, open_oidc_login.code_verifier, open_oidc_login.provider, 'login',
    open_oidc_login.binding_hash, open_oidc_login.oauth_request, open_oidc_login.compatible_request, open_oidc_login.oauth_request_token,
    open_oidc_login.device_hash, open_oidc_login.at, open_oidc_login.expires_at
  )
  RETURNING id;
END;

-- Uses a live login request once, as 0024's does, and gives the hash of the
-- device that it keeps too, or none. It takes the place of 0024's.
DROP FUNCTION access.use_oidc_login(bytea, bytea, text, timestamptz);
CREATE FUNCTION access.use_oidc_login(state_hash bytea, binding_hash bytea, provider text, at timestamptz)
RETURNS TABLE (
  request_id uuid, nonce text, code_verifier bytea, oauth_request_id uuid, oauth_request_token bytea, compatible_request_id uuid, device_hash bytea
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH used AS (
    UPDATE access.oidc_requests AS o SET used_at = use_oidc_login.at
    WHERE o.state_hash = use_oidc_login.state_hash AND o.binding_hash = use_oidc_login.binding_hash AND o.purpose = 'login'
      AND o.provider = use_oidc_login.provider AND o.used_at IS NULL AND o.expires_at > use_oidc_login.at
    RETURNING o.id, o.nonce, o.code_verifier, o.binding_hash, o.oauth_request_id, o.oauth_request_token, o.compatible_request_id, o.device_hash
  )
  SELECT u.id, u.nonce, u.code_verifier, r.id, CASE WHEN r.id IS NOT NULL OR q.id IS NOT NULL THEN u.oauth_request_token END, q.id, u.device_hash
  FROM used AS u
  LEFT JOIN access.oauth_requests AS r ON r.id = u.oauth_request_id AND r.binding_hash = u.binding_hash
    AND r.used_at IS NULL AND r.expires_at > use_oidc_login.at
  LEFT JOIN (access.compatible_requests AS q JOIN access.compatible_clients AS p ON p.id = q.compatible_client_id)
    ON q.id = u.compatible_request_id AND q.binding_hash = u.binding_hash AND access.compatible_request_lives(q, p, use_oidc_login.at);
END;

-- A login request that keeps no device yet, by its login cookie, for the two
-- functions below. Anybody can start a sign-in, so there can be many requests.
CREATE INDEX oidc_requests_no_device ON access.oidc_requests (binding_hash) WHERE purpose = 'login' AND device_hash IS NULL;

-- A sign-in sets a new device cookie, and the same browser may have a sign-in
-- away at a provider. That one's return cannot see the new cookie, and would
-- set one over it. So this keeps the new cookie's hash in each login request
-- of the browser that keeps none and has not passed its end. The login cookie
-- names the browser: it comes with every request, and a return must show it.
-- A used request gets the hash too: its return may still wait for the
-- provider's answer.
--
-- This and access.hold_oidc_device lock the requests by their ids, in one
-- order, so two that share a login cookie wait for each other in no circle.
-- The caller has locked its identity and its device before, and waits for
-- nothing else after.
CREATE FUNCTION access.keep_oidc_device(binding_hash bytea, device_hash bytea, at timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE access.oidc_requests AS o SET device_hash = keep_oidc_device.device_hash
  WHERE o.id IN (
    SELECT x.id FROM access.oidc_requests AS x
    WHERE x.purpose = 'login' AND x.binding_hash = keep_oidc_device.binding_hash AND x.device_hash IS NULL AND x.expires_at > keep_oidc_device.at
    ORDER BY x.id FOR NO KEY UPDATE
  );
END;

-- The device that a used login request keeps by now, for its return, which
-- found none when it used the request: the hash, or NULL when no sign-in has
-- set a cookie since. It first locks the requests of the login cookie that
-- keep none, until the transaction ends. So a sign-in that is about to keep
-- its device there either has done so, and this waited for it, or waits and
-- finds the device of this return. The return asks for its device after this:
-- one that it makes, or one whose cookie the browser has not shown yet, so no
-- transaction that waits here holds it.
CREATE FUNCTION access.hold_oidc_device(binding_hash bytea, request uuid, at timestamptz) RETURNS TABLE (device_hash bytea)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT x.id FROM access.oidc_requests AS x
  WHERE x.purpose = 'login' AND x.binding_hash = hold_oidc_device.binding_hash AND x.device_hash IS NULL
    AND (x.expires_at > hold_oidc_device.at OR x.id = hold_oidc_device.request)
  ORDER BY x.id FOR NO KEY UPDATE;
  SELECT o.device_hash FROM access.oidc_requests AS o
  WHERE o.id = hold_oidc_device.request AND o.purpose = 'login' AND o.binding_hash = hold_oidc_device.binding_hash;
END;

-- The events that the page lists ----------------------------------------------------------
--
-- Whether the page Kontoaktivitet lists an event, by its kind and its details.
-- It names what is left out: a logout, a device that was removed, all the
-- others removed, and a sign-in that neither failed nor was on a new device.
-- So a kind that comes later is listed until somebody decides otherwise. The
-- purge keeps events by this rule, and listMyActivity reads the short list
-- by it, so the two cannot differ.
--
-- - A sign-in from before this version says nothing of its device, and an
--   older one may say nothing of its outcome. With = the rule would give NULL
--   for it, and the purge, which keeps what is not surely past, would never
--   delete it. So each detail is compared with IS NOT DISTINCT FROM.
-- - It is written in plpgsql for its speed. PostgreSQL inlines no function
--   whose search path is pinned, and every function of ours has it pinned.
--   One in SQL that is not inlined costs several times as much at each call,
--   and the purge calls it once for each event of the install.
CREATE FUNCTION access.is_listed_event(kind text, details jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $listed$
BEGIN
  RETURN CASE is_listed_event.kind
    WHEN 'logout' THEN false
    WHEN 'device-removed' THEN false
    WHEN 'other-devices-removed' THEN false
    WHEN 'sign-in' THEN is_listed_event.details ->> 'outcome' IS NOT DISTINCT FROM 'failed'
      OR is_listed_event.details ->> 'device' IS NOT DISTINCT FROM 'new'
    ELSE true
  END;
END
$listed$;

GRANT EXECUTE ON FUNCTION
  access.remember_device(uuid, bytea, text, text, boolean, timestamptz),
  access.open_oidc_login(bytea, text, bytea, text, bytea, uuid, bytea, timestamptz, timestamptz, uuid, bytea),
  access.use_oidc_login(bytea, bytea, text, timestamptz),
  access.keep_oidc_device(bytea, bytea, timestamptz),
  access.hold_oidc_device(bytea, uuid, timestamptz),
  access.is_listed_event(text, jsonb)
TO nortfox_app;

-- The purge -------------------------------------------------------------------------------
--
-- The purge, as 0025 made it, but for the events of Kontoaktivitet. It keeps
-- a person's 100 latest of every kind, and also the 100 latest that the page
-- lists, so a hundred ordinary sign-ins push no other line out. The failed
-- sign-ins of the last hour stay past both, as before.
--
-- One sort of each person's events gives both places: the event's own, and how
-- many of the listed ones are at it or before it. OFFSET 0 keeps the inner
-- query apart, so access.is_listed_event runs once for each event. Without it
-- PostgreSQL runs it at each place where its answer is used.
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
      SELECT x.id, x.kind, x.details, x.at, x.listed, row_number() OVER latest AS place,
        count(*) FILTER (WHERE x.listed) OVER latest AS listed_place
      FROM (
        SELECT y.id, y.identity_id, y.kind, y.details, y.at, access.is_listed_event(y.kind, y.details) AS listed
        FROM access.account_events AS y
        OFFSET 0
      ) AS x
      WINDOW latest AS (PARTITION BY x.identity_id ORDER BY x.at DESC, x.id DESC ROWS UNBOUNDED PRECEDING)
    ) AS r
    WHERE r.place > 100
      AND NOT (r.listed AND r.listed_place <= 100)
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
