// SPDX-License-Identifier: AGPL-3.0-only

// updateTwoStep (issue 12, The login identity 4 and 9; open points 15 and
// 19): how often a password sign-in asks for a TOTP code, on each new device
// and every 90 days (new_device_90_days) or at every sign-in (every_login).
// It needs the person's password. The call's transaction sets the choice in
// the person's own row, ends every other session of the person, keeps the
// one that made the change, and writes the change to Kontoaktivitet. From
// then on each sign-in follows the new choice.

import { updateTwoStep } from "@nortfox/contract";
import { handlePerson, ok } from "../../api/operation.ts";
import { checkPassword, whileActive, type PasswordChecked } from "../users/verification.ts";
import { addAccountEvent, changeDetails } from "./account-events.ts";
import { endOtherSessions } from "./sign-in.ts";

export const updateTwoStepHandler = handlePerson<typeof updateTwoStep, PasswordChecked>(
  updateTwoStep,
  whileActive(async ({ context, tx, now, request }, { body }) => {
    const at = now();
    await tx.query("UPDATE access.identities SET two_step = $2 WHERE id = $1", [context.personId, body.twoStep]);
    await endOtherSessions(tx, updateTwoStep.operationId, context, at);
    await addAccountEvent(tx, context.personId, { kind: "two-step-changed", details: changeDetails(request, { twoStep: body.twoStep }) });
    return ok({});
  }, (checked) => checked),
  { check: (call, { body }) => checkPassword(call, body.verification.password, "/verification") },
);
