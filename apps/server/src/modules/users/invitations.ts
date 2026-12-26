// SPDX-License-Identifier: AGPL-3.0-only

// The invitations a system administrator sends (issue 12, "Users in a
// company" 1 and 2; The login identity 12), each by mail. inviteUser sends
// it inside the request, before it commits: a mail that the mail server
// refuses throws, so nothing changes, and the request answers 500.
// resendInvitation and disconnectUserIdentity lock the member's row, so they
// send it after the commit, put aside beside the work after the answer
// (issue 60): no other write of the member waits for the mail, and so none
// holds a connection of the pool while it waits. The mail is the same, made
// in the transaction. One that the mail server refuses is reported, and the
// change stays: its link reaches no one, and a new resendInvitation sends
// another. Each of the three ends with the address of the operator's privacy
// notice, when the install has one as the mail goes out (issue 245).
//
// - inviteUser, "Lägg till användare": an invited member, and an invitation
//   to the address with the first and the last name. An address that a
//   member of the company has, or that an open invitation of it goes to, is
//   refused (already-member).
//   It takes the company's turn of its invitations first, so two invitations
//   of one company take turns, and the second of two to one address at once
//   finds the first's and is refused too. The turn is not the company's row,
//   so no other change of the company waits for the mail, and an invitation
//   waits for it in this process before it asks the pool for a connection,
//   so no other company's request waits for it either.
// - resendInvitation, "Skicka en ny inbjudan": a new invitation of an
//   invited member, to their latest one's names, and to the work e-mail that
//   updateUser gave them, or else to their latest one's address, as the
//   established system sends it to the user's one e-mail field. So a
//   corrected address reaches the mail, and the acceptance keeps it. The
//   database stops the old one and its link.
// - disconnectUserIdentity: the member's identity no longer reaches the
//   company, and a new invitation goes to the person's names and the member's
//   work e-mail, which a new or an existing identity may accept. The member
//   keeps the admin level and the programs, and the company its last active
//   system administrator: the check takes the administrators' turn alone, so
//   a change that takes another one away commits first or waits for the
//   disconnect, and the one of the two that loses sends no mail. A work
//   e-mail that NortFox does not mail, with its local part outside ASCII or
//   not one mailbox, is refused before anything changes
//   (work-email-not-mailable), the owner's rule of 2026-11-09:
//   createCompany's copy of the person's own address, and 0009's fill, can
//   hold one, which the fields refuse. So no invitation holds such an
//   address, and resendInvitation never mails one either.
//
// With no mail set up for the install, each is refused first, with 422
// mail-not-configured, before it reads or changes anything: the setting is
// the install's, so the answer tells nothing about anyone. The answers of
// inviteUser and disconnectUserIdentity hold the member's name, so their
// keys are kept outside every company table.

import { disconnectUserIdentity, inviteUser, localPartInAscii, resendInvitation, type OperatorLinks } from "@nortfox/contract";
import { handleData, ok, refused, type DataCall, type RuleRefusal } from "../../api/operation.ts";
import type { Queryable } from "../../db/database.ts";
import { MAIL_NOT_CONFIGURED, type InstallMail, type MailMessage } from "../../mail/mailer.ts";
import { invitationLink, invitationMail } from "../../mail/texts.ts";
import { INVITATIONS_TURN, addInvitation, addInvitedMember, addressInCompany, resentTo, takeInvitationsTurn, type InvitationTo } from "../memberships/invitations.ts";
import { ADMINISTRATORS_TURN, disconnectMember, hasOtherAdministrator, heldMemberNow, holdMember, invitedAgain, lastAdministrator, takesAdministrator } from "../memberships/members.ts";
import { wholeName } from "./identity.ts";
import { userNotFound } from "./users.ts";
import { message } from "@nortfox/i18n";

const ALREADY_MEMBER: RuleRefusal = {
  code: "already-member",
  detail: message("problem.already-member.invitation"),
  pointer: "/email",
};

const NOT_INVITED: RuleRefusal = {
  code: "user-not-invited",
  detail: message("problem.user-not-invited"),
  pointer: "/memberId",
};

const NO_IDENTITY: RuleRefusal = {
  code: "user-invited",
  detail: message("problem.user-invited"),
  pointer: "/memberId",
};

const WORK_EMAIL_NOT_MAILABLE: RuleRefusal = {
  code: "work-email-not-mailable",
  detail: message("problem.work-email-not-mailable"),
  pointer: "/memberId",
};

/** Invites a held invited member of the company to `to` at `at`, and gives the invitation's mail, which ends with the operator's privacy notice when `links` has one. */
async function addInvitationMail(tx: Queryable, mail: InstallMail, links: OperatorLinks, companyId: string, membershipId: string, to: InvitationTo, at: Date): Promise<MailMessage> {
  const link = await addInvitation(tx, companyId, membershipId, to, at);
  return invitationMail({
    to: to.email,
    name: to.name,
    companyName: link.companyName,
    inviterName: link.inviterName,
    link: invitationLink(mail.publicOrigin, link.token),
    privacyNotice: links.privacyNotice,
  });
}

/**
 * Invites a held invited member of the call's company to `to` at `at`, and
 * sends the invitation's mail once the call has committed, put aside, so the
 * member's row is free while it goes. A call that rolls back sends none.
 */
async function inviteAfterCommit(call: DataCall, mail: InstallMail, membershipId: string, to: InvitationTo, at: Date): Promise<void> {
  const message = await addInvitationMail(call.tx, mail, call.services.operatorLinks, call.context.company.companyId, membershipId, to, at);
  call.afterCommit((aside) => {
    aside(() => mail.mailer.send(message));
    return Promise.resolve();
  });
}

export const inviteUserHandler = handleData(inviteUser, async ({ context, tx, now, services }, { body }) => {
  const { mail } = services;
  if (mail === undefined) {
    return refused(MAIL_NOT_CONFIGURED);
  }
  const email = body.email.normalize("NFC");
  // The company's invitations take turns: a second one to the same address waits, and then finds the first.
  await takeInvitationsTurn(tx);
  if (await addressInCompany(tx, email)) {
    return refused(ALREADY_MEMBER);
  }
  const { companyId } = context.company;
  const id = await addInvitedMember(tx, companyId);
  const at = now();
  const { firstName, lastName } = body;
  await mail.mailer.send(await addInvitationMail(tx, mail, services.operatorLinks, companyId, id, { name: wholeName(firstName, lastName), firstName, lastName, email }, at));
  return ok(await heldMemberNow(tx, { id }, at));
}, { turn: () => INVITATIONS_TURN });

export const resendInvitationHandler = handleData(resendInvitation, async (call, { params }) => {
  const { tx, now, services } = call;
  const { mail } = services;
  if (mail === undefined) {
    return refused(MAIL_NOT_CONFIGURED);
  }
  const member = await holdMember(tx, params.memberId);
  if (member === undefined) {
    return userNotFound();
  }
  const to = member.status === "invited" ? await resentTo(tx, member.id) : undefined;
  if (to === undefined) {
    return refused(NOT_INVITED);
  }
  await inviteAfterCommit(call, mail, member.id, to, now());
  return ok({});
});

export const disconnectUserIdentityHandler = handleData(disconnectUserIdentity, async (call, { params }) => {
  const { tx, now, services } = call;
  const { mail } = services;
  if (mail === undefined) {
    return refused(MAIL_NOT_CONFIGURED);
  }
  const member = await holdMember(tx, params.memberId);
  if (member === undefined) {
    return userNotFound();
  }
  if (member.status === "invited") {
    return refused(NO_IDENTITY);
  }
  // The disconnect takes the administrators' turn alone, so its check reads every competing change settled.
  if (takesAdministrator(member, { status: "invited", adminLevel: member.adminLevel }) && !(await hasOtherAdministrator(tx, member, "alone"))) {
    return lastAdministrator(member);
  }
  const to = await invitedAgain(tx, member);
  // The owner's rule of 2026-11-09: NortFox mails only one mailbox with its local part in ASCII, which localPartInAscii tests whole. createCompany's copy of the person's own address, and 0009's fill, can hold another.
  if (!localPartInAscii(to.email)) {
    return refused(WORK_EMAIL_NOT_MAILABLE);
  }
  await disconnectMember(tx, member);
  const at = now();
  await inviteAfterCommit(call, mail, member.id, to, at);
  return ok(await heldMemberNow(tx, member, at));
}, { turn: () => ADMINISTRATORS_TURN.alone });
