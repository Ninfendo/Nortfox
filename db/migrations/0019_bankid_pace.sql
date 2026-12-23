-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0019 the pace of a BankID order (slice 2f, part 3a). BankID asks a relying
-- party to call its collect at most once every two seconds, while the page
-- asks NortFox once a second for fresh QR data. See db/README.md, the schema
-- access, and decision 0008 in docs/decisions/.
--
-- access.bankid_orders gains:
-- - when the order last asked BankID's collect, from the start's answer on.
--   A collect claims the right to ask with one conditional update, two
--   seconds after the last ask, so of two collects at once one asks;
-- - BankID's last pending hint code, which a collect that may not ask
--   answers with, and BankID's failed code, which every later collect of
--   the failed order answers with. Every fail of NortFox's own clears it, and
--   a failed order never keeps one of BankID's pending codes;
-- - a count of BankID's maintenance answers in a row, and a mark for an
--   order that NortFox failed on its own error.
--
-- The functions that open, read and fail an order change with them. New
-- ones claim the right to ask, note BankID's pending answer, and cancel: a
-- sign-in's or a verification's order, and at a new start the browser's or
-- the session's own pending and held orders. A login at the password step
-- moves out of it, to failed, only by its cancel. A function whose
-- arguments or columns change is dropped by its old signature and made
-- again, with its grant, as 0018 did; one whose signature stays is
-- replaced, and keeps its grant.

-- The columns ------------------------------------------------------------------------

-- The rows that are there asked BankID last at their start's answer. A new row names its last ask.
ALTER TABLE access.bankid_orders
  ADD COLUMN collected_at timestamptz,
  ADD COLUMN hint_code text CONSTRAINT bankid_orders_hint_code_form CHECK (hint_code ~ '^[A-Za-z]{1,64}$'),
  ADD COLUMN maintenance_count smallint NOT NULL DEFAULT 0 CONSTRAINT bankid_orders_maintenance_count_range CHECK (maintenance_count BETWEEN 0 AND 3),
  ADD COLUMN failed_on_own_error boolean NOT NULL DEFAULT false;
UPDATE access.bankid_orders SET collected_at = started_at;
ALTER TABLE access.bankid_orders ALTER COLUMN collected_at SET NOT NULL;

-- A hint code is kept only on a pending order, BankID's last pending one,
-- and on a failed one, BankID's failed one. A failed order never keeps one
-- of BankID's pending codes: those of BankID's Collect page (its API
-- reference 6.0, read 2026-12-04) and of the status table of issue #153's
-- section 9. BankID's failed codes are not listed, so a failed code that
-- BankID adds later is still kept. Only a failed order is marked as failed
-- on NortFox's own error, and such an order keeps no hint code.
ALTER TABLE access.bankid_orders
  ADD CONSTRAINT bankid_orders_hint_code_when CHECK (hint_code IS NULL OR status IN ('pending', 'failed')),
  ADD CONSTRAINT bankid_orders_failed_code CHECK (status <> 'failed' OR hint_code IS NULL OR hint_code NOT IN (
    'outstandingTransaction', 'noClient', 'started', 'userSign', 'processing', 'userMrtd', 'userFace', 'userStepUp', 'userCallConfirm'
  )),
  ADD CONSTRAINT bankid_orders_own_error_when CHECK (NOT failed_on_own_error OR status = 'failed'),
  ADD CONSTRAINT bankid_orders_own_error_form CHECK (NOT failed_on_own_error OR hint_code IS NULL);

-- The rules ---------------------------------------------------------------------------
--
-- 0018's rules, whole, with three more. An order is made pending. Its
-- status moves by its kind: an order for another device once, from pending
-- to failed, complete or the password step; an order for this device from
-- pending to signed or failed, and from signed once more to complete, the
-- password step or failed. A login at the password step moves to failed by
-- access.cancel_bankid_login alone. Every other move is refused, for every
-- role. The identity and the personnummer are set once and never change,
-- but a signed order or one at the password step that fails clears its
-- number, and a login order its identity too, in the statement that moves it
-- to failed. A verification order keeps its identity. The unknown mark comes
-- only with a login's move from pending to signed, and goes only with that
-- order's move to failed. Every move of the status clears the kept hint
-- code, but a fail by access.fail_bankid_order, which names BankID's failed
-- code or none; and a failed order's code never changes. The own-error mark
-- comes only with the move to failed, and never goes. The QR start secret
-- and the start address change only when the rekey command moves them to the
-- current key (access.move_sealed_value).
CREATE OR REPLACE FUNCTION access.bankid_orders_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $rules$
DECLARE
  fails boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'pending' THEN
      PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'status', 'operation', 'create'));
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'pending' AND NEW.status = 'failed')
    OR (OLD.status = 'pending' AND OLD.kind = 'other-device' AND NEW.status IN ('complete', 'password-step'))
    OR (OLD.status = 'pending' AND OLD.kind = 'this-device' AND NEW.status = 'signed')
    OR (OLD.status = 'signed' AND NEW.status IN ('complete', 'password-step', 'failed'))
    OR (OLD.status = 'password-step' AND NEW.status = 'failed' AND access.called_from('access.cancel_bankid_login'))
  ) THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'status', 'operation', 'update'));
  END IF;
  fails := NEW.status = 'failed' AND OLD.status IN ('signed', 'password-step');
  IF OLD.personal_identity_number IS NOT NULL AND NEW.personal_identity_number IS DISTINCT FROM OLD.personal_identity_number
    AND NOT (fails AND NEW.personal_identity_number IS NULL) THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'personal_identity_number', 'operation', 'update'));
  END IF;
  IF OLD.identity_id IS NOT NULL AND NEW.identity_id IS DISTINCT FROM OLD.identity_id
    AND NOT (fails AND NEW.identity_id IS NULL AND OLD.purpose = 'login') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'identity_id', 'operation', 'update'));
  END IF;
  IF NEW.unknown_person IS DISTINCT FROM OLD.unknown_person AND NOT (
    (NEW.unknown_person AND OLD.status = 'pending' AND NEW.status = 'signed')
    OR (OLD.unknown_person AND OLD.status = 'signed' AND NEW.status = 'failed')
  ) THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'unknown_person', 'operation', 'update'));
  END IF;
  IF OLD.status = 'failed' AND NEW.hint_code IS DISTINCT FROM OLD.hint_code THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'hint_code', 'operation', 'update'));
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT access.called_from('access.fail_bankid_order') THEN
    NEW.hint_code := NULL;
  END IF;
  IF NEW.failed_on_own_error IS DISTINCT FROM OLD.failed_on_own_error
    AND NOT (NEW.failed_on_own_error AND OLD.status <> 'failed' AND NEW.status = 'failed') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'failed_on_own_error', 'operation', 'update'));
  END IF;
  IF NEW.qr_start_secret IS DISTINCT FROM OLD.qr_start_secret AND NOT access.called_from('access.move_sealed_value') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'qr_start_secret', 'operation', 'update'));
  END IF;
  IF NEW.start_address IS DISTINCT FROM OLD.start_address AND NOT access.called_from('access.move_sealed_value') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'start_address', 'operation', 'update'));
  END IF;
  RETURN NEW;
END
$rules$;

-- The functions of BankID -----------------------------------------------------------
--
-- As in 0013 and 0018: each runs as the owner, with its search path pinned,
-- and only the app may call it; one that writes a person's order locks the
-- identity's row first; one that acts for a person reads the person from
-- the transaction's settings.

-- Opens a login order of the kind `kind`, once the provider has answered its
-- start, bound to the login cookie whose hash is `binding_hash`, for the
-- authorization request `oauth_request` or none, and gives its id. An order
-- for this device keeps its nonce's hash and its sealed start address. The
-- start's answer, at `at`, counts as the order's first ask.
CREATE OR REPLACE FUNCTION access.open_bankid_login(
  token_hash bytea, binding_hash bytea, oauth_request uuid, kind text, nonce_hash bytea, start_address bytea,
  order_ref text, qr_start_token text, qr_start_secret bytea, at timestamptz, expires_at timestamptz
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.bankid_orders (
    token_hash, purpose, binding_hash, oauth_request_id, kind, nonce_hash, start_address, order_ref, qr_start_token, qr_start_secret,
    started_at, collected_at, expires_at
  )
  VALUES (
    open_bankid_login.token_hash, 'login', open_bankid_login.binding_hash, open_bankid_login.oauth_request, open_bankid_login.kind,
    open_bankid_login.nonce_hash, open_bankid_login.start_address, open_bankid_login.order_ref, open_bankid_login.qr_start_token,
    open_bankid_login.qr_start_secret, open_bankid_login.at, open_bankid_login.at, open_bankid_login.expires_at
  )
  RETURNING id;
END;

-- A live login order, by its hash and the hash of the login cookie it is
-- bound to: not used, before its end, whatever its status. With it, its
-- identity, with the identity's status, and the personnummer once it has
-- one; the authorization request it serves while that request lives and is
-- bound to the same cookie; its kind, its nonce's hash, its sealed start
-- address and the unknown mark; its kept hint code and the own-error mark.
-- Nothing for any other.
DROP FUNCTION access.bankid_login_order(bytea, bytea, timestamptz);
CREATE FUNCTION access.bankid_login_order(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, order_ref text, qr_start_token text, qr_start_secret bytea, started_at timestamptz, expires_at timestamptz,
  identity_id uuid, identity_status text, personal_identity_number text, oauth_request_id uuid,
  kind text, nonce_hash bytea, start_address bytea, unknown_person boolean,
  hint_code text, failed_on_own_error boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at,
    o.identity_id, i.status, o.personal_identity_number, r.id,
    o.kind, o.nonce_hash, o.start_address, o.unknown_person,
    o.hint_code, o.failed_on_own_error
  FROM access.bankid_orders AS o
  LEFT JOIN access.identities AS i ON i.id = o.identity_id
  LEFT JOIN access.oauth_requests AS r ON r.id = o.oauth_request_id AND r.binding_hash = o.binding_hash
    AND r.used_at IS NULL AND r.expires_at > bankid_login_order.at
  WHERE o.token_hash = bankid_login_order.token_hash AND o.binding_hash = bankid_login_order.binding_hash AND o.purpose = 'login'
    AND o.used_at IS NULL AND o.expires_at > bankid_login_order.at;
END;

-- Opens a verification order of the kind `kind`, of the transaction's
-- person, whose identity is active and has a personnummer, once the provider
-- has answered its start, bound to the session whose token's hash is
-- `binding_hash`, for the operation and the SHA-256 of the change, and gives
-- its id; NULL otherwise. An order for this device keeps its nonce's hash
-- and its sealed start address. The start's answer, at `at`, counts as the
-- order's first ask. It locks the identity's row first (FOR SHARE).
CREATE OR REPLACE FUNCTION access.open_bankid_verification(
  token_hash bytea, binding_hash bytea, kind text, nonce_hash bytea, start_address bytea, operation text, change_hash bytea,
  order_ref text, qr_start_token text, qr_start_secret bytea, at timestamptz, expires_at timestamptz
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
  INSERT INTO access.bankid_orders (
    token_hash, purpose, identity_id, operation, change_hash, binding_hash, kind, nonce_hash, start_address,
    order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at
  )
  VALUES (
    open_bankid_verification.token_hash, 'verification', person, open_bankid_verification.operation, open_bankid_verification.change_hash,
    open_bankid_verification.binding_hash, open_bankid_verification.kind, open_bankid_verification.nonce_hash,
    open_bankid_verification.start_address, open_bankid_verification.order_ref, open_bankid_verification.qr_start_token,
    open_bankid_verification.qr_start_secret, open_bankid_verification.at, open_bankid_verification.at, open_bankid_verification.expires_at
  )
  RETURNING id INTO made;
  RETURN made;
END
$open$;

-- A live verification order of the transaction's person, whose identity is
-- active, by its hash and the hash of the token of the session that started
-- it: not used, before its end, whatever its status. It gives what a
-- collect needs, the operation and the change's hash that a verification
-- checks, the order's kind, its nonce's hash and its sealed start address,
-- and its kept hint code and the own-error mark. Nothing for any other,
-- another person's or another session's.
DROP FUNCTION access.bankid_verification_order(bytea, bytea, timestamptz);
CREATE FUNCTION access.bankid_verification_order(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, operation text, change_hash bytea, order_ref text, qr_start_token text, qr_start_secret bytea,
  started_at timestamptz, expires_at timestamptz, kind text, nonce_hash bytea, start_address bytea,
  hint_code text, failed_on_own_error boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.operation, o.change_hash, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at,
    o.kind, o.nonce_hash, o.start_address, o.hint_code, o.failed_on_own_error
  FROM access.bankid_orders AS o JOIN access.identities AS i ON i.id = o.identity_id
  WHERE o.token_hash = bankid_verification_order.token_hash AND o.binding_hash = bankid_verification_order.binding_hash
    AND o.purpose = 'verification' AND o.identity_id = access.current_person_id() AND i.status = 'active'
    AND o.used_at IS NULL AND o.expires_at > bankid_verification_order.at;
END;

-- Claims a collect's right to ask BankID about a pending order, before its
-- end, at `at`: two seconds or more after the order last asked, as BankID
-- asks. One conditional update sets the last ask to `at` and gives true; so
-- of two claims at once, the second waits for the first, finds the order
-- asked, and gives false, as it does for any other order. A login order is
-- claimed in any transaction; a verification order only as its person,
-- whose identity is active, and whose row it locks first (FOR SHARE).
CREATE FUNCTION access.claim_bankid_collect(order_id uuid, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $claim$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  IF person IS NOT NULL THEN
    PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
  END IF;
  UPDATE access.bankid_orders AS o SET collected_at = claim_bankid_collect.at
  WHERE o.id = claim_bankid_collect.order_id AND o.status = 'pending' AND o.used_at IS NULL AND o.expires_at > claim_bankid_collect.at
    AND o.collected_at <= claim_bankid_collect.at - interval '2 seconds'
    AND (o.purpose = 'login' OR o.identity_id = person);
  RETURN FOUND;
END
$claim$;

-- Notes BankID's answer to a claimed collect of a pending order: its
-- pending answer, whose hint code `hint_code` it keeps, or none, and which
-- ends a run of maintenance answers; or, with `maintenance`, its answer that
-- it is down for maintenance, which it counts and which keeps the code. It
-- gives the count of maintenance answers in a row after, which the table
-- holds to three; NULL for an order that is not pending. A login order is
-- noted in any transaction; a verification order only as its person, whose
-- identity is active, and whose row it locks first (FOR SHARE).
CREATE FUNCTION access.note_bankid_pending(order_id uuid, hint_code text, maintenance boolean) RETURNS smallint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $note$
DECLARE
  person uuid := access.current_person_id();
  counted smallint;
BEGIN
  IF person IS NOT NULL THEN
    PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE access.bankid_orders AS o SET
    hint_code = CASE WHEN note_bankid_pending.maintenance THEN o.hint_code ELSE note_bankid_pending.hint_code END,
    maintenance_count = CASE WHEN note_bankid_pending.maintenance THEN o.maintenance_count + 1 ELSE 0 END
  WHERE o.id = note_bankid_pending.order_id AND o.status = 'pending' AND o.used_at IS NULL
    AND (o.purpose = 'login' OR o.identity_id = person)
  RETURNING o.maintenance_count INTO counted;
  RETURN counted;
END
$note$;

-- Fails a pending or signed order, before its end, and gives true; false
-- otherwise. With `hint_code`, a pending order keeps BankID's failed code,
-- as a collect that the provider answered failed does; with none, it is a
-- fail of NortFox's own, such as a wrong nonce or another device address,
-- and keeps no code. With `own_error` the order is marked as failed on
-- NortFox's own error, and keeps no code. A signed order keeps no number
-- after, a login order no identity and no unknown mark. A login order is
-- failed in any transaction; a verification order only as its person, whose
-- identity is active, and whose row it locks first (FOR SHARE). An order at
-- the password step is failed only by access.cancel_bankid_login.
DROP FUNCTION access.fail_bankid_order(uuid, timestamptz);
CREATE FUNCTION access.fail_bankid_order(order_id uuid, hint_code text, own_error boolean, at timestamptz) RETURNS boolean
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
  UPDATE access.bankid_orders AS o SET
    status = 'failed',
    identity_id = CASE WHEN o.purpose = 'verification' THEN o.identity_id END,
    personal_identity_number = NULL,
    unknown_person = false,
    hint_code = CASE WHEN o.status = 'pending' THEN fail_bankid_order.hint_code END,
    failed_on_own_error = fail_bankid_order.own_error
  WHERE o.id = fail_bankid_order.order_id AND o.status IN ('pending', 'signed') AND o.used_at IS NULL AND o.expires_at > fail_bankid_order.at
    AND (o.purpose = 'login' OR o.identity_id = person);
  RETURN FOUND;
END
$fail$;

-- Cancels a live login order, by its hash and the hash of the login cookie
-- it is bound to, before its end, as the person's Avbryt does. A pending
-- order fails here and gives cancel-at-bankid, with its order reference, so
-- that the caller then asks BankID's cancel: so a collect at the same time
-- finds it failed. A signed order, and one at the password step, fail here
-- alone, with no number, no identity and no unknown mark after, and give
-- failed-here. A failed order gives unchanged, and so would a complete one
-- that is not used. Every other gives unknown: another cookie or hash, a
-- used order, one past its end, and a verification order. It locks the
-- order's row (FOR UPDATE), so of a cancel and a collect at once, one moves
-- the order first and the other finds it moved.
CREATE FUNCTION access.cancel_bankid_login(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (outcome text, order_ref text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $cancel$
DECLARE
  found_id uuid;
  found_status text;
  found_ref text;
BEGIN
  SELECT o.id, o.status, o.order_ref INTO found_id, found_status, found_ref
  FROM access.bankid_orders AS o
  WHERE o.token_hash = cancel_bankid_login.token_hash AND o.binding_hash = cancel_bankid_login.binding_hash AND o.purpose = 'login'
    AND o.used_at IS NULL AND o.expires_at > cancel_bankid_login.at
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::text;
    RETURN;
  END IF;
  IF found_status NOT IN ('pending', 'signed', 'password-step') THEN
    RETURN QUERY SELECT 'unchanged'::text, NULL::text;
    RETURN;
  END IF;
  UPDATE access.bankid_orders AS o SET status = 'failed', identity_id = NULL, personal_identity_number = NULL, unknown_person = false
  WHERE o.id = found_id;
  IF found_status = 'pending' THEN
    RETURN QUERY SELECT 'cancel-at-bankid'::text, found_ref;
  ELSE
    RETURN QUERY SELECT 'failed-here'::text, NULL::text;
  END IF;
END
$cancel$;

-- Cancels a live verification order of the transaction's person, whose
-- identity is active, by its hash and the hash of the token of the session
-- that started it, before its end. A pending order fails here and gives
-- cancel-at-bankid, with its order reference; a signed one fails here alone,
-- with no number after, and gives failed-here. A failed or complete order
-- gives unchanged. Every other gives unknown: another session, another
-- person's order, no person, a used order, one past its end, and a login
-- order. It locks the identity's row first (FOR SHARE), and then the
-- order's (FOR UPDATE).
CREATE FUNCTION access.cancel_bankid_verification(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (outcome text, order_ref text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $cancel$
DECLARE
  person uuid := access.current_person_id();
  found_id uuid;
  found_status text;
  found_ref text;
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::text;
    RETURN;
  END IF;
  SELECT o.id, o.status, o.order_ref INTO found_id, found_status, found_ref
  FROM access.bankid_orders AS o
  WHERE o.token_hash = cancel_bankid_verification.token_hash AND o.binding_hash = cancel_bankid_verification.binding_hash
    AND o.purpose = 'verification' AND o.identity_id = person AND o.used_at IS NULL AND o.expires_at > cancel_bankid_verification.at
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::text;
    RETURN;
  END IF;
  IF found_status NOT IN ('pending', 'signed') THEN
    RETURN QUERY SELECT 'unchanged'::text, NULL::text;
    RETURN;
  END IF;
  UPDATE access.bankid_orders AS o SET status = 'failed', personal_identity_number = NULL WHERE o.id = found_id;
  IF found_status = 'pending' THEN
    RETURN QUERY SELECT 'cancel-at-bankid'::text, found_ref;
  ELSE
    RETURN QUERY SELECT 'failed-here'::text, NULL::text;
  END IF;
END
$cancel$;

-- At a new start, fails the browser's own live login orders, or the
-- session's own live verification orders, that are pending or signed: of
-- `purpose`, bound to the login cookie or the session whose hash is
-- `binding_hash`, before their end. A verification's only as its person,
-- whose identity is active, and whose row it locks first (FOR SHARE). A
-- signed order keeps no number after, a login order no identity and no
-- unknown mark. It gives the order reference of each pending one it failed,
-- which BankID's cancel then takes; a signed one BankID has completed
-- already. It locks the orders' rows in the order of their ids (FOR
-- UPDATE), so two starts at once take them in turn.
CREATE FUNCTION access.cancel_own_bankid_orders(purpose text, binding_hash bytea, at timestamptz)
RETURNS TABLE (order_ref text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $cancel$
DECLARE
  person uuid := access.current_person_id();
  own record;
BEGIN
  IF cancel_own_bankid_orders.purpose = 'verification' THEN
    PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RETURN;
    END IF;
  END IF;
  FOR own IN
    SELECT o.id, o.status AS was, o.order_ref AS reference
    FROM access.bankid_orders AS o
    WHERE o.purpose = cancel_own_bankid_orders.purpose AND o.binding_hash = cancel_own_bankid_orders.binding_hash
      AND o.status IN ('pending', 'signed') AND o.used_at IS NULL AND o.expires_at > cancel_own_bankid_orders.at
      AND (o.purpose = 'login' OR o.identity_id = person)
    ORDER BY o.id
    FOR UPDATE
  LOOP
    UPDATE access.bankid_orders AS o SET
      status = 'failed',
      identity_id = CASE WHEN o.purpose = 'verification' THEN o.identity_id END,
      personal_identity_number = NULL,
      unknown_person = false
    WHERE o.id = own.id;
    IF own.was = 'pending' THEN
      order_ref := own.reference;
      RETURN NEXT;
    END IF;
  END LOOP;
END
$cancel$;

GRANT EXECUTE ON FUNCTION
  access.bankid_login_order(bytea, bytea, timestamptz),
  access.bankid_verification_order(bytea, bytea, timestamptz),
  access.claim_bankid_collect(uuid, timestamptz),
  access.note_bankid_pending(uuid, text, boolean),
  access.fail_bankid_order(uuid, text, boolean, timestamptz),
  access.cancel_bankid_login(bytea, bytea, timestamptz),
  access.cancel_bankid_verification(bytea, bytea, timestamptz),
  access.cancel_own_bankid_orders(text, bytea, timestamptz)
TO nortfox_app;
