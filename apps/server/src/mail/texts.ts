// SPDX-License-Identifier: AGPL-3.0-only

// The texts of the mails the server sends, from packages/i18n (plan D9). An
// invitation is in Swedish, since it may reach someone with no identity yet,
// and so is every mail sent before sign-in, such as a reset's link and a
// recovery's e-mail code. The code of a new personal e-mail address that a
// signed-in person asks for is in the person's language. They use the
// issue's words: the invitation names the company and its sender, says that
// its link works for 14 days and once, and its link is "Acceptera
// inbjudan". The page it opens (slice 2d) offers "Skapa ett nytt NortFox
// ID" and "Koppla ihop med befintligt NortFox ID". When the operator has
// set a privacy notice (issue 245), its address comes last, after the word
// Integritetsmeddelande: the invitation is the first message that a person
// gets, so it tells them how their data is handled (GDPR art. 14.3 b), and
// its link to the invitation stays the first. The code mail of a new
// personal e-mail address names the person, gives the code on a line of its
// own, and says that it works for 20 minutes (issue 12, The login identity
// 8); it goes to the new address alone. The reset mail of "Glömt ditt
// lösenord?" names the person, gives the link after "Återställ lösenord",
// the heading of the page it opens, and says that the link works for 20
// minutes and once (open point 16); it goes to the identity's own address.
// A mail is plain text, so each link stands on a line of its own after its
// words. Each name it holds stands on one line too: the API takes no name
// with a line break or another control character, and the text puts a space
// for any that comes, so no name adds a line to the mail or turns its text
// around. A name written as an RFC 2047 encoded-word, which a mail program
// decodes in a subject, holds none of them either: the mailer encodes such a
// subject whole, so it is shown as it is written (smtp.ts).

import { NOT_IN_A_NAME } from "@nortfox/contract";
import { sv, translator, type Language, type Translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import type { MailMessage } from "./mailer.ts";

/** The texts of each language. */
const TEXTS: Readonly<Record<Language, Translator>> = { sv: translator("sv", sv), en: translator("en", en) };

/** The texts of a mail sent before sign-in, or to someone who may have no identity: Swedish. */
const SWEDISH = TEXTS.sv;

/** The path of the web app's page of an invitation, which slice 2d serves: the link's token after it. */
export const INVITATION_PAGE = "/invitations/";

/** The link text of an invitation. */
export const ACCEPT_INVITATION = sv["mail.invitation.link"];

/** How long an invitation works, in days. */
const INVITATION_DAYS = 14;

/** What an invitation's mail says. */
export interface InvitationMail {
  /** Where it goes: the invitation's address. */
  readonly to: string;
  /** The name the invitation was sent to. */
  readonly name: string;
  readonly companyName: string;
  /** The name of the system administrator who sent it. */
  readonly inviterName: string;
  /** The link: the page of the invitation on the install's own origin. */
  readonly link: string;
  /** The address of the operator's privacy notice, when the install has one: whole, in visible ASCII, so it adds no line of its own (modules/status/operator-links.ts). */
  readonly privacyNotice?: string | undefined;
}

/** The link of an invitation's page, on the install's own origin. */
export function invitationLink(publicOrigin: string, token: string): string {
  return `${publicOrigin}${INVITATION_PAGE}${token}`;
}

/** Every character that a name never holds. */
const NOT_IN_A_NAME_ANYWHERE = new RegExp(NOT_IN_A_NAME.source, "gu");

/** A name on one line: a space for each character that a name never holds. */
function oneLine(name: string): string {
  return name.replace(NOT_IN_A_NAME_ANYWHERE, " ");
}

/** The mail of an invitation, in Swedish. */
export function invitationMail(mail: InvitationMail): MailMessage {
  const { t } = SWEDISH;
  const name = oneLine(mail.name);
  const companyName = oneLine(mail.companyName);
  const inviterName = oneLine(mail.inviterName);
  return {
    to: mail.to,
    subject: t("mail.invitation.subject", { companyName }),
    text: [
      t("mail.greeting", { name }),
      "",
      t("mail.invitation.body", { inviterName, companyName }),
      "",
      `${t("mail.invitation.link")}:`,
      mail.link,
      "",
      t("mail.invitation.terms", { days: INVITATION_DAYS }),
      "",
      t("mail.invitation.unexpected"),
      ...(mail.privacyNotice === undefined ? [] : ["", `${t("mail.invitation.privacy-notice")}:`, mail.privacyNotice]),
    ].join("\n"),
  };
}

/** How long the code of a new personal e-mail address works, in minutes (issue 12, The login identity 8). */
export const EMAIL_CODE_MINUTES = 20;

/** What the code mail of a new personal e-mail address says. */
export interface EmailCodeMail {
  /** Where it goes: the new address. */
  readonly to: string;
  /** The person's name. */
  readonly name: string;
  /** The code: six digits. */
  readonly code: string;
}

/** The code mail of a new personal e-mail address, in `language`: the person's for a signed-in change, Swedish for a recovery. */
export function emailCodeMail(mail: EmailCodeMail, language: Language): MailMessage {
  const { t } = TEXTS[language];
  return {
    to: mail.to,
    subject: t("mail.email-code.subject"),
    text: [
      t("mail.greeting", { name: oneLine(mail.name) }),
      "",
      t("mail.email-code.body"),
      "",
      mail.code,
      "",
      t("mail.email-code.terms", { minutes: EMAIL_CODE_MINUTES }),
      "",
      t("mail.email-code.unexpected"),
    ].join("\n"),
  };
}

/** The path of the web app's page that sets a new password with a reset link, which slice 2d serves: the link's token after it. */
export const RESET_PAGE = "/password-reset/";

/** The link text of a reset mail: the heading of the page it opens. */
export const RESET_PASSWORD = sv["mail.reset.link"];

/** How long a password reset link works, in minutes (open point 16). */
export const RESET_LINK_MINUTES = 20;

/** What the reset mail of a forgotten password says. */
export interface ResetMail {
  /** Where it goes: the identity's e-mail address, as the identity has it. */
  readonly to: string;
  /** The person's name. */
  readonly name: string;
  /** The link: the page that sets a new password, on the install's own origin. */
  readonly link: string;
}

/** The link of the page that sets a new password, on the install's own origin. */
export function resetLink(publicOrigin: string, token: string): string {
  return `${publicOrigin}${RESET_PAGE}${token}`;
}

/** The reset mail of "Glömt ditt lösenord?", in Swedish: it is asked for before sign-in, and its token gives no language. */
export function resetMail(mail: ResetMail): MailMessage {
  const { t } = SWEDISH;
  return {
    to: mail.to,
    subject: t("mail.reset.subject"),
    text: [
      t("mail.greeting", { name: oneLine(mail.name) }),
      "",
      t("mail.reset.body"),
      "",
      `${t("mail.reset.link")}:`,
      mail.link,
      "",
      t("mail.reset.terms", { minutes: RESET_LINK_MINUTES }),
      "",
      t("mail.reset.unexpected"),
    ].join("\n"),
  };
}
