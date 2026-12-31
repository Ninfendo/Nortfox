// SPDX-License-Identifier: AGPL-3.0-only

// The browser's sign-in (docs/decisions/0008-authentication.md), and what a
// signed-out person does: Glömt ditt lösenord?, a password reset link, and
// Återställning, a recovery code. Each of these operations serves the
// browser's session, so its MCP tool refuses every call: an MCP client signs
// in through OAuth. getLoginMethods alone is public: it tells any client
// which sign-in methods the install has. No answer body holds a session's token: the session and
// the browser's device come in cookies. A TOTP secret and a login challenge work
// as credentials, so secret() marks them.

import { z } from "zod";
import { emailAddress, identityAddress } from "../address.ts";
import { secret } from "../fields.ts";
import { NoBody, Redirect, defineOperation } from "../operation.ts";
import { newPassword } from "../password.ts";
import { noNul, personNamePart, wellFormed } from "../text.ts";
import {
  BANKID_START_FIELDS,
  BankIdCollectBody,
  BankIdOrder,
  HINT_CODE,
  OIDC_KINDS,
  SIX_DIGITS,
  TotpEnrolment,
  User,
  bankIdStartCheck,
  mobileNumber,
  newPersonalAddress,
  oidcProvider,
} from "./me.ts";

/** A text in a token's form: nf, a letter that `letters`, a part of a regular expression, takes, an underscore and 43 characters of base64url. */
function tokenOf(letters: string, description: string): z.ZodString {
  return z
    .string()
    .regex(new RegExp(`^nf${letters}_[A-Za-z0-9_-]{43}$`))
    .meta({ description });
}

/** A token of one kind, by its letter. */
export function token(letter: string, description: string): z.ZodString {
  return tokenOf(letter, description);
}

/** An authorization request's id: an MCP client's, nfq_, or a compatible client's, nfw_. */
export function authorizationRequestId(description: string): z.ZodString {
  return tokenOf("[qw]", description);
}

/**
 * The id of the client's authorization request whose step the sign-in
 * takes, which the step's page passes (the owner's choice B of 2026-12-01;
 * slice 2e, part 4a, for a compatible client's): the sign-in then names the
 * client as its application, while that request lives and the browser's login
 * cookie is bound to it.
 */
const AUTHORIZATION_REQUEST_ID = authorizationRequestId(
  "At a client's authorization step: the id of its authorization request, which the page passes. The sign-in names the client as its application only while that request lives and this browser started it.",
).optional();

export const SetupResult = z
  .strictObject({
    user: User,
    totpEnrolment: TotpEnrolment,
  })
  .meta({ id: "SetupResult", description: "The first identity of the install, with its TOTP enrolment. The person signs in next, with the password and a code." });

export type SetupResult = z.infer<typeof SetupResult>;

/** The first identity of an empty install, from the setup link that the install's command prints. */
export const completeSetup = defineOperation({
  id: "completeSetup",
  method: "post",
  path: "/v1/setup/{token}",
  tags: ["auth"],
  summary: "Make the first identity",
  description:
    "Makes the install's first identity from its setup link, with a first name, a last name, an e-mail address and a password of 12 to 1024 characters. " +
    "The link works once, for 28 days, on an install with no identity, and a newer link stops it. " +
    "A link that the setup command made while the install's only identity never confirmed its TOTP secret replaces that identity instead. " +
    "The answer gives the new TOTP secret, and no answer gives it again. It sets no session: the person signs in next, with the password and a code.",
  params: z.strictObject({ token: token("u", "The setup link's token, which the install's setup command printed.") }),
  body: z.strictObject({
    firstName: personNamePart().meta({ description: "The person's first name, on one line, with no space first or last." }),
    lastName: personNamePart().meta({ description: "The person's last name, on one line, with no space first or last." }),
    email: identityAddress().meta({
      description: "The person's personal e-mail address, one mailbox. No character of it has a case fold other than its lower case, such as ß, ς or ſ. Its local part may be in Unicode.",
    }),
    password: z.string().check(newPassword()).meta({ description: "The password: 12 to 1024 characters." }),
  }),
  output: SetupResult,
  status: 201,
  permission: "none",
  session: "flow",
  tool: "Makes the first identity of an empty install. It serves the browser's sign-in, so this tool refuses every call.",
  writes: true,
});

export const PasswordSignIn = z
  .strictObject({
    outcome: z.enum(["signed-in", "totp-required"]).meta({
      description: "signed-in: the session cookie is set, on a known device inside its 90 days. totp-required: verifyTotp comes next, with the challenge.",
    }),
    challenge: secret(token("c", "The login challenge, for verifyTotp, when the outcome is totp-required. It works for 20 minutes and for five codes.")).optional(),
  })
  .meta({ id: "PasswordSignIn", description: "What a right password gives: a session, or the TOTP step." });

export type PasswordSignIn = z.infer<typeof PasswordSignIn>;

/** The password sign-in, with the e-mail address or the personnummer. */
export const loginWithPassword = defineOperation({
  id: "loginWithPassword",
  method: "post",
  path: "/v1/auth/password",
  tags: ["auth"],
  summary: "Sign in with a password",
  description:
    "Signs in with an identifier, the e-mail address in any letter case or the personnummer, and the password. " +
    "A right password gives the TOTP step, or a session on a known device, where a code of the person has passed within 90 days, when the person's two-step choice allows it. " +
    "Every failure gets the same answer. After 5 failures in an hour each attempt waits longer, and after 100 the sign-in waits until the hour has passed.",
  body: z.strictObject({
    identifier: z.string().min(1).max(254).check(noNul(), wellFormed()).meta({ description: "The e-mail address, or the personnummer in 10 or 12 digits." }),
    password: z.string().min(1).meta({ description: "The password." }),
    authorizationRequestId: AUTHORIZATION_REQUEST_ID,
  }),
  output: PasswordSignIn,
  permission: "none",
  session: "flow",
  tool: "Signs a browser in with a password. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

/** The TOTP step of a password sign-in. A right code sets the session cookie. */
export const verifyTotp = defineOperation({
  id: "verifyTotp",
  method: "post",
  path: "/v1/auth/totp",
  tags: ["auth"],
  summary: "Give the TOTP code",
  description:
    "Ends a password sign-in with the six digits of the person's authenticator app. A right code sets the session cookie, and makes the browser a known device: it keeps its device cookie where a code of the person has passed before, and gets a new one otherwise. " +
    "A code works once. A challenge takes five codes, and ten wrong codes in 15 minutes stop the TOTP step for 15 minutes.",
  body: z.strictObject({
    challenge: token("c", "The login challenge that loginWithPassword gave."),
    code: z
      .string()
      .regex(/^[0-9]{6}$/)
      .meta({ description: "The six digits of the authenticator app." }),
  }),
  output: NoBody,
  status: 204,
  permission: "none",
  session: "flow",
  tool: "Gives the TOTP code of a browser's sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

/** Ends the browser's session and clears its cookie. */
export const logout = defineOperation({
  id: "logout",
  method: "post",
  path: "/v1/auth/logout",
  tags: ["auth"],
  summary: "Sign out",
  description: "Ends the browser's session, so its cookie is refused from the next request, and clears the cookie.",
  output: NoBody,
  status: 204,
  permission: "signed-in",
  session: "flow",
  tool: "Signs a browser out. It serves the browser's session, so this tool refuses every call.",
  writes: true,
});

/** A recovery code as a person types it: its 26 characters of base32, in any letter case, with or without the hyphens between its groups of four. */
const RECOVERY_CODE_TYPED = /^[A-Za-z2-7]{4}(-?[A-Za-z2-7]{4}){5}-?[A-Za-z2-7]{2}$/;

/** The changes of useRecoveryCode, one per call, in the order a refusal names them. */
const RECOVERY_CHANGES = ["mobile", "email", "emailCode"] as const;

/**
 * Återställning while signed out, with the recovery code that
 * createRecoveryCode gave (issue 12, The login identity 12): a new mobile
 * number, or a new personal e-mail address and then, in a second call, the
 * code that was sent to it.
 */
export const useRecoveryCode = defineOperation({
  id: "useRecoveryCode",
  method: "post",
  path: "/v1/auth/recovery",
  tags: ["auth"],
  summary: "Use your recovery code",
  description:
    "Återställning: a signed-out person without a personnummer changes the mobile number or the personal e-mail address with the e-mail address and the recovery code that createRecoveryCode gave. " +
    "Each call takes one change. mobile sets the mobile number at once, and uses the recovery code up. " +
    "email sends a code of six digits to the new address, which works for 20 minutes, and changes nothing yet: a second call with the same e-mail address and recovery code, and that code in emailCode, " +
    "makes the new address the person's, and only then is the recovery code used up. " +
    "An unknown e-mail address, an identity with a personnummer, and a wrong or used recovery code get one answer, 422 recovery-failed. " +
    "After 5 failures by an address in an hour each next attempt waits, and 100 stop it until the hour has passed. " +
    "A wrong e-mail code gets 422 verification-failed at /emailCode, and an address that another identity has 422 email-taken. With no mail set up for the install, email gets 422 mail-not-configured.",
  body: z
    .strictObject({
      identifier: z.string().min(1).max(254).check(noNul(), wellFormed()).meta({ description: "The person's e-mail address, in any letter case." }),
      recoveryCode: z
        .string()
        .regex(RECOVERY_CODE_TYPED)
        .meta({ description: "The recovery code: its 26 characters, in any letter case, with or without the hyphens." }),
      mobile: mobileNumber().optional().meta({ description: "A new mobile number. It holds at once, and uses the recovery code up." }),
      email: newPersonalAddress().optional(),
      emailCode: z
        .string()
        .regex(SIX_DIGITS)
        .optional()
        .meta({ description: "The six digits that were sent to the new address, in the second call. Only then does the address hold, and the recovery code is used up." }),
    })
    .check((check) => {
      const given = RECOVERY_CHANGES.filter((field) => check.value[field] !== undefined);
      const [first, ...more] = given;
      if (first === undefined) {
        check.issues.push({
          code: "custom",
          input: check.value,
          path: ["mobile"],
          params: { text: "recovery-change-missing", data: {} },
        });
      }
      for (const field of more) {
        check.issues.push({
          code: "custom",
          input: check.value,
          path: [field],
          params: { text: "recovery-change-several", data: {} },
        });
      }
    }),
  output: NoBody,
  status: 204,
  permission: "none",
  session: "flow",
  tool: "Changes a signed-out person's e-mail address or mobile number with their recovery code. It serves the browser's sign-in, so this tool refuses every call.",
  writes: true,
});

/** Glömt ditt lösenord?: a password reset link, by e-mail (issue 12, The login identity 7; open point 16). */
export const requestPasswordReset = defineOperation({
  id: "requestPasswordReset",
  method: "post",
  path: "/v1/auth/password/forgot",
  tags: ["auth"],
  summary: "Ask for a password reset link",
  description:
    "Glömt ditt lösenord?: sends a link that sets a new password to the person's e-mail address. It answers 202 at once, the same for an address that no identity has, " +
    "and does its work after the answer, so neither the answer nor its time tells whether an identity has the address. " +
    "The link works once, for 20 minutes, with resetPassword. With no mail set up for the install, no link goes out.",
  body: z.strictObject({
    email: emailAddress().meta({ description: "The person's e-mail address, in any letter case." }),
  }),
  output: NoBody,
  status: 202,
  permission: "none",
  session: "flow",
  tool: "Sends a password reset link to a person's e-mail address. It serves the browser's sign-in, so this tool refuses every call.",
  writes: true,
});

/** A new password with the token of a password reset link (open points 16 and 19). */
export const resetPassword = defineOperation({
  id: "resetPassword",
  method: "post",
  path: "/v1/auth/password/reset",
  tags: ["auth"],
  summary: "Choose a new password with a reset link",
  description:
    "Sets a new password of 12 to 1024 characters with the token of the link that requestPasswordReset sent. The link works once, for 20 minutes: " +
    "one that is unknown, used or past its end gets 422 reset-link-invalid. " +
    "The new password ends every session of the person, and forgets every device, so the next password sign-in on each asks for a TOTP code.",
  body: z.strictObject({
    token: token("p", "The token of the password reset link, which the mail holds."),
    newPassword: z.string().check(newPassword()).meta({ description: "The new password: 12 to 1024 characters." }),
  }),
  output: NoBody,
  status: 204,
  permission: "none",
  session: "flow",
  tool: "Sets a new password with a password reset link. It serves the browser's sign-in, so this tool refuses every call.",
  writes: true,
});

/** NortFox's id of a BankID login order, in the path. */
const ORDER_PATH = z.strictObject({ orderId: token("b", "The order's id, which startBankIdLogin gave.") });

/** startBankIdLogin: a BankID order for a sign-in (issue 12, The login identity 2 and 5; plan 2.16). */
export const startBankIdLogin = defineOperation({
  id: "startBankIdLogin",
  method: "post",
  path: "/v1/auth/bankid",
  tags: ["auth"],
  summary: "Start a BankID sign-in",
  description:
    "Starts a BankID order for a sign-in, bound to the browser's login cookie, which the answer sets for 10 minutes. " +
    "The person signs in the BankID app, as kind says: on another device with the QR code, from qrData; or on this device with autoStartToken, " +
    "and the app then opens the return URL, returnPath on the install's origin, or /login, with the order's nonce in its fragment. collectBankIdLogin follows, about once a second. " +
    "BankID's failure gets 502 bankid-failed, and BankID's maintenance 503 bankid-unavailable with Retry-After. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured.",
  body: z.strictObject({ authorizationRequestId: AUTHORIZATION_REQUEST_ID, ...BANKID_START_FIELDS }).check(bankIdStartCheck),
  output: BankIdOrder,
  permission: "none",
  session: "flow",
  bankId: "start",
  tool: "Starts a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

export const BankIdLoginStatus = z
  .strictObject({
    status: z.enum(["pending", "failed", "password-step", "complete"]).meta({
      description:
        "pending: the BankID app has not signed yet; collect again. failed: the order works no more. " +
        "password-step: the identity's first BankID login, which confirmBankIdLogin ends with the identity's password. complete: the session cookie is set.",
    }),
    hintCode: HINT_CODE,
    qrData: secret(z.string().meta({ description: "While an order for another device is pending: the data of BankID's animated QR code now." })).optional(),
  })
  .meta({ id: "BankIdLoginStatus", description: "Where a BankID sign-in stands." });

export type BankIdLoginStatus = z.infer<typeof BankIdLoginStatus>;

/** collectBankIdLogin: where a BankID sign-in stands, and its session once it is complete. */
export const collectBankIdLogin = defineOperation({
  id: "collectBankIdLogin",
  method: "post",
  path: "/v1/auth/bankid/{orderId}/collect",
  tags: ["auth"],
  summary: "Collect a BankID sign-in",
  description:
    "Gives where a BankID sign-in stands, in the browser that started it: pending, with BankID's hint code and, for other-device, the QR data of this second; " +
    "failed, with BankID's failed code, at every later collect of the failed order too, or with none when NortFox failed the order; " +
    "or complete, with the session cookie, for the active identity that holds the personnummer that signed, with no second step. It sets a device cookie only when the browser holds none. " +
    "At the identity's first BankID login it gives the password step, and confirmBankIdLogin follows. " +
    "The server asks BankID at most once every two seconds per order, as BankID asks, and the start counts as the first ask: a collect in between answers from the order as it is, with the hint code it kept. " +
    "An order for this device completes only with its nonce in the body: until it comes, an order that BankID has completed answers pending, with nothing about the person. " +
    "A personnummer that no identity has fails the order with 422 bankid-unknown-person, and is kept nowhere. " +
    "A nonce that is not the order's, and a device that BankID saw at another address than the order's public start address of the same family, fail the order with 422 sign-in-failed. " +
    "An order that is unknown, used, past its 10 minutes or another browser's gets 422 sign-in-failed. " +
    "While BankID is down for maintenance a collect answers pending, with the kept hint code; BankID's failure, and its third maintenance answer in a row, fail the order with 502 bankid-failed. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured.",
  params: ORDER_PATH,
  body: BankIdCollectBody,
  output: BankIdLoginStatus,
  permission: "none",
  session: "flow",
  bankId: "collect",
  tool: "Collects a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

/** cancelBankIdLogin: the person's Avbryt of a BankID sign-in (slice 2f, the owner's answer 2). */
export const cancelBankIdLogin = defineOperation({
  id: "cancelBankIdLogin",
  method: "post",
  path: "/v1/auth/bankid/{orderId}/cancel",
  tags: ["auth"],
  summary: "Cancel a BankID sign-in",
  description:
    "Cancels a BankID sign-in, in the browser that started it, as the person's Avbryt does: a pending order fails here and then at BankID, " +
    "and an order that BankID has signed while its nonce has not come, or that waits at the first login's password step, fails here alone, keeping no personnummer and no identity. " +
    "An order that has failed answers the same, and nothing changes. BankID's error on its cancel is reported, and the order fails all the same. " +
    "A new startBankIdLogin in the same browser cancels its earlier pending and held orders the same way, and leaves one at the password step as it is. " +
    "An order that is unknown, used, past its 10 minutes or another browser's gets 422 sign-in-failed. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured.",
  params: ORDER_PATH,
  output: NoBody,
  status: 204,
  permission: "none",
  session: "flow",
  tool: "Cancels a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

/** confirmBankIdLogin: the first BankID login's password step (the owner's choice C of 2026-12-01). */
export const confirmBankIdLogin = defineOperation({
  id: "confirmBankIdLogin",
  method: "post",
  path: "/v1/auth/bankid/{orderId}/confirm",
  tags: ["auth"],
  summary: "Turn BankID on with your password",
  description:
    "Ends an identity's first BankID login with the identity's password, once, for an order that waits at the password step, in the browser that started it, within the order's 10 minutes. " +
    "The right password turns BankID on and sets the session cookie, with no second step, and a device cookie only when the browser holds none; later BankID logins need no password. " +
    "Every failure gets 422 sign-in-failed. A wrong password counts as a wrong password by the personnummer at loginWithPassword: after 5 in an hour each attempt waits longer, and after 100 the sign-in waits until the hour has passed. " +
    "With no BankID provider set up for the install, it gets 422 bankid-not-configured.",
  params: ORDER_PATH,
  body: z.strictObject({ password: z.string().min(1).meta({ description: "The identity's password." }) }),
  output: NoBody,
  status: 204,
  permission: "none",
  session: "flow",
  tool: "Ends a browser's first BankID sign-in with the password. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

/** The provider of an OIDC sign-in's path. */
const OIDC_PROVIDER_PATH = z.strictObject({ provider: oidcProvider() });

/**
 * The codes of a refused OIDC sign-in (issue 117). startOidcLogin and
 * completeOidcLogin are a browser's top-level navigations, so a refusal by a
 * rule is no problem details: the browser goes with 303 to a page of the web
 * app that shows it, with the code alone in the parameter error. The consent
 * page of the client's authorization request, while the login request
 * keeps one that lives and is bound to the browser's login cookie; the login
 * page otherwise. The established system has no OIDC sign-in, so this is
 * NortFox's own.
 */
export const OIDC_LOGIN_REFUSALS = ["oidc-not-configured", "sign-in-failed", "oidc-account-not-linked"] as const;

export type OidcLoginRefusal = (typeof OIDC_LOGIN_REFUSALS)[number];

/**
 * The brands whose logo file an install may add, in the order the login
 * page shows their buttons (plan D51, logo policy A). The repository holds
 * no brand's logo: the install adds each file that its brand lets it use,
 * and serves it at /brand-logos/<brand>.svg.
 */
export const BRAND_LOGOS = ["bankid", "google", "microsoft", "apple"] as const;

export type BrandLogo = (typeof BRAND_LOGOS)[number];

export const LoginMethods = z
  .strictObject({
    bankId: z.boolean().meta({ description: "Whether the install has a BankID provider, so the login page offers BankID." }),
    oidcProviders: z
      .array(
        z.strictObject({
          id: z.string().meta({ description: "The provider's id, which startOidcLogin takes in its path." }),
          name: z.string().meta({ description: "The provider's name: a preset's own, such as Google, or the name the providers file gives one of the install's own." }),
          kind: z.enum(OIDC_KINDS).meta({
            description: "google, microsoft or apple for a provider set up from NortFox's preset for it, so the login page shows that brand's button; oidc for one of the install's own.",
          }),
        }),
      )
      .meta({ description: "The install's OIDC providers, in the order of its providers file." }),
    logos: z.array(z.enum(BRAND_LOGOS)).meta({
      description:
        "The brands whose logo file the install serves at /brand-logos/<brand>.svg, each checked by the server at start, in the order bankid, google, microsoft, apple. " +
        "The login page shows a brand's logo only when its brand is here; without it the brand's button is NortFox's own, with the brand's title.",
    }),
  })
  .meta({ id: "LoginMethods", description: "The sign-in methods the install has beside the password, which every install has." });

export type LoginMethods = z.infer<typeof LoginMethods>;

/** The sign-in methods the install has, for the login page (issue #13, the login; plan D15). */
export const getLoginMethods = defineOperation({
  id: "getLoginMethods",
  method: "get",
  path: "/v1/auth/methods",
  tags: ["auth"],
  summary: "List the sign-in methods",
  description:
    "Gives the sign-in methods the install has beside the password, which every install has: whether it has a BankID provider, and each OIDC provider of its providers file, in the file's order, " +
    "with its id, its name and its kind; and the brands whose logo file the install serves. It gives nothing secret: no issuer, client id, client secret, key or tenant. Anyone may call it, also before sign-in.",
  output: LoginMethods,
  permission: "public",
  tool: "Gives the sign-in methods the install offers beside the password: whether it has BankID, and its OIDC providers, each with its id, name and kind.",
  writes: false,
});

/** startOidcLogin: the browser goes to the OIDC provider to sign in (issue 12, The login identity 2; plan 2.17). */
export const startOidcLogin = defineOperation({
  id: "startOidcLogin",
  method: "get",
  path: "/v1/auth/oidc/{provider}/start",
  tags: ["auth"],
  summary: "Start a sign-in with an OIDC provider",
  description:
    "Sends the browser to the OIDC provider to sign in, with 303: the authorization code flow with PKCE (S256), a state and a nonce. " +
    "The request is bound to the browser's login cookie, which the answer sets for 10 minutes, and the provider brings the browser back to completeOidcLogin within them. " +
    "At a client's authorization step the page passes the id of its request: while that request lives and this browser started it, the sign-in keeps its login cookie, names the client, and goes back to its consent page. " +
    "A provider that the install does not set up sends the browser with 303 to the login page, <origin>/login?error=oidc-not-configured, sets no cookie and keeps no request. " +
    "Only a refusal by a rule goes to the login page. A field problem, such as a query parameter that the operation does not declare, gets 400 problem details, as on every other operation, " +
    "and so do 403 origin-not-allowed, 429 too-many-requests, 500 and 503. A HEAD request gets 405: the operation writes.",
  params: OIDC_PROVIDER_PATH,
  query: z.strictObject({ authorizationRequestId: AUTHORIZATION_REQUEST_ID }),
  output: Redirect,
  status: 303,
  permission: "none",
  session: "flow",
  tool: "Starts a browser's sign-in with an OIDC provider. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});

/** completeOidcLogin: the provider brings the browser back, and the session opens for the identity that linked the account. */
export const completeOidcLogin = defineOperation({
  id: "completeOidcLogin",
  method: "get",
  path: "/v1/auth/oidc/{provider}/callback",
  tags: ["auth"],
  summary: "End a sign-in with an OIDC provider",
  description:
    "Where the OIDC provider brings the browser back: it checks the login cookie and the state, uses the request once, exchanges the code, and checks the ID token. " +
    "The account's identity, found only by the provider and the account's subject, never by an e-mail address, gets the session cookie with no second step, and the browser goes to the install's start page with 303, " +
    "or back to the client's consent page while the request whose id the start took lives. It sets a device cookie only when the browser holds none. " +
    "A refusal by a rule sends the browser with 303 to a page that shows it, with the refusal's code alone in error: the consent page, <origin>/oauth/authorize?request=<id>&error=<code>, while the request whose id the start took lives; " +
    "the login page, <origin>/login?error=<code>, otherwise. An account that no NortFox ID has linked gets oidc-account-not-linked. " +
    "No login cookie, a state that is unknown, used, past its 10 minutes, of another provider or of another browser, an error of the provider in place of a code, a code that the provider refuses and an ID token that fails a check get sign-in-failed. " +
    "A provider that the install does not set up gets oidc-not-configured, on the login page. The answer of a refusal sets no cookie. " +
    "The query's other parameters, which a provider may add, are ignored. " +
    "A field problem of the query, such as no state, a state of another form or a parameter given twice, gets 400 problem details, since no rule refused it, " +
    "and so do 403 origin-not-allowed, 429 too-many-requests, 500 and 503. A HEAD request gets 405: the operation writes.",
  params: OIDC_PROVIDER_PATH,
  query: z.strictObject({
    code: z.string().min(1).max(4096).optional().meta({ description: "The provider's authorization code, when the person signed in there." }),
    state: token("f", "The state that startOidcLogin sent to the provider, which comes back with the code."),
    iss: z.string().min(1).max(2048).optional().meta({ description: "The provider's issuer, when it names itself in its answer (RFC 9207)." }),
    error: z.string().min(1).max(256).optional().meta({ description: "The provider's error code in place of a code, such as access_denied when the person cancelled there." }),
  }),
  output: Redirect,
  status: 303,
  permission: "none",
  session: "flow",
  tool: "Ends a browser's sign-in with an OIDC provider. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
  writes: true,
});
