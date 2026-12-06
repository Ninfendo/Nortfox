// SPDX-License-Identifier: AGPL-3.0-only

// The browser's URL parser, in every browser that the build's target takes.
// URL.parse came only in Chrome 126, Firefox 126 and Safari 18, and Vite's
// default target goes back to Chrome and Edge 111, Firefox 114 and Safari
// 16.4, so the app reads an address with the URL constructor, which each of
// them has. It only reads an address: it loads nothing and goes nowhere.

/** The address that the browser reads from `text`, against `base` when one is given, as URL.parse gives it: null when the text is no address. */
export function parseUrl(text: string, base?: string): URL | null {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
}
