// SPDX-License-Identifier: AGPL-3.0-only

// The English texts of Hantera NortFox ID, the pages of /me: each key of
// meSv.ts, in English. The type check refuses a missing key, an extra key
// and another shape of a text (types.ts), and check.ts the rest. The
// established English words are those that the issue lists under "Words",
// each marked here in a comment above its group. Every other English word is
// provisional (issue #148, open point 1).

import type { MeCatalogue } from "../types.ts";

export const meEn = {
  // The page: the heading and the sections' names are established.
  "me.page.back-to-company": "Back to {company}",
  "me.page.back-to-picker": "Back to Choose a company",
  "me.page.welcome": "Welcome {name}",
  "me.page.logout": "Log out",
  "me.page.offline": "You are offline. Changing your details needs a connection.",
  "me.page.old": "The server did not answer as expected. What is shown may be out of date.",
  "me.page.section-failed": "The server did not answer as expected. The section could not be shown.",
  "me.page.title": "Manage your NortFox ID",
  "me.page.section": "Section",
  "me.title.section": "{section} | Manage NortFox ID",
  "me.sections.personal": "Personal information",
  "me.sections.security": "Security",
  "me.sections.activity": "Account activity",
  "me.sections.privacy": "Data and privacy",
  "me.sections.terms": "Terms and conditions",
  "me.sections.about": "About NortFox ID",

  // Personal information: "Name", "Personal email", "Mobile number" and "Account settings" are established.
  "me.personal.title": "Personal information & settings",
  "me.personal.pin": "Personal identity number",
  "me.personal.pin-hidden": "The last four digits are not shown.",
  "me.personal.pin-locked": "You cannot change your personal identity number.",
  "me.personal.name": "Name",
  "me.personal.email": "Personal email",
  "me.personal.mobile": "Mobile number",
  "me.personal.missing": "Not added",
  "me.personal.settings": "Account settings",
  "me.personal.failed": "The server did not answer as expected. Your details could not be shown.",
  "me.personal.change": "Change",
  "me.personal.change-row": "Change {row}",
  "me.personal.save": "Save",
  "me.personal.remove-mobile": "Remove mobile number",
  "me.personal.email-sent": "We have sent a six-digit code to {address}. It works for 20 minutes. The old address holds until the code is right.",
  "me.personal.email-waits": "We have sent a six-digit code to {address}. It works until {time}. The old address holds until the code is right.",
  "me.personal.email-ended": "The code no longer works, and the email address is not changed. Choose Change to start again.",
  "me.personal.pin-add": "Add personal identity number",
  "me.personal.pin-recommended": "We recommend that you enter a personal identity number. It makes it possible to sign in with e-identification.",
  "me.personal.pin-intro": "The personal identity number cannot be changed afterwards. With it you can sign in with BankID, and a recovery code stops working.",
  "me.personal.pin-hint": "YYYYMMDD-NNNN",
  "me.personal.pin-malformed": "Enter the personal identity number with twelve digits, YYYYMMDD-NNNN.",
  "me.personal.pin-save": "Add",
  "me.personal.pin-added": "The next time you sign in with BankID, we ask for your password once.",

  // The verification dialog, and what a refused change says.
  "me.verify.title": "Verify your identity",
  "me.verify.intro": "Enter your password to save the change.",
  "me.verify.password-only": "This change needs your password.",
  "me.verify.password-missing": "Enter your password.",
  "me.verify.password-wrong": "The password is not right.",
  "me.verify.cancel": "Cancel",
  "me.verify.not-saved": "The change is not saved.",
  "me.refusal.too-many-attempts": "Too many attempts. Wait a while and try again.",
  "me.refusal.server-busy": "The server is busy right now. Wait a while and try again.",
  "me.refusal.verification-required": "The change must be verified. Enter your password.",
  "me.refusal.bankid-login-required": "You have not signed in with BankID. Enter your password instead.",
  "me.refusal.password-verification-required": "BankID is not enough for this change. Enter your password.",
  "me.refusal.idempotency-key-in-use": "The change is already being made. Wait a while.",
  "me.refusal.idempotency-key-reused": "The change could not be sent. Cancel and start again.",
  "me.refusal.mail-not-configured": "This installation cannot send email, so the email address cannot be changed. Contact whoever runs the installation.",
  "me.refusal.email-taken": "Another NortFox ID already has this email address.",
  "me.refusal.personal-identity-number-taken": "Another NortFox ID already has this personal identity number.",
  "me.refusal.personal-identity-number-set": "Your NortFox ID already has a personal identity number.",
  "me.refusal.first-name": "Enter a first name of at most 100 characters, on one line.",
  "me.refusal.last-name": "Enter a last name of at most 100 characters, on one line.",
  "me.refusal.email": "Enter a valid email address. Before the @ it may not have å, ä or ö.",
  "me.refusal.mobile": "Enter a mobile number of at most 50 characters, on one line.",
  "me.refusal.personal-identity-number": "The personal identity number is not valid. Check the digits.",
  "me.refusal.new-password": "Enter a password of 12 to 1024 characters.",
  "me.refusal.new-password-characters": "The password has characters that cannot be used. Enter another one.",

  // What a change did, said once it is saved.
  "me.notice.name": "The name is saved.",
  "me.notice.mobile-saved": "The mobile number is saved.",
  "me.notice.mobile-removed": "The mobile number is removed.",
  "me.notice.email": "The personal email is changed.",
  "me.notice.pin": "The personal identity number is added.",
  "me.notice.password": "The password is changed.",
  "me.notice.two-step": "The two-step verification is saved.",

  // Security: the password, and how often a sign-in asks for a code, whose choices the account activity names too.
  "me.security.password": "Change password",
  "me.security.old-password": "Current password",
  "me.security.old-password-missing": "Enter your current password.",
  "me.security.password-ends": "You are signed out everywhere else when you change the password.",
  "me.security.two-step-title": "Two-step verification",
  "me.security.two-step-legend": "Ask for the code from the app",
  "me.security.two-step-ends": "You are signed out everywhere else when you save.",
  "me.security.two-step.new_device_90_days": "On new devices, and every 90 days on a known device",
  "me.security.two-step.every_login": "At every sign-in",

  // Account activity.
  "me.activity.title": "Latest activity on your account",
  "me.activity.intro": "Here we show up to the latest 100 events on your account.",
  "me.activity.none": "No events yet.",
  "me.activity.failed": "The server did not answer as expected. The events could not be shown.",
  "me.activity.line": "{event} - {thing}",
  "me.activity.sign-in.succeeded": "Sign-in with NortFox ID",
  "me.activity.sign-in.failed": "Failed sign-in with NortFox ID",
  "me.activity.language.sv": "Language changed to Swedish",
  "me.activity.language.en": "Language changed to English",
  "me.activity.kind.sign-in-locked": "Sign-in locked",
  "me.activity.kind.verification-locked": "Verification locked",
  "me.activity.kind.recovery-locked": "Recovery locked",
  "me.activity.kind.logout": "Logout",
  "me.activity.kind.password-changed": "Password changed",
  "me.activity.kind.email-changed": "Email address changed",
  "me.activity.kind.mobile-changed": "Mobile number changed",
  "me.activity.kind.language-changed": "Language changed",
  "me.activity.kind.personal-identity-number-added": "Personal identity number added",
  "me.activity.kind.totp-changed": "Authenticator app replaced",
  "me.activity.kind.two-step-changed": "Two-step verification changed",
  "me.activity.kind.recovery-code-made": "Recovery code made",
  "me.activity.kind.recovery-code-used": "Recovery code used",
  "me.activity.kind.password-reset": "Password reset",
  "me.activity.kind.oidc-linked": "Account linked",
  "me.activity.kind.oidc-unlinked": "Account unlinked",
  "me.activity.kind.api-token-created": "API key made",
  "me.activity.kind.api-token-revoked": "API key revoked",
  "me.activity.kind.consent-given": "A program got access",
  "me.activity.kind.consent-revoked": "The program's access revoked",
  "me.activity.kind.mcp-token-revoked": "The program's key revoked",
  "me.activity.kind.refresh-token-reused": "A reused key stopped",
  "me.activity.kind.company-created": "Company made",
  "me.activity.kind.company-left": "Left a company",

  "me.activity.application.mcp-client": "MCP client",
  "me.activity.application.compatible-client": "Integration",
  "me.activity.client-name": "“{name}”",
  "me.activity.account": "{provider}, {label}",

  // Data and privacy.
  "me.privacy.notice": "Privacy notice",
  "me.privacy.intro": "Here you can read how your personal data is handled. The privacy notice comes from whoever runs this installation of NortFox.",
  "me.privacy.read": "Read the full privacy notice",

  // Terms and conditions.
  "me.terms.intro": "Here you find the terms for using NortFox. They come from whoever runs this installation.",
  "me.terms.read": "Read the terms",

  // About NortFox ID.
  "me.about.what":
    "NortFox ID is your personal account in NortFox. It is mainly tied to you as a person rather than to your company. By keeping everything in one place, you do not have to keep track of different sign-ins, even if you work in several companies.",
  "me.about.yours": "You use NortFox ID to sign in and manage your personal information.",
} as const satisfies MeCatalogue;
