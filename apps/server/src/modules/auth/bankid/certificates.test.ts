// SPDX-License-Identifier: AGPL-3.0-only

// The stand-in's certificates (plan F11): the openssl command makes them at
// test time, in a new temporary folder that is removed at the process's end,
// each file on its first use and once per process. No key and no
// certificate is in the repository. Without the command the tests fail,
// never skip, and the message names NORTFOX_TEST_OPENSSL. The file under
// test lives in apps/server/test, which no Vitest project runs, so its test
// sits here.

import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { createSecureContext } from "node:tls";
import { describe, expect, it } from "vitest";
import { makeCertificates, testCertificates } from "../../../../test/bankid-certificates.ts";

/** The certificate file of this test's maker, as a URL a child process imports. */
const MAKER = new URL("../../../../test/bankid-certificates.ts", import.meta.url).href;

/** Whether `file` lies inside `folder`. */
function inside(folder: string, file: string): boolean {
  const path = relative(folder, file);
  return path !== "" && !path.startsWith("..") && !isAbsolute(path);
}

// openssl takes about a third of a second a run on Windows, and the files take some 16 runs.
const MAKING = { timeout: 60_000 };

describe("the stand-in's certificates", MAKING, () => {
  it("makes each file once per process, in a folder it removes", () => {
    const certificates = testCertificates();
    expect(testCertificates()).toBe(certificates);
    const client = certificates.client();
    const runs = certificates.runs;
    expect(runs).toBeGreaterThan(0);
    // A second ask makes nothing.
    expect(certificates.client()).toBe(client);
    expect(certificates.runs).toBe(runs);
    for (const file of [client.file, certificates.serverRoot().certFile, certificates.server().certFile, certificates.clientRoot().certFile]) {
      expect(inside(certificates.folder, file), file).toBe(true);
      expect(existsSync(file), file).toBe(true);
    }
    // A process that made a file leaves no folder behind when it ends.
    const child = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `const { testCertificates } = await import(${JSON.stringify(MAKER)}); const made = testCertificates(); made.serverRoot(); console.log(made.folder);`],
      { encoding: "utf8", env: process.env },
    );
    expect(child.stderr).toBe("");
    expect(child.status).toBe(0);
    const folder = child.stdout.trim();
    expect(folder).not.toBe("");
    expect(existsSync(folder)).toBe(false);
  });

  it("fails, never skips, without openssl, and names NORTFOX_TEST_OPENSSL", () => {
    const missing = makeCertificates("nortfox-no-such-openssl-command");
    expect(() => missing.serverRoot()).toThrow(/NORTFOX_TEST_OPENSSL/);
    // It fails again at the next ask: nothing half made counts as made.
    expect(() => missing.client()).toThrow(/NORTFOX_TEST_OPENSSL/);
  });

  it("names openssl's own error when the command fails", () => {
    // A command that runs, and fails as openssl does on arguments it does not take.
    const failing = makeCertificates(process.execPath);
    expect(() => failing.serverRoot()).toThrow(/openssl .* failed/);
  });

  it("issues the roots, the leaves and the PKCS#12 files of F11, with EC P-256 keys", () => {
    const certificates = testCertificates();
    const serverRoot = new X509Certificate(certificates.serverRoot().cert);
    const clientRoot = new X509Certificate(certificates.clientRoot().cert);
    const otherRoot = new X509Certificate(certificates.otherRoot().cert);
    for (const root of [serverRoot, clientRoot, otherRoot]) {
      expect(root.ca).toBe(true);
      expect(root.checkIssued(root)).toBe(true);
      expect(root.publicKey.asymmetricKeyDetails).toEqual({ namedCurve: "prime256v1" });
    }
    expect(new Set([serverRoot.fingerprint256, clientRoot.fingerprint256, otherRoot.fingerprint256]).size).toBe(3);

    const server = new X509Certificate(certificates.server().cert);
    expect(server.ca).toBe(false);
    expect(server.checkIssued(serverRoot)).toBe(true);
    expect(server.verify(serverRoot.publicKey)).toBe(true);
    expect(server.checkIP("127.0.0.1")).toBe("127.0.0.1");
    expect(server.checkHost("localhost")).toBe("localhost");
    expect(readFileSync(certificates.server().certFile, "utf8")).toBe(certificates.server().cert);

    const byClientRoot = new X509Certificate(certificates.serverByClientRoot().cert);
    expect(byClientRoot.verify(clientRoot.publicKey)).toBe(true);
    expect(byClientRoot.checkIP("127.0.0.1")).toBe("127.0.0.1");

    // Each PKCS#12 opens with its passphrase, and the client's carries the client root.
    const { client, expiredClient, otherClient } = { client: certificates.client(), expiredClient: certificates.expiredClient(), otherClient: certificates.otherClient() };
    for (const pkcs12 of [client, expiredClient, otherClient]) {
      expect(() => createSecureContext({ pfx: pkcs12.pfx, passphrase: pkcs12.passphrase })).not.toThrow();
      expect(() => createSecureContext({ pfx: pkcs12.pfx, passphrase: `${pkcs12.passphrase}-fel` })).toThrow();
      expect(readFileSync(pkcs12.file)).toEqual(pkcs12.pfx);
    }
    expect(client.passphrase.length).toBeGreaterThanOrEqual(20);
    const leafOf = (pkcs12: { readonly pfx: Buffer; readonly passphrase: string }): string =>
      spawnSync(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl", ["pkcs12", "-nokeys", "-clcerts", "-passin", "env:NORTFOX_PASS"], {
        input: pkcs12.pfx,
        env: { ...process.env, NORTFOX_PASS: pkcs12.passphrase },
      }).stdout.toString("utf8");
    const caOf = (pkcs12: { readonly pfx: Buffer; readonly passphrase: string }): string =>
      spawnSync(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl", ["pkcs12", "-nokeys", "-cacerts", "-passin", "env:NORTFOX_PASS"], {
        input: pkcs12.pfx,
        env: { ...process.env, NORTFOX_PASS: pkcs12.passphrase },
      }).stdout.toString("utf8");
    const clientLeaf = new X509Certificate(leafOf(client));
    expect(clientLeaf.verify(clientRoot.publicKey)).toBe(true);
    expect(new X509Certificate(caOf(client)).fingerprint256).toBe(clientRoot.fingerprint256);
    expect(new Date(clientLeaf.validTo).getTime()).toBeGreaterThan(Date.now());

    const expiredLeaf = new X509Certificate(leafOf(expiredClient));
    expect(expiredLeaf.verify(clientRoot.publicKey)).toBe(true);
    expect(new Date(expiredLeaf.validTo).getTime()).toBeLessThan(Date.now());
    expect(new Date(expiredLeaf.validFrom).getTime()).toBeLessThan(new Date(expiredLeaf.validTo).getTime());

    const otherLeaf = new X509Certificate(leafOf(otherClient));
    expect(otherLeaf.verify(otherRoot.publicKey)).toBe(true);
    expect(otherLeaf.verify(clientRoot.publicKey)).toBe(false);
  });
});
