// SPDX-License-Identifier: AGPL-3.0-only

// A browser that the build's target takes, but that lacks a built-in which
// the test's Chromium has. Vite's default target goes back to Chrome and
// Edge 111, Firefox 114 and Safari 16.4: URL.parse came only in Chrome 126,
// Firefox 126 and Safari 18, and Array.prototype.toSorted in Firefox 115.

/**
 * Takes the built-in `name` away from `owner`, as such a browser lacks it,
 * and gives back what puts it back. A test's beforeEach returns that, so the
 * built-in is back once the test ends, also when it fails.
 */
export function lacking(owner: object, name: string): () => void {
  const held = Object.getOwnPropertyDescriptor(owner, name);
  if (held === undefined || !Reflect.deleteProperty(owner, name) || name in owner) {
    throw new Error(`The test cannot take ${name} away.`);
  }
  return () => {
    Object.defineProperty(owner, name, held);
  };
}
