-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0015 two fixes of slice 2c.
--
-- The rekey command runs as the owner (issue 116). Migration 0013 gave the
-- app the four functions that only the rekey command calls, since the
-- command connected as the app then. Called by the app, the listing gave
-- every person's sealed TOTP secret, BankID QR start secret and OIDC code
-- verifier. No API or MCP route reached it, and no value opens without the
-- install key, but decision 9 holds that no query of the app lists a secret
-- table's rows. Now the command connects as nortfox_owner, the role that the
-- migrate step connects as, with the same password file (deploy/README.md),
-- so no new secret comes. The owner owns the four functions and runs them
-- as before; the app runs none of them. access.install_key stays the app's:
-- each start of the server runs the key check with it.
--
-- A new identity in the place of one whose acceptance answer was lost
-- (issue 115). acceptInvitation's answer holds the only copy of a new
-- identity's pending TOTP secret. When that answer is lost, nobody can pass
-- the identity's TOTP step, and the identity keeps its address, so a new
-- invitation to it got email-taken. Now a new identity that accepts an
-- invitation to the address takes the place of the old one while that one
-- is unfinished: active, with a pending TOTP secret that it never
-- confirmed and no secret that it did, and an active or inactive member of
-- no company. A system administrator gets it there with a disconnect, which
-- sends the new invitation, or a removal and a new invitation. The old
-- identity is deleted, as a new setup link deletes the first identity's
-- (0008), and its address is free.
--
-- See db/README.md, the schema access, and decision 0009 in docs/decisions/.

REVOKE EXECUTE ON FUNCTION
  access.install_key_needs(timestamptz),
  access.sealed_values_to_move(integer),
  access.move_sealed_value(text, uuid, bytea, bytea),
  access.retire_install_key(integer, integer, timestamptz)
FROM nortfox_app;

-- Uses a live link once, and makes a new identity with it, as 0009's does.
-- Before the new identity, it finds the active identity that holds the
-- link's address, folded as the identities' unique index folds it. When that
-- one looks unfinished (above), it locks it as access.complete_setup locks
-- the identity it replaces (0008): the identity's row first, then its login
-- challenges, which it deletes, then its TOTP secrets, and it checks again
-- only after the locks. Then it deletes the identity, with no e-mail address,
-- personnummer or mobile number, and the identities' trigger erases its
-- password, its secrets, its reset links and the rest of its login (0012).
-- That trigger refuses while the identity is an active or an inactive member
-- of a company (identity_has_memberships), which only it may read across
-- companies: this function catches that refusal alone, and keeps the
-- identity. An identity that is not unfinished is kept too. The insert of the
-- new identity then meets the address on the unique index (23505), as
-- before, and the transaction keeps nothing.
--
-- A TOTP step of the old identity that runs at the same time either
-- confirms its secret first, and this then keeps it, or waits for this, and
-- then finds its challenge gone. A password step opens its challenge under a
-- share lock on the identity's row (open_challenge, 0013), so it either
-- commits first, and this deletes the challenge with the others, or waits,
-- and then opens none. Of two acceptances to the address at once, the second
-- waits for the first's lock on the old identity, then finds it deleted, and
-- meets the first's new identity on the unique index.
CREATE OR REPLACE FUNCTION access.accept_invitation_as_new(token_hash bytea, at timestamptz, name text, password_hash text, totp_secret_id uuid, totp_secret bytea) RETURNS boolean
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
  INSERT INTO access.identities (id, name, email) VALUES (person, accept_invitation_as_new.name, address);
  INSERT INTO access.password_credentials (identity_id, password_hash, changed_at) VALUES (person, accept_invitation_as_new.password_hash, accept_invitation_as_new.at);
  INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at)
  VALUES (accept_invitation_as_new.totp_secret_id, person, accept_invitation_as_new.totp_secret, 'pending', accept_invitation_as_new.at);
  RETURN true;
END
$accept$;
