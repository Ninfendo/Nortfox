// SPDX-License-Identifier: AGPL-3.0-only

// Writes packages/engine/src/appearance/values.ts from a local checkout of
// shadcn-ui/ui at the pinned commit (scripts/vendor/shadcn-theme-values.ts):
//
//   node scripts/vendor/write-shadcn-theme-values.ts <checkout>
//
// It prints the SHA-256 of themes.ts and of values.ts, which
// packages/engine/src/appearance/SOURCE.md records. It only reads its
// argument and calls the tested module.

import { fileURLToPath } from "node:url";
import { writeThemeValues } from "./shadcn-theme-values.ts";

const checkout = process.argv[2];
if (checkout === undefined) {
  throw new Error("Give the folder of a checkout of shadcn-ui/ui at the pinned commit.");
}
const hashes = writeThemeValues(checkout, fileURLToPath(new URL("../../packages/engine/src/appearance/values.ts", import.meta.url)));
process.stdout.write(`themes.ts ${hashes.source}\nvalues.ts ${hashes.output}\n`);
