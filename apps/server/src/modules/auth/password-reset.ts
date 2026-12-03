// SPDX-License-Identifier: AGPL-3.0-only

// "Glömt ditt lösenord?" (issue 12, The login identity 7; open points 16
// and 19; plan 2.20): requestPasswordReset and resetPassword, both before
// there is an actor.
//
// - requestPasswordReset answers 202 at once, with no body, for every
//   address, and queues all its work for after the answer (after-answer.ts):
//   the lookup of the address, the link and the mail. So neither the answer
//   nor its time tells whether an identity has the address. The work makes a
//   link with a long random token (nfp_), which the database keeps only as
//   its hash, for the active identity whose e-mail address it is, in any
//   letter case, for 20 minutes, in one transaction, the same statement for
//   an address that no identity has. Then it puts the mail aside, to the
//   address as the identity has it: the mail runs beside the queue, outside
//   any transaction, so a slow mail server holds back no other caller's work
//   after the answer, whose time would tell whether this address had an
//   identity. A mail that fails leaves its link unused: only its hash is
//   kept, and the token went nowhere, so it reaches no one, and the purge
//   deletes it at its end. NortFox mails only an address whose local part is
//   in ASCII (the owner's rule of 2026-11-09): for an identity whose address
//   has another, the work keeps no link and reports that no mail went out,
//   without the address. With no mail set up for the install, the work makes
//   no link and reports that no mail went out, never a link. Its errors go to
//   the reporter.
// - resetPassword takes the link's token and a new password of 12 to 1024
//   characters, which the body's schema checks. It hashes the password with
//   Argon2id through the one wrapper first, with no transaction open, so no
//   connection waits for a hash. Then one transaction finds the link by its
//   token's hash and uses it once, before its end, as the credential of a
//   signed-out person (db/database.ts, the lookup): from then on it acts as
//   the link's person, sets the password, which takes every login challenge
//   of the person away with the old one (access.set_password), ends every
//   session of the person and forgets every known device, so the next sign-in
//   on each device asks for the new password and a TOTP code, and writes the
//   reset to Kontoaktivitet. A link that is
//   unknown, used or past its end gets 422 reset-link-invalid, and nothing
//   changes.

import { localPartInAscii, requestPasswordReset, resetPassword } from "@nortfox/contract";
import type { AsideWork } from "../../api/after-answer.ts";
import { handleNone, ok, refused, type NoneCall, type RuleRefusal } from "../../api/operation.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { commit, rollBack, type Ending } from "../../db/database.ts";
import { RESET_LINK_MINUTES, resetLink, resetMail } from "../../mail/texts.ts";
import { addAccountEvent, changeDetails } from "./account-events.ts";
import { message } from "@nortfox/i18n";

/** How long a reset link works. */
const RESET_LINK_MS = RESET_LINK_MINUTES * 60 * 1000;

/** What the reporter is told when a reset link is asked for on an install with no mail set up. */
export const NO_RESET_MAIL = "The install has no mail set up, so no password reset link went out.";

/** What the reporter is told when a reset link is asked for an identity whose address NortFox does not mail. It never names the address. */
export const RESET_ADDRESS_NOT_MAILABLE =
  "A password reset link was asked for an identity whose e-mail address has its local part outside ASCII, which NortFox does not mail, so no link went out.";

/** The refusal of a reset link that does not work. */
const RESET_LINK_INVALID: RuleRefusal = {
  code: "reset-link-invalid",
  detail: message("problem.reset-link-invalid", { minutes: RESET_LINK_MINUTES }),
  pointer: "/token",
};

/** Whom a link's mail goes to: the address as the identity has it, and the person's name. */
interface Recipient {
  readonly email: string;
  readonly name: string;
}

/**
 * The work after the answer: a link for the identity of `email`, if any,
 * and its mail, put aside. An install with no mail set up gets no link, and
 * the reporter hears of it; so does an address that NortFox does not mail.
 */
async function sendResetLink(call: NoneCall, email: string, aside: (work: AsideWork) => void): Promise<void> {
  const { mail } = call.services;
  if (mail === undefined) {
    throw new Error(NO_RESET_MAIL);
  }
  const token = newToken("reset");
  const at = call.now();
  const to = await call.database.write({ channel: call.channel }, async (tx): Promise<Ending<Recipient | "not mailable" | undefined>> => {
    const found = await tx.query<Recipient>("SELECT email, name FROM access.issue_reset_token($1, $2, $3, $4)", [tokenHash(token), email, at, new Date(at.getTime() + RESET_LINK_MS)]);
    const [recipient] = found.rows;
    return recipient === undefined || localPartInAscii(recipient.email) ? commit(recipient) : rollBack("not mailable");
  });
  if (to === "not mailable") {
    throw new Error(RESET_ADDRESS_NOT_MAILABLE);
  }
  if (to !== undefined) {
    aside(() => mail.mailer.send(resetMail({ to: to.email, name: to.name, link: resetLink(mail.publicOrigin, token) })));
  }
}

export const requestPasswordResetHandler = handleNone(requestPasswordReset, (call, { body }) => {
  call.later((aside) => sendResetLink(call, body.email, aside));
  return Promise.resolve(ok({}));
});

export const resetPasswordHandler = handleNone(resetPassword, async (call, { body }) => {
  const { database, channel, request } = call;
  const hash = await call.services.passwords.hashChecked(body.newPassword);
  const at = call.now();
  const reset = await database.lookup(channel, async (tx): Promise<Ending<boolean>> => {
    const used = await tx.query<{ person: string | null }>("SELECT access.use_reset_token($1, $2) AS person", [tokenHash(body.token), at]);
    // A SELECT of one function call gives one row: the link's person, or NULL for a link that does not work.
    const person = (used.rows as [{ readonly person: string | null }])[0].person;
    if (person === null) {
      return rollBack(false);
    }
    // The link is the person's credential: the rest acts as the person, whose identity's row the use holds active.
    await tx.actAs(person, "user");
    await tx.query("SELECT access.set_password($1, $2)", [hash, at]);
    await tx.query("SELECT access.end_other_sessions($1, NULL, 'credentials-changed', $2)", [person, at]);
    await tx.query("SELECT access.forget_known_devices()");
    await addAccountEvent(tx, person, { kind: "password-reset", details: changeDetails(request) });
    return commit(true);
  });
  return reset ? ok({}) : refused(RESET_LINK_INVALID);
});
