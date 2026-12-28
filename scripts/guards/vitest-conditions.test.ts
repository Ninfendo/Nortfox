// SPDX-License-Identifier: AGPL-3.0-only

// The test projects that run in Node pick a package's files with the
// conditions that Node.js knows (vitest.config.ts, issue #279). Vite's
// defaults for a server add "module", which Node.js never sets: a package may
// answer it with files that only a bundler can load, as @opentelemetry/api
// 1.9 does, which the MCP packages bring. Vitest hands such a file to Node.js,
// which cannot import it, so every test file of the server fails before its
// first test. The live test against BankID's test environment takes the same
// conditions.

import { describe, expect, it } from "vitest";
import liveConfig from "../../vitest.bankid-live.config.ts";
import rootConfig from "../../vitest.config.ts";

describe("the conditions of the tests that run in Node", () => {
  it.each([
    ["vitest.config.ts", rootConfig],
    ["vitest.bankid-live.config.ts", liveConfig],
  ])("of %s take the workspace's source first, then what Node.js knows, and never the bundlers' module", (_file, config) => {
    const conditions = config.ssr?.resolve?.conditions ?? [];
    expect(conditions[0]).toBe("@nortfox/source");
    expect(conditions).toContain("node");
    expect(conditions).not.toContain("module");
  });

  it("are the same for every project: none sets conditions of its own", () => {
    const projects = rootConfig.test?.projects ?? [];
    expect(projects.length).toBeGreaterThan(5);
    for (const project of projects) {
      expect(project).toMatchObject({ extends: true });
      expect(project).not.toHaveProperty("ssr");
      expect(project).not.toHaveProperty("resolve");
    }
  });
});
