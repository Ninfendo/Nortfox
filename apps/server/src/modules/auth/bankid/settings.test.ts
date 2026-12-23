// SPDX-License-Identifier: AGPL-3.0-only

// The install's BankID settings (issue section 1, items 2 to 7; plan F13,
// F14, F43 and 2.7; S1, PL7 and R4): NORTFOX_BANKID_ENVIRONMENT,
// NORTFOX_BANKID_CERTIFICATE_FILE, NORTFOX_BANKID_PASSPHRASE_FILE and
// NORTFOX_TEST_INSTALL. With none of the three BankID settings the install
// has no provider. Each start-up refusal stops the server with a message
// that names the setting, and for a file its path, and never holds the
// passphrase or the file's content. The test environment issues a test
// BankID for any personnummer, so it starts only on an install marked as a
// test install; production starts with or without the mark. An expired
// certificate does not stop the start. Within the 30 days before the
// certificate's end, and after it, the server logs a warning at start and
// once a day, with the test clock here.
//
// The certificates are the stand-in's, made by openssl at test time
// (test/bankid-certificates.ts): no key and no certificate is in the
// repository, and the passphrase is made up. The paths are made up too: the
// files are read through the test's own readers.

import { execFile } from "node:child_process";
import { createSecureContext } from "node:tls";
import { inspect, promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testCertificates, type Pkcs12 } from "../../../../test/bankid-certificates.ts";
import { reachable } from "../../../../test/reachable.ts";
import { CERTIFICATE_WARNING_DAYS, bankIdProviderOf, certificateNotice, leafEndOf, startCertificateWatch, type BankIdSetup } from "./settings.ts";

const DAY = 24 * 60 * 60 * 1000;

/** The paths of the two files, as an install's compose.override.yaml gives them: made up, read through the test's readers. */
const CERTIFICATE = "/run/secrets/bankid-certificate";
const PASSPHRASE = "/run/secrets/bankid-passphrase";

/** The three BankID settings of an install with BankID set up for production. */
const PRODUCTION = { NORTFOX_BANKID_ENVIRONMENT: "production", NORTFOX_BANKID_CERTIFICATE_FILE: CERTIFICATE, NORTFOX_BANKID_PASSPHRASE_FILE: PASSPHRASE };

/** The same for the test environment, on an install marked as a test install. */
const TEST_INSTALL = { ...PRODUCTION, NORTFOX_BANKID_ENVIRONMENT: "test", NORTFOX_TEST_INSTALL: "1" };

/** The readers of an install whose certificate file holds `pkcs12`, and whose passphrase file holds `passphrase` (its passphrase and a line end, by default), or cannot be read (null). */
function files(pkcs12: Pkcs12, passphrase: string | null = `${pkcs12.passphrase}\n`): { readText: (path: string) => string; readBytes: (path: string) => Buffer } {
  return {
    readText: (path) => {
      if (path !== PASSPHRASE || passphrase === null) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      }
      return passphrase;
    },
    // A copy, as the disk gives one: the setup keeps nothing of it.
    readBytes: (path) => {
      if (path !== CERTIFICATE) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      }
      return Buffer.from(pkcs12.pfx);
    },
  };
}

/** The setup of these settings and files. */
function setupOf(env: Readonly<Record<string, string | undefined>>, pkcs12: Pkcs12, passphrase?: string | null): BankIdSetup | undefined {
  const { readText, readBytes } = files(pkcs12, passphrase);
  return bankIdProviderOf(env, readText, readBytes);
}

/** What a text must never hold: the passphrase, or any of the certificate file's content. */
function expectNoSecretIn(text: string, pkcs12: Pkcs12): void {
  expect(text).not.toContain(pkcs12.passphrase);
  expect(text).not.toContain(pkcs12.passphrase.slice(0, 12));
  // An empty file holds nothing to find.
  if (pkcs12.pfx.length === 0) {
    return;
  }
  const start = pkcs12.pfx.subarray(0, 24);
  // inspect shows a Buffer as spaced hex, "<Buffer 30 82 ...>".
  for (const form of [start.toString("base64"), start.toString("hex"), start.toString("latin1"), inspect(start).slice("<Buffer ".length, -1)]) {
    expect(text).not.toContain(form);
  }
}

/** The message that stops the start with these settings and files, after checking it holds no secret. */
function refusal(env: Readonly<Record<string, string | undefined>>, pkcs12: Pkcs12, passphrase?: string | null): string {
  try {
    setupOf(env, pkcs12, passphrase);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    expectNoSecretIn(message, pkcs12);
    return message;
  }
  throw new Error("The server would start.");
}

// openssl takes about a third of a second a run on Windows, and the first case makes the client's files.
const MAKING = { timeout: 60_000 };

const NEW_SETTINGS =
  "NORTFOX_BANKID_PROVIDER is gone. An install sets up BankID with NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, " +
  "and marks a test install with NORTFOX_TEST_INSTALL (deploy/README.md). Unset NORTFOX_BANKID_PROVIDER.";

const TEST_WITHOUT_MARK =
  "NORTFOX_BANKID_ENVIRONMENT is test, and this install is not marked as a test install. The test environment issues a test BankID for any personnummer, " +
  "so it runs only on an install marked as a test install with NORTFOX_TEST_INSTALL=1. An install with real people uses production.";

describe("the BankID settings", MAKING, () => {
  const certificates = testCertificates();

  it("give no provider with none of the three BankID settings", () => {
    expect(setupOf({}, certificates.client())).toBeUndefined();
    expect(setupOf({ NORTFOX_BANKID_ENVIRONMENT: "", NORTFOX_BANKID_CERTIFICATE_FILE: "", NORTFOX_BANKID_PASSPHRASE_FILE: "", NORTFOX_TEST_INSTALL: "" }, certificates.client())).toBeUndefined();
    for (const mark of ["1", "0"]) {
      expect(setupOf({ NORTFOX_TEST_INSTALL: mark }, certificates.client())).toBeUndefined();
    }
  });

  it("give the provider of production, with the certificate's end, and read each file once", () => {
    const client = certificates.client();
    const read: string[] = [];
    const { readText, readBytes } = files(client);
    const setup = bankIdProviderOf(
      PRODUCTION,
      (path) => {
        read.push(`text ${path}`);
        return readText(path);
      },
      (path) => {
        read.push(`bytes ${path}`);
        return readBytes(path);
      },
    );
    expect(setup?.environment).toBe("production");
    expect(Object.keys(setup?.provider ?? {}).sort()).toEqual(["cancel", "collect", "start"]);
    expect(setup?.certificateEndsAt.getTime()).toBeGreaterThan(Date.now());
    expect(read).toEqual([`text ${PASSPHRASE}`, `bytes ${CERTIFICATE}`]);
  });

  it("take the passphrase file with a Windows line end, and without one", () => {
    const client = certificates.client();
    expect(setupOf(PRODUCTION, client, `${client.passphrase}\r\n`)?.environment).toBe("production");
    expect(setupOf(PRODUCTION, client, client.passphrase)?.environment).toBe("production");
  });

  it("keep no passphrase and nothing of the file in the provider's fields: the secure context alone holds them", () => {
    const client = certificates.client();
    const setup = setupOf(PRODUCTION, client);
    const seen = inspect(setup, { showHidden: true, depth: Infinity, getters: true });
    expect(seen).toContain("certificateEndsAt");
    expectNoSecretIn(seen, client);
    // Each value that code can reach in the setup, hidden ones and those of getters too: no binary value at all, and no text of a secret.
    const reached = reachable(setup);
    expect(reached.texts).toEqual(expect.arrayContaining(["provider", "environment", "certificateEndsAt", "start", "collect", "cancel"]));
    expect(reached.bytes).toEqual([]);
    for (const text of reached.texts) {
      expectNoSecretIn(text, client);
    }
  });

  describe("the test environment (PL7, R4)", () => {
    it.each([
      ["unset", {}],
      ["empty", { NORTFOX_TEST_INSTALL: "" }],
      ["0", { NORTFOX_TEST_INSTALL: "0" }],
    ])("without the test-install mark (%s) stops the start, and says why", (_case, mark) => {
      expect(refusal({ ...PRODUCTION, NORTFOX_BANKID_ENVIRONMENT: "test", ...mark }, certificates.client())).toBe(TEST_WITHOUT_MARK);
    });

    it("with the mark it starts", () => {
      expect(setupOf(TEST_INSTALL, certificates.client())?.environment).toBe("test");
    });

    it("production starts with or without the mark", () => {
      for (const mark of [{}, { NORTFOX_TEST_INSTALL: "" }, { NORTFOX_TEST_INSTALL: "0" }, { NORTFOX_TEST_INSTALL: "1" }]) {
        expect(setupOf({ ...PRODUCTION, ...mark }, certificates.client())?.environment).toBe("production");
      }
    });
  });

  describe("each start-up refusal stops the start with its message, which never holds the passphrase (S1)", () => {
    it.each(["fake", "test", "FakeBankId", "../test/bankid.ts", "apps/server/test/bankid-stand-in.ts", "stand-in", "1", "bankid", "relying-party"])(
      "NORTFOX_BANKID_PROVIDER=%s stops the start and names the new settings, also with BankID set up and with none of it",
      (value) => {
        expect(refusal({ NORTFOX_BANKID_PROVIDER: value }, certificates.client())).toBe(NEW_SETTINGS);
        expect(refusal({ ...PRODUCTION, NORTFOX_BANKID_PROVIDER: value }, certificates.client())).toBe(NEW_SETTINGS);
      },
    );

    it.each(["yes", "true", "2", " 1", "1 ", "test"])("NORTFOX_TEST_INSTALL=%j stops the start, also with no BankID setting", (value) => {
      const message = `NORTFOX_TEST_INSTALL must be 1 on a test install, and 0 or unset on any other; "${value}" is neither.`;
      expect(refusal({ NORTFOX_TEST_INSTALL: value }, certificates.client())).toBe(message);
      expect(refusal({ ...TEST_INSTALL, NORTFOX_TEST_INSTALL: value }, certificates.client())).toBe(message);
    });

    it.each([
      [["NORTFOX_BANKID_ENVIRONMENT"], "NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE are"],
      [["NORTFOX_BANKID_CERTIFICATE_FILE"], "NORTFOX_BANKID_ENVIRONMENT and NORTFOX_BANKID_PASSPHRASE_FILE are"],
      [["NORTFOX_BANKID_PASSPHRASE_FILE"], "NORTFOX_BANKID_ENVIRONMENT and NORTFOX_BANKID_CERTIFICATE_FILE are"],
      [["NORTFOX_BANKID_ENVIRONMENT", "NORTFOX_BANKID_CERTIFICATE_FILE"], "NORTFOX_BANKID_PASSPHRASE_FILE is"],
      [["NORTFOX_BANKID_ENVIRONMENT", "NORTFOX_BANKID_PASSPHRASE_FILE"], "NORTFOX_BANKID_CERTIFICATE_FILE is"],
      [["NORTFOX_BANKID_CERTIFICATE_FILE", "NORTFOX_BANKID_PASSPHRASE_FILE"], "NORTFOX_BANKID_ENVIRONMENT is"],
    ])("with only %j set, the start stops and names the missing ones", (set, missing) => {
      const env = Object.fromEntries(set.map((name) => [name, PRODUCTION[name as keyof typeof PRODUCTION]]));
      expect(refusal(env, certificates.client())).toBe(
        `BankID needs all three of NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, or none of them. ${missing} not set.`,
      );
    });

    it.each(["prod", "Production", "TEST", "staging", " test"])("NORTFOX_BANKID_ENVIRONMENT=%j stops the start", (value) => {
      expect(refusal({ ...TEST_INSTALL, NORTFOX_BANKID_ENVIRONMENT: value }, certificates.client())).toBe(
        `NORTFOX_BANKID_ENVIRONMENT must be test or production; "${value}" is neither.`,
      );
    });

    it("a passphrase file that cannot be read stops the start, and names its path", () => {
      expect(refusal(PRODUCTION, certificates.client(), null)).toBe(`NORTFOX_BANKID_PASSPHRASE_FILE: the file ${PASSPHRASE} cannot be read.`);
    });

    it.each([
      ["empty", ""],
      ["a line end alone", "\n"],
      ["a Windows line end alone", "\r\n"],
    ])("a passphrase file that is %s stops the start", (_case, text) => {
      expect(refusal(PRODUCTION, certificates.client(), text)).toBe(
        `NORTFOX_BANKID_PASSPHRASE_FILE: the file ${PASSPHRASE} is empty. It holds the passphrase of the BankID certificate on its one line.`,
      );
    });

    it("a passphrase file of two lines stops the start", () => {
      const client = certificates.client();
      expect(refusal(PRODUCTION, client, `${client.passphrase}\nmore\n`)).toBe(
        `NORTFOX_BANKID_PASSPHRASE_FILE: the file ${PASSPHRASE} must hold the passphrase of the BankID certificate on its one line.`,
      );
    });

    it("a certificate file that cannot be read stops the start, and names its path", () => {
      const client = certificates.client();
      const { readText } = files(client);
      expect(() =>
        bankIdProviderOf(PRODUCTION, readText, () => {
          throw new Error(`EACCES: permission denied, open '${CERTIFICATE}'`);
        }),
      ).toThrow(`NORTFOX_BANKID_CERTIFICATE_FILE: the file ${CERTIFICATE} cannot be read.`);
    });

    it("a certificate file that is no PKCS#12 stops the start: a PEM certificate, and a text", () => {
      const client = certificates.client();
      const notPkcs12 = (bytes: Buffer): Pkcs12 => ({ ...client, pfx: bytes });
      const message = `NORTFOX_BANKID_CERTIFICATE_FILE: the file ${CERTIFICATE} is not a PKCS#12 file. It must hold the install's BankID certificate with its key, as BankID Keygen exports it (.p12 or .pfx).`;
      expect(refusal(PRODUCTION, notPkcs12(Buffer.from(certificates.clientRoot().cert)))).toBe(message);
      expect(refusal(PRODUCTION, notPkcs12(Buffer.from("not a certificate\n")))).toBe(message);
      expect(refusal(PRODUCTION, notPkcs12(Buffer.alloc(0)))).toBe(message);
    });

    it("a certificate that does not open with the passphrase stops the start", () => {
      const client = certificates.client();
      expect(refusal(PRODUCTION, client, `${client.passphrase}-fel\n`)).toBe(
        `NORTFOX_BANKID_CERTIFICATE_FILE: the file ${CERTIFICATE} does not open with the passphrase in NORTFOX_BANKID_PASSPHRASE_FILE.`,
      );
    });

    it("a PKCS#12 with no key stops the start with its own message, which never holds the passphrase", () => {
      expect(refusal(PRODUCTION, certificates.clientWithoutKey())).toBe(
        `NORTFOX_BANKID_CERTIFICATE_FILE: the file ${CERTIFICATE} holds no private key. Export the BankID certificate again with its key.`,
      );
    });

    it("a PKCS#12 with the key alone and no certificate stops the start with its own message, which never holds the passphrase", () => {
      expect(refusal(PRODUCTION, certificates.keyAlone())).toBe(
        `NORTFOX_BANKID_CERTIFICATE_FILE: the file ${CERTIFICATE} holds a key and no certificate. Export the BankID certificate again with its key.`,
      );
    });

    it("a PKCS#12 of the legacy algorithms stops the start with a hint to export it again with modern ones", () => {
      expect(refusal(PRODUCTION, certificates.legacyClient())).toBe(
        `NORTFOX_BANKID_CERTIFICATE_FILE: the file ${CERTIFICATE} uses old algorithms, which the OpenSSL 3 of this server's Node does not open. ` +
          "Export it again with modern ones, AES-256 and SHA-256, as deploy/README.md says.",
      );
    });

    it("with two wrong settings at once, the first in the order of the checks gives the message", () => {
      const client = certificates.client();
      // Each pair holds two wrong settings, so each pins one seam of the order: the check named first must come before the other.
      const pairs: readonly (readonly [Readonly<Record<string, string>>, string | undefined, string])[] = [
        // NORTFOX_BANKID_PROVIDER first, before the mark.
        [{ ...PRODUCTION, NORTFOX_BANKID_PROVIDER: "fake", NORTFOX_TEST_INSTALL: "yes" }, undefined, NEW_SETTINGS],
        // The mark, before one BankID setting missing.
        [{ NORTFOX_BANKID_ENVIRONMENT: "test", NORTFOX_TEST_INSTALL: "yes" }, undefined, `NORTFOX_TEST_INSTALL must be 1 on a test install, and 0 or unset on any other; "yes" is neither.`],
        // One missing, before an environment that is neither.
        [
          { NORTFOX_BANKID_ENVIRONMENT: "prod", NORTFOX_BANKID_CERTIFICATE_FILE: CERTIFICATE },
          undefined,
          "BankID needs all three of NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, or none of them. NORTFOX_BANKID_PASSPHRASE_FILE is not set.",
        ],
        // One missing, before the test environment without the mark.
        [
          { NORTFOX_BANKID_ENVIRONMENT: "test", NORTFOX_BANKID_CERTIFICATE_FILE: CERTIFICATE },
          undefined,
          "BankID needs all three of NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, or none of them. NORTFOX_BANKID_PASSPHRASE_FILE is not set.",
        ],
        // The environment, before its files: here an empty passphrase file.
        [{ ...PRODUCTION, NORTFOX_BANKID_ENVIRONMENT: "prod" }, "", `NORTFOX_BANKID_ENVIRONMENT must be test or production; "prod" is neither.`],
        // The test environment without the mark, before its files.
        [{ ...PRODUCTION, NORTFOX_BANKID_ENVIRONMENT: "test" }, "", TEST_WITHOUT_MARK],
        // The passphrase file, before the certificate file.
        [{ ...PRODUCTION, NORTFOX_BANKID_CERTIFICATE_FILE: "/run/secrets/gone" }, "", `NORTFOX_BANKID_PASSPHRASE_FILE: the file ${PASSPHRASE} is empty. It holds the passphrase of the BankID certificate on its one line.`],
      ];
      for (const [env, passphrase, message] of pairs) {
        expect(refusal(env, client, passphrase)).toBe(message);
      }
    });

    it("read the end from the secure context's own certificate, and throw on a context that holds none", () => {
      const client = certificates.clientEndingIn(40);
      const context = createSecureContext({ pfx: client.pfx, passphrase: client.passphrase });
      expect(leafEndOf(context).getTime()).toBe(setupOf(PRODUCTION, client)?.certificateEndsAt.getTime());
      expect(() => leafEndOf(createSecureContext())).toThrow("The secure context holds no certificate.");
    });

    it("an expired certificate does not stop the start", () => {
      const setup = setupOf(PRODUCTION, certificates.expiredClient());
      expect(setup?.environment).toBe("production");
      expect(setup?.certificateEndsAt.getTime()).toBeLessThan(Date.now());
    });
  });
});

// The warning before the certificate's end, and after it (the owner's answer
// 12 of 2026-12-05, and his yes of 2026-12-06 to the warning after the end;
// plan F43): the server logs it at start and once a day while the
// certificate is within 30 days of its end or past it. The daily timer is
// unref'd and cleared when the server closes. The test clock is Vitest's fake
// timers and Date, so a day passes at once.
describe("the warning of the certificate's end (S1, F43)", MAKING, () => {
  const certificates = testCertificates();

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The watch of the certificate in `pkcs12`, started now on the test clock, and every line it logged. */
  function watching(pkcs12: Pkcs12): { readonly lines: string[]; readonly endsAt: Date; readonly stop: () => void } {
    vi.useFakeTimers({ now: Date.now(), toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    const setup = setupOf(PRODUCTION, pkcs12);
    if (setup === undefined) {
      throw new Error("The settings gave no provider.");
    }
    const lines: string[] = [];
    const watch = startCertificateWatch({ endsAt: setup.certificateEndsAt, now: () => new Date(), log: (line) => lines.push(line) });
    return { lines, endsAt: setup.certificateEndsAt, stop: () => { watch.stop(); } };
  }

  /** The date of an end, as the warning gives it. */
  const dateOf = (endsAt: Date): string => endsAt.toISOString().slice(0, 10);

  const ending = (endsAt: Date): string =>
    `The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ends on ${dateOf(endsAt)}. Replace it before then (deploy/README.md).`;
  const ended = (endsAt: Date): string =>
    `The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ended on ${dateOf(endsAt)}. Every BankID call fails until it is replaced.`;

  it("a certificate that ends in 20 days logs the warning at start and again a day later", () => {
    const watch = watching(certificates.clientEndingIn(20));
    expect(watch.lines).toEqual([ending(watch.endsAt)]);
    vi.advanceTimersByTime(DAY - 1);
    expect(watch.lines).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(watch.lines).toEqual([ending(watch.endsAt), ending(watch.endsAt)]);
    vi.advanceTimersByTime(DAY);
    expect(watch.lines).toHaveLength(3);
    watch.stop();
  });

  it("one that ends in 40 days logs none until the clock reaches 30 days before its end", () => {
    const watch = watching(certificates.clientEndingIn(40));
    expect(watch.lines).toEqual([]);
    // Day 9: a little over 31 days are left.
    vi.advanceTimersByTime(9 * DAY);
    expect(watch.lines).toEqual([]);
    // Day 10: a little under 30 days are left.
    vi.advanceTimersByTime(DAY);
    expect(watch.lines).toEqual([ending(watch.endsAt)]);
    watch.stop();
  });

  it("one that ended starts, and logs that it ended, at start and a day later", () => {
    const watch = watching(certificates.expiredClient());
    expect(watch.endsAt.getTime()).toBeLessThan(Date.now());
    expect(watch.lines).toEqual([ended(watch.endsAt)]);
    vi.advanceTimersByTime(DAY);
    expect(watch.lines).toEqual([ended(watch.endsAt), ended(watch.endsAt)]);
    watch.stop();
  });

  it("one that ends while the server runs moves from the warning to the message that it ended", () => {
    const endsAt = new Date(Date.now() + DAY + 1000);
    vi.useFakeTimers({ now: Date.now(), toFake: ["setInterval", "clearInterval", "Date"] });
    const lines: string[] = [];
    const watch = startCertificateWatch({ endsAt, now: () => new Date(), log: (line) => lines.push(line) });
    vi.advanceTimersByTime(2 * DAY);
    expect(lines).toEqual([ending(endsAt), ending(endsAt), ended(endsAt)]);
    watch.stop();
  });

  it("each of the two messages names the setting and the end date, and never the passphrase or the file's content", () => {
    for (const pkcs12 of [certificates.clientEndingIn(20), certificates.expiredClient()]) {
      const watch = watching(pkcs12);
      const [line] = watch.lines;
      expect(line).toContain("NORTFOX_BANKID_CERTIFICATE_FILE");
      expect(line).toContain(dateOf(watch.endsAt));
      expect(line).not.toContain(CERTIFICATE);
      expectNoSecretIn(line ?? "", pkcs12);
      watch.stop();
      vi.useRealTimers();
    }
  });

  it("the notice holds within the 30 days before the end and after it, and not before", () => {
    const endsAt = new Date("2027-03-31T12:00:00.000Z");
    expect(CERTIFICATE_WARNING_DAYS).toBe(30);
    expect(certificateNotice(endsAt, new Date(endsAt.getTime() - 30 * DAY - 1))).toBeUndefined();
    expect(certificateNotice(endsAt, new Date(endsAt.getTime() - 30 * DAY))).toBe(ending(endsAt));
    expect(certificateNotice(endsAt, endsAt)).toBe(ending(endsAt));
    expect(certificateNotice(endsAt, new Date(endsAt.getTime() + 1))).toBe(ended(endsAt));
    expect(certificateNotice(endsAt, new Date(endsAt.getTime() + 400 * DAY))).toBe(ended(endsAt));
  });

  it("the server's close clears the daily timer", () => {
    const watch = watching(certificates.clientEndingIn(20));
    expect(watch.lines).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    watch.stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3 * DAY);
    expect(watch.lines).toHaveLength(1);
  });

  it("the daily timer keeps no process alive: a process that starts the watch alone ends at once", async () => {
    const settings = new URL("./settings.ts", import.meta.url).href;
    const script = `const { startCertificateWatch } = await import(${JSON.stringify(settings)}); startCertificateWatch({ endsAt: new Date(Date.now() + 86400000), now: () => new Date(), log: (line) => console.log(line) });`;
    // A timer that is not unref'd keeps the child for a day: the time-out kills it, and the case fails.
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { timeout: 20_000 });
    expect(stdout.trim()).toMatch(/^The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ends on \d{4}-\d{2}-\d{2}\. Replace it before then \(deploy\/README\.md\)\.$/);
  });
});
