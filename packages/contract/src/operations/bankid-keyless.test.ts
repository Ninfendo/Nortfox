// SPDX-License-Identifier: AGPL-3.0-only

// The keyless mark (slice 2f, part 3b; the owner's answer N4; plan F44; O9's
// contract half). The verification's collect and cancel are signed-in writes
// that take no idempotency key: each changes an order at most once, and a
// collect answers the order as it is, so a retry after a lost answer simply
// runs again, and an order of 10 minutes keeps no key rows. openapi.json then
// lists no Idempotency-Key header for them, their MCP tools take no
// idempotencyKey, and the generated client's call takes no key. Every other
// signed-in write still takes one.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IDEMPOTENCY_KEY_ARGUMENT, IDEMPOTENCY_KEY_HEADER } from "../idempotency-key.ts";
import { NONE, takesIdempotencyKey } from "../operation.ts";
import { REGISTRY } from "../registry.ts";
import { toolInputSchema } from "../tool-schema.ts";

/** The operations with the keyless mark. */
const KEYLESS = ["collectBankIdVerification", "cancelBankIdVerification"];

/** openapi.json, as packages/client keeps it: what pnpm openapi wrote from the registry. */
const DOCUMENT = JSON.parse(readFileSync(new URL("../../../client/openapi.json", import.meta.url), "utf8")) as {
  readonly paths: Readonly<Record<string, Readonly<Record<string, { readonly operationId: string; readonly parameters?: readonly { readonly name: string; readonly in: string }[] }>>>>;
};

/** The header parameters of each operation of openapi.json, by its id. */
const HEADERS = new Map(
  Object.values(DOCUMENT.paths).flatMap((methods) =>
    Object.values(methods).map((operation) => [operation.operationId, (operation.parameters ?? []).filter((parameter) => parameter.in === "header").map((parameter) => parameter.name)] as const),
  ),
);

/** The registry's operations that the test names, which are there. */
const keyless = REGISTRY.filter((operation) => KEYLESS.includes(operation.operationId));

describe("the keyless mark", () => {
  it("marks the verification's collect and cancel, as the registry has them", () => {
    expect(REGISTRY.filter((operation) => operation["x-nortfox"].keyless === true).map((operation) => operation.operationId)).toEqual(keyless.map((operation) => operation.operationId));
    expect(keyless.map((operation) => operation.operationId)).toContain("collectBankIdVerification");
  });

  it("lists no Idempotency-Key header for them in openapi.json, and gives their MCP tools no idempotencyKey", () => {
    for (const operation of keyless) {
      expect(HEADERS.get(operation.operationId), operation.operationId).toEqual([]);
      expect(Object.keys((toolInputSchema(operation) as { readonly properties?: object }).properties ?? {}), operation.operationId).not.toContain(IDEMPOTENCY_KEY_ARGUMENT);
    }
    // The verification's start still takes one.
    expect(HEADERS.get("startBankIdVerification")).toEqual([IDEMPOTENCY_KEY_HEADER]);
  });

  it("gives takesIdempotencyKey false for a keyless write, and true for every other signed-in write and every write with a permission", () => {
    for (const operation of REGISTRY.filter((each) => each["x-nortfox"].writes && each["x-nortfox"].permission !== NONE)) {
      expect(takesIdempotencyKey(operation), operation.operationId).toBe(!KEYLESS.includes(operation.operationId));
      expect(HEADERS.get(operation.operationId), operation.operationId).toEqual(KEYLESS.includes(operation.operationId) ? [] : [IDEMPOTENCY_KEY_HEADER]);
    }
  });
});
