// SPDX-License-Identifier: AGPL-3.0-only

// The refusals of BankID's errors in the contract (slice 2f, part 3b; issue
// section 6 and its API; plan F27 and F28; S4's contract half). The bankId
// mark of an operation adds 502 bankid-failed to its refusals, and for a
// start 503 bankid-unavailable with Retry-After, whose text names BankID's
// maintenance; the sign-in's start names the busy server beside it, since it
// runs before sign-in. The registry guard allows the mark only on the two
// starts and the two collects. A hint code is letters, 1 to 64.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineOperation, type Operation } from "../operation.ts";
import { REGISTRY } from "../registry.ts";
import { registryProblems } from "../registry-guard.ts";
import { BankIdLoginStatus } from "./auth.ts";
import { BankIdVerificationStatus } from "./me.ts";

/** openapi.json, as packages/client keeps it: what pnpm openapi wrote from the registry. */
const DOCUMENT = JSON.parse(readFileSync(new URL("../../../client/openapi.json", import.meta.url), "utf8")) as {
  readonly paths: Readonly<Record<string, Readonly<Record<string, { readonly operationId: string; readonly responses: Readonly<Record<string, { readonly description: string; readonly headers?: object }>> }>>>>;
};

/** Each operation of openapi.json by its id, with the answers it lists. */
const LISTED = new Map(
  Object.values(DOCUMENT.paths).flatMap((methods) => Object.values(methods).map((operation) => [operation.operationId, operation.responses] as const)),
);

const STARTS = ["startBankIdVerification", "startBankIdLogin"];
const COLLECTS = ["collectBankIdVerification", "collectBankIdLogin"];

describe("BankID's errors in openapi.json", () => {
  it("lists 502 for both starts and both collects, and for no other operation", () => {
    const with502 = [...LISTED].filter(([, responses]) => "502" in responses).map(([id]) => id);
    expect(with502.sort()).toEqual([...STARTS, ...COLLECTS].sort());
    for (const id of [...STARTS, ...COLLECTS]) {
      expect(LISTED.get(id)?.["502"]?.description, id).toMatch(/BankID.*bankid-failed/);
    }
  });

  it("lists 503 with BankID's maintenance and Retry-After for both starts, and the busy server beside it for the sign-in's", () => {
    for (const id of STARTS) {
      const answer = LISTED.get(id)?.["503"];
      expect(answer?.description, id).toMatch(/BankID is down for maintenance \(bankid-unavailable\)/);
      expect(answer?.headers, id).toHaveProperty("Retry-After");
    }
    expect(LISTED.get("startBankIdLogin")?.["503"]?.description).toMatch(/server-busy/);
    expect(LISTED.get("startBankIdVerification")?.["503"]?.description).not.toMatch(/server-busy/);
    // A collect answers BankID's maintenance with pending, so its 503 is the busy server's alone, as before.
    expect(LISTED.get("collectBankIdLogin")?.["503"]?.description).not.toMatch(/maintenance/);
    expect(LISTED.get("collectBankIdVerification")).not.toHaveProperty("503");
  });

  it("names the login cookie's bucket in the 429 of the sign-in's collect and cancel, beside the address's", () => {
    for (const id of ["collectBankIdLogin", "cancelBankIdLogin"]) {
      expect(LISTED.get(id)?.["429"]?.description, id).toMatch(/one address.*one login cookie/);
    }
  });

  it("marks exactly the two starts and the two collects, each with its own mark", () => {
    const marked = REGISTRY.filter((operation) => operation["x-nortfox"].bankId !== undefined).map((operation) => [operation.operationId, operation["x-nortfox"].bankId]);
    expect(marked).toEqual([
      ["startBankIdVerification", "start"],
      ["collectBankIdVerification", "collect"],
      ["startBankIdLogin", "start"],
      ["collectBankIdLogin", "collect"],
    ]);
  });
});

describe("the bankId mark in the registry guard", () => {
  /** A made-up operation of the given id with the mark, as data. */
  function marked(id: string, mark: unknown, writes = true): Operation {
    const entry = defineOperation({
      id,
      method: "post",
      path: `/v1/probes/${id.toLowerCase()}`,
      tags: ["probes"],
      summary: "A probe",
      description: "A probe.",
      body: z.strictObject({}),
      output: z.strictObject({ ok: z.boolean() }),
      permission: "none",
      session: "flow",
      tool: "A probe.",
      writes,
    });
    return { ...entry, "x-nortfox": { ...entry["x-nortfox"], bankId: mark } } as unknown as Operation;
  }

  it("takes the mark start on a start and collect on a collect", () => {
    expect(registryProblems([marked("startBankIdLogin", "start"), marked("collectBankIdLogin", "collect")], [])).toEqual([]);
  });

  it("refuses the mark on any other operation, the other value of the two, and a value it does not know", () => {
    expect(registryProblems([marked("getMe", "start")], [])).toEqual([
      'getMe has the bankId mark "start", which only startBankIdLogin, startBankIdVerification, collectBankIdLogin and collectBankIdVerification have.',
    ]);
    expect(registryProblems([marked("collectBankIdLogin", "start")], [])).toEqual(['collectBankIdLogin has the bankId mark "start". Its mark is "collect".']);
    expect(registryProblems([marked("startBankIdLogin", "collect")], [])).toEqual(['startBankIdLogin has the bankId mark "collect". Its mark is "start".']);
    expect(registryProblems([marked("startBankIdLogin", "begin")], [])).toEqual(['startBankIdLogin has the bankId mark "begin". It is "start" or "collect".']);
  });
});

describe("the hint code", () => {
  it.each([
    ["a sign-in", BankIdLoginStatus],
    ["a verification", BankIdVerificationStatus],
  ] as const)("is letters, 1 to 64, in the status of %s", (_way, status) => {
    for (const good of ["userSign", "a", "a".repeat(64)]) {
      expect(status.safeParse({ status: "pending", hintCode: good }).success, good).toBe(true);
    }
    for (const bad of ["", "user1Sign", "user-sign", "user sign", "a".repeat(65)]) {
      expect(status.safeParse({ status: "pending", hintCode: bad }).success, bad).toBe(false);
    }
  });
});
