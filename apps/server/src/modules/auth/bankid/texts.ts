// SPDX-License-Identifier: AGPL-3.0-only

// The text that the BankID app shows the person for each action (issue
// section 7, the owner's answer 7; plan F30 and 2.17), from packages/i18n's
// catalogues (bankid.app-text). Each is short and fixed: no personal data
// and no value of the change, so the person can tell what they approve. The
// provider sends it as base64 of UTF-8 with userVisibleDataFormat plaintext
// (relying-party.ts). The login's text is in Swedish, since the login page
// is. A verification's is in the person's language: the deletion's, the
// unlink's, or updateMe's by what the change holds. The name alone, the
// mobile number alone and its removal each have their own; the name with the
// mobile number or its removal has the text of a change of the NortFox ID,
// and so has a change with neither, which BankID may approve too
// (BANKID_VERIFIABLE), though it changes only the language, which needs no
// verification. The language beside a field changes nothing here.

import type { VERIFIED_CHANGE_BODIES, VerifiedChange } from "@nortfox/contract";
import { sv, translator, type Language, type Translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import type { z } from "zod";

/** The texts of each language. */
const TEXTS: Readonly<Record<Language, Translator>> = { sv: translator("sv", sv), en: translator("en", en) };

/** The login's text in the BankID app: in Swedish. */
export function loginText(): string {
  return TEXTS.sv.t("bankid.app-text.login");
}

/** updateMe's change, as the contract types it: a field that gets another name there fails the type check here. */
type UpdateMeChange = z.output<typeof VERIFIED_CHANGE_BODIES.updateMe>;

/** updateMe's text by its change: the name, whose first and last name come together, the mobile number or its removal, or both, which is a change of the NortFox ID. */
function updateText(change: object): "bankid.app-text.name" | "bankid.app-text.mobile" | "bankid.app-text.mobile-removed" | "bankid.app-text.login-data" {
  const fields = change as UpdateMeChange;
  const name = fields.firstName !== undefined;
  const mobile = fields.mobile !== undefined;
  if (name && !mobile) {
    return "bankid.app-text.name";
  }
  if (mobile && !name) {
    return fields.mobile === null ? "bankid.app-text.mobile-removed" : "bankid.app-text.mobile";
  }
  return "bankid.app-text.login-data";
}

/**
 * A verification's text in the BankID app, for the change of `operation`, in
 * `language`, the person's. Throws for an operation that BankID approves
 * none of, since the start refuses it before it asks for a text.
 */
export function verificationText(operation: VerifiedChange, change: object, language: Language): string {
  const { t } = TEXTS[language];
  switch (operation) {
    case "updateMe":
      return t(updateText(change));
    case "unlinkOidc":
      return t("bankid.app-text.unlink");
    case "deleteMe":
      return t("bankid.app-text.deletion");
    case "enrolTotp":
    case "updateTwoStep":
    case "createRecoveryCode":
    case "linkOidc":
      throw new Error(`BankID approves no ${operation}, so its order has no text.`);
  }
}
