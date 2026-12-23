-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0020 the lease of a BankID collect's ask (slice 2f, part 3b). See
-- db/README.md, the schema access, and decision 0008 in docs/decisions/.
--
-- In 0019 a collect's claim set the order's last ask to the claim's time, so
-- the claim held for the pace of two seconds alone, not for the ask. A call
-- to BankID that took longer let a second collect claim and ask again while
-- the first still waited, and BankID answers a completed order once: the
-- second would get invalidParameters, the order would fail on NortFox's own
-- error, and the person's signature would be lost. So a claim now holds the
-- order for its whole ask and the write of its answer. It sets the last ask
-- to the end of a lease, which the server gives as the claim's time plus a
-- second, in which the ask must start, the provider's time-out, and as long
-- again for NortFox's own write of the answer, which can wait for the
-- database. The note of a pending answer sets it back to the time of that
-- answer, and the write of a complete or a failed answer moves the order out
-- of pending, so no claim comes after it. A lease that nothing follows, as
-- after a crash before the note, ends by itself: the pace's two seconds then
-- run from its end. So BankID is asked about an order at most once every two
-- seconds, and never twice at once.
--
-- Both functions change their arguments, so each is dropped by its
-- signature of 0019 and made again, with its grant.

-- Claims a collect's right to ask BankID about a pending order, before its
-- end, at `at`, until `lease_end`: two seconds or more after the order last
-- asked, as BankID asks. One conditional update sets the last ask to
-- `lease_end`, so no other claim comes before the lease has ended and two
-- seconds more have passed, and gives true. Of two claims at once, the
-- second waits for the first, finds the order asked, and gives false, as it
-- does for any other order, and for a lease that ends before its claim. A
-- login order is claimed in any transaction; a verification order only as its
-- person, whose identity is active, and whose row it locks first (FOR SHARE).
DROP FUNCTION access.claim_bankid_collect(uuid, timestamptz);
CREATE FUNCTION access.claim_bankid_collect(order_id uuid, at timestamptz, lease_end timestamptz) RETURNS boolean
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
  UPDATE access.bankid_orders AS o SET collected_at = claim_bankid_collect.lease_end
  WHERE o.id = claim_bankid_collect.order_id AND o.status = 'pending' AND o.used_at IS NULL AND o.expires_at > claim_bankid_collect.at
    AND o.collected_at <= claim_bankid_collect.at - interval '2 seconds'
    AND claim_bankid_collect.lease_end >= claim_bankid_collect.at
    AND (o.purpose = 'login' OR o.identity_id = person);
  RETURN FOUND;
END
$claim$;

-- Notes BankID's answer, at `at`, to a claimed collect of a pending order:
-- its pending answer, whose hint code `hint_code` it keeps, or none, and
-- which ends a run of maintenance answers; or, with `maintenance`, its answer
-- that it is down for maintenance, which it counts and which keeps the code.
-- While the order still holds the ask's lease, `lease_end`, its last ask is
-- set back to `at`, so the pace's two seconds run from the answer; a later
-- claim's lease stays as it is. It gives the count of maintenance answers in
-- a row after, which the table holds to three; NULL for an order that is not
-- pending. A login order is noted in any transaction; a verification order
-- only as its person, whose identity is active, and whose row it locks first
-- (FOR SHARE).
DROP FUNCTION access.note_bankid_pending(uuid, text, boolean);
CREATE FUNCTION access.note_bankid_pending(order_id uuid, hint_code text, maintenance boolean, lease_end timestamptz, at timestamptz) RETURNS smallint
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
    maintenance_count = CASE WHEN note_bankid_pending.maintenance THEN o.maintenance_count + 1 ELSE 0 END,
    collected_at = CASE WHEN o.collected_at = note_bankid_pending.lease_end THEN note_bankid_pending.at ELSE o.collected_at END
  WHERE o.id = note_bankid_pending.order_id AND o.status = 'pending' AND o.used_at IS NULL
    AND (o.purpose = 'login' OR o.identity_id = person)
  RETURNING o.maintenance_count INTO counted;
  RETURN counted;
END
$note$;

GRANT EXECUTE ON FUNCTION
  access.claim_bankid_collect(uuid, timestamptz, timestamptz),
  access.note_bankid_pending(uuid, text, boolean, timestamptz, timestamptz)
TO nortfox_app;
