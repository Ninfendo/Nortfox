// SPDX-License-Identifier: AGPL-3.0-only

// The server's own settings, which main.ts reads before it starts, beside
// the database's (db/connect.ts). The server does not start without them:
//
// - NORTFOX_PUBLIC_ORIGIN: the origin people open NortFox at, such as
//   https://nortfox.example. The browser's writes with the session cookie,
//   and its sign-ins, must come from it. The cookies are Secure, so it is
//   https, or http on the host's own loopback address while developing.
// - NORTFOX_SECRET_KEY_FILE: the file of the install secret. Its first line
//   is the key id, a whole number from 1 to 255, and its second line the
//   secret: at least 32 random bytes, in hexadecimal. No message ever holds
//   the secret.
// - NORTFOX_OLD_SECRET_KEY_FILES: after a change of install secret, the old
//   keys' files, each of the same form.
//
// It starts without the others, and not with a wrong one. Among them are the
// addresses of the operator's privacy notice and terms (issue 245), whose
// message never repeats the value.

import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { InstallKey } from "./auth/install-key.ts";
import { testCertificates } from "../test/bankid-certificates.ts";
import { installKeyOf, serverConfig } from "./config.ts";
import { bankIdProviderOf } from "./modules/auth/bankid/settings.ts";

const SECRET = "4b6d8f0a2c4e6b8d0f1a3c5e7b9d1f3a5c7e9b0d2f4a6c8e0b1d3f5a7c9e1b3d";
const FILE = "/run/secrets/install-key";

function files(content: string | undefined): (path: string) => string {
  return (path) => {
    if (path !== FILE || content === undefined) {
      throw new Error(`ENOENT: no such file, open '${path}'`);
    }
    return content;
  };
}

const ENV = { NORTFOX_PUBLIC_ORIGIN: "https://nortfox.example", NORTFOX_SECRET_KEY_FILE: FILE };

/** The error that serverConfig throws with this environment and key file, after checking it never names the secret. */
function failure(env: Readonly<Record<string, string | undefined>>, content: string | undefined): string {
  try {
    serverConfig(env, files(content));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(SECRET.slice(0, 16));
    return message;
  }
  throw new Error("The server would start.");
}

describe("the server's settings", () => {
  it("are the public origin and the install secret", () => {
    const config = serverConfig(ENV, files(`7\n${SECRET}\n`));
    expect(config.publicOrigin).toBe("https://nortfox.example");
    expect(config.installKey.keyId).toBe(7);
    expect(config.installKey.key("totp-secret v1")).toEqual(new InstallKey(7, Buffer.from(SECRET, "hex")).key("totp-secret v1"));
  });

  it("take a key file with Windows line ends, without a last line end, and with the secret in capitals", () => {
    expect(serverConfig(ENV, files(`7\r\n${SECRET}\r\n`)).installKey.keyId).toBe(7);
    expect(serverConfig(ENV, files(`255\n${SECRET}`)).installKey.keyId).toBe(255);
    expect(serverConfig(ENV, files(`1\n${SECRET.toUpperCase()}${SECRET}\n`)).installKey.keyId).toBe(1);
  });

  it("read the key file from the disk, by default", () => {
    const folder = mkdtempSync(join(tmpdir(), "nortfox-config-"));
    try {
      const path = join(folder, "install-key");
      writeFileSync(path, `12\n${SECRET}\n`, { mode: 0o600 });
      expect(serverConfig({ ...ENV, NORTFOX_SECRET_KEY_FILE: path }).installKey.keyId).toBe(12);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it.each([
    ["http://localhost:5173"],
    ["http://127.0.0.1:4100"],
    ["http://[::1]:8080"],
    ["https://nortfox.example:8443"],
    ["https://bokforing.foretag.example"],
  ])("take the public origin %s", (origin) => {
    expect(serverConfig({ ...ENV, NORTFOX_PUBLIC_ORIGIN: origin }, files(`7\n${SECRET}\n`)).publicOrigin).toBe(origin);
  });
});

describe("the server does not start", () => {
  it("without a public origin", () => {
    const message = "NORTFOX_PUBLIC_ORIGIN is not set. Set it to the origin people open NortFox at, such as https://nortfox.example.";
    expect(failure({ NORTFOX_SECRET_KEY_FILE: FILE }, `7\n${SECRET}\n`)).toBe(message);
    expect(failure({ ...ENV, NORTFOX_PUBLIC_ORIGIN: "" }, `7\n${SECRET}\n`)).toBe(message);
  });

  it.each(["https://nortfox.example/", "https://nortfox.example/app", "https://NortFox.example", "https://nortfox.example:443", "nortfox.example", "null", "ftp://nortfox.example"])(
    "with the public origin %j, which is not an origin as a browser sends it",
    (origin) => {
      expect(failure({ ...ENV, NORTFOX_PUBLIC_ORIGIN: origin }, `7\n${SECRET}\n`)).toBe(
        `NORTFOX_PUBLIC_ORIGIN must be an origin as a browser sends it, such as https://nortfox.example, with no path; "${origin}" is not.`,
      );
    },
  );

  it.each(["http://nortfox.example", "http://bokforing.example:4100", "http://localhost.example"])("with the public origin %s, over http on a host that is not this one", (origin) => {
    expect(failure({ ...ENV, NORTFOX_PUBLIC_ORIGIN: origin }, `7\n${SECRET}\n`)).toBe(
      `NORTFOX_PUBLIC_ORIGIN must use https, since a browser keeps NortFox's Secure cookies only over https; "${origin}" does not. ` +
        "Only localhost, 127.0.0.1 and [::1] may use http, while developing.",
    );
  });

  it("without an install secret", () => {
    const message = "NORTFOX_SECRET_KEY_FILE is not set. Set it to the file of the install secret, as deploy/README.md says.";
    expect(failure({ NORTFOX_PUBLIC_ORIGIN: "https://nortfox.example" }, `7\n${SECRET}\n`)).toBe(message);
    expect(failure({ ...ENV, NORTFOX_SECRET_KEY_FILE: "" }, `7\n${SECRET}\n`)).toBe(message);
  });

  it("with a key file that cannot be read", () => {
    expect(failure(ENV, undefined)).toBe(`The install secret's file ${FILE} cannot be read.`);
  });

  it.each([
    ["no key id", `${SECRET}\n`],
    ["the secret on the key id's line", `7 ${SECRET}\n`],
    ["the key id 0", `0\n${SECRET}\n`],
    ["the key id 256", `256\n${SECRET}\n`],
    ["the key id 07", `07\n${SECRET}\n`],
    ["the key id 1.5", `1.5\n${SECRET}\n`],
    ["the key id -1", `-1\n${SECRET}\n`],
    ["a key id with a space", ` 7\n${SECRET}\n`],
    ["an empty file", ""],
  ])("with %s", (_case, content) => {
    expect(failure(ENV, content)).toBe(`The first line of the install secret's file ${FILE} must be its key id, a whole number from 1 to 255.`);
  });

  it.each([
    ["a short one: 31 bytes", `7\n${SECRET.slice(2)}\n`],
    ["an odd number of digits", `7\n${SECRET}a\n`],
    ["a character that is not hexadecimal", `7\n${SECRET.slice(1)}g\n`],
    ["a space in it", `7\n${SECRET.slice(0, 32)} ${SECRET.slice(32)}\n`],
    ["no second line", "7\n"],
    ["an empty second line", "7\n\n"],
  ])("with %s", (_case, content) => {
    expect(failure(ENV, content)).toBe(
      `The second line of the install secret's file ${FILE} must be the secret: at least 32 random bytes as 64 or more hexadecimal digits, an even number of them.`,
    );
  });

  it("with a key file of more than two lines", () => {
    expect(failure(ENV, `7\n${SECRET}\n${SECRET}\n`)).toBe(`The install secret's file ${FILE} must hold two lines: the key id, and the secret.`);
    expect(failure(ENV, `7\n${SECRET}\n\n`)).toBe(`The install secret's file ${FILE} must hold two lines: the key id, and the secret.`);
  });
});

// The old key files (plan 2.5; part 7): after a change of install secret,
// NORTFOX_OLD_SECRET_KEY_FILES lists the files of the install's old keys,
// with a comma between two, each with its key id and its secret on two
// lines as the install secret's file has them. The install secret carries
// each by its key id, so a value sealed under an old key still opens, until
// the rekey command has moved every value off it. The secrets are made up.
describe("the old key files", () => {
  const OLD_SECRET = "0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9";
  const OLDER_SECRET = "f9e8d7c6b5a4938271605f4e3d2c1b0af9e8d7c6b5a4938271605f4e3d2c1b0a";
  const OLD = "/run/secrets/old-install-key-6";
  const OLDER = "/run/secrets/old-install-key-2";
  const TABLE: Readonly<Record<string, string>> = { [FILE]: `7\n${SECRET}\n`, [OLD]: `6\n${OLD_SECRET}\n`, [OLDER]: `2\r\n${OLDER_SECRET}` };

  function withFiles(table: Readonly<Record<string, string>>): (path: string) => string {
    return (path) => {
      const content = table[path];
      if (content === undefined) {
        throw new Error(`ENOENT: no such file, open '${path}'`);
      }
      return content;
    };
  }

  /** The error that serverConfig throws with this environment and these files, after checking it never names a secret. */
  function oldFailure(value: string, table: Readonly<Record<string, string>> = TABLE): string {
    try {
      serverConfig({ ...ENV, NORTFOX_OLD_SECRET_KEY_FILES: value }, withFiles(table));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const secret of [SECRET, OLD_SECRET, OLDER_SECRET]) {
        expect(message).not.toContain(secret);
        expect(message).not.toContain(secret.slice(0, 16));
      }
      return message;
    }
    throw new Error("The server would start.");
  }

  it("are none while NORTFOX_OLD_SECRET_KEY_FILES is unset or empty", () => {
    expect(serverConfig(ENV, withFiles(TABLE)).installKey.oldKeyIds).toEqual([]);
    expect(serverConfig({ ...ENV, NORTFOX_OLD_SECRET_KEY_FILES: "" }, withFiles(TABLE)).installKey.oldKeyIds).toEqual([]);
  });

  it("are a list of files with a comma between two, each with its key id and its secret on two lines, which the install secret carries by key id", () => {
    const key = serverConfig({ ...ENV, NORTFOX_OLD_SECRET_KEY_FILES: `${OLD}, ${OLDER}` }, withFiles(TABLE)).installKey;
    expect(key.keyId).toBe(7);
    expect(key.oldKeyIds).toEqual([2, 6]);
    expect(key.keyOf(6)?.key("totp-secret v1")).toEqual(new InstallKey(6, Buffer.from(OLD_SECRET, "hex")).key("totp-secret v1"));
    expect(key.keyOf(2)?.key("totp-secret v1")).toEqual(new InstallKey(2, Buffer.from(OLDER_SECRET, "hex")).key("totp-secret v1"));
    expect(key.key("totp-secret v1")).toEqual(new InstallKey(7, Buffer.from(SECRET, "hex")).key("totp-secret v1"));
    expect(serverConfig({ ...ENV, NORTFOX_OLD_SECRET_KEY_FILES: OLD }, withFiles(TABLE)).installKey.oldKeyIds).toEqual([6]);
  });

  it("are read by the rekey command with the install secret alone, without the server's other settings", () => {
    const key = installKeyOf({ NORTFOX_SECRET_KEY_FILE: FILE, NORTFOX_OLD_SECRET_KEY_FILES: OLD }, withFiles(TABLE));
    expect([key.keyId, ...key.oldKeyIds]).toEqual([7, 6]);
    expect(() => installKeyOf({ NORTFOX_OLD_SECRET_KEY_FILES: OLD }, withFiles(TABLE))).toThrow(
      "NORTFOX_SECRET_KEY_FILE is not set. Set it to the file of the install secret, as deploy/README.md says.",
    );
  });

  it("stop the start with a file that cannot be read, and name it", () => {
    expect(oldFailure(`${OLD},/run/secrets/no-such-key`)).toBe("The old key file /run/secrets/no-such-key cannot be read.");
  });

  it.each([
    ["no key id", `${OLD_SECRET}\n`, "The first line of the old key file /run/secrets/old-install-key-6 must be its key id, a whole number from 1 to 255."],
    ["the key id 0", `0\n${OLD_SECRET}\n`, "The first line of the old key file /run/secrets/old-install-key-6 must be its key id, a whole number from 1 to 255."],
    [
      "a short secret",
      `6\n${OLD_SECRET.slice(2)}\n`,
      "The second line of the old key file /run/secrets/old-install-key-6 must be the secret: at least 32 random bytes as 64 or more hexadecimal digits, an even number of them.",
    ],
    ["a third line", `6\n${OLD_SECRET}\n${OLD_SECRET}\n`, "The old key file /run/secrets/old-install-key-6 must hold two lines: the key id, and the secret."],
  ])("stop the start with a file of %s, and name it", (_case, content, message) => {
    expect(oldFailure(OLD, { ...TABLE, [OLD]: content })).toBe(message);
  });

  it.each([`${OLD},,${OLDER}`, `${OLD},`, `,${OLD}`, " ", `${OLD}, ,${OLDER}`])("stop the start with an empty file name in the list, as in %j", (value) => {
    expect(oldFailure(value)).toBe(
      "NORTFOX_OLD_SECRET_KEY_FILES lists an empty file name. List the old key files with a comma between two, such as /run/secrets/old-install-key-1,/run/secrets/old-install-key-2.",
    );
  });

  it("stop the start with a key id given twice, and name both files", () => {
    const twin = "/run/secrets/another-key-6";
    expect(oldFailure(`${OLD},${OLDER},${twin}`, { ...TABLE, [twin]: `6\n${OLDER_SECRET}\n` })).toBe(
      `The old key files ${OLD} and ${twin} both have key id 6. Each old key has a key id of its own.`,
    );
    // The same file twice gives its key id twice too.
    expect(oldFailure(`${OLD},${OLD}`)).toBe(`The old key files ${OLD} and ${OLD} both have key id 6. Each old key has a key id of its own.`);
  });

  it("stop the start with the install secret's own key id among the old ones", () => {
    const same = "/run/secrets/old-install-key-7";
    expect(oldFailure(`${OLD},${same}`, { ...TABLE, [same]: `7\n${OLD_SECRET}\n` })).toBe(
      `The old key file ${same} has key id 7, the install secret's own. An old key file holds a key that the install used before, under a key id of its own.`,
    );
    // The install secret's own file among the old ones, too.
    expect(oldFailure(FILE)).toBe(`The old key file ${FILE} has key id 7, the install secret's own. An old key file holds a key that the install used before, under a key id of its own.`);
  });
});

describe("NORTFOX_TRUST_PROXY", () => {
  const config = (value: string | undefined): boolean => serverConfig({ ...ENV, NORTFOX_TRUST_PROXY: value }, files(`7\n${SECRET}\n`)).trustProxy;

  it("says that a proxy, such as Caddy, stands in front of the server with 1", () => {
    expect(config("1")).toBe(true);
  });

  it.each([undefined, "", "0"])("says that none does when it is %j", (value) => {
    expect(config(value)).toBe(false);
  });

  it.each(["true", "yes", "2", " 1", "1 "])("stops the start with any other value, such as %j", (value) => {
    expect(failure({ ...ENV, NORTFOX_TRUST_PROXY: value }, `7\n${SECRET}\n`)).toBe(
      `NORTFOX_TRUST_PROXY must be 1 when a proxy that adds X-Forwarded-For, such as the stack's Caddy, stands in front of the server, and 0 or unset when none does; "${value}" is neither.`,
    );
  });
});

// PL2 (slice 2f, part 4; issue section 1, item 7): the real BankID provider
// is in the code, and an install has one only with its three BankID
// settings (modules/auth/bankid/settings.ts, whose test holds each
// refusal). With none of them it has none, and every BankID operation
// refuses with bankid-not-configured (modules/auth/bankid.db.test.ts). The
// fake provider and the stand-in of the tests are test support only: no
// setting selects either, no setting sets BankID's address or its root, no
// file of the build imports them, and the build that the server image copies
// holds none of them. NORTFOX_BANKID_PROVIDER is gone, and any value stops
// the start.
describe("the BankID provider", () => {
  const SERVER = fileURLToPath(new URL("..", import.meta.url));
  /** The names of the fake provider and the stand-in of the tests: their files in apps/server/test, the fake's class and the stand-in's maker. */
  const FAKE_NAMES = /FakeBankId|test\/bankid|\bstandIn\b/;
  /**
   * The limit of the test that builds the server. The compiler is a process of
   * its own, which reads 158 files, writes 154 and uses about 2 seconds of the
   * CPU. The rest is waiting for the CPU and the disk: with the CPU at 95 to
   * 100 %, eight compiles took 19 to 109 seconds, 64 in the mean, so 60
   * seconds is too short (#201).
   */
  const BUILD_TIMEOUT = 300_000;
  /** The certificate and passphrase files of an install with BankID set up, as made-up paths. */
  const CERTIFICATE = "/run/secrets/bankid-certificate";
  const PASSPHRASE = "/run/secrets/bankid-passphrase";
  const BANKID = { NORTFOX_BANKID_ENVIRONMENT: "production", NORTFOX_BANKID_CERTIFICATE_FILE: CERTIFICATE, NORTFOX_BANKID_PASSPHRASE_FILE: PASSPHRASE };

  /** The readers of an install with the install secret, and the stand-in's client certificate as its BankID certificate. */
  function bankIdFiles(): { readonly text: (path: string) => string; readonly bytes: (path: string) => Buffer } {
    const client = testCertificates().client();
    return {
      text: (path) => (path === PASSPHRASE ? `${client.passphrase}\n` : files(`7\n${SECRET}\n`)(path)),
      bytes: (path) => {
        if (path !== CERTIFICATE) {
          throw new Error(`ENOENT: no such file, open '${path}'`);
        }
        return Buffer.from(client.pfx);
      },
    };
  }

  it("with none of the three settings the install has no provider", () => {
    for (const env of [ENV, { ...ENV, NORTFOX_BANKID_ENVIRONMENT: "", NORTFOX_BANKID_CERTIFICATE_FILE: "", NORTFOX_BANKID_PASSPHRASE_FILE: "", NORTFOX_BANKID_PROVIDER: "" }]) {
      const config = serverConfig(env, files(`7\n${SECRET}\n`));
      expect(config.bankId).toBeUndefined();
      expect(config.bankIdCertificateEnd).toBeUndefined();
    }
  });

  it("reads the BankID certificate from the disk as bytes, and its passphrase as text, by default", { timeout: 60_000 }, () => {
    const client = testCertificates().client();
    const folder = mkdtempSync(join(tmpdir(), "nortfox-config-"));
    try {
      const paths = { key: join(folder, "install-key"), certificate: join(folder, "bankid-certificate.p12"), passphrase: join(folder, "bankid-passphrase") };
      writeFileSync(paths.key, `12\n${SECRET}\n`, { mode: 0o600 });
      writeFileSync(paths.certificate, client.pfx, { mode: 0o600 });
      writeFileSync(paths.passphrase, `${client.passphrase}\n`, { mode: 0o600 });
      const config = serverConfig({
        ...ENV,
        NORTFOX_SECRET_KEY_FILE: paths.key,
        NORTFOX_BANKID_ENVIRONMENT: "production",
        NORTFOX_BANKID_CERTIFICATE_FILE: paths.certificate,
        NORTFOX_BANKID_PASSPHRASE_FILE: paths.passphrase,
      });
      expect(config.bankId).toBeDefined();
      expect(config.bankIdCertificateEnd?.getTime()).toBeGreaterThan(Date.now());
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("with the three settings the install has the provider, and the end of its certificate", { timeout: 60_000 }, () => {
    const { text, bytes } = bankIdFiles();
    const config = serverConfig({ ...ENV, ...BANKID }, text, undefined, bytes);
    expect(Object.keys(config.bankId ?? {}).sort()).toEqual(["cancel", "collect", "start"]);
    expect(config.bankIdCertificateEnd?.getTime()).toBeGreaterThan(Date.now());
  });

  it.each(["fake", "test", "FakeBankId", "../test/bankid.ts", "apps/server/test/bankid.ts", "apps/server/test/bankid-stand-in.ts", "stand-in", "mock", "1", "bankid"])(
    "NORTFOX_BANKID_PROVIDER stops the start and names the new settings: NORTFOX_BANKID_PROVIDER=%s",
    (value) => {
      expect(failure({ ...ENV, NORTFOX_BANKID_PROVIDER: value }, `7\n${SECRET}\n`)).toBe(
        "NORTFOX_BANKID_PROVIDER is gone. An install sets up BankID with NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, " +
          "and marks a test install with NORTFOX_TEST_INSTALL (deploy/README.md). Unset NORTFOX_BANKID_PROVIDER.",
      );
    },
  );

  it("no setting selects the fake or the stand-in, and no setting sets BankID's address, its root or the time-out of a call, which a collect's lease counts on: BankID reads its four settings and the gone one, and no other, and with the three the server reads no setting that it does not read without them, but those", { timeout: 60_000 }, () => {
    const elsewhere = Object.fromEntries(
      ["NORTFOX_BANKID", "NORTFOX_BANKID_FAKE", "BANKID_PROVIDER", "NORTFOX_TEST_BANKID", "NORTFOX_BANKID_URL", "NORTFOX_BANKID_BASE_URL", "NORTFOX_BANKID_ROOT", "NORTFOX_BANKID_CA_FILE", "NORTFOX_BANKID_STAND_IN", "NORTFOX_BANKID_TIMEOUT_MS"].map(
        (name) => [name, name.endsWith("URL") ? "https://127.0.0.1:8443/rp/v6.0/" : name.endsWith("_MS") ? "60000" : "fake"],
      ),
    );
    // With none of the three, none of the others gives a provider.
    expect(serverConfig({ ...ENV, ...elsewhere }, files(`7\n${SECRET}\n`)).bankId).toBeUndefined();
    // With the three, the server reads only BankID's own settings: none of the others, whatever its name, can point it at another service or another root, or change the time-out of a call (relying-party.ts, REQUEST_TIMEOUT_MS), which the lease of a collect's ask counts on (orders.ts, BANKID_ASK_LEASE_MS).
    const OWN = ["NORTFOX_BANKID_CERTIFICATE_FILE", "NORTFOX_BANKID_ENVIRONMENT", "NORTFOX_BANKID_PASSPHRASE_FILE", "NORTFOX_BANKID_PROVIDER", "NORTFOX_TEST_INSTALL"];
    /** The names that a call reads from the settings, sorted, through a recorder that counts a look, an `in` and a list of the names as reads. */
    function namesRead(settings: Readonly<Record<string, string | undefined>>, call: (env: Readonly<Record<string, string | undefined>>) => void): string[] {
      const read = new Set<string>();
      const record = (name: string | symbol): void => {
        read.add(typeof name === "string" ? name : "(a symbol)");
      };
      call(
        new Proxy(settings, {
          get: (target, name) => {
            record(name);
            return typeof name === "string" ? target[name] : undefined;
          },
          has: (target, name) => {
            record(name);
            return Reflect.has(target, name);
          },
          ownKeys: (target) => {
            record("(the list of every name)");
            return Reflect.ownKeys(target);
          },
        }),
      );
      return [...read].sort();
    }
    const { text, bytes } = bankIdFiles();
    const withBankId = { ...ENV, ...BANKID, ...elsewhere };
    // BankID's own reader reads its four settings and the gone one, and no other: the whole set, with no filter of the names.
    expect(
      namesRead(withBankId, (env) => {
        expect(bankIdProviderOf(env, text, bytes)).toBeDefined();
      }),
    ).toEqual(OWN);
    // The server reads no setting with the three that it does not read without them, but BankID's own: a setting that only an install with BankID reads would be one that sets something of BankID.
    const without = namesRead({ ...ENV, ...elsewhere }, (env) => {
      expect(serverConfig(env, text, undefined, bytes).bankId).toBeUndefined();
    });
    const withThree = namesRead(withBankId, (env) => {
      expect(serverConfig(env, text, undefined, bytes).bankId).toBeDefined();
    });
    expect(withThree).toEqual([...new Set([...without, ...OWN])].sort());
    // And with or without the three, of the names that hold BANKID or TEST, the server reads BankID's own alone, none of the others above.
    for (const names of [without, withThree]) {
      expect(names.filter((name) => /BANKID|TEST/.test(name))).toEqual(OWN);
    }
  });

  it("no file of the build imports the fake or the stand-in: no file under apps/server/src but a test names a file of apps/server/test/bankid*.ts, the fake's class or the stand-in's maker", () => {
    const sources = readdirSync(join(SERVER, "src"), { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".ts") && !path.endsWith(".test.ts"));
    expect(sources.length).toBeGreaterThan(50);
    const naming = sources.filter((path) => FAKE_NAMES.test(readFileSync(join(SERVER, "src", path), "utf8")));
    expect(naming).toEqual([]);
    // The tests that use the fake import it from apps/server/test, outside the build.
    const tests = readdirSync(join(SERVER, "src"), { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".test.ts"));
    expect(tests.some((path) => /test\/bankid\.ts["']/.test(readFileSync(join(SERVER, "src", path), "utf8")))).toBe(true);
  });

  it("the build that the server image copies compiles apps/server/src alone, without its tests", () => {
    const build = JSON.parse(readFileSync(join(SERVER, "tsconfig.build.json"), "utf8").replace(/^\s*\/\/.*$/gm, "")) as {
      readonly compilerOptions: { readonly rootDir: string; readonly outDir: string };
      readonly include: readonly string[];
      readonly exclude: readonly string[];
    };
    expect(build.compilerOptions).toMatchObject({ rootDir: "src", outDir: "dist" });
    expect(build.include).toEqual(["src"]);
    expect(build.exclude).toEqual(["src/**/*.test.ts"]);
    const dockerfile = readFileSync(join(SERVER, "..", "..", "deploy", "server", "Dockerfile"), "utf8");
    expect(dockerfile).toContain("COPY --from=build /nortfox/apps/server/dist apps/server/dist");
    expect(dockerfile).not.toMatch(/apps\/server\/test/);
  });

  it("the build that the server image copies holds no fake: a build made now names no fake", { timeout: BUILD_TIMEOUT }, async () => {
    // The build of the sources as they are now, with the build's own configuration, into a folder of the test's: the same files as
    // apps/server/dist, also where no build ran before the tests, as in CI. pnpm typecheck and pnpm build check the types; this reads the output.
    // No type changes the output, so the compiler reads none but the sources' own (#201): every package's is package.d.ts, which holds none.
    // It still follows each import of one file by another. So it reads 158 files, not 555, and its output is the same, byte for byte.
    const folder = mkdtempSync(join(tmpdir(), "nortfox-build-"));
    try {
      writeFileSync(join(folder, "package.d.ts"), "export {};\n");
      writeFileSync(
        join(folder, "tsconfig.json"),
        JSON.stringify({
          extends: join(SERVER, "tsconfig.build.json"),
          compilerOptions: { outDir: "dist", noCheck: true, lib: ["es5"], types: [], paths: { "*": ["./package.d.ts"] }, declaration: false, declarationMap: false, sourceMap: false },
        }),
      );
      const typescript = createRequire(join(SERVER, "package.json")).resolve("typescript/package.json");
      const tsc = join(dirname(typescript), (JSON.parse(readFileSync(typescript, "utf8")) as { readonly bin: { readonly tsc: string } }).bin.tsc);
      await promisify(execFile)(process.execPath, [tsc, "-p", folder]);
      const out = join(folder, "dist");
      const built = readdirSync(out, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".js"));
      expect(built).toContain("main.js");
      expect(built.length).toBeGreaterThan(50);
      for (const path of built) {
        expect(path, path).not.toMatch(/(^|[\\/])test[\\/]/);
        expect(readFileSync(join(out, path), "utf8"), path).not.toMatch(FAKE_NAMES);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

// The install's OIDC providers (plan 2.17; the owner's choice S): a JSON
// list in the file that NORTFOX_OIDC_PROVIDERS_FILE names. An entry whose id
// is google, microsoft or apple is a preset, which takes the client id and
// its secret, Microsoft's its tenants, and Apple's its key; NortFox knows the
// name and the issuer. Any other entry is a provider of the install's own,
// with an issuer over https. The secrets and the key are made up.
describe("the OIDC providers file", () => {
  const PROVIDERS = "/run/secrets/oidc-providers.json";
  const GOOGLE_SECRET = "made-up-google-client-secret";
  const OWN_SECRET = "made-up-own-client-secret";
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const APPLE_PEM = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const RSA_PEM = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();

  /** The files of an install with a providers file holding `entries`, beside the install secret, and the secret and key files the entries name. */
  function withProviders(entries: unknown, more: Readonly<Record<string, string>> = {}): (path: string) => string {
    const known: Readonly<Record<string, string>> = {
      [FILE]: `7\n${SECRET}\n`,
      [PROVIDERS]: typeof entries === "string" ? entries : JSON.stringify(entries),
      "/run/secrets/google": `${GOOGLE_SECRET}\n`,
      "/run/secrets/own": `${OWN_SECRET}\r\n`,
      "/run/secrets/microsoft": "made-up-microsoft-client-secret",
      "/run/secrets/apple.p8": APPLE_PEM,
      "/run/secrets/rsa.p8": RSA_PEM,
      "/run/secrets/not-a-key": "no key at all",
      "/run/secrets/empty": "\n",
      "/run/secrets/two-lines": "one\ntwo\n",
      ...more,
    };
    return (path) => {
      const content = known[path];
      if (content === undefined) {
        throw new Error(`ENOENT: no such file, open '${path}'`);
      }
      return content;
    };
  }

  const ENV_OIDC = { ...ENV, NORTFOX_OIDC_PROVIDERS_FILE: PROVIDERS };
  const GOOGLE = { id: "google", clientId: "google-client.example", clientSecretFile: "/run/secrets/google" };
  const MICROSOFT = { id: "microsoft", clientId: "microsoft-client", clientSecretFile: "/run/secrets/microsoft", tenants: ["0F1E2D3C-4B5A-4697-8A8B-9C0D1E2F3A4B"] };
  const APPLE = { id: "apple", clientId: "example.nortfox.signin", keyFile: "/run/secrets/apple.p8", keyId: "TESTKEY123", teamId: "TESTTEAM12" };
  const OWN = { id: "login-example", name: "Login Example", issuer: "https://login.example", clientId: "own-client", clientSecretFile: "/run/secrets/own" };

  /** The message that stops the start with these entries, after checking it names no secret and no key. */
  function oidcFailure(entries: unknown, more: Readonly<Record<string, string>> = {}): string {
    try {
      serverConfig(ENV_OIDC, withProviders(entries, more));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const secret of [SECRET, GOOGLE_SECRET, OWN_SECRET, "made-up-microsoft-client-secret", "PRIVATE KEY", APPLE_PEM.slice(30, 60)]) {
        expect(message).not.toContain(secret);
      }
      return message;
    }
    throw new Error("The server would start.");
  }

  it("is none while NORTFOX_OIDC_PROVIDERS_FILE is unset: an install without the file has no provider", () => {
    expect(serverConfig(ENV, files(`7\n${SECRET}\n`)).oidc).toEqual([]);
    expect(serverConfig({ ...ENV, NORTFOX_OIDC_PROVIDERS_FILE: "" }, files(`7\n${SECRET}\n`)).oidc).toEqual([]);
  });

  it("a preset takes only the client id and the secret file: google, and microsoft with its tenants, and apple its key", () => {
    const config = serverConfig(ENV_OIDC, withProviders([GOOGLE, MICROSOFT, APPLE, OWN]));
    const [google, microsoft, apple, own] = config.oidc;
    expect(google).toEqual({ kind: "google", clientId: "google-client.example", clientSecret: GOOGLE_SECRET });
    // A tenant id in any letter case, kept in lower case, as Microsoft's ID tokens write it.
    expect(microsoft).toEqual({ kind: "microsoft", clientId: "microsoft-client", clientSecret: "made-up-microsoft-client-secret", tenants: ["0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b"] });
    expect(apple).toMatchObject({ kind: "apple", clientId: "example.nortfox.signin", keyId: "TESTKEY123", teamId: "TESTTEAM12" });
    expect(apple?.kind === "apple" ? apple.key.asymmetricKeyDetails?.namedCurve : undefined).toBe("prime256v1");
    expect(own).toEqual({ kind: "oidc", id: "login-example", name: "Login Example", issuer: "https://login.example", clientId: "own-client", clientSecret: OWN_SECRET });
  });

  it.each([
    ["an issuer", { ...GOOGLE, issuer: "https://elsewhere.example" }, "the OIDC provider google takes id, clientId, clientSecretFile, and not issuer. A preset takes no issuer and no name: NortFox knows them."],
    ["a name", { ...MICROSOFT, name: "Our Microsoft" }, "the OIDC provider microsoft takes id, clientId, clientSecretFile, tenants, and not name. A preset takes no issuer and no name: NortFox knows them."],
    ["a client secret file", { ...APPLE, clientSecretFile: "/run/secrets/google" }, "the OIDC provider apple takes id, clientId, keyFile, keyId, teamId, and not clientSecretFile. A preset takes no issuer and no name: NortFox knows them."],
  ])("a preset with %s stops the start", (_case, entry, message) => {
    expect(oidcFailure([entry])).toBe(message);
  });

  it("the production configuration refuses an http issuer", () => {
    expect(oidcFailure([{ ...OWN, issuer: "http://login.example" }])).toBe(
      "the OIDC provider login-example needs an issuer over https, with no query and no fragment, such as https://login.example.",
    );
  });

  it.each([
    ["not JSON", "[{", "The OIDC providers file /run/secrets/oidc-providers.json cannot be read as JSON."],
    ["no list", { providers: [] }, "The OIDC providers file /run/secrets/oidc-providers.json must hold a JSON list of providers."],
    ["an entry that is no object", ["google"], "Entry 1 of the OIDC providers file is not an object."],
    ["an entry without an id", [{ name: "No Id" }], "entry 1 of the OIDC providers file needs an id: lower-case letters and digits in words joined by hyphens, at most 64 characters, such as google or login-example."],
    ["an id in capitals", [{ ...OWN, id: "Login" }], "entry 1 of the OIDC providers file needs an id: lower-case letters and digits in words joined by hyphens, at most 64 characters, such as google or login-example."],
    ["an id of 65 characters", [{ ...OWN, id: "a".repeat(65) }], `the OIDC provider ${"a".repeat(65)} needs an id: lower-case letters and digits in words joined by hyphens, at most 64 characters, such as google or login-example.`],
    ["a provider twice", [GOOGLE, OWN, GOOGLE], "The OIDC providers file /run/secrets/oidc-providers.json names the provider google twice."],
    ["an unknown field", [{ ...OWN, scope: "openid" }], "the OIDC provider login-example takes id, name, issuer, clientId, clientSecretFile, and not scope."],
    ["no client id", [{ ...OWN, clientId: "" }], "the OIDC provider login-example needs clientId: a text of 1 to 1024 characters on one line."],
    ["a name on two lines", [{ ...OWN, name: "Login\nExample" }], "the OIDC provider login-example needs name: a text of 1 to 100 characters on one line."],
    ["an issuer that is no URL", [{ ...OWN, issuer: "login.example" }], "the OIDC provider login-example needs an issuer over https, with no query and no fragment, such as https://login.example."],
    ["an issuer with a query", [{ ...OWN, issuer: "https://login.example/?tenant=1" }], "the OIDC provider login-example needs an issuer over https, with no query and no fragment, such as https://login.example."],
    ["an issuer with a user", [{ ...OWN, issuer: "https://someone@login.example" }], "the OIDC provider login-example needs an issuer over https, with no query and no fragment, such as https://login.example."],
    ["a secret file that cannot be read", [{ ...GOOGLE, clientSecretFile: "/run/secrets/gone" }], "the OIDC provider google: its clientSecretFile /run/secrets/gone cannot be read."],
    ["an empty secret file", [{ ...GOOGLE, clientSecretFile: "/run/secrets/empty" }], "the OIDC provider google: its clientSecretFile must hold the client secret on its one line."],
    ["a secret file of two lines", [{ ...GOOGLE, clientSecretFile: "/run/secrets/two-lines" }], "the OIDC provider google: its clientSecretFile must hold the client secret on its one line."],
    ["microsoft without tenants", [{ ...MICROSOFT, tenants: undefined }], "the OIDC provider microsoft needs tenants: a list of at least one tenant id, each a uuid, whose accounts may sign in."],
    ["microsoft with no tenant", [{ ...MICROSOFT, tenants: [] }], "the OIDC provider microsoft needs tenants: a list of at least one tenant id, each a uuid, whose accounts may sign in."],
    ["microsoft with a tenant that is no uuid", [{ ...MICROSOFT, tenants: ["common"] }], "the OIDC provider microsoft needs tenants: a list of at least one tenant id, each a uuid, whose accounts may sign in."],
    ["apple with a key id of another form", [{ ...APPLE, keyId: "key-1" }], "the OIDC provider apple needs keyId and teamId as Apple gives them: ten capital letters and digits each."],
    ["apple with a team id of another form", [{ ...APPLE, teamId: "team" }], "the OIDC provider apple needs keyId and teamId as Apple gives them: ten capital letters and digits each."],
    ["apple with a key file that is no key", [{ ...APPLE, keyFile: "/run/secrets/not-a-key" }], "the OIDC provider apple: its keyFile must be the .p8 file that Apple gives, a private key in PEM."],
    ["apple with an RSA key", [{ ...APPLE, keyFile: "/run/secrets/rsa.p8" }], "the OIDC provider apple: its keyFile must hold an EC key on P-256, as Apple's .p8 file does."],
    ["apple with a key file that cannot be read", [{ ...APPLE, keyFile: "/run/secrets/gone.p8" }], "the OIDC provider apple: its keyFile /run/secrets/gone.p8 cannot be read."],
  ])("a file with %s stops the start", (_case, entries, message) => {
    expect(oidcFailure(entries)).toBe(message);
  });

  it("a providers file that cannot be read stops the start", () => {
    expect(() => serverConfig({ ...ENV, NORTFOX_OIDC_PROVIDERS_FILE: "/run/secrets/gone.json" }, files(`7\n${SECRET}\n`))).toThrow(
      "The OIDC providers file /run/secrets/gone.json cannot be read as JSON.",
    );
  });
});

describe("the brand logo folder", () => {
  // A made-up logo, as an install adds one (deploy/README.md); the repository holds no brand's file.
  const LOGO = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2" fill="#3a6b5c"/></svg>');
  const FOLDER = "/run/brand-logos";
  const folder = (names: Readonly<Record<string, Uint8Array>>) => ({
    isFolder: (path: string) => path === FOLDER,
    read: (path: string) => names[path.replaceAll("\\", "/")],
  });

  it("gives no brand while NORTFOX_BRAND_LOGOS_DIR is unset", () => {
    expect(serverConfig(ENV, files(`7\n${SECRET}\n`)).brandLogos).toEqual([]);
  });

  it("gives the brands whose file the folder holds, each checked", () => {
    const config = serverConfig({ ...ENV, NORTFOX_BRAND_LOGOS_DIR: FOLDER }, files(`7\n${SECRET}\n`), folder({ [`${FOLDER}/microsoft.svg`]: LOGO }));
    expect(config.brandLogos).toEqual(["microsoft"]);
  });

  it("does not start with a logo file that fails the check", () => {
    const bad = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    expect(() => serverConfig({ ...ENV, NORTFOX_BRAND_LOGOS_DIR: FOLDER }, files(`7\n${SECRET}\n`), folder({ [`${FOLDER}/apple.svg`]: bad }))).toThrow(
      "cannot be served: it holds a script.",
    );
  });
});

describe("the operator's links (issue 245)", () => {
  /** The addresses that the server gives with these settings. */
  function linksOf(settings: Readonly<Record<string, string>>): unknown {
    return serverConfig({ ...ENV, ...settings }, files(`7\n${SECRET}\n`)).operatorLinks;
  }

  const NOTICE = "NORTFOX_PRIVACY_NOTICE_URL";
  const TERMS = "NORTFOX_TERMS_URL";

  it("are none while neither is set, and while both are empty, as the compose file passes an unset one", () => {
    expect(linksOf({})).toEqual({});
    expect(linksOf({ [NOTICE]: "", [TERMS]: "" })).toEqual({});
  });

  it("are the privacy notice alone, the terms alone, or both", () => {
    expect(linksOf({ [NOTICE]: "https://operator.example/integritet" })).toEqual({ privacyNotice: "https://operator.example/integritet" });
    expect(linksOf({ [NOTICE]: "", [TERMS]: "https://operator.example/villkor" })).toEqual({ terms: "https://operator.example/villkor" });
    expect(linksOf({ [NOTICE]: "https://operator.example/integritet", [TERMS]: "https://operator.example/villkor" })).toEqual({
      privacyNotice: "https://operator.example/integritet",
      terms: "https://operator.example/villkor",
    });
  });

  it.each([
    ["a query", "https://operator.example/doc?id=7&lang=sv", "https://operator.example/doc?id=7&lang=sv"],
    ["a fragment", "https://operator.example/om#integritet", "https://operator.example/om#integritet"],
    ["a port", "https://operator.example:8443/integritet", "https://operator.example:8443/integritet"],
    ["a host with å", "https://på.example/integritet", "https://xn--p-2fa.example/integritet"],
    ["a path with å", "https://operator.example/så-behandlar-vi", "https://operator.example/s%C3%A5-behandlar-vi"],
    ["a host alone", "https://operator.example", "https://operator.example/"],
    ["the scheme in capitals", "HTTPS://operator.example/integritet", "https://operator.example/integritet"],
    ["a colon last in the path", "https://operator.example/om:", "https://operator.example/om:"],
    ["another address in the query", "https://operator.example?u=https://example.org/", "https://operator.example/?u=https://example.org/"],
    ["an IPv6 host that ends in colons", "https://[2001:db8::]/integritet", "https://[2001:db8::]/integritet"],
    ["the install's own host", "https://nortfox.example/privacy.html", "https://nortfox.example/privacy.html"],
  ])("take %s, and hold the address in visible ASCII", (_what, text, address) => {
    const links = linksOf({ [NOTICE]: text, [TERMS]: text });
    expect(links).toEqual({ privacyNotice: address, terms: address });
    expect(address).toMatch(/^[\x21-\x7e]+$/);
  });

  it("take an address of 2000 characters, measured in the form that is sent out", () => {
    const start = "https://operator.example/";
    const longest = start + "a".repeat(2000 - start.length);
    expect(linksOf({ [NOTICE]: longest })).toEqual({ privacyNotice: longest });
    // Fewer than 2000 characters as written, and more once each å is percent-encoded.
    const grows = start + "å".repeat(400);
    expect(grows.length).toBeLessThan(2000);
    expect(() => linksOf({ [NOTICE]: grows })).toThrow("NORTFOX_PRIVACY_NOTICE_URL must be a whole address");
  });

  it.each([
    ["http", "http://operator.example/integritet"],
    ["http on this machine", "http://localhost:8080/integritet"],
    ["another scheme", "javascript:alert(document.domain)"],
    ["no scheme", "operator.example/integritet"],
    ["no scheme but two slashes", "//operator.example/integritet"],
    ["a path alone", "/integritet/notis"],
    ["one slash", "https:/integritet"],
    ["three slashes", "https:///integritet"],
    ["no slash", "https:example.org"],
    ["no host", "https://"],
    ["a query for a host", "https://?id=7"],
    ["a host that is none", "https://operator.example:99999/integritet"],
    ["the scheme twice", "https://https://operator.example/integritet"],
    ["http after the scheme", "https://http://operator.example/integritet"],
    ["two addresses", "https://operator.example,https://operator.example/integritet"],
    ["a colon with no port", "https://operator.example:/integritet"],
    ["a colon with no port, last", "https://operator.example:"],
    ["a colon with no port before a query", "https://operator.example:?id=7"],
    ["a colon with no port before a fragment", "https://operator.example:#integritet"],
    ["a backslash in the host", "https://operator.example\\integritet"],
    ["a backslash first", "https://\\operator.example/integritet"],
    ["a backslash in the path", "https://operator.example/en\\sida"],
    ["a user name", "https://astrid@operator.example/integritet"],
    ["a password", "https://astrid:made-up-password@operator.example/integritet"],
    ["a password alone", "https://:made-up-password@operator.example/integritet"],
    ["a space in it", "https://operator.example/en sida"],
    ["a space first", " https://operator.example/integritet"],
    ["a space last", "https://operator.example/integritet "],
    ["a no-break space", "https://operator.example/en\u00a0sida"],
    ["a tab in the host", "https://oper\tator.example/integritet"],
    ["a line break last", "https://operator.example/integritet\n"],
    ["a control character", "https://operator.example/integ\u0007ritet"],
    ["a zero-width space in the path", "https://operator.example/integ\u200britet"],
    ["a zero-width space in the host", "https://oper\u200bator.example/integritet"],
    ["a byte order mark first", "\ufeffhttps://operator.example/integritet"],
    ["a soft hyphen", "https://operator.example/integ\u00adritet"],
    ["a variation selector", "https://operator.example/integ\ufe0fritet"],
    ["more than 2000 characters", `https://operator.example/${"a".repeat(2001 - "https://operator.example/".length)}`],
  ])("with %s stop the start, naming the setting and never the value", (_what, value) => {
    for (const [setting, example] of [
      [NOTICE, "https://example.org/privacy"],
      [TERMS, "https://example.org/terms"],
    ] as const) {
      const message = failure({ ...ENV, [setting]: value }, `7\n${SECRET}\n`);
      expect(message).toBe(
        `${setting} must be a whole address that starts with https://, such as ${example}, of at most 2000 characters, with no space, invisible character, backslash, user name or password in it. Leave it unset to show no link.`,
      );
      expect(message).not.toContain("operator.example");
      expect(message).not.toContain("made-up-password");
      expect(message).not.toContain("integritet");
    }
  });
});
