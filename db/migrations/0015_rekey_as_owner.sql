-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0015 the rekey command runs as the owner (issue 116). Migration 0013 gave
-- the app the four functions that only the rekey command calls, since the
-- command connected as the app then. Called by the app, the listing gave
-- every person's sealed TOTP secret, BankID QR start secret and OIDC code
-- verifier. No API or MCP route reached it, and no value opens without the
-- install key, but decision 9 holds that no query of the app lists a secret
-- table's rows. Now the command connects as nortfox_owner, the role that
-- the migrate step connects as, with the same password file
-- (deploy/README.md), so no new secret comes. The owner owns the four
-- functions and runs them as before; the app runs none of them.
-- access.install_key stays the app's: each start of the server runs the key
-- check with it. See db/README.md, the schema access, and decision 0009 in
-- docs/decisions/.

REVOKE EXECUTE ON FUNCTION
  access.install_key_needs(timestamptz),
  access.sealed_values_to_move(integer),
  access.move_sealed_value(text, uuid, bytea, bytea),
  access.retire_install_key(integer, integer, timestamptz)
FROM nortfox_app;
