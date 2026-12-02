// SPDX-License-Identifier: AGPL-3.0-only

// A new TOTP secret (issue 12, The login identity 4 and 9; open point 19):
// enrolTotp and confirmTotp.
//
// - enrolTotp needs the person's password. It makes a new secret of 20
//   random bytes, keeps it sealed with the install key and bound to the
//   identity and the secret's row, as completeSetup does, in place of a
//   secret that waits, and gives it once as an otpauth URI, with the
//   person's e-mail address as the account. The runner keeps the answer of
//   its idempotency key without the URI, so a repeat gets 409
//   answer-shown-once.
// - confirmTotp checks a code of the secret that waits, in its check, which
//   counts the attempt in the person's verification counter: a wrong code,
//   and a code when no secret waits, get 422 verification-failed. The call's
//   transaction then makes the secret the person's, once, with the code's
//   step, and deletes the old one, so its codes are refused from then on; it
//   ends every other session of the person, keeps the one that made the
//   change, and writes the change to Kontoaktivitet. A secret that does not
//   open with the install key is the server's fault, not a wrong code: its
//   count is given back, and the answer is 500.

import { randomUUID } from "node:crypto";
import { confirmTotp, enrolTotp } from "@nortfox/contract";
import { handlePerson, ok, refused } from "../../api/operation.ts";
import { open, seal } from "../../auth/secret-box.ts";
import { matchingStep, newTotpSecret, otpauthUri } from "../../auth/totp.ts";
import type { Queryable } from "../../db/database.ts";
import { readMe } from "../users/identity.ts";
import { CODE_FAILED, checkPassword, verified, whileActive, type PasswordChecked } from "../users/verification.ts";
import { addAccountEvent, changeDetails } from "./account-events.ts";
import { endOtherSessions } from "./sign-in.ts";

export const enrolTotpHandler = handlePerson<typeof enrolTotp, PasswordChecked>(
  enrolTotp,
  whileActive(async ({ context, tx, now, services }) => {
    const person = context.personId;
    const secretId = randomUUID();
    const secret = newTotpSecret();
    // The identity's row is held active, so the database keeps the secret.
    await tx.query("SELECT access.enrol_totp_secret($1, $2, $3)", [secretId, seal(services.installKey, "totp-secret v1", secret, [person, secretId]), now()]);
    return ok({ otpauthUri: otpauthUri(secret, (await readMe(tx, person)).user.email) });
  }, (checked) => checked),
  { check: (call, { body }) => checkPassword(call, body.verification.password, "/verification") },
);

/** The secret that waits for its code, as access.pending_totp_secret gives it: sealed. */
interface PendingSecret {
  readonly secret_id: string;
  readonly secret: Buffer;
}

async function pendingSecret(tx: Queryable): Promise<PendingSecret | undefined> {
  return (await tx.query<PendingSecret>("SELECT secret_id, secret FROM access.pending_totp_secret()")).rows[0];
}

/** A right code of the secret that waits: the secret's row and the code's step. */
interface RightCode {
  readonly secretId: string;
  readonly step: number;
}

export const confirmTotpHandler = handlePerson<typeof confirmTotp, RightCode>(
  confirmTotp,
  whileActive(async ({ context, tx, now, request, checked }) => {
    const at = now();
    const confirmed = await tx.query<{ done: boolean }>("SELECT access.confirm_totp_secret($1, $2, $3) AS done", [checked.secretId, checked.step, at]);
    // A SELECT of one function call gives one row: false when the secret was replaced, or its step taken, since its code was checked.
    if (!(confirmed.rows as [{ readonly done: boolean }])[0].done) {
      return refused(CODE_FAILED);
    }
    await endOtherSessions(tx, confirmTotp.operationId, context, at);
    await addAccountEvent(tx, context.personId, { kind: "totp-changed", details: changeDetails(request) });
    return ok({});
  }),
  {
    check: (call, { body }) =>
      verified(
        call,
        pendingSecret,
        (pending, at): Promise<RightCode | undefined> => {
          if (pending === undefined) {
            return Promise.resolve(undefined);
          }
          const person = call.context.personId;
          const secret = open(call.services.installKey, "totp-secret v1", pending.secret, [person, pending.secret_id]);
          if (secret === undefined) {
            throw new Error(
              `The pending TOTP secret ${pending.secret_id} does not open with the install secret of key id ${String(call.services.installKey.keyId)}. ` +
                `Its sealed form names key id ${String(pending.secret[1])}.`,
            );
          }
          const step = matchingStep(secret, body.code, at);
          return Promise.resolve(step === undefined ? undefined : { secretId: pending.secret_id, step });
        },
        CODE_FAILED,
        "code",
      ),
  },
);
