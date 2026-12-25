-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0022 the takeover of a BankID collect's lease (issue #222). See
-- db/README.md, the schema access, and decision 0008 in docs/decisions/.
--
-- In 0020 a collect's claim holds the order for its ask and the write of
-- BankID's answer, 21 seconds. When that write waits longer, as behind
-- another transaction's lock, a second collect can claim the order and ask
-- BankID again. BankID answers a completed or a failed order once, so it
-- refuses the second ask with invalidParameters, the order failed on
-- NortFox's own error, and the person's signature was lost.
--
-- So a claim now tells whether it took over a lease that no note ended. The
-- time of the last ask alone cannot say so, since a lease's end and an
-- answer's time look the same there. An order therefore counts its open
-- asks: a claim adds its own, and the note of BankID's answer takes it away.
-- A claim that finds an open ask from before gives taken-over, and the
-- server then reads BankID's invalidParameters as the answer that the
-- earlier ask may have got, not as an error of its own.

-- How many asks of BankID no note has ended, since BankID's last pending
-- answer. An order that a collect claimed before this migration counts none
-- for it, so an ask that takes that lease over answers as before.
ALTER TABLE access.bankid_orders
  ADD COLUMN open_asks smallint NOT NULL DEFAULT 0 CONSTRAINT bankid_orders_open_asks_range CHECK (open_asks >= 0);

-- Claims a collect's right to ask BankID about a pending order, before its
-- end, at `at`, until `lease_end`, as 0020's did, and gives claimed; or
-- taken-over, when an earlier ask of the order is open still: a lease ended
-- with no note, and BankID has not answered pending since, so the earlier
-- ask may have got the order's end, whose write has not come. It gives NULL
-- when it claims nothing: an order asked less than two seconds ago or held
-- by a lease, any other order, and a lease that ends before its claim. One
-- conditional update sets the last ask to `lease_end` and counts the ask, so
-- of two claims at once, the second waits for the first, finds the order
-- asked, and gives NULL. A login order is claimed in any transaction; a
-- verification order only as its person, whose identity is active, and whose
-- row it locks first (FOR SHARE).
--
-- What it gives changes, so it is dropped and made again, with its grant.
DROP FUNCTION access.claim_bankid_collect(uuid, timestamptz, timestamptz);
CREATE FUNCTION access.claim_bankid_collect(order_id uuid, at timestamptz, lease_end timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $claim$
DECLARE
  person uuid := access.current_person_id();
  open_before smallint;
BEGIN
  IF person IS NOT NULL THEN
    PERFORM FROM access.identities AS i WHERE i.id = person AND i.status = 'active' FOR SHARE;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE access.bankid_orders AS o SET collected_at = claim_bankid_collect.lease_end, open_asks = o.open_asks + 1
  WHERE o.id = claim_bankid_collect.order_id AND o.status = 'pending' AND o.used_at IS NULL AND o.expires_at > claim_bankid_collect.at
    AND o.collected_at <= claim_bankid_collect.at - interval '2 seconds'
    AND claim_bankid_collect.lease_end >= claim_bankid_collect.at
    AND (o.purpose = 'login' OR o.identity_id = person)
  RETURNING old.open_asks INTO open_before;
  RETURN CASE WHEN open_before = 0 THEN 'claimed' WHEN open_before > 0 THEN 'taken-over' END;
END
$claim$;

-- Notes BankID's answer, at `at`, to a claimed collect of a pending order,
-- as 0020's did, and ends the ask while the order still holds its lease,
-- `lease_end`. A pending answer ends every open ask: BankID has not ended the
-- order, so no earlier ask got its end. A maintenance answer says nothing of
-- the order, so it ends its own ask alone, and an earlier one stays open. A
-- note that comes after a later claim leaves the open asks, as it leaves that
-- claim's lease. The function keeps its signature, and so its grant.
CREATE OR REPLACE FUNCTION access.note_bankid_pending(order_id uuid, hint_code text, maintenance boolean, lease_end timestamptz, at timestamptz) RETURNS smallint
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
    collected_at = CASE WHEN o.collected_at = note_bankid_pending.lease_end THEN note_bankid_pending.at ELSE o.collected_at END,
    -- An ask claimed before this migration is noted with none counted.
    open_asks = CASE
      WHEN o.collected_at IS DISTINCT FROM note_bankid_pending.lease_end THEN o.open_asks
      WHEN note_bankid_pending.maintenance THEN greatest(o.open_asks - 1, 0)
      ELSE 0
    END
  WHERE o.id = note_bankid_pending.order_id AND o.status = 'pending' AND o.used_at IS NULL
    AND (o.purpose = 'login' OR o.identity_id = person)
  RETURNING o.maintenance_count INTO counted;
  RETURN counted;
END
$note$;

GRANT EXECUTE ON FUNCTION access.claim_bankid_collect(uuid, timestamptz, timestamptz) TO nortfox_app;
