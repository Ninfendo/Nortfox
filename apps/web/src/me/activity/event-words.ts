// SPDX-License-Identifier: AGPL-3.0-only

// The words of Kontoaktivitet's events (issue #148; plan G14): one map for
// each set of values that the contract gives, from the value to its text in
// packages/i18n. Each map holds every value of the client's type, so a value
// that the contract adds, and the map lacks, fails the type check, and the
// server's own test asks for its words in both languages
// (apps/server/src/modules/users/account-event-words.test.ts). The second
// step is the one exception, since the client gives it as text: its map is
// held to the catalogue's keys by event-words.browser.test.ts. The screen
// writes them with its translator's text(), since lint takes no key that is
// built at run time. The scopes' words are the consent page's
// (oauth/scope-labels.ts).

import type { AccountEvent, AccountEventDetails, Me, Session } from "@nortfox/client";
import { message, type AnyTextKey, type Message, type Translator } from "@nortfox/i18n";

type Words<Value extends string> = Readonly<Record<Value, Message<AnyTextKey>>>;

/** What happened. */
export const KIND_WORDS = {
  "sign-in": message("me.activity.kind.sign-in"),
  "sign-in-locked": message("me.activity.kind.sign-in-locked"),
  "verification-locked": message("me.activity.kind.verification-locked"),
  "recovery-locked": message("me.activity.kind.recovery-locked"),
  logout: message("me.activity.kind.logout"),
  "password-changed": message("me.activity.kind.password-changed"),
  "password-reset": message("me.activity.kind.password-reset"),
  "email-changed": message("me.activity.kind.email-changed"),
  "mobile-changed": message("me.activity.kind.mobile-changed"),
  "personal-identity-number-added": message("me.activity.kind.personal-identity-number-added"),
  "totp-changed": message("me.activity.kind.totp-changed"),
  "two-step-changed": message("me.activity.kind.two-step-changed"),
  "recovery-code-made": message("me.activity.kind.recovery-code-made"),
  "recovery-code-used": message("me.activity.kind.recovery-code-used"),
  "oidc-linked": message("me.activity.kind.oidc-linked"),
  "oidc-unlinked": message("me.activity.kind.oidc-unlinked"),
  "api-token-created": message("me.activity.kind.api-token-created"),
  "api-token-revoked": message("me.activity.kind.api-token-revoked"),
  "consent-given": message("me.activity.kind.consent-given"),
  "consent-revoked": message("me.activity.kind.consent-revoked"),
  "mcp-token-revoked": message("me.activity.kind.mcp-token-revoked"),
  "refresh-token-reused": message("me.activity.kind.refresh-token-reused"),
  "company-created": message("me.activity.kind.company-created"),
  "company-left": message("me.activity.kind.company-left"),
} as const satisfies Words<AccountEvent["kind"]>;

/** How a sign-in went. */
export const OUTCOME_WORDS = {
  succeeded: message("me.activity.outcome.succeeded"),
  failed: message("me.activity.outcome.failed"),
} as const satisfies Words<NonNullable<AccountEventDetails["outcome"]>>;

/** How a person signed in. An account of a provider shows by its name, so its word is for an event that names no provider. */
export const METHOD_WORDS = {
  "password-email": message("me.activity.method.password-email"),
  "password-personnummer": message("me.activity.method.password-personnummer"),
  bankid: message("me.activity.method.bankid"),
  oidc: message("me.activity.method.oidc"),
} as const satisfies Words<Session["method"]>;

/** The second step of a sign-in. The client gives the values as text, so no type holds this map: a test does (event-words.browser.test.ts). */
export const SECOND_STEP_WORDS = {
  totp: message("me.activity.second-step.totp"),
  "known-device": message("me.activity.second-step.known-device"),
} as const satisfies Words<"totp" | "known-device">;

/** Where the person acted. */
export const APPLICATION_WORDS = {
  web: message("me.activity.application.web"),
  "mcp-client": message("me.activity.application.mcp-client"),
} as const satisfies Words<NonNullable<AccountEventDetails["application"]>>;

/** The step of a sign-in that a lock stopped. */
export const STEP_WORDS = {
  password: message("me.activity.step.password"),
  totp: message("me.activity.step.totp"),
} as const satisfies Words<NonNullable<AccountEventDetails["step"]>>;

/** The kind of token that an MCP client revoked. */
export const TOKEN_WORDS = {
  access: message("me.activity.token.access"),
  refresh: message("me.activity.token.refresh"),
} as const satisfies Words<NonNullable<AccountEventDetails["token"]>>;

/** The two-step choice, in Säkerhet's words. */
export const TWO_STEP_WORDS = {
  new_device_90_days: message("me.security.two-step.new_device_90_days"),
  every_login: message("me.security.two-step.every_login"),
} as const satisfies Words<Me["twoStep"]>;

/** The text of a value; the value itself when the page has no words for it, as when the server is newer than the tab. */
export function wordOf(texts: Translator<AnyTextKey>, words: Words<string>, value: string): string {
  const word = Object.hasOwn(words, value) ? words[value] : undefined;
  return word === undefined ? value : texts.text(word);
}
