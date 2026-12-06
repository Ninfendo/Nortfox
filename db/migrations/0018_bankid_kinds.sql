-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0018 the two kinds of BankID order (slice 2f, part 2a). An order is for
-- another device, by its QR code, which a phone scans, or for this device,
-- by the BankID app on the same device, which opens a return URL with a
-- nonce when the person is done. See db/README.md, the schema access, and
-- decision 0008 in docs/decisions/.
--
-- access.bankid_orders gains:
-- - the order's kind, other-device or this-device. The rows of 0013 count as
--   other-device;
-- - the nonce's hash and the address the order started from, sealed under
--   the install key, each kept exactly for an order for this device;
-- - the held status signed: BankID completed an order for this device, and
--   its nonce has not come. A login's signed order keeps the identity and
--   the personnummer, or the unknown mark and neither; a verification's
--   keeps the person's own number;
-- - every verification order's binding to the session that started it, by
--   the hash of the session's token. No verification order had one, so this
--   deletes them first: each lives 10 minutes at most, and a person in the
--   middle of one starts again.
--
-- The functions of 0013 that open, read, complete, fail and use an order
-- change with them, and two new ones use a signed order with its nonce. A
-- function whose arguments or columns change is dropped by its old
-- signature and made again, with its grant: CREATE OR REPLACE with other
-- arguments would make a second function, and the old one's grant would
-- keep it callable. The rekey command's functions know the sealed start
-- address too. The purge deletes whole rows, and access.erase_identity_rows
-- finds orders by their identity, which an order names whenever it holds a
-- personnummer, so neither changes.

-- The columns ------------------------------------------------------------------------

-- No verification order has a session binding, which the new form needs.
DELETE FROM access.bankid_orders WHERE purpose = 'verification';

-- The kind's default serves only the rows that are there: a new row names its kind.
ALTER TABLE access.bankid_orders
  ADD COLUMN kind text NOT NULL DEFAULT 'other-device' CONSTRAINT bankid_orders_kind_known CHECK (kind IN ('other-device', 'this-device')),
  ADD COLUMN nonce_hash bytea CONSTRAINT bankid_orders_nonce_hash_form CHECK (octet_length(nonce_hash) = 32),
  -- The sealed form of an address of up to 45 characters: the version (1), the key id (1 to 255), the nonce (12), the address and the tag (16).
  ADD COLUMN start_address bytea CONSTRAINT bankid_orders_start_address_sealed
    CHECK (octet_length(start_address) BETWEEN 31 AND 75 AND get_byte(start_address, 0) = 1 AND get_byte(start_address, 1) <> 0),
  ADD COLUMN unknown_person boolean NOT NULL DEFAULT false;
ALTER TABLE access.bankid_orders ALTER COLUMN kind DROP DEFAULT;

-- A signed order without the unknown mark keeps its personnummer, as a
-- complete one and one at the password step do. A login order names its
-- identity exactly when it keeps a number (bankid_orders_login_form, as 0013
-- made it), so a login's signed order with the mark names neither. Every
-- verification order is bound to a session.
ALTER TABLE access.bankid_orders
  DROP CONSTRAINT bankid_orders_status_known,
  ADD CONSTRAINT bankid_orders_status_known CHECK (status IN ('pending', 'signed', 'failed', 'complete', 'password-step')),
  DROP CONSTRAINT bankid_orders_number_when_complete,
  ADD CONSTRAINT bankid_orders_number_when_complete CHECK (
    (personal_identity_number IS NOT NULL) = (status IN ('complete', 'password-step') OR (status = 'signed' AND NOT unknown_person))
  ),
  DROP CONSTRAINT bankid_orders_verification_form,
  ADD CONSTRAINT bankid_orders_verification_form CHECK (purpose <> 'verification' OR (
    identity_id IS NOT NULL AND operation IS NOT NULL AND change_hash IS NOT NULL AND binding_hash IS NOT NULL AND oauth_request_id IS NULL
    AND status <> 'password-step'
  )),
  ADD CONSTRAINT bankid_orders_this_device_form CHECK (
    (kind = 'this-device') = (nonce_hash IS NOT NULL) AND (kind = 'this-device') = (start_address IS NOT NULL)
  ),
  ADD CONSTRAINT bankid_orders_unknown_person_form CHECK (NOT unknown_person OR (purpose = 'login' AND status = 'signed'));

-- The rules ---------------------------------------------------------------------------
--
-- An order is made pending. Its status moves by its kind: an order for
-- another device once, from pending to failed, complete or the password
-- step; an order for this device from pending to signed or failed, and from
-- signed once more to complete, the password step or failed. So an order
-- for this device completes only through signed, where only its nonce
-- moves it on. Every other move is refused, for every role. The identity
-- and the personnummer are set once and never change, as 0013 kept them,
-- but a signed order that fails clears its number, and a login order its
-- identity too, in the statement that moves it to failed. A verification
-- order keeps its identity. The unknown mark comes only with a login's move
-- from pending to signed, and goes only with that order's move to failed.
-- The QR start secret and the start address change only when the rekey
-- command moves them to the current key (access.move_sealed_value).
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
  IF NEW.qr_start_secret IS DISTINCT FROM OLD.qr_start_secret AND NOT access.called_from('access.move_sealed_value') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'qr_start_secret', 'operation', 'update'));
  END IF;
  IF NEW.start_address IS DISTINCT FROM OLD.start_address AND NOT access.called_from('access.move_sealed_value') THEN
    PERFORM ledger.refuse('immutable_field', jsonb_build_object('field', 'start_address', 'operation', 'update'));
  END IF;
  RETURN NEW;
END
$rules$;

-- The set-once columns of 0013, but the identity and the personnummer,
-- which the rules above keep with their one exception, and with the kind and
-- the nonce's hash, which never change.
DROP TRIGGER bankid_orders_set_once ON access.bankid_orders;
CREATE TRIGGER bankid_orders_set_once BEFORE UPDATE ON access.bankid_orders
  FOR EACH ROW EXECUTE FUNCTION access.keep_set_once('order_ref', 'qr_start_token', 'started_at', 'used_at', 'kind', 'nonce_hash');

-- The functions of BankID -----------------------------------------------------------
--
-- As in 0013: each runs as the owner, with its search path pinned, and only
-- the app may call it; one that writes a person's order locks the identity's
-- row first; one that acts for a person reads the person from the
-- transaction's settings.

-- Opens a login order of the kind `kind`, once the provider has answered its
-- start, bound to the login cookie whose hash is `binding_hash`, for the
-- authorization request `oauth_request` or none, and gives its id. An order
-- for this device keeps its nonce's hash and its sealed start address.
DROP FUNCTION access.open_bankid_login(bytea, bytea, uuid, text, text, bytea, timestamptz, timestamptz);
CREATE FUNCTION access.open_bankid_login(
  token_hash bytea, binding_hash bytea, oauth_request uuid, kind text, nonce_hash bytea, start_address bytea,
  order_ref text, qr_start_token text, qr_start_secret bytea, at timestamptz, expires_at timestamptz
) RETURNS uuid
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO access.bankid_orders (
    token_hash, purpose, binding_hash, oauth_request_id, kind, nonce_hash, start_address, order_ref, qr_start_token, qr_start_secret, started_at, expires_at
  )
  VALUES (
    open_bankid_login.token_hash, 'login', open_bankid_login.binding_hash, open_bankid_login.oauth_request, open_bankid_login.kind,
    open_bankid_login.nonce_hash, open_bankid_login.start_address, open_bankid_login.order_ref, open_bankid_login.qr_start_token,
    open_bankid_login.qr_start_secret, open_bankid_login.at, open_bankid_login.expires_at
  )
  RETURNING id;
END;

-- A live login order, by its hash and the hash of the login cookie it is
-- bound to: not used, before its end, whatever its status. With it, its
-- identity, with the identity's status, and the personnummer once it has
-- one; the authorization request it serves while that request lives and is
-- bound to the same cookie; its kind, its nonce's hash, its sealed start
-- address and the unknown mark. Nothing for any other.
DROP FUNCTION access.bankid_login_order(bytea, bytea, timestamptz);
CREATE FUNCTION access.bankid_login_order(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, order_ref text, qr_start_token text, qr_start_secret bytea, started_at timestamptz, expires_at timestamptz,
  identity_id uuid, identity_status text, personal_identity_number text, oauth_request_id uuid,
  kind text, nonce_hash bytea, start_address bytea, unknown_person boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at,
    o.identity_id, i.status, o.personal_identity_number, r.id,
    o.kind, o.nonce_hash, o.start_address, o.unknown_person
  FROM access.bankid_orders AS o
  LEFT JOIN access.identities AS i ON i.id = o.identity_id
  LEFT JOIN access.oauth_requests AS r ON r.id = o.oauth_request_id AND r.binding_hash = o.binding_hash
    AND r.used_at IS NULL AND r.expires_at > bankid_login_order.at
  WHERE o.token_hash = bankid_login_order.token_hash AND o.binding_hash = bankid_login_order.binding_hash AND o.purpose = 'login'
    AND o.used_at IS NULL AND o.expires_at > bankid_login_order.at;
END;

-- Completes a pending login order, before its end, with the personnummer
-- that the provider's collect gave. It locks the row of the active identity
-- that has the number first (FOR SHARE). An order for another device then
-- goes on as 0013's did: it names that identity and keeps the number,
-- complete and used at once when the identity has turned BankID on, as its
-- session opens in the same transaction, and at the password step
-- otherwise. When no active identity has the number, it fails, and keeps the
-- number nowhere. An order for this device moves to signed: with the
-- identity and the number, or with the unknown mark and neither. It gives
-- the identity, whether BankID is on and the order's new status; no row for
-- an order that is not a live, pending login order. Of two at once, the
-- second finds the order no longer pending.
DROP FUNCTION access.complete_bankid_login(uuid, text, timestamptz);
CREATE FUNCTION access.complete_bankid_login(order_id uuid, personal_identity_number text, at timestamptz)
RETURNS TABLE (identity_id uuid, bankid_enabled boolean, status text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $complete$
DECLARE
  person uuid;
  enabled boolean;
  done text;
BEGIN
  SELECT i.id, i.bankid_enabled_at IS NOT NULL INTO person, enabled
  FROM access.identities AS i
  WHERE i.personal_identity_number = complete_bankid_login.personal_identity_number AND i.status = 'active'
  FOR SHARE;
  UPDATE access.bankid_orders AS o SET
    status = CASE WHEN o.kind = 'this-device' THEN 'signed' WHEN person IS NULL THEN 'failed' WHEN enabled THEN 'complete' ELSE 'password-step' END,
    identity_id = person,
    personal_identity_number = CASE WHEN person IS NOT NULL THEN complete_bankid_login.personal_identity_number END,
    unknown_person = o.kind = 'this-device' AND person IS NULL,
    used_at = CASE WHEN o.kind = 'other-device' AND enabled THEN complete_bankid_login.at END
  WHERE o.id = complete_bankid_login.order_id AND o.purpose = 'login' AND o.status = 'pending'
    AND o.used_at IS NULL AND o.expires_at > complete_bankid_login.at
  RETURNING o.status INTO done;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT person, COALESCE(enabled, false), done;
END
$complete$;

-- Uses a signed login order with its nonce: bound to the login cookie whose
-- hash is `binding_hash`, with the nonce whose hash is `nonce_hash`, before
-- its end, once. It locks the row of the order's identity first (FOR
-- SHARE), and goes on as a complete order for another device does: complete
-- and used at once when the identity has turned BankID on, and at the
-- password step otherwise. An order with the unknown mark, or one whose
-- identity is active no more, fails, and keeps no number and no identity.
-- It gives the identity, whether BankID is on and the order's new status;
-- no row for anything else: another cookie or nonce, no signed order, or
-- one past its end. Of two at once, the second finds the order no longer
-- signed.
CREATE FUNCTION access.use_signed_bankid_login(order_id uuid, binding_hash bytea, nonce_hash bytea, at timestamptz)
RETURNS TABLE (identity_id uuid, bankid_enabled boolean, status text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  person uuid;
  enabled boolean;
  done text;
BEGIN
  SELECT o.identity_id INTO person
  FROM access.bankid_orders AS o
  WHERE o.id = use_signed_bankid_login.order_id AND o.purpose = 'login' AND o.status = 'signed'
    AND o.binding_hash = use_signed_bankid_login.binding_hash AND o.nonce_hash = use_signed_bankid_login.nonce_hash
    AND o.used_at IS NULL AND o.expires_at > use_signed_bankid_login.at;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF person IS NOT NULL THEN
    SELECT i.bankid_enabled_at IS NOT NULL INTO enabled FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      person := NULL;
    END IF;
  END IF;
  UPDATE access.bankid_orders AS o SET
    status = CASE WHEN person IS NULL THEN 'failed' WHEN enabled THEN 'complete' ELSE 'password-step' END,
    identity_id = CASE WHEN person IS NOT NULL THEN o.identity_id END,
    personal_identity_number = CASE WHEN person IS NOT NULL THEN o.personal_identity_number END,
    unknown_person = false,
    used_at = CASE WHEN person IS NOT NULL AND enabled THEN use_signed_bankid_login.at END
  WHERE o.id = use_signed_bankid_login.order_id AND o.purpose = 'login' AND o.status = 'signed'
    AND o.binding_hash = use_signed_bankid_login.binding_hash AND o.nonce_hash = use_signed_bankid_login.nonce_hash
    AND o.used_at IS NULL AND o.expires_at > use_signed_bankid_login.at
  RETURNING o.status INTO done;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT person, COALESCE(person IS NOT NULL AND enabled, false), done;
END
$use$;

-- Opens a verification order of the kind `kind`, of the transaction's
-- person, whose identity is active and has a personnummer, once the provider
-- has answered its start, bound to the session whose token's hash is
-- `binding_hash`, for the operation and the SHA-256 of the change, and gives
-- its id; NULL otherwise. An order for this device keeps its nonce's hash
-- and its sealed start address. It locks the identity's row first (FOR
-- SHARE).
DROP FUNCTION access.open_bankid_verification(bytea, text, bytea, text, text, bytea, timestamptz, timestamptz);
CREATE FUNCTION access.open_bankid_verification(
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
    order_ref, qr_start_token, qr_start_secret, started_at, expires_at
  )
  VALUES (
    open_bankid_verification.token_hash, 'verification', person, open_bankid_verification.operation, open_bankid_verification.change_hash,
    open_bankid_verification.binding_hash, open_bankid_verification.kind, open_bankid_verification.nonce_hash,
    open_bankid_verification.start_address, open_bankid_verification.order_ref, open_bankid_verification.qr_start_token,
    open_bankid_verification.qr_start_secret, open_bankid_verification.at, open_bankid_verification.expires_at
  )
  RETURNING id INTO made;
  RETURN made;
END
$open$;

-- A live verification order of the transaction's person, whose identity is
-- active, by its hash and the hash of the token of the session that started
-- it: not used, before its end, whatever its status. It gives what a
-- collect needs, the operation and the change's hash that a verification
-- checks, and the order's kind, its nonce's hash and its sealed start
-- address. Nothing for any other, another person's or another session's.
DROP FUNCTION access.bankid_verification_order(bytea, timestamptz);
CREATE FUNCTION access.bankid_verification_order(token_hash bytea, binding_hash bytea, at timestamptz)
RETURNS TABLE (
  order_id uuid, status text, operation text, change_hash bytea, order_ref text, qr_start_token text, qr_start_secret bytea,
  started_at timestamptz, expires_at timestamptz, kind text, nonce_hash bytea, start_address bytea
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id, o.status, o.operation, o.change_hash, o.order_ref, o.qr_start_token, o.qr_start_secret, o.started_at, o.expires_at,
    o.kind, o.nonce_hash, o.start_address
  FROM access.bankid_orders AS o JOIN access.identities AS i ON i.id = o.identity_id
  WHERE o.token_hash = bankid_verification_order.token_hash AND o.binding_hash = bankid_verification_order.binding_hash
    AND o.purpose = 'verification' AND o.identity_id = access.current_person_id() AND i.status = 'active'
    AND o.used_at IS NULL AND o.expires_at > bankid_verification_order.at;
END;

-- Completes a pending verification order of the transaction's person,
-- before its end, with the personnummer that the provider's collect gave,
-- when it is the identity's own, keeping the number: an order for another
-- device is complete, and one for this device signed, until its nonce comes.
-- With another number the order fails, keeping it nowhere. It locks the
-- identity's row first (FOR SHARE), and gives the new status; NULL for an
-- order that is not a live, pending verification of the person's, or an
-- identity that is not active.
CREATE OR REPLACE FUNCTION access.complete_bankid_verification(order_id uuid, personal_identity_number text, at timestamptz) RETURNS text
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
    status = CASE
      WHEN number IS DISTINCT FROM complete_bankid_verification.personal_identity_number THEN 'failed'
      WHEN o.kind = 'this-device' THEN 'signed'
      ELSE 'complete'
    END,
    personal_identity_number = CASE WHEN number = complete_bankid_verification.personal_identity_number THEN number END
  WHERE o.id = complete_bankid_verification.order_id AND o.purpose = 'verification' AND o.identity_id = person AND o.status = 'pending'
    AND o.used_at IS NULL AND o.expires_at > complete_bankid_verification.at
  RETURNING o.status INTO done;
  RETURN done;
END
$complete$;

-- Uses a signed verification order of the transaction's person with its
-- nonce: bound to the session whose token's hash is `binding_hash`, with the
-- nonce whose hash is `nonce_hash`, before its end, once. It locks the
-- identity's row first (FOR SHARE), and makes the order complete, keeping
-- the person's own number, for the change it was started for; it gives
-- true, and false for anything else. Of two at once, the second finds the
-- order no longer signed.
CREATE FUNCTION access.use_signed_bankid_verification(order_id uuid, binding_hash bytea, nonce_hash bytea, at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $use$
DECLARE
  person uuid := access.current_person_id();
BEGIN
  PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE access.bankid_orders AS o SET status = 'complete'
  WHERE o.id = use_signed_bankid_verification.order_id AND o.purpose = 'verification' AND o.identity_id = person AND o.status = 'signed'
    AND o.binding_hash = use_signed_bankid_verification.binding_hash AND o.nonce_hash = use_signed_bankid_verification.nonce_hash
    AND o.used_at IS NULL AND o.expires_at > use_signed_bankid_verification.at;
  RETURN FOUND;
END
$use$;

-- Fails a pending or signed order, before its end, as a collect that the
-- provider answered failed does, and gives true; false otherwise. A signed
-- order keeps no number after, a login order no identity and no unknown
-- mark. A login order is failed in any transaction; a verification order
-- only as its person, whose identity is active, and whose row it locks first
-- (FOR SHARE).
CREATE OR REPLACE FUNCTION access.fail_bankid_order(order_id uuid, at timestamptz) RETURNS boolean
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
    unknown_person = false
  WHERE o.id = fail_bankid_order.order_id AND o.status IN ('pending', 'signed') AND o.used_at IS NULL AND o.expires_at > fail_bankid_order.at
    AND (o.purpose = 'login' OR o.identity_id = person);
  RETURN FOUND;
END
$fail$;

-- Uses a complete verification order of the transaction's person once, by
-- its hash and the hash of the token of the session that started it, for
-- exactly the operation and the change it was started for, before its end,
-- in the change's own transaction, and gives true; false otherwise: a
-- pending, signed or failed order, another session, another operation or
-- change, or an identity that is not active. It locks the identity's row
-- first, with the lock that the change of the row takes too (FOR NO KEY
-- UPDATE), so of two uses at once the second waits for the first, and then
-- finds the order used.
DROP FUNCTION access.use_bankid_verification(bytea, text, bytea, timestamptz);
CREATE FUNCTION access.use_bankid_verification(token_hash bytea, binding_hash bytea, operation text, change_hash bytea, at timestamptz) RETURNS boolean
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
  WHERE o.token_hash = use_bankid_verification.token_hash AND o.binding_hash = use_bankid_verification.binding_hash
    AND o.purpose = 'verification' AND o.identity_id = person
    AND o.status = 'complete' AND o.operation = use_bankid_verification.operation AND o.change_hash = use_bankid_verification.change_hash
    AND o.used_at IS NULL AND o.expires_at > use_bankid_verification.at;
  RETURN FOUND;
END
$use$;

GRANT EXECUTE ON FUNCTION
  access.open_bankid_login(bytea, bytea, uuid, text, bytea, bytea, text, text, bytea, timestamptz, timestamptz),
  access.bankid_login_order(bytea, bytea, timestamptz),
  access.complete_bankid_login(uuid, text, timestamptz),
  access.use_signed_bankid_login(uuid, bytea, bytea, timestamptz),
  access.open_bankid_verification(bytea, bytea, text, bytea, bytea, text, bytea, text, text, bytea, timestamptz, timestamptz),
  access.bankid_verification_order(bytea, bytea, timestamptz),
  access.use_signed_bankid_verification(uuid, bytea, bytea, timestamptz),
  access.use_bankid_verification(bytea, bytea, text, bytea, timestamptz)
TO nortfox_app;

-- A change of install secret ------------------------------------------------------------
--
-- The rekey command's functions of 0013, whole, with the sealed start
-- address of an order for this device beside its QR start secret. Their
-- arguments and columns do not change, so each keeps its grant: since 0014
-- only the owner runs them.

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
-- it: a TOTP secret, a BankID order's QR start secret and its start
-- address, and an OIDC request's code verifier and sealed authorization
-- request id. The rekey command says so for each old key id, and retires
-- one that no row needs.
CREATE OR REPLACE FUNCTION access.install_key_needs(at timestamptz)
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
      + (SELECT count(*) FROM access.bankid_orders AS o WHERE get_byte(o.start_address, 1) = k.key_id)
      + (SELECT count(*) FROM access.oidc_requests AS o WHERE get_byte(o.code_verifier, 1) = k.key_id)
      + (SELECT count(*) FROM access.oidc_requests AS o WHERE get_byte(o.oauth_request_token, 1) = k.key_id))::integer
  FROM access.install_keys AS k
  ORDER BY k.key_id;
END;

-- Every sealed value whose key id is not `key_id`, the current one, with
-- what it is sealed for: a TOTP secret with its identity, a BankID order's
-- QR start secret and its start address with its order reference, and an
-- OIDC request's code verifier and sealed authorization request id with the
-- request's state hash. The rekey command opens each with the key of its key
-- id, and seals it again under the current key.
CREATE OR REPLACE FUNCTION access.sealed_values_to_move(key_id integer)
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
    SELECT 'bankid-start-address', o.id, o.identity_id, o.order_ref, NULL, o.start_address
    FROM access.bankid_orders AS o WHERE o.start_address IS NOT NULL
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
-- value it moved. A BankID order's QR start secret and its start address
-- change on this path alone (access.bankid_orders_rules).
CREATE OR REPLACE FUNCTION access.move_sealed_value(kind text, row_id uuid, sealed bytea, moved bytea) RETURNS boolean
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
    WHEN 'bankid-start-address' THEN
      UPDATE access.bankid_orders AS o SET start_address = move_sealed_value.moved
      WHERE o.id = move_sealed_value.row_id AND o.start_address = move_sealed_value.sealed;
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
