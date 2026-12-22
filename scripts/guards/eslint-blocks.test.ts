// SPDX-License-Identifier: AGPL-3.0-only

// The architecture rules hold in every part of the repository at once. In a
// flat config, a later block that sets a rule replaces what an earlier block
// set, so these probes lint the same code in each part with the real config:
// the network ban still holds where the engine's purity rules also apply, both
// see a global under another name, no part runs code from a string, the purity
// rules see re-exports and the global object, and the import rules see paths
// inside a package, import() and require().

import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({
  cwd: fileURLToPath(new URL("../..", import.meta.url)),
  // The probes are not files in a TypeScript project, so the type-aware rules
  // are off here; the rules under test need no types.
  overrideConfig: [tseslint.configs.disableTypeChecked],
});

interface Hit {
  readonly rule: string;
  readonly message: string;
}

async function hits(path: string, code: string): Promise<Hit[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => ({ rule: message.ruleId ?? "", message: message.message }));
}

const CALL_SERVER = "Call the server through @nortfox/client.";
const PURE = "The engine is pure";

const networkCalls = [
  'void fetch("/v1/health");',
  'void globalThis.fetch("/v1/health");',
  'void window.fetch("/v1/health");',
  'void self.fetch("/v1/health");',
  'void global.fetch("/v1/health");',
  "export const x = new XMLHttpRequest();",
  "export const x = new globalThis.XMLHttpRequest();",
  'export const x = new EventSource("/v1");',
  'export const x = new window.EventSource("/v1");',
  'export const x = new WebSocket("wss://x.example");',
  'export const x = new self.WebSocket("wss://x.example");',
  'navigator.sendBeacon("/v1");',
  'navigator["sendBeacon"]("/v1");',
  'globalThis.navigator.sendBeacon("/v1");',
  'window.navigator["sendBeacon"]("/v1");',
  "export const { sendBeacon } = navigator;",
  "export const { fetch: get } = globalThis;",
  // The global object under another name, or fetch read from a longer chain.
  'const host = globalThis;\nvoid host.fetch("/v1/health");',
  'const w = window;\nvoid w.fetch("/v1/health");',
  'export const get: unknown = Reflect.get(self, "fetch");',
  'void globalThis.window.fetch("/v1/health");',
  'void document.defaultView?.fetch("/v1/health");',
  'export const x = new window.self.WebSocket("wss://x.example");',
];

const outsideTheClient = [
  "packages/contract/src/probe.ts",
  "packages/contract/src/probe.test.ts",
  "packages/engine/src/probe.ts",
  "packages/engine/src/probe.test.ts",
  "packages/engine/scripts/probe.ts",
  "apps/server/src/probe.ts",
  "apps/server/scripts/probe.ts",
  "apps/web/src/probe.ts",
  "apps/web/src/probe.tsx",
  "apps/web/probe.config.ts",
  "scripts/probe.ts",
  "probe.config.ts",
];

describe("only the client calls the server, in every part of the repository", () => {
  it.each(outsideTheClient.flatMap((path) => networkCalls.map((code) => [path, code] as const)))(
    "refuses %s: %s",
    async (path, code) => {
      const found = await hits(path, code);
      expect(found.some((hit) => hit.message.includes(CALL_SERVER)), JSON.stringify(found)).toBe(true);
    },
  );

  it.each(["packages/client/src/probe.ts", "packages/client/scripts/probe.ts"].flatMap((path) => networkCalls.map((code) => [path, code] as const)))(
    "lets %s do it: %s",
    async (path, code) => {
      expect(await hits(path, code)).toEqual([]);
    },
  );

  it.each(networkCalls.map((code) => ["deploy/probe.ts", code] as const))("keeps the network ban in the rest of deploy: %s: %s", async (path, code) => {
    const found = await hits(path, code);
    expect(found.some((hit) => hit.message.includes(CALL_SERVER)), JSON.stringify(found)).toBe(true);
  });

  it("lets a method that is only called fetch through", async () => {
    expect(await hits("apps/server/src/probe.ts", "const app = { fetch: () => 1 };\nexport const x = app.fetch();")).toEqual([]);
  });

  it.each([
    "export const x = window.document.title;",
    "const o = { window: 1, self: 2, global: 3 };\nexport const x = o.self + o.global;",
    "export class Probe {\n  window = 1;\n  self(): number {\n    return this.window;\n  }\n}",
    "export interface Probe {\n  globalThis: number;\n  window(): void;\n}",
    "declare global {\n  interface Window {\n    probe: number;\n  }\n}\nexport {};",
  ])("lets the global object before a dot, and the same word as a key, through: %j", async (code) => {
    // The web app's support, which the four rules hold: its source also
    // refuses a member named window or self (no-way-to-server, plan 2.12).
    expect(await hits("apps/web/test/probe.ts", code)).toEqual([]);
  });
});

describe("no code in a string, in any part of the repository", () => {
  const inAString = [
    ['void eval(\'fetch("/v1/health")\');', "no-eval"],
    ['void (0, eval)(\'fetch("/v1/health")\');', "no-eval"],
    ['const run = eval;\nvoid run(\'fetch("/v1/health")\');', "no-eval"],
    ['void globalThis.eval(\'fetch("/v1/health")\');', "no-eval"],
    ['export const run = new Function(\'return fetch("/v1/health")\');', "no-new-func"],
    ['export const run = Function(\'return fetch("/v1/health")\');', "no-new-func"],
  ] as const;

  it.each([...outsideTheClient, "packages/client/src/probe.ts"].flatMap((path) => inAString.map(([code, rule]) => [path, code, rule] as const)))(
    "refuses %s: %s",
    async (path, code, rule) => {
      const found = await hits(path, code);
      expect(found.map((hit) => hit.rule), JSON.stringify(found)).toContain(rule);
    },
  );
});

describe("the engine is pure, also through re-exports and the global object", () => {
  it.each([
    'export { readFileSync } from "node:fs";',
    'export * from "fs";',
    'export * as fs from "node:fs";',
    'export { join } from "path/posix";',
    'export type { Stats } from "node:fs";',
    'export const fs = require("node:fs");',
    'import fs = require("fs");\nexport const x = fs;',
    'export type Fs = typeof import("node:fs");',
    "export const x = globalThis.process.env;",
    "export const now = globalThis.Date.now();",
    "export const d = new globalThis.Date();",
    'export const d = globalThis["Date"].now();',
    "export const r = globalThis.Math.random();",
    "export const u = globalThis.crypto.randomUUID();",
    "export const p = window.performance.now();",
    "export const e = self.process.env;",
    "export const e = global.process.env;",
    "const host = globalThis;\nexport const now = host.Date.now();",
    // Math and Temporal under another name, and code in a string.
    "const m = Math;\nexport const r = m.random();",
    'export const r = Reflect.get(Math, "random");',
    'export const r = Math["random"]();',
    "const T = Temporal;\nexport const t = T.Now.instant();",
    'export const t = eval("Date.now()");',
    'export const t = (0, eval)("Date.now()");',
    'const run = eval;\nexport const t = run("Date.now()");',
    'export const t = Function("return Date.now()")();',
    "const F = Function;\nexport const f = F;",
    'export const t = new Intl.DateTimeFormat("sv").format();',
    "export const t = Temporal.Now.instant();",
    "export const i = setImmediate(() => undefined);",
  ])("refuses %j", async (code) => {
    const found = await hits("packages/engine/src/probe.ts", code);
    expect(found.some((hit) => hit.message.includes(PURE)), JSON.stringify(found)).toBe(true);
  });

  it.each([
    'export { formatWire } from "./money.ts";',
    'export * from "./money.ts";',
    'export * from "fsevents";',
    "export const x = Math.max(1, 2);",
    "const o = { Math: 1, Temporal: 2 };\nexport const x = o.Math + o.Temporal;",
    "export class Probe {\n  Math = 1;\n  Temporal(): number {\n    return this.Math;\n  }\n}",
  ])("lets %j through", async (code) => {
    expect(await hits("packages/engine/src/probe.ts", code)).toEqual([]);
  });

  it("lets the engine's tests use Node", async () => {
    expect(
      await hits("packages/engine/src/probe.test.ts", 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;'),
    ).toEqual([]);
  });
});

describe("who may import whom, also by a path inside a package, import() or require()", () => {
  it.each([
    ["apps/server/src/probe.ts", 'import x from "@nortfox/client/openapi.json" with { type: "json" };\nexport const y = x;'],
    ["apps/server/src/probe.ts", 'export * from "@nortfox/client";'],
    ["apps/server/src/probe.ts", 'export { x } from "@nortfox/client/sub";'],
    ["apps/web/src/probe.ts", 'import { x } from "@nortfox/server/src/app.ts";\nexport const y = x;'],
    ["scripts/probe.ts", 'import { x } from "@nortfox/server/src/app.ts";\nexport const y = x;'],
    ["packages/engine/src/probe.ts", 'import x from "@nortfox/client/openapi.json" with { type: "json" };\nexport const y = x;'],
    ["packages/client/src/probe.ts", 'import { x } from "@nortfox/engine/money";\nexport const y = x;'],
    // The contract may import the engine only, and only the server and the scripts may import it.
    ["packages/contract/src/probe.ts", 'import { x } from "@nortfox/server";\nexport const y = x;'],
    ["packages/contract/src/probe.ts", 'import { x } from "@nortfox/client";\nexport const y = x;'],
    ["packages/contract/src/probe.ts", 'import { x } from "@nortfox/web";\nexport const y = x;'],
    ["packages/contract/src/probe.test.ts", 'import { x } from "@nortfox/server/src/app.ts";\nexport const y = x;'],
    ["apps/web/src/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
    ["apps/web/src/probe.ts", 'export * from "@nortfox/contract/src/money.ts";'],
    ["packages/client/src/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
    ["packages/client/scripts/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
    ["packages/engine/src/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
  ])("refuses %s: %s", async (path, code) => {
    const found = await hits(path, code);
    expect(found.map((hit) => hit.rule)).toContain("no-restricted-imports");
  });

  it.each([
    ["apps/server/src/probe.ts", 'export const x = await import("@nortfox/client");'],
    ["apps/server/src/probe.ts", 'export const x = await import("@nortfox/client/openapi.json", { with: { type: "json" } });'],
    ["apps/server/src/probe.ts", 'export const x = require("@nortfox/client");'],
    ["apps/server/src/probe.ts", 'import x = require("@nortfox/client");\nexport const y = x;'],
    ["apps/web/src/probe.ts", 'export const x = await import("@nortfox/server");'],
    ["apps/web/src/probe.ts", 'export type App = import("@nortfox/server").App;'],
    ["apps/web/src/probe.ts", 'export const x = import("../../../packages/engine/src/money.ts");'],
    ["apps/web/src/probe.ts", 'const name = "@nortfox/server";\nexport const x = import(name);'],
    ["apps/web/src/probe.ts", "export const x = import(`@nortfox/server`);"],
    ["apps/web/src/probe.ts", 'const name = "@nortfox/server";\nexport const x = require(name);'],
    ["packages/engine/src/probe.ts", 'export const x = import("@nortfox/client");'],
    ["packages/engine/src/probe.test.ts", 'export const x = import("@nortfox/client");'],
    ["packages/client/src/probe.ts", 'export const x = import("@nortfox/engine");'],
    ["scripts/probe.ts", 'export const x = import("@nortfox/server/src/app.ts");'],
    ["apps/web/src/probe.ts", 'export const x = import("@nortfox/contract");'],
    ["packages/contract/src/probe.ts", 'export const x = import("@nortfox/server");'],
  ])("refuses %s: %s", async (path, code) => {
    const found = await hits(path, code);
    expect(found.map((hit) => hit.rule)).toContain("no-restricted-syntax");
  });

  it.each([
    // Only client.ts may load the client's namespace by import(), since it holds createClient (eslint-rules.test.ts).
    ["apps/web/src/api/client.ts", 'export const x = import("@nortfox/client");'],
    ["apps/web/src/probe.ts", 'import { x } from "@nortfox/engine/sub";\nexport const y = x;'],
    ["apps/web/src/probe.ts", 'export const x = import("./page.tsx");'],
    ["apps/server/src/probe.ts", 'export const x = await import("@nortfox/engine");'],
    ["apps/server/src/probe.ts", 'import { x } from "@nortfox/clientele";\nexport const y = x;'],
    ["apps/server/src/probe.ts", 'export const x = await import("node:fs");'],
    ["apps/server/src/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
    ["apps/server/scripts/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
    ["scripts/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
    ["scripts/probe.ts", 'import { x } from "@nortfox/engine";\nexport const y = x;'],
    ["packages/contract/src/probe.ts", 'import { x } from "@nortfox/engine";\nexport const y = x;'],
    ["packages/contract/src/probe.ts", 'import { z } from "zod";\nexport const y = z;'],
  ])("lets %s: %s through", async (path, code) => {
    expect(await hits(path, code)).toEqual([]);
  });
});

describe("the server's tests may import the client, and its code may not", () => {
  const serverTests = ["apps/server/src/probe.test.ts", "apps/server/src/api/probe.db.test.ts", "apps/server/test/probe.ts"];

  it.each(
    serverTests.flatMap((path) =>
      [
        'import { createClient } from "@nortfox/client";\nexport const x = createClient;',
        'export const x = await import("@nortfox/client");',
        'import { x } from "@nortfox/contract";\nexport const y = x;',
        'import { x } from "@nortfox/engine";\nexport const y = x;',
      ].map((code) => [path, code] as const),
    ),
  )("lets %s: %s through", async (path, code) => {
    expect(await hits(path, code)).toEqual([]);
  });

  it.each([
    ["apps/server/src/probe.ts", 'import { createClient } from "@nortfox/client";\nexport const x = createClient;', "no-restricted-imports"],
    ["apps/server/src/api/probe.ts", 'export const x = await import("@nortfox/client");', "no-restricted-syntax"],
    ["apps/server/scripts/probe.ts", 'import { createClient } from "@nortfox/client";\nexport const x = createClient;', "no-restricted-imports"],
    ...serverTests.flatMap((path) => [
      [path, 'import { x } from "@nortfox/web";\nexport const y = x;', "no-restricted-imports"],
      [path, 'export const x = await import("@nortfox/web");', "no-restricted-syntax"],
      [path, 'import { x } from "../../../packages/client/src/index.ts";\nexport const y = x;', "no-restricted-imports"],
    ]),
  ])("refuses %s: %s", async (path, code, rule) => {
    const found = await hits(path, code);
    expect(found.map((hit) => hit.rule)).toContain(rule);
  });

  it.each(serverTests.flatMap((path) => networkCalls.map((code) => [path, code] as const)))(
    "keeps the network ban in %s: %s",
    async (path, code) => {
      const found = await hits(path, code);
      expect(found.some((hit) => hit.message.includes(CALL_SERVER)), JSON.stringify(found)).toBe(true);
    },
  );
});

describe("the compose test calls the stack from outside, and imports the client alone", () => {
  const composeTest = "deploy/compose-test/probe.ts";
  /** The calls of fetch among the network calls, without the global object as a value. */
  const withFetch = [
    'void fetch("/v1/health");',
    'void globalThis.fetch("/v1/health");',
    'void window.fetch("/v1/health");',
    'void self.fetch("/v1/health");',
    'void global.fetch("/v1/health");',
    'void globalThis.window.fetch("/v1/health");',
    'void document.defaultView?.fetch("/v1/health");',
  ];

  it("knows each call of fetch among the network calls", () => {
    expect(networkCalls).toEqual(expect.arrayContaining(withFetch));
  });

  it.each(withFetch)("lets it call the stack over the network with fetch: %s", async (code) => {
    expect(await hits(composeTest, code)).toEqual([]);
  });

  it.each(networkCalls.filter((code) => !withFetch.includes(code)))("refuses every other network call: %s", async (code) => {
    const found = await hits(composeTest, code);
    expect(found.some((hit) => hit.message.includes("The compose test calls the stack with fetch alone")), JSON.stringify(found)).toBe(true);
  });

  it.each([
    ['import { createClient } from "@nortfox/client";\nexport const x = createClient;'],
    ['export const x = await import("@nortfox/client");'],
    ['import { Client } from "@modelcontextprotocol/client";\nexport const x = Client;'],
    ['import { createHmac } from "node:crypto";\nexport const x = createHmac;'],
  ])("lets it import %s", async (code) => {
    expect(await hits(composeTest, code)).toEqual([]);
  });

  it.each([
    ['import { x } from "@nortfox/server";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "@nortfox/contract";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "@nortfox/engine";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "../../scripts/guards/deploy.ts";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "../../apps/server/src/auth/totp.ts";\nexport const y = x;', "no-restricted-imports"],
    ['export const x = await import("@nortfox/server");', "no-restricted-syntax"],
  ])("refuses %s", async (code, rule) => {
    const found = await hits(composeTest, code);
    expect(found.map((hit) => hit.rule)).toContain(rule);
  });

  it.each([
    ['void eval(\'fetch("/v1/health")\');', "no-eval"],
    ['export const run = new Function(\'return fetch("/v1/health")\');', "no-new-func"],
  ])("runs no code from a string: %s", async (code, rule) => {
    const found = await hits(composeTest, code);
    expect(found.map((hit) => hit.rule)).toContain(rule);
  });
});

describe("packages/i18n: who may import it, and what it may import (plan 2.12)", () => {
  it.each([
    ["apps/server/src/probe.ts", 'import { translator } from "@nortfox/i18n";\nexport const x = translator;'],
    ["apps/server/src/probe.ts", 'import { en } from "@nortfox/i18n/en";\nexport const x = en;'],
    ["apps/server/src/probe.test.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;'],
    ["apps/server/test/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;'],
    ["apps/web/src/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;'],
    ["apps/web/src/probe.ts", 'export const x = import("@nortfox/i18n/en");'],
    ["packages/ui/src/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;'],
    ["packages/ui/src/probe.ts", 'import { parseWire } from "@nortfox/engine";\nexport const x = parseWire;'],
    ["packages/i18n/src/probe.ts", 'import { sv } from "./catalogue/sv.ts";\nexport const x = sv;'],
  ])("lets %s: %s through", async (path, code) => {
    expect(await hits(path, code)).toEqual([]);
  });

  it.each([
    ["scripts/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;', "no-restricted-imports"],
    ["scripts/probe.ts", 'export const x = import("@nortfox/i18n/en");', "no-restricted-syntax"],
    ["packages/contract/src/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;', "no-restricted-imports"],
    ["packages/engine/src/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;', "no-restricted-imports"],
    ["packages/client/src/probe.ts", 'import { sv } from "@nortfox/i18n";\nexport const x = sv;', "no-restricted-imports"],
    ["packages/i18n/src/probe.ts", 'import { parseWire } from "@nortfox/engine";\nexport const x = parseWire;', "no-restricted-imports"],
    ["packages/i18n/src/probe.ts", 'export * from "@nortfox/contract";', "no-restricted-imports"],
    ["packages/i18n/src/probe.ts", 'export const x = import("@nortfox/engine");', "no-restricted-syntax"],
    ["packages/i18n/src/probe.ts", 'import { x } from "../../../packages/engine/src/money.ts";\nexport const y = x;', "no-restricted-imports"],
    ["packages/i18n/src/probe.ts", 'export * from "node:fs";', "no-restricted-syntax"],
    ["packages/ui/src/probe.ts", 'import { createClient } from "@nortfox/client";\nexport const x = createClient;', "no-restricted-imports"],
    ["packages/ui/src/probe.ts", 'import { x } from "@nortfox/contract";\nexport const y = x;', "no-restricted-imports"],
  ])("refuses %s: %s", async (path, code, rule) => {
    const found = await hits(path, code);
    expect(found.map((hit) => hit.rule), JSON.stringify(found)).toContain(rule);
  });

  it.each(["packages/i18n/src/probe.ts", "packages/i18n/src/probe.test.ts", "packages/ui/src/probe.tsx"].flatMap((path) => networkCalls.map((code) => [path, code] as const)))(
    "keeps the network ban in %s: %s",
    async (path, code) => {
      const found = await hits(path, code);
      expect(found.some((hit) => hit.message.includes(CALL_SERVER)), JSON.stringify(found)).toBe(true);
    },
  );

  // Plan 2.12: a network name or location read as a member of any value is
  // refused in packages/i18n's source too, which reaches the browser's
  // bundle, beside its other rules (#163).
  it("refuses a network name and location as members of a value in its source, and keeps its other rules there", async () => {
    const code =
      'import { parseWire } from "@nortfox/engine";\nimport { readFileSync } from "node:fs";\n' +
      "export const go = (g: { fetch: (url: string) => void; location: { href: string } }, url: string) => { g.fetch(url); g.location.href = url; return [parseWire, readFileSync]; };";
    const found = await hits("packages/i18n/src/probe.ts", code);
    const rules = found.map((hit) => hit.rule);
    expect(found.filter((hit) => hit.rule === "nortfox/no-way-to-server" && hit.message.startsWith("packages/i18n reaches no server")), JSON.stringify(found)).toHaveLength(2);
    expect(rules, JSON.stringify(found)).toContain("no-restricted-imports");
    expect(found.some((hit) => hit.message.includes("packages/i18n runs in the browser too: it imports no Node module.")), JSON.stringify(found)).toBe(true);
    expect(found.some((hit) => hit.message.includes(CALL_SERVER)), JSON.stringify(found)).toBe(false);
  });
});

describe("packages/ui: what it may import, in every file of it (plan 2.12)", () => {
  const UI_FILES = ["packages/ui/src/probe.tsx", "packages/ui/src/probe.browser.test.tsx", "packages/ui/src/theme/apply.ts", "packages/ui/scripts/probe.ts"];

  it.each(
    UI_FILES.flatMap((path) =>
      ["@nortfox/client", "@nortfox/contract", "@nortfox/server", "@nortfox/web", "@nortfox/client/openapi.json"].map((from) => [path, from] as const),
    ),
  )("refuses %s importing %s", async (path, from) => {
    const found = await hits(path, `import { x } from "${from}";\nexport const y = x;`);
    expect(found.map((hit) => hit.rule), JSON.stringify(found)).toContain("no-restricted-imports");
  });

  it.each(UI_FILES)("lets %s import i18n and the engine", async (path) => {
    expect(await hits(path, 'import { sv } from "@nortfox/i18n";\nimport { parseWire } from "@nortfox/engine";\nexport const x = [sv, parseWire];')).toEqual([]);
  });

  it.each(UI_FILES.flatMap((path) => networkCalls.map((code) => [path, code] as const)))("keeps the network ban in %s: %s", async (path, code) => {
    const found = await hits(path, code);
    expect(found.some((hit) => hit.message.includes(CALL_SERVER)), JSON.stringify(found)).toBe(true);
  });
});

describe("packages/ui runs in the browser: its source imports no Node module", () => {
  const NODE = "packages/ui runs in the browser";

  /** The files of packages/ui that run in the browser: its source and its browser tests. */
  const BROWSER_FILES = [
    "packages/ui/src/probe.ts",
    "packages/ui/src/components/probe.tsx",
    "packages/ui/src/theme/apply.ts",
    "packages/ui/src/probe.browser.test.ts",
    "packages/ui/src/components/probe.browser.test.tsx",
  ];

  const nodeImports = [
    'import { readFileSync } from "node:fs";\nexport const x = readFileSync;',
    'import process from "node:process";\nexport const x = process.env;',
    'import { join } from "path";\nexport const x = join;',
    'import { readFile } from "fs/promises";\nexport const x = readFile;',
    'export { readFileSync } from "node:fs";',
    'export * from "os";',
    'export const x = import("node:fs");',
    'export const fs = require("node:fs");',
    'export type Fs = typeof import("node:fs");',
  ];

  it.each(BROWSER_FILES.flatMap((path) => nodeImports.map((code) => [path, code] as const)))("refuses %s: %s", async (path, code) => {
    const found = await hits(path, code);
    expect(found.some((hit) => hit.message.includes(NODE)), JSON.stringify(found)).toBe(true);
  });

  it.each([
    "packages/ui/src/probe.test.ts",
    "packages/ui/src/vendor.test.ts",
    "packages/ui/src/fonts/fonts.test.ts",
    "packages/ui/src/theme/build.test.ts",
    "packages/ui/scripts/probe.ts",
    "packages/ui/scripts/probe.test.ts",
  ])("lets %s, which runs in Node, use Node", async (path) => {
    expect(await hits(path, 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;')).toEqual([]);
  });

  it("lets an npm package that only starts like a Node module through", async () => {
    expect(await hits("packages/ui/src/probe.ts", 'export * from "fsevents";')).toEqual([]);
  });

  it.each(BROWSER_FILES)("keeps packages/ui's other rules in %s", async (path) => {
    const found = await hits(path, 'import { x } from "@nortfox/contract";\nimport { DynamicIcon } from "lucide-react/dynamic";\nexport const y = [x, DynamicIcon];\nvoid fetch("/v1/health");');
    const messages = found.map((hit) => hit.message).join("\n");
    expect(messages).toContain("packages/ui may import i18n and the engine.");
    expect(messages).toContain("Import each Lucide icon by name from lucide-react");
    expect(messages).toContain(CALL_SERVER);
  });
});

describe("packages/ui runs in the browser: its source uses no Node global (#141)", () => {
  const NODE_GLOBAL = "packages/ui runs in the browser: its source uses no Node global";

  /** The files of packages/ui that run in the browser: its source and its browser tests. */
  const BROWSER_FILES = [
    "packages/ui/src/probe.ts",
    "packages/ui/src/components/probe.tsx",
    "packages/ui/src/theme/apply.ts",
    "packages/ui/src/probe.browser.test.ts",
    "packages/ui/src/components/probe.browser.test.tsx",
  ];

  /** Node's globals by their own names. */
  const bareNames = [
    'export const mode = (): string | undefined => process.env["NODE_ENV"];',
    "export const size = (text: string): number => Buffer.byteLength(text);",
    'export const path = require.resolve("react");',
    "export const exported: unknown = module.exports;",
    "export const folder = __dirname;",
    "export const file = __filename;",
    "export const host: unknown = global.navigator;",
  ];

  /** Node's globals read from the global object. */
  const throughTheGlobalObject = [
    'export const mode: unknown = globalThis.process.env["NODE_ENV"];',
    "export const bytes: unknown = window.Buffer;",
    "export const load: unknown = self.require;",
  ];

  // The global object with a key in brackets is refused everywhere, as a way past the network ban.
  const inBrackets = 'export const host: unknown = globalThis["process"];';

  it.each(BROWSER_FILES.flatMap((path) => [...bareNames, ...throughTheGlobalObject, inBrackets].map((code) => [path, code] as const)))("refuses %s: %s", async (path, code) => {
    const found = await hits(path, code);
    expect(found.some((hit) => hit.message.includes(NODE_GLOBAL)), JSON.stringify(found)).toBe(true);
  });

  it.each(
    [
      "packages/ui/src/probe.test.ts",
      "packages/ui/src/vendor.test.ts",
      "packages/ui/src/fonts/fonts.test.ts",
      "packages/ui/src/theme/build.test.ts",
      "packages/ui/scripts/probe.ts",
      "packages/ui/scripts/probe.test.ts",
    ].flatMap((path) => [...bareNames, ...throughTheGlobalObject].map((code) => [path, code] as const)),
  )("lets %s, which runs in Node, use them: %s", async (path, code) => {
    expect(await hits(path, code)).toEqual([]);
  });

  it.each([
    "const module = { id: 1 };\nexport const id = module.id;",
    "export const process = (step: number): number => step + 1;",
    "export const steps = { process: 1, require: 2 };\nexport const total = steps.process + steps.require;",
    "export interface Job {\n  process(): void;\n  readonly module: string;\n}",
  ])("lets a name of the file's own, or the same word as a key, through: %j", async (code) => {
    expect(await hits("packages/ui/src/components/probe.tsx", code)).toEqual([]);
  });
});
