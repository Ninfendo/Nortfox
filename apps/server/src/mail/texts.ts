// SPDX-License-Identifier: AGPL-3.0-only

// The texts of the mails the server sends, in Swedish, until slice 2d
// brings packages/i18n. They use the issue's words: the invitation names the
// company and its sender, says that its link works for 14 days and once, and
// its link is "Acceptera inbjudan". The page it opens (slice 2d) offers
// "Skapa ett nytt NortFox ID" and "Koppla ihop med befintligt NortFox ID".
// The code mail of a new personal e-mail address names the person, gives
// the code on a line of its own, and says that it works for 20 minutes
// (issue 12, The login identity 8); it goes to the new address alone.
// The reset mail of "Glömt ditt lösenord?" names the person, gives the
// link after "Återställ lösenord", the heading of the page it opens, and
// says that the link works for 20 minutes and once (open point 16); it goes
// to the identity's own address.
// A mail is plain text, so each link stands on a line of its own after its
// words. Each name it holds stands on one line too: the API takes no name
// with a line break or another control character, and the text puts a space
// for any that comes, so no name adds a line to the mail or turns its text
// around. A name written as an RFC 2047 encoded-word, which a mail program
// decodes in a subject, holds none of them either: the mailer encodes such a
// subject whole, so it is shown as it is written (smtp.ts).

import { NOT_IN_A_NAME } from "@nortfox/contract";
import type { MailMessage } from "./mailer.ts";

/** The path of the web app's page of an invitation, which slice 2d serves: the link's token after it. */
export const INVITATION_PAGE = "/invitations/";

/** The link text of an invitation. */
export const ACCEPT_INVITATION = "Acceptera inbjudan";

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

/** The mail of an invitation. */
export function invitationMail(mail: InvitationMail): MailMessage {
  const name = oneLine(mail.name);
  const companyName = oneLine(mail.companyName);
  const inviterName = oneLine(mail.inviterName);
  return {
    to: mail.to,
    subject: `Inbjudan till ${companyName} i NortFox`,
    text: [
      `Hej ${name}!`,
      "",
      `${inviterName} har bjudit in dig som användare i ${companyName} i NortFox.`,
      "",
      `${ACCEPT_INVITATION}:`,
      mail.link,
      "",
      "Inbjudan gäller i 14 dagar, och länken fungerar en gång. På sidan som öppnas väljer du Skapa ett nytt NortFox ID eller Koppla ihop med befintligt NortFox ID.",
      "",
      "Väntade du dig inte den här inbjudan kan du bortse från den.",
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

/** The code mail of a new personal e-mail address. */
export function emailCodeMail(mail: EmailCodeMail): MailMessage {
  return {
    to: mail.to,
    subject: "Din verifieringskod för NortFox",
    text: [
      `Hej ${oneLine(mail.name)}!`,
      "",
      "Använd den här koden för att bekräfta din nya e-postadress för ditt NortFox ID:",
      "",
      mail.code,
      "",
      `Koden gäller i ${String(EMAIL_CODE_MINUTES)} minuter.`,
      "",
      "Har du inte bett om att byta e-postadress kan du bortse från det här meddelandet. Ingenting ändras utan koden.",
    ].join("\n"),
  };
}

/** The path of the web app's page that sets a new password with a reset link, which slice 2d serves: the link's token after it. */
export const RESET_PAGE = "/password-reset/";

/** The link text of a reset mail: the heading of the page it opens. */
export const RESET_PASSWORD = "Återställ lösenord";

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

/** The reset mail of "Glömt ditt lösenord?". */
export function resetMail(mail: ResetMail): MailMessage {
  return {
    to: mail.to,
    subject: "Återställ ditt lösenord för NortFox",
    text: [
      `Hej ${oneLine(mail.name)}!`,
      "",
      "Någon har valt Glömt ditt lösenord? för ditt NortFox ID. Med länken väljer du ett nytt lösenord.",
      "",
      `${RESET_PASSWORD}:`,
      mail.link,
      "",
      `Länken gäller i ${String(RESET_LINK_MINUTES)} minuter och fungerar en gång. Det nya lösenordet loggar ut dig i alla webbläsare.`,
      "",
      "Har du inte bett om ett nytt lösenord kan du bortse från det här meddelandet. Ingenting ändras utan länken.",
    ].join("\n"),
  };
}
