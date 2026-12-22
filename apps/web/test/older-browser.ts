// SPDX-License-Identifier: AGPL-3.0-only

// A browser that lacks a built-in which the test's Chromium has. URL.parse,
// for one, came only in Chrome 126, Firefox 126 and Safari 18, past the
// browsers that the web app supports: Chrome and Edge 111, Safari 16.4 and
// Firefox 128 (the build's target in apps/web/vite.config.ts;
// deploy/README.md, The browsers).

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
