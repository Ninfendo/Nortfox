// SPDX-License-Identifier: AGPL-3.0-only

// The key in the address of an authenticator app's secret (otpauth://), for
// a person who cannot scan the QR code (docs/design/rules.md, section 3):
// the invitation page and the card "Autentiseringsapp" show it as text.
//
// No regular expression reads the key: the browser keeps the text of the
// last match (RegExp.input) for as long as the page lives, or until another
// one matches, and the key must go with its view.

/** How many characters of the key stand together. */
const GROUP = 4;

/** The key of an otpauth URI, and the same in groups of four, whose lines break at the spaces between them; both empty when the URI holds none. */
export function authenticatorKeyOf(uri: string): { readonly key: string; readonly grouped: string } {
  const key = new URLSearchParams(uri.slice(uri.indexOf("?") + 1)).get("secret") ?? "";
  const groups = Array.from({ length: Math.ceil(key.length / GROUP) }, (_, index) => key.slice(index * GROUP, (index + 1) * GROUP));
  return { key, grouped: groups.join(" ") };
}
