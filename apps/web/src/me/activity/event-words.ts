// SPDX-License-Identifier: AGPL-3.0-only

// The words of Kontoaktivitet's events (issue #148; plan G14): one map for
// each set of values that an event's line shows, from the value to its text
// in packages/i18n. Each map holds every value of the client's type, so a
// value that the contract adds, and the map lacks, fails the type check, and
// the server's own test asks for its words in both languages
// (apps/server/src/modules/users/account-event-words.test.ts). The screen
// writes them with its translator's text(), since lint takes no key that is
// built at run time.

import type { AccountEvent, AccountEventDetails, Profile } from "@nortfox/client";
import { message, type AnyTextKey, type Message, type Translator } from "@nortfox/i18n";

type Words<Value extends string> = Readonly<Record<Value, Message<AnyTextKey>>>;

/** What happened, but for a sign-in. */
const KIND_WORDS = {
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
} as const satisfies Words<Exclude<AccountEvent["kind"], "sign-in">>;

/** A sign-in, by how it went: one that failed says so in words. */
const SIGN_IN_WORDS = {
  succeeded: message("me.activity.sign-in.succeeded"),
  failed: message("me.activity.sign-in.failed"),
} as const satisfies Words<NonNullable<AccountEventDetails["outcome"]>>;

/** Where a sign-in was made. One on the web says nothing of it (event-line.tsx). */
export const APPLICATION_WORDS = {
  "mcp-client": message("me.activity.application.mcp-client"),
  "compatible-client": message("me.activity.application.compatible-client"),
} as const satisfies Words<Exclude<NonNullable<AccountEventDetails["application"]>, "web">>;

/** The two-step choice, in Säkerhet's words. */
export const TWO_STEP_WORDS = {
  new_device_90_days: message("me.security.two-step.new_device_90_days"),
  every_login: message("me.security.two-step.every_login"),
} as const satisfies Words<Profile["twoStep"]>;

/** The text of a value; the value itself when the page has no words for it, as when the server is newer than the tab. */
export function wordOf(texts: Translator<AnyTextKey>, words: Words<string>, value: string): string {
  const word = Object.hasOwn(words, value) ? words[value] : undefined;
  return word === undefined ? value : texts.text(word);
}

/** What happened, in words. A sign-in with no outcome, which the server never gives, has the words that say none. */
export const eventWords = (texts: Translator<AnyTextKey>, { kind, details }: AccountEvent): string =>
  kind === "sign-in" ? wordOf(texts, SIGN_IN_WORDS, details.outcome ?? "succeeded") : wordOf(texts, KIND_WORDS, kind);
