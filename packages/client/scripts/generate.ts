// SPDX-License-Identifier: MIT

// Writes src/generated.ts, src/operation-map.ts and src/redirects.ts from
// openapi.json. Run it through `pnpm openapi`.

import { readFileSync, writeFileSync } from "node:fs";
import { GENERATED_TS, OPENAPI_JSON, OPERATION_MAP_TS, REDIRECTS_TS } from "./files.ts";
import { generateClient, generateOperationMap, generateRedirects } from "./generator.ts";

const document: unknown = JSON.parse(readFileSync(OPENAPI_JSON, "utf8"));
writeFileSync(GENERATED_TS, generateClient(document));
writeFileSync(OPERATION_MAP_TS, generateOperationMap(document));
writeFileSync(REDIRECTS_TS, generateRedirects(document));
console.log("Wrote packages/client/src/generated.ts, packages/client/src/operation-map.ts and packages/client/src/redirects.ts");
