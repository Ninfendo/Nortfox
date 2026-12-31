// SPDX-License-Identifier: AGPL-3.0-only

// Whether the page runs on a phone or a tablet, or on a computer (issue #153,
// section 9, "Which way comes first"). It chooses BankID's first way, one of
// two texts and the form of the link that opens the BankID app. A person whose
// device it reads wrongly switches the way in the view, so it guards nothing.
// The login page reads it too, so it is in the web app's first file.
//
// The server names a device to its person by a check of its own
// (apps/server/src/auth/device-kind.ts), which serves another purpose and may
// answer another way for the same browser.

/** What a Chromium browser says of itself: TypeScript's DOM types do not hold it, since the other browsers have none. */
interface SaysOfItself {
  readonly userAgentData?: { readonly mobile?: boolean } | undefined;
}

/** Whether the page runs on a phone or a tablet: by the user agent; an iPad gives a Mac's, whose own screen takes no fingers. */
export function isPhoneOrTablet(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  return /Android|iPhone|iPad/u.test(userAgent) || (userAgent.includes("Macintosh") && maxTouchPoints > 1) || (navigator as SaysOfItself).userAgentData?.mobile === true;
}
