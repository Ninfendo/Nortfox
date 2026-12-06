// SPDX-License-Identifier: AGPL-3.0-only

// A module that a browser test loads anew, with the query ?fresh, which
// Vite takes as another module: so the test sees what the module does as it
// loads, such as in a browser that lacks a built-in. The test reads what it
// exports as unknown and checks it.
declare module "*?fresh" {
  const loaded: unknown;
  export default loaded;
}
