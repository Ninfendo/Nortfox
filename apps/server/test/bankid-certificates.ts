// SPDX-License-Identifier: AGPL-3.0-only

// The certificates of the BankID stand-in (plan F11 and 2.5), made at test
// time by the openssl command, since Node cannot issue a certificate. No key
// and no certificate is in the repository. Each file is made on its first
// use, once per process, in a new temporary folder that the process removes
// when it ends. Every key is EC P-256. The passphrase of the PKCS#12 files
// is made up and random, one per process.
//
// - The server root, and the stand-in's server certificate for 127.0.0.1
//   and localhost that it issued.
// - The client root, and the client's certificate that it issued, in
//   PKCS#12, which carries the client root too, as a file from BankID
//   Keygen carries its issuing chain.
// - A server certificate for 127.0.0.1 that the client root issued: a
//   server that shows it passes the chain's check through the CA inside the
//   PKCS#12, and only the provider's pin of the root refuses it (S2).
// - Another root, and a client certificate in PKCS#12 that it issued: the
//   stand-in refuses it.
// - An expired client certificate of the client root, in PKCS#12, made with
//   openssl ca and a past -startdate and -enddate, since req and x509 take
//   -not_before and -not_after only from OpenSSL 3.4, and CI's ubuntu-24.04
//   runner has 3.0.
//
// NORTFOX_TEST_OPENSSL names the command when it is not on the path, as on
// Windows, where Git for Windows has it. Without it the tests that need a
// file fail, with a message that names that setting. They never skip.

import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A key and its certificate, in PEM, and the file of the certificate. */
export interface KeyPair {
  readonly key: string;
  readonly cert: string;
  readonly certFile: string;
}

/** A PKCS#12 file: its bytes, its path and its passphrase. */
export interface Pkcs12 {
  readonly pfx: Buffer;
  readonly file: string;
  readonly passphrase: string;
}

/** A root: its certificate in PEM and its file. */
export interface Root {
  readonly cert: string;
  readonly certFile: string;
}

/** The stand-in's files, each made on its first use. */
export interface Certificates {
  /** The temporary folder that holds the files. */
  readonly folder: string;
  /** How many times the maker ran openssl. */
  readonly runs: number;
  serverRoot(): Root;
  /** The stand-in's server certificate for 127.0.0.1 and localhost, of the server root. */
  server(): KeyPair;
  clientRoot(): Root;
  /** The client's certificate of the client root, in PKCS#12 with the client root. */
  client(): Pkcs12;
  /** A server certificate for 127.0.0.1 that the client root issued. */
  serverByClientRoot(): KeyPair;
  otherRoot(): Root;
  /** A client certificate that the other root issued, in PKCS#12. */
  otherClient(): Pkcs12;
  /** An expired client certificate of the client root, in PKCS#12. */
  expiredClient(): Pkcs12;
}

/** The extensions of each kind of certificate, and the small CA that issues the expired one. */
const CONFIG = `[req]
distinguished_name = dn
prompt = no

[dn]
CN = NortFox stand-in

[root]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash

[server]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = IP:127.0.0.1, DNS:localhost
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid

[client]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = clientAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid

[ca]
default_ca = expired

[expired]
database = index.txt
new_certs_dir = .
serial = serial.txt
default_md = sha256
policy = any
unique_subject = no
copy_extensions = none

[any]
commonName = supplied
organizationName = optional
`;

/** The organisation of every certificate: made up. */
const ORGANISATION = "NortFox stand-in test";

/** A maker of the stand-in's files with the openssl command `openssl`. */
export function makeCertificates(openssl: string): Certificates {
  let folder: string | undefined;
  let runs = 0;
  const passphrase = randomBytes(24).toString("base64url");
  const made = new Map<string, unknown>();

  /** The folder, made at the first file, and removed when the process ends. */
  const here = (): string => {
    if (folder === undefined) {
      const created = mkdtempSync(join(tmpdir(), "nortfox-bankid-"));
      folder = created;
      writeFileSync(join(created, "openssl.cnf"), CONFIG);
      process.once("exit", () => {
        rmSync(created, { recursive: true, force: true });
      });
    }
    return folder;
  };

  /** Runs openssl in the folder, with the passphrase in its environment. */
  const run = (args: readonly string[]): void => {
    const cwd = here();
    runs += 1;
    try {
      execFileSync(openssl, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NORTFOX_STAND_IN_PASS: passphrase, OPENSSL_CONF: join(cwd, "openssl.cnf") } });
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & { readonly stderr?: Buffer };
      if (failure.code === "ENOENT") {
        throw new Error(`The BankID stand-in's certificates need the openssl command, and "${openssl}" was not found. Put openssl on the path, or name it in NORTFOX_TEST_OPENSSL.`, {
          cause: error,
        });
      }
      throw new Error(`openssl ${args.slice(0, 2).join(" ")} failed: ${failure.stderr?.toString("utf8").trim() ?? failure.message}`, { cause: error });
    }
  };

  /** The value of `name`, made by `make` on its first ask. */
  const once = <T>(name: string, make: () => T): T => {
    if (made.has(name)) {
      return made.get(name) as T;
    }
    const value = make();
    made.set(name, value);
    return value;
  };

  const file = (name: string): string => join(here(), name);
  const text = (name: string): string => readFileSync(file(name), "utf8");

  /** A self-signed root. */
  const root = (name: string, commonName: string): Root =>
    once(name, () => {
      run(["req", "-x509", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-noenc", "-keyout", `${name}.key`, "-out", `${name}.pem`, "-days", "30"].concat(subject(commonName), ["-config", "openssl.cnf", "-extensions", "root"]));
      return { cert: text(`${name}.pem`), certFile: file(`${name}.pem`) };
    });

  /** A key and its signing request. */
  const request = (name: string, commonName: string): void => {
    run(["req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-noenc", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-config", "openssl.cnf"].concat(subject(commonName)));
  };

  /** A certificate of `issuer`, with the extensions of `kind`. */
  const leaf = (name: string, commonName: string, issuer: Root & { readonly name: string }, kind: "server" | "client"): KeyPair =>
    once(name, () => {
      request(name, commonName);
      run([
        "x509",
        "-req",
        "-in",
        `${name}.csr`,
        "-CA",
        `${issuer.name}.pem`,
        "-CAkey",
        `${issuer.name}.key`,
        "-set_serial",
        String(randomInt(1, 2 ** 47)),
        "-days",
        "30",
        "-sha256",
        "-extfile",
        "openssl.cnf",
        "-extensions",
        kind,
        "-out",
        `${name}.pem`,
      ]);
      return { key: text(`${name}.key`), cert: text(`${name}.pem`), certFile: file(`${name}.pem`) };
    });

  /** The PKCS#12 file of a key and its certificate, with `chain` as its CA certificates. */
  const pkcs12 = (name: string, of: string, chain?: string): Pkcs12 =>
    once(`${name}.p12`, () => {
      run(["pkcs12", "-export", "-inkey", `${of}.key`, "-in", `${of}.pem`, ...(chain === undefined ? [] : ["-certfile", `${chain}.pem`]), "-passout", "env:NORTFOX_STAND_IN_PASS", "-out", `${name}.p12`]);
      return { pfx: readFileSync(file(`${name}.p12`)), file: file(`${name}.p12`), passphrase };
    });

  const serverRoot = (): Root & { readonly name: string } => ({ ...root("server-root", "Stand-in server root"), name: "server-root" });
  const clientRoot = (): Root & { readonly name: string } => ({ ...root("client-root", "Stand-in client root"), name: "client-root" });
  const otherRoot = (): Root & { readonly name: string } => ({ ...root("other-root", "Stand-in other root"), name: "other-root" });

  return {
    get folder() {
      return here();
    },
    get runs() {
      return runs;
    },
    serverRoot: () => root("server-root", "Stand-in server root"),
    server: () => leaf("server", "127.0.0.1", serverRoot(), "server"),
    clientRoot: () => root("client-root", "Stand-in client root"),
    client: () => {
      leaf("client", "Stand-in client", clientRoot(), "client");
      return pkcs12("client", "client", "client-root");
    },
    serverByClientRoot: () => leaf("server-by-client-root", "127.0.0.1", clientRoot(), "server"),
    otherRoot: () => root("other-root", "Stand-in other root"),
    otherClient: () => {
      leaf("other-client", "Stand-in client of another root", otherRoot(), "client");
      return pkcs12("other-client", "other-client");
    },
    expiredClient: () =>
      once("expired-client", () => {
        const issuer = clientRoot();
        request("expired-client", "Stand-in expired client");
        writeFileSync(file("index.txt"), "");
        writeFileSync(file("serial.txt"), `${randomBytes(8).toString("hex").toUpperCase()}\n`);
        run([
          "ca",
          "-batch",
          "-config",
          "openssl.cnf",
          "-cert",
          `${issuer.name}.pem`,
          "-keyfile",
          `${issuer.name}.key`,
          "-in",
          "expired-client.csr",
          "-out",
          "expired-client.pem",
          "-startdate",
          "200101000000Z",
          "-enddate",
          "200201000000Z",
          "-extfile",
          "openssl.cnf",
          "-extensions",
          "client",
          "-notext",
        ]);
        return pkcs12("expired-client", "expired-client");
      }),
  };
}

/** The subject arguments of a certificate named `commonName`. */
function subject(commonName: string): string[] {
  return ["-subj", `/O=${ORGANISATION}/CN=${commonName}`];
}

let shared: Certificates | undefined;

/** The process's one maker, with the command that NORTFOX_TEST_OPENSSL names, or openssl on the path. */
export function testCertificates(): Certificates {
  shared ??= makeCertificates(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl");
  return shared;
}
