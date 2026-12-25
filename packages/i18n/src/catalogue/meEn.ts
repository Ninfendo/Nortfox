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
  "me.page.title": "Manage your NortFox ID",
  "me.page.section": "Section",
  "me.title.section": "{section} | Manage NortFox ID",
  "me.sections.personal": "Personal information",
  "me.sections.activity": "Account activity",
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

  // The two-step choice, which the account activity names too.
  "me.security.two-step": "Ask for the code from the app",
  "me.security.two-step.new_device_90_days": "On new devices, and every 90 days on a known device",
  "me.security.two-step.every_login": "At every sign-in",

  // Account activity.
  "me.activity.intro": "The latest 100 events of your NortFox ID, in all companies. Newest first.",
  "me.activity.none": "No events yet.",
  "me.activity.failed": "The server did not answer as expected. The events could not be shown.",
  "me.activity.time": "Time",
  "me.activity.event": "Event",
  "me.activity.details": "Details",
  "me.activity.kind.sign-in": "Sign-in with NortFox ID",
  "me.activity.kind.sign-in-locked": "Sign-in locked",
  "me.activity.kind.verification-locked": "Verification locked",
  "me.activity.kind.recovery-locked": "Recovery locked",
  "me.activity.kind.logout": "Logout",
  "me.activity.kind.password-changed": "Password changed",
  "me.activity.kind.email-changed": "Email address changed",
  "me.activity.kind.mobile-changed": "Mobile number changed",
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
  "me.activity.term.method": "Identification",
  "me.activity.term.second-step": "Second step",
  "me.activity.term.application": "Application",
  "me.activity.term.ip-address": "IP address",
  "me.activity.term.step": "Step",
  "me.activity.term.lock-ends": "The lock ends",
  "me.activity.term.lock-ended": "The lock ended",
  "me.activity.term.company": "Company",
  "me.activity.term.name": "Name",
  "me.activity.term.scopes": "Permissions",
  "me.activity.term.token": "Key",
  "me.activity.term.account": "Account",
  "me.activity.outcome.succeeded": "Succeeded",
  "me.activity.outcome.failed": "Failed",
  "me.activity.method.password-email": "Password",
  "me.activity.method.password-personnummer": "Password",
  "me.activity.method.bankid": "BankID",
  "me.activity.method.oidc": "Linked account",
  "me.activity.second-step.totp": "Code from the app",
  "me.activity.second-step.known-device": "Known device",
  "me.activity.second-step.none": "None",
  "me.activity.application.web": "Web",
  "me.activity.application.mcp-client": "MCP client",
  "me.activity.client-name": "“{name}”",
  "me.activity.account": "{provider}, {label}",
  "me.activity.step.password": "Password",
  "me.activity.step.totp": "Code from the app",
  "me.activity.token.access": "Access key",
  "me.activity.token.refresh": "Refresh key",

  // About NortFox ID.
  "me.about.what":
    "NortFox ID is your personal account in NortFox. It is mainly tied to you as a person rather than to your company. By keeping everything in one place, you do not have to keep track of different sign-ins, even if you work in several companies.",
  "me.about.yours": "You use NortFox ID to sign in and manage your personal information.",
} as const satisfies MeCatalogue;
