// SPDX-License-Identifier: AGPL-3.0-only

// The key in the address of an authenticator app's secret (otpauth://), for
// a person who cannot scan the QR code (docs/design/rules.md, section 3):
// the invitation page and the card "Autentiseringsapp" show it as text.

/** The key of an otpauth URI, and the same in groups of four, whose lines break at the spaces between them; both empty when the URI holds none. */
export function authenticatorKeyOf(uri: string): { readonly key: string; readonly grouped: string } {
  const key = new URLSearchParams(uri.slice(uri.indexOf("?") + 1)).get("secret") ?? "";
  return { key, grouped: key.replace(/(.{4})(?=.)/gu, "$1 ") };
}
