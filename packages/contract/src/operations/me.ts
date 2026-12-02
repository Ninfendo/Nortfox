// SPDX-License-Identifier: AGPL-3.0-only

// The signed-in person and their NortFox ID, the one login identity they use
// for every company (issue 12, The login identity). getMe reads it, with the
// company the request works in. Only the person changes their own login
// data, and only in a browser session: a token is refused each change with
// 403 session-required, so a token with a password never replaces a factor
// and a TOTP secret never reaches an MCP client. Each change needs a
// verification given for it, the person's password sent with the change
// (plan 2.18); a change of the language alone needs none. A new personal
// e-mail address takes effect only with the code that is sent to it. An
// identity without a personnummer makes a recovery code, Återställning,
// with which the person changes the e-mail address or the mobile number
// while signed out (useRecoveryCode, in auth.ts). The BankID kind of
// verification comes with BankID (slice 2c, part 7).

import { z } from "zod";
import { invitedAddress } from "../address.ts";
import { personal, secret } from "../fields.ts";
import { NoBody, defineOperation } from "../operation.ts";
import { newPassword } from "../password.ts";
import { noNul, singleLine, wellFormed } from "../text.ts";
import { Company, Membership } from "./companies.ts";

/** Språk: the languages a person can choose, for every company. */
export const LANGUAGES = ["sv", "en"] as const;

/** How often a password sign-in asks for a TOTP code (open point 15: a new identity starts with the first). */
export const TWO_STEP_CHOICES = ["new_device_90_days", "every_login"] as const;

/** A personnummer as the database keeps it: twelve digits with a hyphen. */
const PERSONAL_IDENTITY_NUMBER = /^[0-9]{8}-[0-9]{4}$/;

/** The centuries of a personnummer in twelve digits: people born from 1800 to 2099. */
const CENTURIES: readonly string[] = ["18", "19", "20"];

/** The Luhn check (modulus 10) that the last of the digits satisfies. */
function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = digits.charCodeAt(index) - 48;
    if ((digits.length - index) % 2 === 0) {
      digit *= 2;
      sum += digit > 9 ? digit - 9 : digit;
    } else {
      sum += digit;
    }
  }
  return sum % 10 === 0;
}

/**
 * Whether a text of twelve digits with a hyphen can be a personnummer
 * (folkbokföringslagen 18 §): its first eight digits are a date from 1800
 * to 2099, a coordination number's day less 60 among them, and its last
 * digit is the check digit of the ten digits before it, without the
 * century. A text of another form is the form's to refuse.
 */
function canBePersonalIdentityNumber(text: string): boolean {
  if (!PERSONAL_IDENTITY_NUMBER.test(text)) {
    return true;
  }
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const coded = Number(text.slice(6, 8));
  const day = coded > 60 ? coded - 60 : coded;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return CENTURIES.includes(text.slice(0, 2)) && month >= 1 && month <= 12 && day >= 1 && day <= days && luhnValid(`${text.slice(2, 8)}${text.slice(9)}`);
}

/** A personnummer that the person adds: its form, and a date and a check digit that can be a personnummer's, since it is never changed. */
function newPersonalIdentityNumber(): z.ZodString {
  return z
    .string()
    .regex(PERSONAL_IDENTITY_NUMBER)
    .check(
      z.refine(canBePersonalIdentityNumber, {
        message:
          "does not have the format of a personnummer: its date, or a coordination number's day less 60, is no date from 1800 to 2099, or its last digit is not the check digit.",
        params: { code: "bad-format", data: { format: "personnummer" } },
      }),
    );
}

/** The six digits of a code that the person types: a TOTP code, or the code of a new personal e-mail address. */
export const SIX_DIGITS = /^[0-9]{6}$/;

/** A recovery code as NortFox shows it: 128 bits as 26 characters of base32 (RFC 4648), in groups of four with a hyphen between two. */
const RECOVERY_CODE_SHOWN = /^[A-Z2-7]{4}(-[A-Z2-7]{4}){5}-[A-Z2-7]{2}$/;

/** A mobile number, on one line. */
export function mobileNumber(): z.ZodString {
  return z.string().min(1).max(50).check(noNul(), wellFormed(), singleLine());
}

/** A new personal e-mail address, which waits for the code that is sent to it: updateMe's, and useRecoveryCode's. */
export function newPersonalAddress(): z.ZodEmail {
  return invitedAddress().meta({
    description:
      "A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, " +
      "and no character of it has a case fold other than its lower case, such as ß, ς or ſ.",
  });
}

/** How often a password sign-in asks for a TOTP code. */
const TwoStep = z.enum(TWO_STEP_CHOICES).meta({
  description: "How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.",
});

export const User = z
  .strictObject({
    id: z.uuid().meta({ description: "The person's id. The person stays the actor of every entry they made." }),
    name: personal(z.string().meta({ description: "The person's name." })),
    email: personal(z.string().meta({ description: "The person's personal e-mail address. A password sign-in takes it as the identifier, in any letter case." })),
    language: z.enum(LANGUAGES).meta({ description: "Språk: sv (Svenska) or en (English). It applies in every company." }),
  })
  .meta({ id: "User", description: "A person: their NortFox ID, the one login identity they use for every company." });

export type User = z.infer<typeof User>;

export const Me = z
  .strictObject({
    user: User,
    personalIdentityNumber: personal(
      z
        .string()
        .regex(PERSONAL_IDENTITY_NUMBER)
        .meta({ description: "The person's personnummer, in twelve digits with a hyphen. Absent until one is added, and always through a token." }),
    ).optional(),
    mobile: personal(z.string().meta({ description: "The person's mobile number. Absent when none is set, and always through a token." })).optional(),
    twoStep: TwoStep,
    // The company the request works in, and the person's membership there: absent when it works in none.
    company: Company.optional(),
    membership: Membership.optional(),
    permissions: z.array(z.string()).meta({
      description:
        "The permissions the request holds in that company, in alphabetical order: a member's own, the admin level's, a program administrator's while the member administers a program, and the rights of the member's program grants. " +
        "A session holds those it took when it chose the company, less a right whose grant has ended since. A token holds its person's there now, on every request. " +
        "Empty when the request works in no company.",
    }),
  })
  .meta({ id: "Me", description: "The signed-in person, with their own login data, and the company the request works in with the person's membership and permissions there." });

export type Me = z.infer<typeof Me>;

/** The signed-in person, and their current company when the credential names one. */
export const getMe = defineOperation({
  id: "getMe",
  method: "get",
  path: "/v1/me",
  tags: ["me"],
  summary: "Read yourself",
  description:
    "Gives the signed-in person: their name, e-mail address and language, their personnummer and mobile number when set, and their two-step choice. " +
    "When the request works in a company, it gives that company too, with the person's membership there, its roles, program grants and programs administered, and the permissions the request holds there. " +
    "Through a token it gives no personnummer and no mobile number, even when they are set, and the permissions are its person's in the token's company now.",
  output: Me,
  permission: "signed-in",
  scope: "profile",
  company: "current",
  tool:
    "Gives the person you act as: their name, e-mail address, language, personnummer and mobile number when set, and how often a sign-in asks for a TOTP code; " +
    "and the company you work in, with your membership and permissions there. Through a token it gives no personnummer and no mobile number.",
  writes: false,
});

export const TotpEnrolment = z
  .strictObject({
    otpauthUri: secret(
      z.string().meta({
        description: "The TOTP secret as an otpauth URI, for an authenticator app: show it as a QR code. The first right code of it confirms it.",
      }),
    ),
  })
  .meta({ id: "TotpEnrolment", description: "A new TOTP secret, which the person adds to an authenticator app." });

export type TotpEnrolment = z.infer<typeof TotpEnrolment>;

/**
 * The verification of a change of login data (plan 2.18): the person's
 * password, sent with the change. It works for that one change. Part 7 adds
 * the BankID kind.
 */
export const Verification = z
  .strictObject({
    password: z.string().min(1).meta({ description: "The person's current password." }),
  })
  .meta({
    id: "Verification",
    description:
      "The verification of a change of login data: the person's current password, sent with the change, which it works for alone. " +
      "A wrong one gets 422 verification-failed, and counts against the person: after 5 wrong ones in an hour each next one waits, and 100 stop them until the hour has passed. " +
      "It counts in the identity's cap of 100 failed sign-ins in an hour too, and while that cap holds a verification gets 429.",
  });

export type Verification = z.infer<typeof Verification>;

export const EmailChange = z
  .strictObject({
    email: personal(z.string().meta({ description: "The new personal e-mail address, which the code was sent to." })),
    expiresAt: z.iso.datetime().meta({ description: "When the code stops working: 20 minutes after it was sent." }),
  })
  .meta({
    id: "EmailChange",
    description: "A new personal e-mail address that waits for its code: it takes the place of the person's address only once confirmPersonalEmail takes the code.",
  });

export type EmailChange = z.infer<typeof EmailChange>;

export const Profile = z
  .strictObject({
    user: User,
    personalIdentityNumber: personal(
      z.string().regex(PERSONAL_IDENTITY_NUMBER).meta({ description: "The person's personnummer, in twelve digits with a hyphen. Absent until one is added." }),
    ).optional(),
    mobile: personal(z.string().meta({ description: "The person's mobile number. Absent when none is set." })).optional(),
    twoStep: TwoStep,
    emailChange: EmailChange.optional(),
  })
  .meta({
    id: "Profile",
    description: "The signed-in person's NortFox ID: their own login data, and a new personal e-mail address that waits for its code, while one does.",
  });

export type Profile = z.infer<typeof Profile>;

/** What a tool of an operation that needs a browser session says of a call that comes with a token: every MCP call does. */
const BROWSER_SESSION = "It needs a browser session, so this tool refuses a call that comes with a token.";

/** What /v1 says of a token's call of an operation that changes login data. */
const SESSION_ONLY = "It changes login data, so it needs a browser session: a token is refused it with 403 session-required.";

/** Ändra uppgifter: the person's own name, personal e-mail address, mobile number and language. */
export const updateMe = defineOperation({
  id: "updateMe",
  method: "patch",
  path: "/v1/me",
  tags: ["me"],
  summary: "Change your NortFox ID",
  description:
    "Changes the signed-in person's own name, personal e-mail address, mobile number and language (Språk). A field left out stays as it is, and null takes the mobile number away. " +
    "Every field but the language needs a verification, the person's password, in verification: without one the change gets 422 verification-required, and nothing changes. " +
    "The language alone needs none, and holds at once. " +
    "A new personal e-mail address takes effect only with the code that is sent to it, which confirmPersonalEmail takes within 20 minutes; until then the answer gives it in emailChange. " +
    "Whether another identity has the address is told only then. With no mail set up for the install, a call with email gets 422 mail-not-configured, also with the person's own address, and nothing changes. " +
    SESSION_ONLY,
  body: z.strictObject({
    name: z.string().min(1).max(200).check(noNul(), wellFormed(), singleLine()).optional().meta({ description: "The person's name, on one line." }),
    email: newPersonalAddress().optional(),
    mobile: mobileNumber().nullable().optional().meta({ description: "The person's mobile number, or null for none." }),
    language: z.enum(LANGUAGES).optional().meta({ description: "Språk: sv (Svenska) or en (English). It applies in every company, and needs no verification." }),
    verification: Verification.optional(),
  }),
  output: Profile,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Changes your own name, personal e-mail address, mobile number and language. ${BROWSER_SESSION}`,
  writes: true,
});

/** Confirms a new personal e-mail address with the code that was sent to it (issue 12, The login identity 8). */
export const confirmPersonalEmail = defineOperation({
  id: "confirmPersonalEmail",
  method: "post",
  path: "/v1/me/email/confirm",
  tags: ["me"],
  summary: "Confirm your new e-mail address",
  description:
    "Makes the new personal e-mail address that updateMe sent a code to the signed-in person's, with that code: six digits, which work for 20 minutes and once. " +
    "A wrong code, a used one and one past its 20 minutes get 422 verification-failed; a change takes five codes, and each wrong one counts against the person as a wrong verification does. " +
    "Only after the right code does it check that no other identity has the address, in any letter case: one that another has gets 422 email-taken. " +
    SESSION_ONLY,
  body: z.strictObject({
    code: z.string().regex(SIX_DIGITS).meta({ description: "The six digits that were sent to the new address." }),
  }),
  output: Profile,
  permission: "signed-in",
  session: "only",
  verifies: "code",
  tool: `Confirms your new personal e-mail address with the code that was sent to it. ${BROWSER_SESSION}`,
  writes: true,
});

/** Adds the person's personnummer, once, confirmed with the password (issue 12, The login identity 5). */
export const addPersonalIdentityNumber = defineOperation({
  id: "addPersonalIdentityNumber",
  method: "post",
  path: "/v1/me/personal-identity-number",
  tags: ["me"],
  summary: "Add your personnummer",
  description:
    "Adds the signed-in person's personnummer, which a BankID sign-in needs, confirmed with the person's password. A personnummer is added once and never changed: " +
    "an identity that has one gets 422 personal-identity-number-set, and a personnummer that another identity has gets 422 personal-identity-number-taken. " +
    "A wrong password gets 422 verification-failed. " +
    SESSION_ONLY,
  body: z.strictObject({
    personalIdentityNumber: newPersonalIdentityNumber().meta({
      description:
        "The personnummer, in twelve digits with a hyphen: a date from 1800 to 2099, or a coordination number's day plus 60, and a valid check digit. A number that cannot be one gets 400 bad-format.",
    }),
    password: z.string().min(1).meta({ description: "The person's current password, which confirms the change." }),
  }),
  output: Profile,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Adds your personnummer, once, confirmed with your password. ${BROWSER_SESSION}`,
  writes: true,
});

/** Changes the person's password, with the old one as its verification. */
export const changePassword = defineOperation({
  id: "changePassword",
  method: "post",
  path: "/v1/me/password",
  tags: ["me"],
  summary: "Change your password",
  description:
    "Changes the signed-in person's password. The old password is the verification: a wrong one gets 422 verification-failed. The new one has 12 to 1024 characters. " +
    "The change ends every other session of the person, and keeps the one that made it. " +
    SESSION_ONLY,
  body: z.strictObject({
    oldPassword: z.string().min(1).meta({ description: "The person's current password." }),
    newPassword: z.string().check(newPassword()).meta({ description: "The new password: 12 to 1024 characters." }),
  }),
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Changes your password. ${BROWSER_SESSION}`,
  writes: true,
});

/** Makes a new TOTP secret, which waits for confirmTotp (issue 12, The login identity 4 and 9). */
export const enrolTotp = defineOperation({
  id: "enrolTotp",
  method: "post",
  path: "/v1/me/totp",
  tags: ["me"],
  summary: "Make a new TOTP secret",
  description:
    "Makes a new TOTP secret for the signed-in person, and gives it as an otpauth URI, once: no answer gives it again, and a repeat of the request gets 409 answer-shown-once. " +
    "It needs a verification. The new secret waits for confirmTotp, and the old one stays the person's until then. A new enrolment takes the place of one that waits. " +
    SESSION_ONLY,
  body: z.strictObject({ verification: Verification }),
  output: TotpEnrolment,
  status: 201,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Makes a new TOTP secret for you. ${BROWSER_SESSION}`,
  writes: true,
});

/** Confirms the new TOTP secret with a code of it, which then replaces the old one. */
export const confirmTotp = defineOperation({
  id: "confirmTotp",
  method: "post",
  path: "/v1/me/totp/confirm",
  tags: ["me"],
  summary: "Confirm your new TOTP secret",
  description:
    "Makes the TOTP secret that enrolTotp made the signed-in person's, with a code of it: from then on the old secret's codes are refused. A code works once. " +
    "A wrong code, or one when no secret waits, gets 422 verification-failed, and counts against the person as a wrong verification does. " +
    "The change ends every other session of the person, and keeps the one that made it. " +
    SESSION_ONLY,
  body: z.strictObject({
    code: z.string().regex(SIX_DIGITS).meta({ description: "The six digits of the authenticator app, of the new secret." }),
  }),
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "code",
  tool: `Confirms your new TOTP secret with a code of it. ${BROWSER_SESSION}`,
  writes: true,
});

/** Changes how often a password sign-in asks for a TOTP code (open point 15). */
export const updateTwoStep = defineOperation({
  id: "updateTwoStep",
  method: "put",
  path: "/v1/me/two-step",
  tags: ["me"],
  summary: "Change your two-step choice",
  description:
    "Changes how often a password sign-in of the signed-in person asks for a TOTP code: new_device_90_days, on each new device and every 90 days on a known one, or every_login. " +
    "It needs a verification. The change ends every other session of the person, and keeps the one that made it. " +
    SESSION_ONLY,
  body: z.strictObject({ twoStep: TwoStep, verification: Verification }),
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Changes how often a password sign-in asks you for a TOTP code. ${BROWSER_SESSION}`,
  writes: true,
});

export const RecoveryCode = z
  .strictObject({
    code: secret(
      z.string().regex(RECOVERY_CODE_SHOWN).meta({
        description: "The recovery code: 128 random bits, as 26 characters of base32 in groups of four. No answer gives it again, so keep it where you can find it.",
      }),
    ),
  })
  .meta({
    id: "RecoveryCode",
    description: "A new recovery code, Återställning: with it the person changes the e-mail address or the mobile number while signed out.",
  });

export type RecoveryCode = z.infer<typeof RecoveryCode>;

/**
 * The kinds of event in Kontoaktivitet, the person's own events across
 * companies (issue 12, The login identity 11; plan 2.10). The list is
 * NortFox's own: no help page names the events. Part 7 adds the OIDC links.
 */
export const ACCOUNT_EVENT_KINDS = [
  "sign-in",
  "sign-in-locked",
  "verification-locked",
  "recovery-locked",
  "logout",
  "password-changed",
  "email-changed",
  "mobile-changed",
  "personal-identity-number-added",
  "totp-changed",
  "two-step-changed",
  "recovery-code-made",
  "recovery-code-used",
  "password-reset",
  "api-token-created",
  "api-token-revoked",
  "consent-given",
  "consent-revoked",
  "mcp-token-revoked",
  "refresh-token-reused",
  "company-created",
  "company-left",
] as const;

export type AccountEventKind = (typeof ACCOUNT_EVENT_KINDS)[number];

/** The facts of an event of Kontoaktivitet, each where its kind has it (docs/api.md, Kontoaktivitet). */
export const AccountEventDetails = z
  .strictObject({
    method: z.string().optional().meta({ description: "A sign-in's method, such as password-email or password-personnummer." }),
    secondStep: z.string().optional().meta({ description: "A sign-in's second step, when it got that far: totp or known-device." }),
    application: z
      .enum(["web", "mcp-client"])
      .optional()
      .meta({ description: "The application: web for the web app, or mcp-client for an MCP client, whose clientId and clientName stand beside it." }),
    clientId: z.string().optional().meta({ description: "An MCP client's public id." }),
    clientName: z.string().optional().meta({ description: "The name an MCP client gave itself when it registered." }),
    ipAddress: z.string().optional().meta({ description: "The address the request came from, when the server knows it." }),
    outcome: z.enum(["succeeded", "failed"]).optional().meta({ description: "Whether a sign-in succeeded or failed." }),
    step: z.enum(["password", "totp"]).optional().meta({ description: "The sign-in step that a lock stopped." }),
    until: z.iso.datetime().optional().meta({ description: "When a lock ends." }),
    twoStep: TwoStep.optional(),
    companyId: z.uuid().optional().meta({ description: "The company: one made or left, or the one a token or a consent works in." }),
    name: z.string().optional().meta({ description: "The name of the company made or left, or of the API token." }),
    tokenId: z.uuid().optional().meta({ description: "The API token's id." }),
    consentId: z.uuid().optional().meta({ description: "The consent's id." }),
    scopes: z.array(z.string()).optional().meta({ description: "The scopes of the API token or the consent." }),
    token: z.enum(["access", "refresh"]).optional().meta({ description: "The kind of MCP token that its client revoked." }),
  })
  .meta({ id: "AccountEventDetails", description: "The facts of an event of Kontoaktivitet: each kind has those that tell of it." });

export type AccountEventDetails = z.infer<typeof AccountEventDetails>;

export const AccountEvent = z
  .strictObject({
    kind: z.enum(ACCOUNT_EVENT_KINDS).meta({ description: "What happened, as a stable code: docs/api.md, Kontoaktivitet, names each kind and its details." }),
    at: z.iso.datetime().meta({ description: "When it happened, by the database's clock." }),
    details: AccountEventDetails,
  })
  .meta({ id: "AccountEvent", description: "One event of the person's Kontoaktivitet." });

export type AccountEvent = z.infer<typeof AccountEvent>;

/** How many events Kontoaktivitet shows: the latest. */
export const ACCOUNT_ACTIVITY_LENGTH = 100;

export const AccountActivity = z
  .strictObject({
    events: z.array(AccountEvent).max(ACCOUNT_ACTIVITY_LENGTH).meta({ description: "The person's 100 latest events, the newest first." }),
  })
  .meta({ id: "AccountActivity", description: "Kontoaktivitet: the signed-in person's own events across companies, the 100 latest." });

export type AccountActivity = z.infer<typeof AccountActivity>;

/** Kontoaktivitet: the person's 100 latest events (issue 12, The login identity 11). */
export const listMyActivity = defineOperation({
  id: "listMyActivity",
  method: "get",
  path: "/v1/me/activity",
  tags: ["me"],
  summary: "Read your Kontoaktivitet",
  description:
    "Gives the signed-in person's Kontoaktivitet: their own events across companies, the 100 latest, the newest first, such as each sign-in and failed sign-in, " +
    "each change of their login data, each API token made or revoked, each consent given or revoked, and each company made or left. " +
    "It gives only the person's own events. It tells of the person's other companies, so it needs a browser session: a token is refused it with 403 session-required.",
  output: AccountActivity,
  permission: "signed-in",
  session: "only",
  tool: `Gives your Kontoaktivitet, your 100 latest events. ${BROWSER_SESSION}`,
  writes: false,
});

/** Data och integritet: the person deletes their NortFox ID (issue 12, The login identity 13; plan 2.22). */
export const deleteMe = defineOperation({
  id: "deleteMe",
  method: "delete",
  path: "/v1/me",
  tags: ["me"],
  summary: "Delete your NortFox ID",
  description:
    "Deletes the signed-in person's NortFox ID, after a confirmation, confirmation true, and with a verification: without the confirmation the call gets 400, and nothing changes. " +
    "While the person is the last active system administrator of a company, it gets 422 last-system-administrator, and nothing changes. " +
    "Otherwise the person leaves each company where they are an active or an inactive member, which revokes their API tokens and consents there, " +
    "and then the identity is deleted: every session ends, every token is refused, and the login and profile data that no entry needs are erased. " +
    "The person's id and name stay, so the person stays the actor on every entry they made. " +
    SESSION_ONLY,
  body: z.strictObject({
    confirmation: z.literal(true).meta({ description: "true: the person confirms that the NortFox ID is to be deleted. Without it the call gets 400, and nothing changes." }),
    verification: Verification,
  }),
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Deletes your NortFox ID. ${BROWSER_SESSION}`,
  writes: true,
});

/** Återställning: a recovery code for an identity without a personnummer (issue 12, The login identity 12). */
export const createRecoveryCode = defineOperation({
  id: "createRecoveryCode",
  method: "post",
  path: "/v1/me/recovery-code",
  tags: ["me"],
  summary: "Make a recovery code",
  description:
    "Återställning: makes a recovery code for the signed-in person, and gives it once: no answer gives it again, and a repeat of the request gets 409 answer-shown-once. " +
    "With it the person changes the e-mail address or the mobile number while signed out, with useRecoveryCode. It needs a verification. " +
    "Only an identity without a personnummer makes one: an identity that has one gets 422 personal-identity-number-set. A new code takes the place of the old one, which works no more. " +
    SESSION_ONLY,
  body: z.strictObject({ verification: Verification }),
  output: RecoveryCode,
  status: 201,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Makes a recovery code for you. ${BROWSER_SESSION}`,
  writes: true,
});
