// SPDX-License-Identifier: AGPL-3.0-only

// BankID's two trusted roots (issue 1.3, plan F5 and 2.3): each root's
// subject, end date and SHA-256 are pinned here, as issue 1.3 prints them,
// and roots.ts checks each PEM's SHA-256 against its pin when it loads.

import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { PRODUCTION_ROOT, TEST_ROOT, pinnedRoot } from "./roots.ts";

/** Issue 1.3's fingerprints, word for word. */
const PRODUCTION_SHA256 = "E6:A2:D4:5C:0A:10:51:C9:59:42:86:49:F8:6A:09:A9:B2:15:2C:D5:51:99:3C:C2:EB:4C:F0:94:BD:AC:BE:CB";
const TEST_SHA256 = "F3:D0:74:0E:BF:B3:70:0E:3B:81:AA:79:1F:EE:45:14:72:69:8C:84:E1:99:C2:EB:48:A4:43:FF:1D:5B:40:5C";

/** Whether a child Node process that imports `file` fails, and what it writes to its error output. It runs without blocking this process. */
function load(file: string): Promise<{ readonly failed: boolean; readonly stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(file).href)});`], { encoding: "utf8" }, (error, _stdout, stderr) => {
      resolve({ failed: error !== null, stderr });
    });
  });
}

// Each child loads roots.ts with type stripping: about half a second alone, and much more while other runs load the machine.
describe("BankID's trusted roots", { timeout: 60_000 }, () => {
  it("each root's subject, end date and SHA-256 are pinned", () => {
    const production = new X509Certificate(PRODUCTION_ROOT.pem);
    expect(production.subject).toBe("O=Finansiell ID-Teknik BID AB\nOU=Infrastructure CA\nCN=BankID SSL Root CA v1");
    expect(production.issuer).toBe(production.subject);
    expect(new Date(production.validTo).toISOString()).toBe("2034-12-31T12:34:07.000Z");
    expect(production.fingerprint256).toBe(PRODUCTION_SHA256);
    expect(PRODUCTION_ROOT.sha256).toBe(PRODUCTION_SHA256);
    expect(production.ca).toBe(true);

    const test = new X509Certificate(TEST_ROOT.pem);
    expect(test.subject).toBe("O=Finansiell ID-Teknik BID AB\nOU=Infrastructure CA\nCN=Test BankID SSL Root CA v1 Test");
    expect(test.issuer).toBe(test.subject);
    expect(new Date(test.validTo).toISOString()).toBe("2034-12-31T12:39:31.000Z");
    expect(test.fingerprint256).toBe(TEST_SHA256);
    expect(TEST_ROOT.sha256).toBe(TEST_SHA256);
    expect(test.ca).toBe(true);
  });

  it("a PEM that does not match its pin throws at load", async () => {
    expect(() => pinnedRoot(TEST_ROOT.pem, PRODUCTION_SHA256)).toThrow(/does not match its pin/);
    expect(pinnedRoot(TEST_ROOT.pem, TEST_SHA256)).toEqual(TEST_ROOT);
    // A copy of roots.ts whose production PEM carries the test root's pin does not load.
    const source = readFileSync(new URL("./roots.ts", import.meta.url), "utf8");
    expect(source.split(PRODUCTION_SHA256).length).toBe(2);
    const folder = mkdtempSync(join(tmpdir(), "nortfox-roots-"));
    try {
      const copy = join(folder, "roots.ts");
      writeFileSync(copy, source.replace(PRODUCTION_SHA256, TEST_SHA256));
      const loaded = await load(copy);
      expect(loaded.failed).toBe(true);
      expect(loaded.stderr).toMatch(/does not match its pin/);
      // The copy as it is loads.
      writeFileSync(copy, source);
      const whole = await load(copy);
      expect(whole.stderr).toBe("");
      expect(whole.failed).toBe(false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
