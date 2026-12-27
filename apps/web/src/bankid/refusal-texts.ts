// SPDX-License-Identifier: AGPL-3.0-only

// What the BankID view says once an order has ended (issue #153, sections 6
// and 9; docs/design/screens/login.md, section 4), and in which look: the
// time-out, BankID's message for the hint code that the order failed with
// (status-texts.ts), and the text of the refusal or of the server's failure
// that ended it.
//
// The view has its own text for the refusals that a person can meet. An
// order that NortFox failed, as at a start in another tab, and one that is
// unknown, used or past its end show the login's failure text, which names
// no cause, where the server's own names them all. 502 bankid-failed is
// BankID's error or silence, and the answer does not tell which: RFA5 and
// RFA22 have the same words. Every other refusal shows the server's text.

import type { Problem } from "@nortfox/client";
import { message, type BankIdTextKey, type Message, type TextKey } from "@nortfox/i18n";
import { messageOf, type FormMessage } from "../login/login-form.tsx";
import { refusalSaid } from "../shared/said.ts";
import type { BankIdTexts } from "./texts.ts";
import { failedText, type Way } from "./status-texts.ts";
import type { OrderEnd } from "./use-order.ts";

type Text = Message<TextKey | BankIdTextKey>;

/** The login's failure text, which names no cause. */
const SIGN_IN_FAILED: Text = message("oidc-login-refusal.sign-in-failed");

const RFA5: Text = message("bankid-view.rfa5");

/** The view's own text of a refusal, by the problem's code. */
const REFUSALS: ReadonlyMap<string, Text> = new Map<string, Text>([
  ["sign-in-failed", SIGN_IN_FAILED],
  ["bankid-unknown-person", message("bankid-view.unknown-person")],
  ["bankid-already-in-progress", message("bankid-view.rfa4")],
  ["bankid-failed", RFA5],
  // Once a start has found BankID down three times in a row (use-order.ts).
  ["bankid-unavailable", RFA5],
]);

/** The message of a refusal: it ended the order, so also a 503's asks nobody to wait. */
function refusedMessage(problem: Problem, texts: BankIdTexts): FormMessage {
  const own = REFUSALS.get(problem.code);
  return { look: "refusal", text: own === undefined ? refusalSaid(problem) : texts.text(own) };
}

/** What shows in the place of an order that has ended. */
export function endedMessage(end: OrderEnd, way: Way, texts: BankIdTexts): FormMessage {
  const failed: FormMessage = { look: "refusal", text: texts.text(SIGN_IN_FAILED) };
  switch (end.why) {
    case "time-out":
      return { look: "warning", text: texts.t("bankid-view.time-out") };
    case "used":
      return failed;
    case "failed":
      return end.hintCode === undefined ? failed : { look: "refusal", text: texts.text(failedText(end.hintCode, way)) };
    case "call":
      // messageOf gives none for a 401, which none of BankID's calls gets.
      return end.failure.kind === "refused" ? refusedMessage(end.failure.problem, texts) : (messageOf(end.failure) ?? failed);
  }
}
