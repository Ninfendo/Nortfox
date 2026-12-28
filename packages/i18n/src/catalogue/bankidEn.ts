// SPDX-License-Identifier: AGPL-3.0-only

// The English texts of the BankID view: each key of bankidSv.ts, in
// English. The type check refuses a missing key, an extra key and another
// shape of a text (types.ts), and check.ts the rest.

import type { BankIdCatalogue } from "../types.ts";

export const bankidEn = {
  // BankID's own words, word for word from the same page, with its curly
  // apostrophe in RFA8 and its straight one in RFA17A.
  "bankid-view.rfa1": "Start your BankID app.",
  "bankid-view.rfa3": "The action was cancelled. Please try again.",
  "bankid-view.rfa4": "An identification or signature is already in progress for your personal identity number. Please try again.",
  "bankid-view.rfa5": "Something went wrong. Please try again.",
  "bankid-view.rfa6": "The action was cancelled.",
  "bankid-view.rfa8": "The BankID app is not responding. Please check that it’s started and that you have internet access. Try again.",
  "bankid-view.rfa9": "Enter your security code in the BankID app and select Identify or Sign.",
  "bankid-view.rfa13": "Trying to start your BankID app.",
  "bankid-view.rfa15a": "Searching for BankID. Make sure you have a valid BankID on this computer. If you have a BankID on card, please insert the card into your card reader.",
  "bankid-view.rfa15b": "Searching for BankID. Make sure you have a valid BankID on this device.",
  "bankid-view.rfa16": "Your BankID is blocked or too old. Please use another BankID or get a new one from your bank.",
  "bankid-view.rfa17a": "You don't seem to have the BankID app/program. Please install it and get a BankID from your bank.",
  "bankid-view.rfa17b": "Failed to scan the QR code. Start the BankID app and scan the QR code.",
  "bankid-view.rfa21": "An identification or signing is in progress.",
  "bankid-view.rfa22": "Something went wrong. Please try again.",

  // NortFox's own words; the Swedish ones are the owner's.
  "bankid-view.too-many-requests": "Too many attempts right now. The page tries again by itself.",

  // NortFox's own words, provisional.
  "bankid-view.update-app": "Update the BankID app to the latest version, then try again.",
  "bankid-view.unknown-person": "No NortFox ID has this personal identity number. Sign in another way and add the number under Manage NortFox ID.",
  "bankid-view.qr-code": "QR code for BankID. Press to show it in full screen.",
  "bankid-view.full-screen": "QR code for BankID in full screen",
  "bankid-view.full-screen-code": "QR code for BankID. Press to close the full screen.",
  "bankid-view.time-left": "Time left {time}",
  "bankid-view.extend": "Extend the time",
  "bankid-view.minutes-left": { one: "{count} minute left.", other: "{count} minutes left." },
  "bankid-view.seconds-left": "{count} seconds left.",
  "bankid-view.last-seconds": "30 seconds left. Choose Extend the time to get more time.",
  "bankid-view.time-out": "The time for the QR code has run out.",
  "bankid-view.scan-help": "Help with scanning the QR code",
  "bankid-view.scan-help-text": "Open the BankID app on your phone and choose to scan the QR code. Hold the phone at arm's length from the code.",
  "bankid-view.start-app": "Start the BankID app",
  "bankid-view.use-this-device": "Open BankID on this device",
  "bankid-view.use-other-device": "Use BankID on another device",
  "bankid-view.password-step": "Verify with your password",
  "bankid-view.password-intro": "Enter your password to verify the activation of e-identification.",
  "bankid-view.verify": "Verify",
} as const satisfies BankIdCatalogue;
