// SPDX-License-Identifier: AGPL-3.0-only

// changePassword (issue 12, The login identity 3 and 9; open point 19): the
// person's new password, with the old one as its verification. The new one
// keeps the rule of every new password, 12 to 1024 characters, which the
// body's schema checks; the check checks it once more before it counts
// anything, verifies the old password in the person's verification counter
// (modules/users/verification.ts), and hashes the new one with Argon2id
// through the one wrapper, all before the call's transaction, so no
// connection waits for a hash. The call's transaction then holds the
// identity, and goes on only while the call's session lives and the old
// password is still the person's (verification.ts, whileActive): a change or
// a reset that came while the check ran gives 401, or verification-failed.
// It keeps the hash, which takes every login challenge of the person away
// with the old password (access.set_password), ends every other session of
// the person and keeps the one that made the change, and writes the change
// to Kontoaktivitet. A repeat with the same
// idempotency key gives the first answer again, with no check: the old
// password works no more.

import { changePassword, newPasswordIssue } from "@nortfox/contract";
import { handlePerson, invalidInput, ok } from "../../api/operation.ts";
import { checkPassword, whileActive, type PasswordChecked } from "../users/verification.ts";
import { addAccountEvent, changeDetails } from "./account-events.ts";
import { endOtherSessions } from "./sign-in.ts";

export const changePasswordHandler = handlePerson<typeof changePassword, { readonly old: PasswordChecked; readonly hash: string }>(
  changePassword,
  whileActive(async ({ context, tx, now, request, checked }) => {
    const at = now();
    // The identity's row is held active, so the database sets the password.
    await tx.query("SELECT access.set_password($1, $2)", [checked.hash, at]);
    await endOtherSessions(tx, changePassword.operationId, context, at);
    await addAccountEvent(tx, context.personId, { kind: "password-changed", details: changeDetails(request) });
    return ok({});
  }, (checked) => checked.old),
  {
    check: async (call, { body }) => {
      const issue = newPasswordIssue(body.newPassword, "/newPassword");
      if (issue !== undefined) {
        return invalidInput([issue]);
      }
      const old = await checkPassword(call, body.oldPassword, "/oldPassword");
      return old.ok ? ok({ old: old.output, hash: await call.services.passwords.hashChecked(body.newPassword) }) : old;
    },
  },
);
