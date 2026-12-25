// SPDX-License-Identifier: AGPL-3.0-only

// The stand-in's certificates (plan F11): the openssl command makes them at
// test time, each file on its first use and once per process, in a new
// temporary folder. Under Vitest the folder lies in the run's folder, which
// the run's global setup removes when the run ends; a plain Node process
// removes its own folder when it ends. No key and no
// certificate is in the repository. Without the command, or when it fails,
// as an openssl before 3.0 does, the tests fail, never skip, and the message
// names OpenSSL 3.0 or later and NORTFOX_TEST_OPENSSL. The file under
// test lives in apps/server/test, which no Vitest project runs, so its test
// sits here.

import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, relative } from "node:path";
import { createSecureContext } from "node:tls";
import { describe, expect, it } from "vitest";
import { makeCertificates, testCertificates } from "../../../../test/bankid-certificates.ts";
import setUpRunFolder, { RUN_FOLDER } from "../../../../test/run-folder.ts";

/** The certificate file of this test's maker, as a URL a child process imports. */
const MAKER = new URL("../../../../test/bankid-certificates.ts", import.meta.url).href;

/** The certificates of a PEM chain, in its order. */
function chainOf(pem: string): X509Certificate[] {
  return (pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? []).map((each) => new X509Certificate(each));
}

/** The certificate at `index` of a chain, which must be there. */
function at(chain: readonly X509Certificate[], index: number): X509Certificate {
  const certificate = chain[index];
  if (certificate === undefined) {
    throw new Error(`The chain has no certificate at ${String(index)}.`);
  }
  return certificate;
}

/** Whether `file` lies inside `folder`. */
function inside(folder: string | undefined, file: string): boolean {
  if (folder === undefined) {
    return false;
  }
  const path = relative(realpathSync(folder), realpathSync(file));
  return path !== "" && !path.startsWith("..") && !isAbsolute(path);
}

// openssl takes about a third of a second a run on Windows, and the files take some 16 runs.
const MAKING = { timeout: 60_000 };

describe("the stand-in's certificates", MAKING, () => {
  it("makes each file once per process, in a folder it removes", () => {
    const certificates = testCertificates();
    // Under Vitest the folder lies in the run's folder, which the run removes at its end: a worker's own exit handler never runs.
    expect(inside(process.env[RUN_FOLDER], certificates.folder), certificates.folder).toBe(true);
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
    // A plain process, with no run's folder, makes its folder in the system's and leaves none behind when it ends.
    const child = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `const { testCertificates } = await import(${JSON.stringify(MAKER)}); const made = testCertificates(); made.serverRoot(); console.log(made.folder);`],
      { encoding: "utf8", env: { ...process.env, [RUN_FOLDER]: undefined } },
    );
    expect(child.stderr).toBe("");
    expect(child.status).toBe(0);
    const folder = child.stdout.trim();
    expect(folder).not.toBe("");
    expect(relative(tmpdir(), folder)).toMatch(/^nortfox-bankid-/);
    expect(existsSync(folder)).toBe(false);
  });

  it("the run's folder is removed, with every folder of certificates in it, when the run ends", () => {
    const before = process.env[RUN_FOLDER];
    // The run's folder that this case makes lies outside the one that the run removes, so the case removes it whatever happens, also when openssl fails.
    let removeRunFolder: (() => void) | undefined;
    try {
      removeRunFolder = setUpRunFolder();
      const runFolder = process.env[RUN_FOLDER];
      expect(runFolder).toBeDefined();
      expect(runFolder).not.toBe(before);
      const certificates = makeCertificates(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl");
      const root = certificates.serverRoot();
      expect(inside(runFolder, root.certFile)).toBe(true);
      removeRunFolder();
      expect(existsSync(root.certFile)).toBe(false);
      expect(existsSync(String(runFolder))).toBe(false);
    } finally {
      removeRunFolder?.();
      if (before === undefined) {
        Reflect.deleteProperty(process.env, RUN_FOLDER);
      } else {
        process.env[RUN_FOLDER] = before;
      }
    }
  });

  it("fails, never skips, without openssl, and names the version it needs and NORTFOX_TEST_OPENSSL", () => {
    const missing = makeCertificates("nortfox-no-such-openssl-command");
    expect(() => missing.serverRoot()).toThrow(/OpenSSL 3\.0 or later.*NORTFOX_TEST_OPENSSL/s);
    // It fails again at the next ask: nothing half made counts as made.
    expect(() => missing.client()).toThrow(/OpenSSL 3\.0 or later.*NORTFOX_TEST_OPENSSL/s);
  });

  it("names openssl's own error when the command fails, with the version it needs and NORTFOX_TEST_OPENSSL", () => {
    // A command that runs, and fails as an openssl before 3.0, or LibreSSL, does on an option it does not take, such as -noenc.
    const failing = makeCertificates(process.execPath);
    expect(() => failing.serverRoot()).toThrow(/^openssl req -x509 failed/);
    expect(() => failing.serverRoot()).toThrow(/OpenSSL 3\.0 or later.*NORTFOX_TEST_OPENSSL/s);
    // Its own error comes last: here Node's, which takes "req" for the script to run.
    expect(() => failing.serverRoot()).toThrow(/Its error: .*req/s);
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
    expect(readFileSync(certificates.server().keyFile, "utf8")).toBe(certificates.server().key);

    const byClientRoot = new X509Certificate(certificates.serverByClientRoot().cert);
    expect(byClientRoot.verify(clientRoot.publicKey)).toBe(true);
    expect(byClientRoot.checkIP("127.0.0.1")).toBe("127.0.0.1");

    // The forged chain: the leaf of the client root, an intermediate with the client root's subject and key that names the server root as its issuer, and the server root.
    const forged = certificates.serverWithForgedChain();
    expect(forged.key).toBe(certificates.serverByClientRoot().key);
    const chain = chainOf(forged.cert);
    expect(chain.map((each) => each.fingerprint256)).toEqual([byClientRoot.fingerprint256, expect.any(String), serverRoot.fingerprint256]);
    const intermediate = at(chain, 1);
    expect(intermediate.ca).toBe(true);
    expect(intermediate.subject).toBe(clientRoot.subject);
    expect(intermediate.publicKey.equals(clientRoot.publicKey)).toBe(true);
    expect(intermediate.fingerprint256).not.toBe(clientRoot.fingerprint256);
    // The names and key ids link leaf, intermediate and server root, as Node links a chain; the signatures do not.
    expect(byClientRoot.checkIssued(intermediate)).toBe(true);
    expect(byClientRoot.verify(intermediate.publicKey)).toBe(true);
    expect(intermediate.checkIssued(serverRoot)).toBe(true);
    expect(intermediate.verify(serverRoot.publicKey)).toBe(false);
    expect(readFileSync(forged.certFile, "utf8")).toBe(forged.cert);

    // The certificate of the server root for client authentication alone.
    const wrongPurpose = new X509Certificate(certificates.serverOfWrongPurpose().cert);
    expect(wrongPurpose.ca).toBe(false);
    expect(wrongPurpose.verify(serverRoot.publicKey)).toBe(true);
    expect(wrongPurpose.checkIP("127.0.0.1")).toBe("127.0.0.1");
    expect(wrongPurpose.keyUsage).toEqual(["1.3.6.1.5.5.7.3.2"]);

    // A leaf under an intermediate of the server root that is no CA, though it may sign certificates: names, key ids and signatures all link.
    const underNoCaChain = chainOf(certificates.serverUnderNoCa().cert);
    expect(underNoCaChain).toHaveLength(2);
    const [underNoCa, noCa] = [at(underNoCaChain, 0), at(underNoCaChain, 1)];
    expect(noCa.ca).toBe(false);
    expect(noCa.checkIssued(serverRoot)).toBe(true);
    expect(noCa.verify(serverRoot.publicKey)).toBe(true);
    expect(underNoCa.checkIssued(noCa)).toBe(true);
    expect(underNoCa.verify(noCa.publicKey)).toBe(true);
    expect(underNoCa.checkIP("127.0.0.1")).toBe("127.0.0.1");

    // The server root's twin: the server root's key under another subject, so its key's signatures verify, and its name issued nothing.
    const twin = new X509Certificate(certificates.serverRootTwin().cert);
    expect(twin.ca).toBe(true);
    expect(twin.publicKey.equals(serverRoot.publicKey)).toBe(true);
    expect(twin.subject).not.toBe(serverRoot.subject);
    expect(server.verify(twin.publicKey)).toBe(true);
    expect(server.checkIssued(twin)).toBe(false);
    expect(twin.checkIssued(serverRoot)).toBe(false);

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

  // Part 4's files, for the settings' refusals and the warning before a
  // certificate's end. The legacy file needs OpenSSL's legacy provider in the
  // command: this case makes it on every runner, CI's ubuntu-24.04 among
  // them, and fails, never skips, when the command cannot.
  it("makes the settings' files: a PKCS#12 of the legacy algorithms, one with no key, the key alone, and certificates that end in 20 and in 40 days", () => {
    const certificates = testCertificates();
    const clientRoot = new X509Certificate(certificates.clientRoot().cert);
    const client = certificates.client();
    const passphrase = client.passphrase;
    // Node's OpenSSL 3 does not open the legacy algorithms, and openssl made the file with its legacy provider.
    const legacy = certificates.legacyClient();
    expect(() => createSecureContext({ pfx: legacy.pfx, passphrase })).toThrow(expect.objectContaining({ code: "ERR_CRYPTO_UNSUPPORTED_OPERATION" }) as Error);
    const legacyInfo = spawnSync(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl", ["pkcs12", "-info", "-noout", "-legacy", "-passin", "env:NORTFOX_PASS"], {
      input: legacy.pfx,
      env: { ...process.env, NORTFOX_PASS: passphrase },
    }).stderr.toString("utf8");
    expect(legacyInfo).toMatch(/RC2|3DES|pbeWithSHA1And/);
    expect(() => createSecureContext({ pfx: certificates.clientWithoutKey().pfx, passphrase })).toThrow("Unable to load private key from PFX data");
    expect(() => createSecureContext({ pfx: certificates.keyAlone().pfx, passphrase })).toThrow("Unable to load certificate from PFX data");
    for (const days of [20, 40] as const) {
      const ending = certificates.clientEndingIn(days);
      expect(() => createSecureContext({ pfx: ending.pfx, passphrase })).not.toThrow();
      const leaf = new X509Certificate(
        spawnSync(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl", ["pkcs12", "-nokeys", "-clcerts", "-passin", "env:NORTFOX_PASS"], {
          input: ending.pfx,
          env: { ...process.env, NORTFOX_PASS: passphrase },
        }).stdout.toString("utf8"),
      );
      expect(leaf.verify(clientRoot.publicKey)).toBe(true);
      // Made today, so it ends `days` days from now, to the minute.
      expect(Math.abs(leaf.validToDate.getTime() - (Date.now() + days * 24 * 60 * 60 * 1000))).toBeLessThan(60 * 60 * 1000);
    }
    for (const pkcs12 of [legacy, certificates.clientWithoutKey(), certificates.keyAlone(), certificates.clientEndingIn(20)]) {
      expect(readFileSync(pkcs12.file)).toEqual(pkcs12.pfx);
      expect(inside(certificates.folder, pkcs12.file), pkcs12.file).toBe(true);
    }
  });
});
