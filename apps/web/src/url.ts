// SPDX-License-Identifier: AGPL-3.0-only

// The browser's URL parser, in every browser that the web app supports:
// Chrome and Edge 111, Safari 16.4 and Firefox 128 (the build's target in
// apps/web/vite.config.ts; deploy/README.md, The browsers). URL.parse came
// only in Chrome 126, Firefox 126 and Safari 18, so the app reads an address
// with the URL constructor, which each of them has. It only reads an
// address: it loads nothing and goes nowhere.

/** The address that the browser reads from `text`, against `base` when one is given, as URL.parse gives it: null when the text is no address. */
export function parseUrl(text: string, base?: string): URL | null {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
}
