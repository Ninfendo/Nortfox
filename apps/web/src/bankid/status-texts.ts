// SPDX-License-Identifier: AGPL-3.0-only

// Which text the BankID view shows for a hint code (issue #153, section 9;
// docs/design/screens/login.md, section 4): BankID's recommended user
// message for each code, by the way that the person uses the app, as data.
// BankID adds codes without notice, so a code that is not listed has a
// message too: one for an order that waits, and one for an order that
// failed. The refusals and the failures of a call are refusal-texts.ts's.

import { message, type BankIdTextKey, type Message } from "@nortfox/i18n";

/** How the person uses the BankID app: on another device, which scans the QR code, or on this one, a computer or a phone or tablet. */
export type Way = "other-device" | "this-computer" | "this-phone";

/** A hint code's message on each way that the table lists it for. */
type Row = Readonly<Partial<Record<Way, Message<BankIdTextKey>>>>;

/** The same message on this device, whichever that is. */
const here = (text: Message<BankIdTextKey>): Row => ({ "this-computer": text, "this-phone": text });

/** The same message on every way. */
const everywhere = (text: Message<BankIdTextKey>): Row => ({ "other-device": text, ...here(text) });

const RFA1 = message("bankid-view.rfa1");
const RFA21 = message("bankid-view.rfa21");
const RFA22 = message("bankid-view.rfa22");

/** An order that BankID has not told of yet. */
const FIRST: Readonly<Record<Way, Message<BankIdTextKey>>> = { "other-device": RFA1, "this-computer": message("bankid-view.rfa13"), "this-phone": message("bankid-view.rfa13") };

/** An order that waits. Maps, and not objects: a code comes from outside, and every object has names of its own. */
const PENDING: ReadonlyMap<string, Row> = new Map([
  ["outstandingTransaction", FIRST],
  ["noClient", everywhere(RFA1)],
  ["started", { "this-computer": message("bankid-view.rfa15a"), "this-phone": message("bankid-view.rfa15b") }],
  ["userSign", everywhere(message("bankid-view.rfa9"))],
  ["processing", everywhere(RFA21)],
]);

/** An order that failed. startFailed shows on the way of another device only after a scan, or in an answer that was already on its way when the display time ran out (use-order.ts). */
const FAILED: ReadonlyMap<string, Row> = new Map([
  ["expiredTransaction", everywhere(message("bankid-view.rfa8"))],
  ["certificateErr", everywhere(message("bankid-view.rfa16"))],
  ["userCancel", everywhere(message("bankid-view.rfa6"))],
  ["cancelled", everywhere(message("bankid-view.rfa3"))],
  ["startFailed", { "other-device": message("bankid-view.rfa17b"), ...here(message("bankid-view.rfa17a")) }],
  ["notSupportedByUserApp", everywhere(message("bankid-view.update-app"))],
]);

/** The message of an order that waits, by BankID's last hint code, or by none before the first. */
export function pendingText(hintCode: string | undefined, way: Way): Message<BankIdTextKey> {
  return hintCode === undefined ? FIRST[way] : (PENDING.get(hintCode)?.[way] ?? RFA21);
}

/** The message of an order that failed, by the hint code that BankID gave. */
export function failedText(hintCode: string, way: Way): Message<BankIdTextKey> {
  return FAILED.get(hintCode)?.[way] ?? RFA22;
}
