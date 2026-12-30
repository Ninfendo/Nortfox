// SPDX-License-Identifier: MIT

/** The committed API description. */
export const OPENAPI_JSON = new URL("../openapi.json", import.meta.url);

/** The client source that the generator writes from it. */
export const GENERATED_TS = new URL("../src/generated.ts", import.meta.url);

/** The operation map that the generator writes from it: each operation's method, path, status and permission. */
export const OPERATION_MAP_TS = new URL("../src/operation-map.ts", import.meta.url);

/** The list of redirects that the generator writes from it: the path of each operation that answers 303. */
export const REDIRECTS_TS = new URL("../src/redirects.ts", import.meta.url);
