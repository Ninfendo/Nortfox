// SPDX-License-Identifier: AGPL-3.0-only

// What a refused change of the pages of /me says (docs/design/screens/
// profile.md; plan 2.19, G24; issue #148): NortFox's own text for each code
// that the pages' operations can answer, never the server's detail. A 400
// says it by the field that it points at, and so does a verification that
// failed, whose field is the password's or the code's, or the BankID order's:
// its text is that of every order that failed. A change that is refused for
// its order points where a wrong password does, so its dialog knows which
// proof it sent (verify-dialog.tsx). A new password says
// by the code too what is wrong: that its length is, or its characters. So
// each part of slice 2g adds here the codes and the fields of the operations
// that it calls.

import type { FieldProblem, Problem } from "@nortfox/client";
import { message, type AnyTextKey, type Message } from "@nortfox/i18n";

/** A text of the pages of /me, in no language yet. */
type Text = Message<AnyTextKey>;

/** By the code of a rule's refusal. */
const BY_CODE = new Map<string, Text>([
  ["too-many-attempts", message("me.refusal.too-many-attempts")],
  ["server-busy", message("me.refusal.server-busy")],
  ["verification-required", message("me.refusal.verification-required")],
  ["bankid-login-required", message("me.refusal.bankid-login-required")],
  ["password-verification-required", message("me.refusal.password-verification-required")],
  ["bankid-failed", message("me.verify.bankid-failed")],
  ["bankid-already-in-progress", message("me.refusal.bankid-already-in-progress")],
  ["bankid-unavailable", message("me.refusal.bankid-unavailable")],
  ["bankid-not-configured", message("me.refusal.bankid-not-configured")],
  ["idempotency-key-in-use", message("me.refusal.idempotency-key-in-use")],
  ["idempotency-key-reused", message("me.refusal.idempotency-key-reused")],
  ["mail-not-configured", message("me.refusal.mail-not-configured")],
  ["email-taken", message("me.refusal.email-taken")],
  ["personal-identity-number-taken", message("me.refusal.personal-identity-number-taken")],
  ["personal-identity-number-set", message("me.refusal.personal-identity-number-set")],
  ["oidc-not-configured", message("me.refusal.oidc-not-configured")],
  ["oidc-link-not-found", message("me.refusal.oidc-link-not-found")],
  ["oidc-link-failed", message("me.refusal.oidc-link-failed")],
  ["oidc-account-taken", message("me.refusal.oidc-account-taken")],
  ["oidc-provider-linked", message("me.refusal.oidc-provider-linked")],
  ["identity-has-memberships", message("me.refusal.identity-has-memberships")],
]);

/** By the field that a verification-failed points at: for a password in a change's verification, the whole verification. */
const NOT_VERIFIED = new Map<string, Text>([
  ["/verification", message("me.verify.password-wrong")],
  ["/password", message("me.verify.password-wrong")],
  ["/oldPassword", message("me.verify.password-wrong")],
  ["/code", message("recovery.email-code-wrong")],
  ["/orderId", message("me.verify.bankid-failed")],
]);

/** By the field that a 400 points at, or by the field and the code. */
const NOT_VALID = new Map<string, Text>([
  ["/firstName", message("me.refusal.first-name")],
  ["/lastName", message("me.refusal.last-name")],
  ["/email", message("me.refusal.email")],
  ["/mobile", message("me.refusal.mobile")],
  ["/personalIdentityNumber", message("me.refusal.personal-identity-number")],
  ["/newPassword", message("me.refusal.new-password")],
  ["/newPassword invalid-value", message("me.refusal.new-password-characters")],
]);

/** What a 400 says of one field. */
const notValid = ({ pointer, code }: FieldProblem): Text | undefined => NOT_VALID.get(`${pointer} ${code}`) ?? NOT_VALID.get(pointer);

/** The page's own text of a refusal, or undefined for one that these pages' operations never give. */
export function refusalText({ code, pointer, errors = [] }: Problem): Text | undefined {
  if (code === "verification-failed") {
    return NOT_VERIFIED.get(pointer ?? "");
  }
  return BY_CODE.get(code) ?? errors.map(notValid).find((text) => text !== undefined);
}

/** What a refusal says of the field at `pointer`, on the field, or undefined when it does not point at it. A 400 can point at more fields than one. */
export function fieldText(problem: Problem, pointer: string): Text | undefined {
  const invalid = problem.errors?.find((one) => one.pointer === pointer);
  return problem.pointer === pointer ? refusalText(problem) : invalid && notValid(invalid);
}
