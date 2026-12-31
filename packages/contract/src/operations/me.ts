// SPDX-License-Identifier: AGPL-3.0-only

// The signed-in person and their NortFox ID, the one login identity they use
// for every company (issue 12, The login identity). getMe reads it, with the
// company the request works in. Only the person changes their own login
// data, and only in a browser session: a token is refused each change with
// 403 session-required, so a token with a password never replaces a factor
// and a TOTP secret never reaches an MCP client. Each change needs a
// verification given for it (plan 2.18): the person's password sent with the
// change, or, for a change that BankID may approve and in a session from a
// BankID login, a BankID order that startBankIdVerification started for
// exactly that change; a change of the language alone needs none. A new
// personal e-mail address takes effect only with the code that is sent to
// it. An identity without a personnummer makes a recovery code,
// Återställning, with which the person changes the e-mail address or the
// mobile number while signed out (useRecoveryCode, in auth.ts).

import { z } from "zod";
import { invitedAddress } from "../address.ts";
import { DEVICE_BROWSERS, DEVICE_PLATFORMS } from "../device-codes.ts";
import { personal, secret } from "../fields.ts";
import { NoBody, defineOperation } from "../operation.ts";
import { newPassword } from "../password.ts";
import { noNul, personNamePart, singleLine, wellFormed } from "../text.ts";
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
        params: { text: "personnummer", data: { format: "personnummer" } },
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
    // The whole name is always there. The first and the last name are both there or both absent: a name that was saved before NortFox had the two is never split.
    name: personal(z.string().meta({ description: "The person's whole name: the first name, a space and the last name, when the two are known." })),
    firstName: personal(z.string().meta({ description: "The person's first name. Absent, with lastName, when NortFox knows only the whole name." })).optional(),
    lastName: personal(z.string().meta({ description: "The person's last name. Absent, with firstName, when NortFox knows only the whole name." })).optional(),
    email: personal(z.string().meta({ description: "The person's personal e-mail address. A password sign-in takes it as the identifier, in any letter case." })),
    number: z
      .int()
      .min(1)
      .max(2147483647)
      .meta({
        description:
          "The person's user number: an integer of the install, unique among people and service accounts and never given out again. The compatible API gives it as the user's Id.",
      }),
    language: z.enum(LANGUAGES).meta({ description: "Språk: sv (Svenska) or en (English). It applies in every company." }),
  })
  .meta({ id: "User", description: "A person: their NortFox ID, the one login identity they use for every company. Me says what it holds for a service account." });

export type User = z.infer<typeof User>;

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

/** The kinds of OIDC provider: the presets google, microsoft and apple, and oidc for a provider of the install's own (plan 2.17). */
export const OIDC_KINDS = ["google", "microsoft", "apple", "oidc"] as const;

export type OidcKind = (typeof OIDC_KINDS)[number];

/** An OIDC provider's id, as the install's providers file names it: google, microsoft and apple are the presets. */
export const OIDC_PROVIDER_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** An OIDC provider's id in a path. */
export function oidcProvider(): z.ZodString {
  return z.string().max(64).regex(OIDC_PROVIDER_ID).meta({
    description: "The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.",
  });
}

export const OidcLink = z
  .strictObject({
    provider: z.string().meta({ description: "The provider's id, as the install's providers file names it." }),
    name: z.string().meta({ description: "The provider's name, such as Google. A provider that the install's providers file no longer names has its id as its name." }),
    kind: z.enum(OIDC_KINDS).meta({
      description: "The kind of provider: google, microsoft or apple for a preset, and oidc for a provider of the install's own, or one that the providers file no longer names.",
    }),
    accountLabel: personal(
      z.string().meta({
        description:
          "The linked account as the person knows it, when the link was made: the e-mail address, or else the preferred_username, of the ID token, or else of the provider's UserInfo; or else the subject. It never finds an account.",
      }),
    ),
    linkedAt: z.iso.datetime().meta({ description: "When the account was linked." }),
  })
  .meta({ id: "OidcLink", description: "An account of an OIDC provider that is linked to the person's NortFox ID: the person signs in with it." });

export type OidcLink = z.infer<typeof OidcLink>;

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
    // Absent for a service account alone, which signs in nowhere.
    twoStep: TwoStep.optional(),
    // A new personal e-mail address that waits for its code, while one does: absent when none waits, and always through a token.
    emailChange: EmailChange.optional(),
    oidcLinks: z.array(OidcLink).optional().meta({
      description: "The accounts of OIDC providers linked to the person's NortFox ID, by provider: an empty list when none is. Absent through a token.",
    }),
    // The company the request works in, and the person's membership there: absent when it works in none. A service account has the company, and no membership.
    company: Company.optional(),
    membership: Membership.optional(),
    permissions: z.array(z.string()).meta({
      description:
        "The permissions the request holds in that company, in alphabetical order: a member's own, the admin level's, a program administrator's while the member administers a program, and the rights of the member's program grants. " +
        "A session holds those it took when it chose the company, less a right whose grant has ended since. A token holds its person's there now, on every request. " +
        "A service account's token holds those that the operations under its scopes need. " +
        "Empty when the request works in no company.",
    }),
  })
  .meta({
    id: "Me",
    description:
      "The signed-in person, with their own login data, and the company the request works in with the person's membership and permissions there. " +
      "For a service account of a compatible client, which only the compatible API lets in, it gives the account: as the user, its id, its own number, its client's name, an empty e-mail address and the language sv; " +
      "its company and its permissions; and no twoStep and no membership.",
  });

export type Me = z.infer<typeof Me>;

/** The signed-in person, and their current company when the credential names one; or the service account of a compatible client's token, on the compatible API alone. */
export const getMe = defineOperation({
  id: "getMe",
  method: "get",
  path: "/v1/me",
  tags: ["me"],
  summary: "Read yourself",
  description:
    "Gives the signed-in person: their name, e-mail address and language, their personnummer and mobile number when set, and their two-step choice. " +
    "In a browser session it gives the new personal e-mail address that waits for its code too, while one does, and the accounts of OIDC providers linked to the NortFox ID. " +
    "When the request works in a company, it gives that company too, with the person's membership there, its roles, program grants and programs administered, and the permissions the request holds there. " +
    "Through a token it gives no personnummer and no mobile number, even when they are set, and the permissions are its person's in the token's company now. " +
    "Nor does it give a token the e-mail change or the linked accounts. " +
    "A service account's token works on the compatible API alone, and gets the account as its user, with its company and its permissions.",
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

/** What a wrong password of a verification costs: the same in both kinds of verification. */
const PASSWORD_COUNTS =
  "A wrong one gets 422 verification-failed, and counts against the person: after 5 wrong ones in an hour each next one waits, and 100 stop them until the hour has passed. " +
  "It counts in the identity's cap of 100 failed sign-ins in an hour too, and while that cap holds a verification gets 429.";

/** The person's current password, as a verification gives it. */
function currentPassword(): z.ZodObject<{ password: z.ZodString }, z.core.$strict> {
  return z.strictObject({
    password: z.string().min(1).meta({ description: "The person's current password." }),
  });
}

/**
 * The verification of a change of login data that only the password
 * approves (plan 2.18; the owner's choice F of 2026-12-01): one that gives
 * out another way to sign in, such as a new TOTP secret. It works for that
 * one change.
 */
export const Verification = currentPassword().meta({
  id: "Verification",
  description: `The verification of a change of login data that only the password approves: the person's current password, sent with the change, which it works for alone. ${PASSWORD_COUNTS}`,
});

export type Verification = z.infer<typeof Verification>;

/** NortFox's id of a BankID order: nfb_ and 43 characters of base64url. */
const BANKID_ORDER_ID = /^nfb_[A-Za-z0-9_-]{43}$/;

/**
 * The verification of a change that BankID may approve too (plan 2.18; the
 * owner's choices D and F of 2026-12-01): the password, or, in a session from
 * a BankID login, a BankID order of the person's that startBankIdVerification
 * started for exactly this change and collectBankIdVerification collected as
 * complete. A refused order counts as a wrong code does, never in the cap of
 * the sign-in.
 */
export const ChangeVerification = z
  .union([
    currentPassword(),
    z.strictObject({
      bankIdOrderId: z.string().regex(BANKID_ORDER_ID).meta({
        description:
          "The id of a BankID order of the person's that startBankIdVerification started for exactly this change, and collectBankIdVerification collected as complete, in a session from a BankID login. It works once, for 10 minutes.",
      }),
    }),
  ])
  .meta({
    id: "ChangeVerification",
    description:
      "The verification of a change of login data that BankID may approve too: the person's current password, or, in a session from a BankID login, a BankID order started for exactly this change. " +
      `It works for that change alone. ${PASSWORD_COUNTS} ` +
      "An order that is pending, failed, for another change, used, past its end or another person's gets 422 verification-failed, and counts as a wrong code does, never in the cap of the sign-in. " +
      "In a session from another sign-in, an order gets 422 bankid-login-required.",
  });

export type ChangeVerification = z.infer<typeof ChangeVerification>;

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

/** The fields that updateMe changes. */
const UpdateMeFields = z.strictObject({
  firstName: personNamePart().optional().meta({ description: "The person's first name, on one line, with no space first or last. It comes with lastName, or not at all." }),
  lastName: personNamePart().optional().meta({ description: "The person's last name, on one line, with no space first or last. It comes with firstName, or not at all." }),
  email: newPersonalAddress().optional(),
  mobile: mobileNumber().nullable().optional().meta({ description: "The person's mobile number, or null for none." }),
  language: z.enum(LANGUAGES).optional().meta({ description: "Språk: sv (Svenska) or en (English). It applies in every company, and needs no verification." }),
});

/**
 * The check of a change of the name: the first and the last name come
 * together, else a field problem at the one that is missing. A person whose
 * name was saved whole has no other half to keep, so one alone could not
 * always work. zod takes no field out of an object that has a check of its
 * own, so the check is added to each body made of the fields.
 */
function bothNames(check: z.core.ParsePayload<{ readonly firstName?: string | undefined; readonly lastName?: string | undefined }>): void {
  const { firstName, lastName } = check.value;
  if ((firstName === undefined) !== (lastName === undefined)) {
    check.issues.push({ code: "custom", input: check.value, path: [firstName === undefined ? "firstName" : "lastName"], params: { text: "name-both", data: {} } });
  }
}

/** updateMe's body: the fields it changes, and the verification. */
const UpdateMeBody = UpdateMeFields.extend({ verification: ChangeVerification.optional() }).check(bothNames);

/** Ändra uppgifter: the person's own name, personal e-mail address, mobile number and language. */
export const updateMe = defineOperation({
  id: "updateMe",
  method: "patch",
  path: "/v1/me",
  tags: ["me"],
  summary: "Change your NortFox ID",
  description:
    "Changes the signed-in person's own name, personal e-mail address, mobile number and language (Språk). A field left out stays as it is, and null takes the mobile number away. " +
    "The name is given as firstName and lastName together: one of them alone gets 400 missing-field at the other. " +
    "Every field but the language needs a verification, in verification: without one the change gets 422 verification-required, and nothing changes. " +
    "The password approves every change, and a BankID order the name and the mobile number; a new personal e-mail address needs the password, and an order for it gets 422 password-verification-required. " +
    "The language alone needs none, and holds at once. " +
    "A new personal e-mail address takes effect only with the code that is sent to it, which confirmPersonalEmail takes within 20 minutes; until then the answer gives it in emailChange. " +
    "Whether another identity has the address is told only then. With no mail set up for the install, a call with email gets 422 mail-not-configured, also with the person's own address, and nothing changes. " +
    SESSION_ONLY,
  body: UpdateMeBody,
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

/** enrolTotp's body: the verification alone. */
const EnrolTotpBody = z.strictObject({ verification: Verification });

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
  body: EnrolTotpBody,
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

/** updateTwoStep's body: the new choice, and the verification. */
const UpdateTwoStepBody = z.strictObject({ twoStep: TwoStep, verification: Verification });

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
  body: UpdateTwoStepBody,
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
 * NortFox's own: the established system's page names only a few events, a
 * change of Språk among them (issue #148).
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
  "language-changed",
  "personal-identity-number-added",
  "totp-changed",
  "two-step-changed",
  "recovery-code-made",
  "recovery-code-used",
  "password-reset",
  "oidc-linked",
  "oidc-unlinked",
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
    method: z.string().optional().meta({ description: "A sign-in's method: password-email, password-personnummer, bankid or oidc." }),
    secondStep: z.string().optional().meta({ description: "A sign-in's second step, when it got that far: totp or known-device." }),
    application: z
      .enum(["web", "mcp-client", "compatible-client"])
      .optional()
      .meta({
        description:
          "The application: web for the web app, mcp-client for an MCP client, or compatible-client for a client of the compatible API. A client's clientId and clientName stand beside it.",
      }),
    clientId: z.string().optional().meta({ description: "The client's public id, of an MCP client or of a compatible client." }),
    clientName: z.string().optional().meta({ description: "The client's name: an MCP client's as it registered itself, and a compatible client's as its company registered it." }),
    ipAddress: z.string().optional().meta({ description: "The address the request came from, when the server knows it." }),
    outcome: z.enum(["succeeded", "failed"]).optional().meta({ description: "Whether a sign-in succeeded or failed." }),
    device: z
      .enum(["new"])
      .optional()
      .meta({ description: "new on a sign-in that was on a new device: a browser that NortFox did not know for the person. Left out on every other." }),
    browser: z
      .enum(DEVICE_BROWSERS)
      .optional()
      .meta({ description: "The new device's browser, as the browser told of itself. A browser can lie, so nothing is decided from it." }),
    platform: z
      .enum(DEVICE_PLATFORMS)
      .optional()
      .meta({ description: "The new device's kind, as the browser told of itself. mac with the browser safari or unknown can also be an iPad." }),
    step: z.enum(["password", "totp"]).optional().meta({ description: "The sign-in step that a lock stopped." }),
    until: z.iso.datetime().optional().meta({ description: "When a lock ends." }),
    twoStep: TwoStep.optional(),
    language: z.enum(LANGUAGES).optional().meta({ description: "The new value of Språk: sv (Svenska) or en (English)." }),
    companyId: z.uuid().optional().meta({ description: "The company: one made or left, or the one a token or a consent works in." }),
    name: z.string().optional().meta({ description: "The name of the company made or left, or of the API token." }),
    tokenId: z.uuid().optional().meta({ description: "The API token's id." }),
    consentId: z.uuid().optional().meta({ description: "The consent's id." }),
    scopes: z.array(z.string()).optional().meta({ description: "The scopes of the API token or the consent." }),
    token: z.enum(["access", "refresh"]).optional().meta({ description: "The kind of MCP token that its client revoked." }),
    provider: z.string().optional().meta({ description: "The OIDC provider of an account linked or unlinked, or of a sign-in with it, by its id." }),
    accountLabel: personal(
      z.string().meta({ description: "The label of the OIDC account linked or unlinked, or signed in with: its e-mail address or its username, as the link keeps it." }),
    ).optional(),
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

/** How many events each list of Kontoaktivitet gives: its latest. */
export const ACCOUNT_ACTIVITY_LENGTH = 100;

/**
 * The two lists of Kontoaktivitet (issue 247, points 24 to 29). short has the
 * events that the page lists, as few as the established system's page has,
 * so a sign-in on a new device is easy to find. full has every kind, since
 * a person can read all that NortFox keeps about them.
 */
export const ACTIVITY_LISTS = ["short", "full"] as const;

export type ActivityList = (typeof ACTIVITY_LISTS)[number];

export const AccountActivity = z
  .strictObject({
    events: z.array(AccountEvent).max(ACCOUNT_ACTIVITY_LENGTH).meta({ description: "The 100 latest events of the list, the newest first." }),
  })
  .meta({ id: "AccountActivity", description: "Kontoaktivitet: the signed-in person's own events across companies, the 100 latest of the list that the call asks for." });

export type AccountActivity = z.infer<typeof AccountActivity>;

/** Kontoaktivitet: the person's 100 latest events of every kind, or of those that the page lists (issue 12, The login identity 11; issue 247). */
export const listMyActivity = defineOperation({
  id: "listMyActivity",
  method: "get",
  path: "/v1/me/activity",
  tags: ["me"],
  summary: "Read your Kontoaktivitet",
  description:
    "Gives the signed-in person's Kontoaktivitet: their own events across companies, the 100 latest, the newest first, such as each sign-in and failed sign-in, " +
    "each change of their login data and of their language, each OIDC account linked or unlinked, each API token made or revoked, each consent given or revoked, and each company made or left. " +
    "With list short it gives the 100 latest of the events that the page Kontoaktivitet lists: every one but a logout, and a sign-in that neither failed nor says that its device was new. " +
    "It gives only the person's own events. It tells of the person's other companies, so it needs a browser session: a token is refused it with 403 session-required.",
  query: z.strictObject({
    list: z
      .enum(ACTIVITY_LISTS)
      .optional()
      .meta({
        description:
          "Which events to give: full, the 100 latest of every kind, which is also given without it, or short, the 100 latest of those that the page Kontoaktivitet lists. " +
          "short leaves out each logout, and each sign-in that neither failed nor says that its device was new.",
      }),
  }),
  output: AccountActivity,
  permission: "signed-in",
  session: "only",
  tool: `Gives your Kontoaktivitet, your 100 latest events, or the 100 latest of those that the page Kontoaktivitet lists. ${BROWSER_SESSION}`,
  writes: false,
});

/** deleteMe's body: the confirmation, and the verification. */
const DeleteMeBody = z.strictObject({
  confirmation: z.literal(true).meta({ description: "true: the person confirms that the NortFox ID is to be deleted. Without it the call gets 400, and nothing changes." }),
  verification: ChangeVerification,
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
  body: DeleteMeBody,
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Deletes your NortFox ID. ${BROWSER_SESSION}`,
  writes: true,
});

/** The state of a request to an OIDC provider: nff_ and 43 characters of base64url, which the provider gives back with its code. */
export const OIDC_STATE = /^nff_[A-Za-z0-9_-]{43}$/;

/** linkOidc's body: the provider's code and state, and the password. */
const LinkOidcBody = z.strictObject({
  code: z.string().min(1).max(4096).meta({ description: "The provider's authorization code, which came back to the web app's page /me/oidc/<provider>/callback." }),
  state: z.string().regex(OIDC_STATE).meta({ description: "The state that came back with the code: the one in the address that startOidcLink gave." }),
  iss: z
    .string()
    .min(1)
    .max(2048)
    .optional()
    .meta({ description: "The provider's issuer, when it came back with the code: a provider that names itself in its answer (RFC 9207) needs it." }),
  verification: Verification,
});

/** unlinkOidc's body: the verification alone. */
const UnlinkOidcBody = z.strictObject({ verification: ChangeVerification });

/** createRecoveryCode's body: the verification alone. */
const CreateRecoveryCodeBody = z.strictObject({ verification: Verification });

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
  body: CreateRecoveryCodeBody,
  output: RecoveryCode,
  status: 201,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Makes a recovery code for you. ${BROWSER_SESSION}`,
  writes: true,
});

/**
 * The two kinds of BankID order (slice 2f): the BankID app on another
 * device, which scans the QR code, or the app on this device, which a link
 * opens and which comes back to the return URL with the order's nonce.
 */
export const BANKID_KINDS = ["other-device", "this-device"] as const;

export type BankIdKind = (typeof BANKID_KINDS)[number];

/** The kind of a BankID order, which both starts need, so no client gets a kind it did not choose. */
const BANKID_KIND = z.enum(BANKID_KINDS).meta({
  description:
    "How the person uses the BankID app. other-device: the app on another device scans the QR code, from qrData. " +
    "this-device: the app on this device, which autoStartToken opens; when the person is done, the app opens the return URL, which carries the order's nonce.",
});

/**
 * The path that the BankID app opens on the install's own origin once an
 * order for this device is done: one slash first and no second right after
 * it, so it never names another host, and no backslash and no fragment.
 */
const RETURN_PATH = /^\/(?!\/)[^\\#]*$/;

/** A control character, C0, DEL or C1, which a return path never holds. */
const CONTROL_CHARACTER = /\p{Cc}/u;

/** The most characters that BankID takes in a return URL. */
export const BANKID_RETURN_URL_MAX = 512;

/** The fields of a BankID start's body that choose the kind of the order, and the return path of one for this device. */
export const BANKID_START_FIELDS = {
  kind: BANKID_KIND,
  returnPath: z
    .string()
    .max(BANKID_RETURN_URL_MAX)
    .regex(RETURN_PATH)
    .check(
      wellFormed(),
      z.refine((path: string) => !CONTROL_CHARACTER.test(path), { params: { text: "path-control-character", data: {} } }),
    )
    .optional()
    .meta({
      description:
        "Only for this-device: the path, with its query, of the page that starts the order. The BankID app opens it on the install's origin when the person is done, " +
        "so the app most likely returns to that tab. It starts with one /, and has no // at its start, no backslash, no # and no control character. " +
        `The whole return URL, the install's origin, the path and #nonce= with the nonce, stays within BankID's ${String(BANKID_RETURN_URL_MAX)} characters: a longer one gets 400 at /returnPath. ` +
        "Without it the path is /login for a sign-in and /me for a verification.",
    }),
};

/** The check of a BankID start's body: a return path only for an order for this device, else a field problem at /returnPath. */
export function bankIdStartCheck(check: z.core.ParsePayload<{ readonly kind: BankIdKind; readonly returnPath?: string | undefined }>): void {
  if (check.value.kind !== "this-device" && check.value.returnPath !== undefined) {
    check.issues.push({ code: "custom", input: check.value, path: ["returnPath"], params: { text: "return-path-this-device-only", data: {} } });
  }
}

/** The nonce of a BankID order for this device: nfn_ and 43 characters of base64url. */
const BANKID_NONCE = /^nfn_[A-Za-z0-9_-]{43}$/;

/** The body of a collect of a BankID order: the nonce of an order for this device, once the return URL has brought it. */
export const BankIdCollectBody = z.strictObject({
  nonce: z.string().regex(BANKID_NONCE).optional().meta({
    description:
      "Only for this-device, once the BankID app has opened the return URL: the nonce from its fragment, #nonce=<nonce>. Send it with every collect from then on, and {} before it comes. " +
      "A nonce that is not the order's fails the order. Until it comes, an order that BankID has completed answers pending, with nothing about the person.",
  }),
});

/** A BankID order that waits for the person's BankID app: NortFox's id of it, its kind, and what the app is started with. */
export const BankIdOrder = z
  .strictObject({
    orderId: secret(
      z.string().regex(BANKID_ORDER_ID).meta({
        description: "NortFox's id of the BankID order, for its collect. It works for 10 minutes, and no answer gives it again.",
      }),
    ),
    kind: BANKID_KIND,
    autoStartToken: secret(
      z.string().meta({
        description:
          "Only for this-device: what starts the BankID app on this device, in the link https://app.bankid.com/?autostarttoken=<token> on a phone or a tablet, " +
          "and bankid:///?autostarttoken=<token> on a computer, with no redirect parameter. No answer gives it again, and no answer of an order for another device gives it at all.",
      }),
    ).optional(),
    qrData: secret(
      z.string().meta({ description: "Only for other-device: the data of BankID's animated QR code now, for the BankID app on another device. Each collect gives fresh data." }),
    ).optional(),
  })
  .meta({ id: "BankIdOrder", description: "A BankID order that waits for the person's BankID app." });

export type BankIdOrder = z.infer<typeof BankIdOrder>;

/** The form of a hint code that NortFox gives: letters, 1 to 64 (issue section 6). */
export const HINT_CODE_FORM = /^[A-Za-z]{1,64}$/;

/** What a hint code says while an order waits, and once BankID has failed it: of a sign-in and a verification alike. */
export const HINT_CODE = z.string().regex(HINT_CODE_FORM).optional().meta({
  description:
    "BankID's hint code, which tells the screen what to show: such as outstandingTransaction or userSign while the order waits, " +
    "or userCancel or expiredTransaction once BankID has failed the order. The order keeps BankID's last code: a collect that comes within two seconds of the last ask of BankID gives it, " +
    "and every later collect of a failed order gives BankID's failed code. BankID's answer to the start has none, so the order keeps no code until a collect first asks BankID, two seconds after the start, " +
    "and the collects before it give none. An order that NortFox failed, such as on a wrong nonce, gives none, " +
    "and neither does an order for this device that BankID has completed while its nonce has not come. " +
    "A code is letters, 1 to 64: one of another form that BankID sends is left out, and the server reports it.",
});
const FRESH_QR_DATA = secret(z.string().meta({ description: "While an order for another device is pending: the data of BankID's animated QR code now." })).optional();

export const BankIdVerificationStatus = z
  .strictObject({
    status: z.enum(["pending", "failed", "complete"]).meta({
      description: "pending: the BankID app has not signed yet; collect again. failed: the order works no more. complete: the person signed, and the change may give the order as its verification.",
    }),
    hintCode: HINT_CODE,
    qrData: FRESH_QR_DATA,
  })
  .meta({ id: "BankIdVerificationStatus", description: "Where a BankID verification stands." });

export type BankIdVerificationStatus = z.infer<typeof BankIdVerificationStatus>;

/**
 * The changes of login data that take a verification in the field
 * verification, by their operation's id: those a BankID verification may be
 * started for, and those it is refused for.
 */
export const VERIFIED_CHANGES = ["updateMe", "enrolTotp", "updateTwoStep", "createRecoveryCode", "deleteMe", "linkOidc", "unlinkOidc"] as const;

export type VerifiedChange = (typeof VERIFIED_CHANGES)[number];

/**
 * The body of each change of VERIFIED_CHANGES without its verification: the
 * change that a BankID verification is started for, which the server parses
 * the change by. linkOidc's and unlinkOidc's name the provider of their path
 * too, so an order for one provider's unlink approves no other's.
 */
export const VERIFIED_CHANGE_BODIES = {
  updateMe: UpdateMeFields.check(bothNames),
  enrolTotp: EnrolTotpBody.omit({ verification: true }),
  updateTwoStep: UpdateTwoStepBody.omit({ verification: true }),
  createRecoveryCode: CreateRecoveryCodeBody.omit({ verification: true }),
  deleteMe: DeleteMeBody.omit({ verification: true }),
  linkOidc: LinkOidcBody.omit({ verification: true }).extend({ provider: oidcProvider() }),
  unlinkOidc: z.strictObject({ provider: oidcProvider() }),
} as const satisfies Readonly<Record<VerifiedChange, z.ZodObject>>;

/** Every field of the bodies of VERIFIED_CHANGES but the verification, each optional: what a change may hold. */
const Change = z
  .strictObject({
    ...VERIFIED_CHANGE_BODIES.updateMe.shape,
    ...VERIFIED_CHANGE_BODIES.updateTwoStep.partial().shape,
    ...VERIFIED_CHANGE_BODIES.deleteMe.partial().shape,
    ...VERIFIED_CHANGE_BODIES.linkOidc.partial().shape,
  })
  .meta({
    id: "VerifiedChangeBody",
    description:
      "The change that a BankID order is started for: the body that the change will send, without its verification, and for linkOidc and unlinkOidc the provider of the path. The order works only for exactly this change.",
  });

/** startBankIdVerification: a BankID order that approves one change of login data (issue 12, The login identity 9; plan 2.16). */
export const startBankIdVerification = defineOperation({
  id: "startBankIdVerification",
  method: "post",
  path: "/v1/me/verifications/bankid",
  tags: ["me"],
  summary: "Start a BankID verification",
  description:
    "Starts a BankID order for the signed-in person's personnummer, which approves one change of login data: operation names it, and change holds the body it will send, without its verification. " +
    "It works only in a session from a BankID login: any other session gets 422 bankid-login-required, and the password is its verification. " +
    "BankID approves only what gives out no other way to sign in: updateMe's name and mobile number, unlinkOidc and deleteMe. " +
    "A new personal e-mail address, enrolTotp, updateTwoStep, createRecoveryCode and linkOidc get 422 password-verification-required. " +
    "kind says how the person uses the BankID app: other-device gives qrData, and this-device gives autoStartToken and a return URL with a nonce, to returnPath on the install's origin, or to /me. " +
    "The order is bound to this session: no other session finds, collects or uses it. " +
    "The answer gives the order's id once, and collectBankIdVerification follows. " +
    "BankID's order for the personnummer that is already in progress gets 422 bankid-already-in-progress, BankID's failure 502 bankid-failed, and BankID's maintenance 503 bankid-unavailable with Retry-After. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured. " +
    SESSION_ONLY,
  body: z
    .strictObject({
      operation: z.enum(VERIFIED_CHANGES).meta({ description: "The change of login data the order is for, by its operation's id." }),
      change: Change,
      ...BANKID_START_FIELDS,
    })
    .check(bankIdStartCheck),
  output: BankIdOrder,
  status: 201,
  permission: "signed-in",
  session: "only",
  bankId: "start",
  tool: `Starts a BankID verification of a change of your login data. ${BROWSER_SESSION}`,
  writes: true,
});

/** collectBankIdVerification: where a BankID verification stands. */
export const collectBankIdVerification = defineOperation({
  id: "collectBankIdVerification",
  method: "post",
  path: "/v1/me/verifications/bankid/{orderId}/collect",
  tags: ["me"],
  summary: "Collect a BankID verification",
  description:
    "Gives where the signed-in person's BankID verification stands, in the session that started it: pending, with BankID's hint code and, for other-device, the QR data of this second; " +
    "failed, with BankID's failed code, at every later collect of the failed order too, or with none when NortFox failed the order; " +
    "or complete, once the person's own personnummer signed. " +
    "The server asks BankID at most once every two seconds per order, as BankID asks, and the start counts as the first ask: a collect in between answers from the order as it is, with the hint code it kept. " +
    "An order for this device completes only with its nonce in the body: until it comes, an order that BankID has completed answers pending, with no hint code. " +
    "A nonce that is not the order's, and a device that BankID saw at another address than the order's public start address of the same family, fail the order with 422 verification-failed. " +
    "A signature by another personnummer fails the order, with no hint code. An order that is unknown, used, past its 10 minutes, another person's or another session's gets 422 verification-failed. " +
    "While BankID is down for maintenance a collect answers pending, with the kept hint code; BankID's failure, and its third maintenance answer in a row, fail the order with 502 bankid-failed. " +
    "It takes no idempotency key: a collect that is sent again runs again, and answers the order as it is. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured. " +
    SESSION_ONLY,
  params: z.strictObject({ orderId: z.string().regex(BANKID_ORDER_ID).meta({ description: "The order's id, which startBankIdVerification gave." }) }),
  body: BankIdCollectBody,
  output: BankIdVerificationStatus,
  permission: "signed-in",
  session: "only",
  bankId: "collect",
  keyless: true,
  tool: `Collects a BankID verification of a change of your login data. ${BROWSER_SESSION}`,
  writes: true,
});

/** cancelBankIdVerification: the person's Avbryt of a BankID verification (slice 2f, the owner's answer 2). */
export const cancelBankIdVerification = defineOperation({
  id: "cancelBankIdVerification",
  method: "post",
  path: "/v1/me/verifications/bankid/{orderId}/cancel",
  tags: ["me"],
  summary: "Cancel a BankID verification",
  description:
    "Cancels the signed-in person's BankID verification, in the session that started it, as the person's Avbryt or Esc does: a pending order fails here and then at BankID, " +
    "and an order that BankID has signed while its nonce has not come fails here alone, keeping no personnummer. " +
    "An order that has failed or is complete answers the same, and nothing changes. BankID's error on its cancel is reported, and the order fails all the same. " +
    "A new startBankIdVerification in the same session cancels its earlier orders the same way. " +
    "An order that is unknown, used, past its 10 minutes, another person's or another session's gets 422 verification-failed. " +
    "It takes no idempotency key: a cancel that is sent again answers the same. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured. " +
    SESSION_ONLY,
  params: z.strictObject({ orderId: z.string().regex(BANKID_ORDER_ID).meta({ description: "The order's id, which startBankIdVerification gave." }) }),
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  keyless: true,
  tool: `Cancels a BankID verification of a change of your login data. ${BROWSER_SESSION}`,
  writes: true,
});

export const OidcLinkStart = z
  .strictObject({
    location: secret(
      z.string().meta({
        description:
          "The provider's address, which the browser goes to: it holds the request's state, and asks the person to pick the account where the provider offers that. It works for 10 minutes, and no answer gives it again.",
      }),
    ),
  })
  .meta({ id: "OidcLinkStart", description: "Where the browser goes to link an account of an OIDC provider." });

export type OidcLinkStart = z.infer<typeof OidcLinkStart>;

/** The provider of a link's path. */
const PROVIDER_PATH = z.strictObject({ provider: oidcProvider() });

/** startOidcLink: the browser goes to the provider to link an account (plan 2.17; 2g's needs 1 and 2). */
export const startOidcLink = defineOperation({
  id: "startOidcLink",
  method: "post",
  path: "/v1/me/oidc/{provider}/start",
  tags: ["me"],
  summary: "Start linking an OIDC account",
  description:
    "Starts linking an account of the OIDC provider to the signed-in person's NortFox ID: the answer gives the provider's address, which the browser goes to. " +
    "The provider brings the browser back to the web app's page /me/oidc/<provider>/callback with a code and the state, which linkOidc takes with the password, within 10 minutes, in this session. " +
    "For Google, Microsoft and a provider whose discovery document offers it, the address asks the person to pick the account. " +
    "The answer gives the address once: a repeat of the request gets 409 answer-shown-once. A provider that the install does not set up gets 422 oidc-not-configured. " +
    "It needs a browser session: a token is refused it with 403 session-required.",
  params: PROVIDER_PATH,
  output: OidcLinkStart,
  status: 201,
  permission: "signed-in",
  session: "only",
  tool: `Starts linking an account of an OIDC provider to your NortFox ID. ${BROWSER_SESSION}`,
  writes: true,
});

/** linkOidc: links the account of the provider's code to the person's NortFox ID, with the password (issue 12, The login identity 2 and 9; I15). */
export const linkOidc = defineOperation({
  id: "linkOidc",
  method: "post",
  path: "/v1/me/oidc/{provider}",
  tags: ["me"],
  summary: "Link an OIDC account",
  description:
    "Links the provider's account to the signed-in person's NortFox ID, with the code and the state that the provider gave the web app's page, and the password as the verification: a new way to sign in needs the password. " +
    "The state must be of a link that startOidcLink started for this provider, in this session, within its 10 minutes, and not used: any other gets 422 oidc-link-failed, and so does a code that the provider refuses. " +
    "A wrong password gets 422 verification-failed, and uses nothing: the right password then links with the same code and state. " +
    "An account that another NortFox ID has linked gets 422 oidc-account-taken. A link of a provider that the person has an account of linked already, the same account too, gets 422 oidc-provider-linked. " +
    "The link keeps the account's e-mail address, or else its username, from the ID token or else from the provider's UserInfo, or else its subject, as its label, which never finds an account. " +
    SESSION_ONLY,
  params: PROVIDER_PATH,
  body: LinkOidcBody,
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Links an account of an OIDC provider to your NortFox ID. ${BROWSER_SESSION}`,
  writes: true,
});

/** unlinkOidc: unlinks the person's account of the provider, with a verification of either kind. */
export const unlinkOidc = defineOperation({
  id: "unlinkOidc",
  method: "delete",
  path: "/v1/me/oidc/{provider}",
  tags: ["me"],
  summary: "Unlink an OIDC account",
  description:
    "Unlinks the signed-in person's account of the provider from the NortFox ID, also of a provider that the install no longer sets up, with a verification: the password, or a BankID order for this unlink. " +
    "A provider with no account linked gets 422 oidc-link-not-found. " +
    SESSION_ONLY,
  params: PROVIDER_PATH,
  body: UnlinkOidcBody,
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "only",
  verifies: "password",
  tool: `Unlinks your account of an OIDC provider from your NortFox ID. ${BROWSER_SESSION}`,
  writes: true,
});
