// SPDX-License-Identifier: AGPL-3.0-only

// The words of Kontoaktivitet's events (issue #148; plan G14): one map for
// each set of values that an event's line shows, from the value to its text
// in packages/i18n. Each map holds every value of the client's type, but
// for those that no line shows, which its type leaves out by name. So a
// value that the contract adds, and the map lacks, fails the type check, and
// the server's own test asks for its words in both languages
// (apps/server/src/modules/users/account-event-words.test.ts). The screen
// writes them with its translator's text(), since lint takes no key that is
// built at run time.

import type { AccountEvent, AccountEventDetails, Profile } from "@nortfox/client";
import { message, type AnyTextKey, type Message, type Translator } from "@nortfox/i18n";

type Words<Value extends string> = Readonly<Record<Value, Message<AnyTextKey>>>;

/** The kinds of event that the page lists. It asks for the short list, which has no logout (activity-page.tsx). */
export type ListedKind = Exclude<AccountEvent["kind"], "logout">;

/** What happened, but for a sign-in. A change of Språk has these words only when the event names no language that the page knows. */
const KIND_WORDS = {
  "sign-in-locked": message("me.activity.kind.sign-in-locked"),
  "verification-locked": message("me.activity.kind.verification-locked"),
  "recovery-locked": message("me.activity.kind.recovery-locked"),
  "password-changed": message("me.activity.kind.password-changed"),
  "password-reset": message("me.activity.kind.password-reset"),
  "email-changed": message("me.activity.kind.email-changed"),
  "mobile-changed": message("me.activity.kind.mobile-changed"),
  "language-changed": message("me.activity.kind.language-changed"),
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
} as const satisfies Words<Exclude<ListedKind, "sign-in">>;

/** A sign-in, by how it went. The page lists one that succeeded only when it was on a new device, as the words say, and one that failed says so. */
const SIGN_IN_WORDS = {
  succeeded: message("me.activity.sign-in.succeeded"),
  failed: message("me.activity.sign-in.failed"),
} as const satisfies Words<NonNullable<AccountEventDetails["outcome"]>>;

/** A change of Språk, by the new value, which the words name. */
const LANGUAGE_WORDS = {
  sv: message("me.activity.language.sv"),
  en: message("me.activity.language.en"),
} as const satisfies Words<NonNullable<AccountEventDetails["language"]>>;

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

/**
 * What happened, in words. A sign-in with no outcome, which the server never
 * gives, reads as one that succeeded. A change of Språk that names no
 * language, or one that this page does not know, says only that it changed:
 * the language's code alone would not say what happened.
 */
export function eventWords(texts: Translator<AnyTextKey>, { kind, details: { language, outcome } }: AccountEvent): string {
  if (kind === "sign-in") {
    return wordOf(texts, SIGN_IN_WORDS, outcome ?? "succeeded");
  }
  if (kind === "language-changed" && language !== undefined && Object.hasOwn(LANGUAGE_WORDS, language)) {
    return texts.text(LANGUAGE_WORDS[language]);
  }
  return wordOf(texts, KIND_WORDS, kind);
}
