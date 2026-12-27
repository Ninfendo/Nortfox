// SPDX-License-Identifier: AGPL-3.0-only

// The person's own NortFox ID (issue 12, The login identity 5, 8, 9 and 10;
// plan 2.18): updateMe, confirmPersonalEmail and addPersonalIdentityNumber.
// Each acts on the signed-in person alone, in a browser session, in the
// person's transaction in no company, and answers the person's profile:
// their login data, and a new personal e-mail address that waits for its
// code. The person policy of access.identities lets the app read and change
// only the person's own row, so no call reaches another person's.
//
// - updateMe changes the name, the mobile number and the language at once,
//   and opens a change of the personal e-mail address, whose code goes to
//   the new address (email-change.ts). The first and the last name come
//   together, as the contract takes them, and make the whole name. Every
//   field but the language needs a verification, a field that is added later
//   too, and the check verifies it before the call's transaction
//   (verification.ts): the person's password, or, in a session from a BankID
//   login, a BankID order for exactly the change, which approves the name and
//   the mobile number but no new address. The change uses the order in its
//   own transaction. A new address on an install with no mail set up is
//   refused before anything is counted or changed.
// - confirmPersonalEmail checks the code in its check, which claims one of
//   the change's five attempts and counts it in the person's verification
//   counter. The right code uses the change once, and only then is the
//   address set: one that another identity has gets 422 email-taken, from
//   the unique index (api/ledger-refusals.ts).
// - addPersonalIdentityNumber needs the password. An identity that has a
//   personnummer gets 422 personal-identity-number-set: it is added once,
//   and the database refuses any change of it. One that another identity
//   has gets 422 personal-identity-number-taken, from the unique index, also
//   when two identities add it at once. After the right password, such a
//   refusal counts one failure in the person's verification counter, as a
//   wrong password does: the check keeps the right password's count, under
//   its wait and its cap, and the call's transaction gives it back only
//   when it adds the number. The hook after the refusal locks the
//   verification at the hundredth, and gives the count back for any other
//   refusal. So nobody can test number after number for an identity, also
//   with calls at the same time.
//
// Kontoaktivitet records each change of the e-mail address, the mobile
// number, the language and the personnummer. A value that is sent again as it
// was is no change.

import { addPersonalIdentityNumber, confirmPersonalEmail, updateMe, type Profile, type User } from "@nortfox/contract";
import { handlePerson, ok, refused, type RuleRefusal } from "../../api/operation.ts";
import type { Queryable } from "../../db/database.ts";
import { MAIL_NOT_CONFIGURED_FOR_CODE } from "../../mail/mailer.ts";
import { addAccountEvent, changeDetails } from "../auth/account-events.ts";
import { claimEmailChange, codeMatches, openEmailChange } from "./email-change.ts";
import { readMe, wholeName } from "./identity.ts";
import { message } from "@nortfox/i18n";
import {
  CODE_FAILED,
  VERIFICATION_REQUIRED,
  checkPasswordKeepingCount,
  checkVerification,
  giveBackKept,
  passwordOf,
  settleKept,
  useVerification,
  verified,
  whileActive,
  type Kept,
  type PasswordChecked,
  type Verified,
} from "./verification.ts";

/** The person's profile: the login data, and the new personal e-mail address that waits for its code, while one does. */
export async function readProfile(tx: Queryable, personId: string, at: Date): Promise<Profile> {
  const identity = await readMe(tx, personId);
  const found = await tx.query<{ email: string; expires_at: Date }>("SELECT email, expires_at FROM access.email_change_for(NULL, $1)", [at]);
  const [change] = found.rows;
  return change === undefined ? identity : { ...identity, emailChange: { email: change.email, expiresAt: change.expires_at.toISOString() } };
}

export const updateMeHandler = handlePerson<typeof updateMe, Verified | undefined>(
  updateMe,
  whileActive(async ({ context, tx, now, request, services, checked }, { body }) => {
    const at = now();
    const person = context.personId;
    const used = await useVerification(tx, checked, at);
    if (used !== undefined) {
      return used;
    }
    const before = await readMe(tx, person);
    // The two names come together, or neither does, and the whole name goes with them.
    const { firstName, lastName } = body;
    const names: Pick<User, "name" | "firstName" | "lastName"> =
      firstName === undefined || lastName === undefined ? before.user : { name: wholeName(firstName, lastName), firstName, lastName };
    const mobile = body.mobile === undefined ? (before.mobile ?? null) : body.mobile;
    const language = body.language ?? before.user.language;
    await tx.query("UPDATE access.identities SET name = $2, first_name = $3, last_name = $4, mobile = $5, language = $6 WHERE id = $1", [
      person,
      names.name,
      names.firstName ?? null,
      names.lastName ?? null,
      mobile,
      language,
    ]);
    if (mobile !== (before.mobile ?? null)) {
      await addAccountEvent(tx, person, { kind: "mobile-changed", details: changeDetails(request) });
    }
    if (language !== before.user.language) {
      await addAccountEvent(tx, person, { kind: "language-changed", details: changeDetails(request, { language }) });
    }
    // The check refused a new address on an install with no mail set up.
    if (body.email !== undefined && body.email !== before.user.email && services.mail !== undefined) {
      // The code mail is in the person's language, as this change leaves it (plan D9).
      await openEmailChange(tx, services.mail, services.installKey, { person, name: names.name, email: body.email, language }, at);
    }
    return ok(await readProfile(tx, person, at));
  }, passwordOf),
  {
    check: async (call, { body }) => {
      if (body.email !== undefined && call.services.mail === undefined) {
        return refused(MAIL_NOT_CONFIGURED_FOR_CODE);
      }
      if (body.verification !== undefined) {
        return checkVerification(call, "updateMe", body, body.verification);
      }
      // Språk alone needs no verification. The rule names no other field, so one that is added later needs one too.
      const changesLoginData = Object.entries(body).some(([field, value]) => field !== "language" && value !== undefined);
      return changesLoginData ? refused(VERIFICATION_REQUIRED) : ok(undefined);
    },
  },
);

export const confirmPersonalEmailHandler = handlePerson<typeof confirmPersonalEmail, string>(
  confirmPersonalEmail,
  whileActive(async ({ context, tx, now, request, checked }) => {
    const at = now();
    const person = context.personId;
    const used = await tx.query<{ email: string | null }>("SELECT access.use_email_change($1, $2) AS email", [checked, at]);
    // A SELECT of one function call gives one row: the new address, or NULL when the change was replaced or used since its code was checked.
    const email = (used.rows as [{ readonly email: string | null }])[0].email;
    if (email === null) {
      return refused(CODE_FAILED);
    }
    await tx.query("UPDATE access.identities SET email = $2 WHERE id = $1", [person, email]);
    await addAccountEvent(tx, person, { kind: "email-changed", details: changeDetails(request) });
    return ok(await readProfile(tx, person, at));
  }),
  {
    check: (call, { body }) =>
      verified(
        call,
        claimEmailChange,
        (change) => Promise.resolve(change !== undefined && codeMatches(call.services.installKey, call.context.personId, change, body.code) ? change.changeId : undefined),
        CODE_FAILED,
        "code",
      ),
  },
);

/** The refusal of a personnummer for an identity that has one. */
const NUMBER_SET: RuleRefusal = {
  code: "personal-identity-number-set",
  detail: message("problem.personal-identity-number-set"),
  pointer: "/personalIdentityNumber",
};

export const addPersonalIdentityNumberHandler = handlePerson<typeof addPersonalIdentityNumber, Kept<PasswordChecked>>(
  addPersonalIdentityNumber,
  whileActive(
    async ({ context, tx, now, request, checked }, { body }) => {
      const person = context.personId;
      if ((await readMe(tx, person)).personalIdentityNumber !== undefined) {
        return refused(NUMBER_SET);
      }
      await tx.query("UPDATE access.identities SET personal_identity_number = $2 WHERE id = $1", [person, body.personalIdentityNumber]);
      // After the number, so the counter's row is the last this transaction locks. A taken number rolls this back too, and the check's count stays.
      await giveBackKept(tx, person, checked);
      await addAccountEvent(tx, person, { kind: "personal-identity-number-added", details: changeDetails(request) });
      return ok(await readProfile(tx, person, now()));
    },
    (checked) => checked.right,
  ),
  {
    check: (call, { body }) => checkPasswordKeepingCount(call, body.password, "/password"),
    // A personnummer that another identity has, which only the unique index tells, also to the loser of two at once, counts as a wrong password; any other refusal gives the count back.
    afterRefusal: (call, _input, refusal, checked) => settleKept(call, checked, refusal.kind === "rule" && refusal.refusal.code === "personal-identity-number-taken"),
  },
);
