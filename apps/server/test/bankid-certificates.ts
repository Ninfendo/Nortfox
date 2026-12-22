// SPDX-License-Identifier: AGPL-3.0-only

// The certificates of the BankID stand-in (plan F11 and 2.5), made at test
// time by the openssl command, since Node cannot issue a certificate. No key
// and no certificate is in the repository. Each file is made on its first
// use, once per process, in a new temporary folder. Under Vitest that folder
// lies in the run's folder (run-folder.ts), which Vitest's main process
// removes when the run ends: Vitest ends its workers with a signal, so no
// handler of a worker's exit runs. A plain Node process removes its own
// folder when it ends. Every key is EC P-256. The passphrase of the PKCS#12
// files is made up and random, one per process.
//
// - The server root, and the stand-in's server certificate for 127.0.0.1
//   and localhost that it issued.
// - The client root, and the client's certificate that it issued, in
//   PKCS#12, which carries the client root too, as a file from BankID
//   Keygen carries its issuing chain.
// - A server certificate for 127.0.0.1 that the client root issued: a
//   server that shows it passes the chain's check through the CA inside the
//   PKCS#12, and only the provider's pin of the root refuses it (S2).
// - That certificate again, with a forged intermediate and the server root.
//   The intermediate has the client root's subject and key, and names the
//   server root as its issuer, but a key of its own signed it. So the
//   chain's names reach the server root, but no signature of the server
//   root's is in it. Node links a chain by names and key ids alone, so only
//   a pin that checks each link's signature refuses it.
// - A certificate for 127.0.0.1 of the server root for client
//   authentication alone: Node refuses it as a server's with
//   INVALID_PURPOSE.
// - For the pin's own checks of a link: a certificate for 127.0.0.1 under an
//   intermediate of the server root that is no CA, though its key usage
//   lets it sign certificates; and a root with the server root's key under
//   another subject, whose key signs as the server root's does.
// - Another root, and a client certificate in PKCS#12 that it issued: the
//   stand-in refuses it.
// - An expired client certificate of the client root, in PKCS#12, made with
//   openssl ca and a past -startdate and -enddate, since req and x509 take
//   -not_before and -not_after only from OpenSSL 3.4, and CI's ubuntu-24.04
//   runner has 3.0.
// - For the settings' refusals and the warning before a certificate's end
//   (slice 2f, part 4): the client's certificate and key in a PKCS#12 of the
//   legacy algorithms, which Node's OpenSSL 3 does not open (openssl pkcs12
//   -legacy, which needs OpenSSL's legacy provider); its certificate alone
//   in a PKCS#12 with no key; its key alone in one with no certificate; and
//   client certificates of the client root that end in 20 and in 40 days.
//
// The command must be OpenSSL 3.0 or later: the maker uses -noenc and
// authorityKeyIdentifier = none, which came in 3.0. LibreSSL, the openssl
// on the path of macOS, has neither. NORTFOX_TEST_OPENSSL names the command
// when the right one is not first on the path: on Windows, where Git for
// Windows has it, and on macOS, where Homebrew's openssl@3 is not on the
// path. Without it, or with an older one, the tests that need a file fail,
// with a message that names the version and that setting. They never skip.

import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN_FOLDER } from "./run-folder.ts";

/** A key and its certificate, in PEM, and the file of each. */
export interface KeyPair {
  readonly key: string;
  readonly keyFile: string;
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
  /** The client's key and certificate in PEM, which its PKCS#12 holds: for the scans that look for the key's text. */
  clientKey(): KeyPair;
  /** A server certificate for 127.0.0.1 that the client root issued. */
  serverByClientRoot(): KeyPair;
  /** That certificate's key, and the certificate with a forged intermediate and the server root, as a server sends its chain. */
  serverWithForgedChain(): KeyPair;
  /** A certificate for 127.0.0.1 of the server root for client authentication alone. */
  serverOfWrongPurpose(): KeyPair;
  /** A certificate for 127.0.0.1 and its issuer, which the server root issued as no CA though its key usage lets it sign certificates: the chain, leaf first. */
  serverUnderNoCa(): KeyPair;
  /** A root with the server root's key and another subject: its key signs as the server root's does, but its name issued nothing. */
  serverRootTwin(): Root;
  otherRoot(): Root;
  /** A client certificate that the other root issued, in PKCS#12. */
  otherClient(): Pkcs12;
  /** An expired client certificate of the client root, in PKCS#12. */
  expiredClient(): Pkcs12;
  /** The client's certificate and key in a PKCS#12 of the legacy algorithms, which Node's OpenSSL 3 does not open. */
  legacyClient(): Pkcs12;
  /** The client's certificate alone, in a PKCS#12 with no key. */
  clientWithoutKey(): Pkcs12;
  /** The client's key alone, in a PKCS#12 with no certificate. */
  keyAlone(): Pkcs12;
  /** A client certificate of the client root that ends in `days` days, in PKCS#12. */
  clientEndingIn(days: 20 | 40): Pkcs12;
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

[forged]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = none

[wrong_purpose]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = clientAuth
subjectAltName = IP:127.0.0.1, DNS:localhost
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid

[no_ca]
basicConstraints = critical, CA:FALSE
keyUsage = critical, keyCertSign, digitalSignature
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

/** The openssl that the maker needs: -noenc and authorityKeyIdentifier = none came in OpenSSL 3.0, and LibreSSL has neither. */
const NEEDED = "OpenSSL 3.0 or later";

/** The organisation of every certificate: made up. */
const ORGANISATION = "NortFox stand-in test";

/** A maker of the stand-in's files with the openssl command `openssl`. */
export function makeCertificates(openssl: string): Certificates {
  let folder: string | undefined;
  let runs = 0;
  const passphrase = randomBytes(24).toString("base64url");
  const made = new Map<string, unknown>();

  /** The folder, made at the first file in the run's folder, or else in the system's, and removed when a plain process ends. */
  const here = (): string => {
    if (folder === undefined) {
      const created = mkdtempSync(join(process.env[RUN_FOLDER] ?? tmpdir(), "nortfox-bankid-"));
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
        throw new Error(`The BankID stand-in's certificates need the openssl command, ${NEEDED}, and "${openssl}" was not found. Put one on the path, or name it in NORTFOX_TEST_OPENSSL.`, {
          cause: error,
        });
      }
      throw new Error(
        `openssl ${args.slice(0, 2).join(" ")} failed, with "${openssl}". The BankID stand-in's certificates need ${NEEDED}: put one on the path, or name it in NORTFOX_TEST_OPENSSL. Its error: ${failure.stderr?.toString("utf8").trim() ?? failure.message}`,
        { cause: error },
      );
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

  /** Issues the certificate `name` of the signing request `name.csr` by `issuer`, with the extensions of `kind`. */
  const issue = (name: string, issuer: string, kind: "server" | "client" | "wrong_purpose" | "forged" | "no_ca", days = 30): void => {
    run([
      "x509",
      "-req",
      "-in",
      `${name}.csr`,
      "-CA",
      `${issuer}.pem`,
      "-CAkey",
      `${issuer}.key`,
      "-set_serial",
      String(randomInt(1, 2 ** 47)),
      "-days",
      String(days),
      "-sha256",
      "-extfile",
      "openssl.cnf",
      "-extensions",
      kind,
      "-out",
      `${name}.pem`,
    ]);
  };

  /** A certificate of `issuer`, with the extensions of `kind`. */
  const leaf = (name: string, commonName: string, issuer: Root & { readonly name: string }, kind: "server" | "client" | "wrong_purpose", days = 30): KeyPair =>
    once(name, () => {
      request(name, commonName);
      issue(name, issuer.name, kind, days);
      return { key: text(`${name}.key`), keyFile: file(`${name}.key`), cert: text(`${name}.pem`), certFile: file(`${name}.pem`) };
    });

  /** The PKCS#12 file `name` that openssl pkcs12 -export makes of what `args` name. */
  const exported = (name: string, args: readonly string[]): Pkcs12 =>
    once(`${name}.p12`, () => {
      run(["pkcs12", "-export", ...args, "-passout", "env:NORTFOX_STAND_IN_PASS", "-out", `${name}.p12`]);
      return { pfx: readFileSync(file(`${name}.p12`)), file: file(`${name}.p12`), passphrase };
    });

  /** The PKCS#12 file of a key and its certificate, with `chain` as its CA certificates. */
  const pkcs12 = (name: string, of: string, chain?: string): Pkcs12 =>
    exported(name, ["-inkey", `${of}.key`, "-in", `${of}.pem`, ...(chain === undefined ? [] : ["-certfile", `${chain}.pem`])]);

  const serverRoot = (): Root & { readonly name: string } => ({ ...root("server-root", "Stand-in server root"), name: "server-root" });
  const clientRoot = (): Root & { readonly name: string } => ({ ...root("client-root", "Stand-in client root"), name: "client-root" });
  const otherRoot = (): Root & { readonly name: string } => ({ ...root("other-root", "Stand-in other root"), name: "other-root" });
  /** The client's key and certificate of the client root: client.key and client.pem. */
  const clientPair = (): KeyPair => leaf("client", "Stand-in client", clientRoot(), "client");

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
      clientPair();
      return pkcs12("client", "client", "client-root");
    },
    clientKey: () => clientPair(),
    serverByClientRoot: () => leaf("server-by-client-root", "127.0.0.1", clientRoot(), "server"),
    serverWithForgedChain: () =>
      once("forged-chain", () => {
        const served = leaf("server-by-client-root", "127.0.0.1", clientRoot(), "server");
        const server = serverRoot();
        // The forger: a root with the server root's subject and a key of its own.
        root("forger", "Stand-in server root");
        // The intermediate: the client root's subject and key, issued by the forger, with no authority key id that would tell the forger from the server root.
        run(["req", "-new", "-key", `${clientRoot().name}.key`, "-out", "forged.csr", "-config", "openssl.cnf"].concat(subject("Stand-in client root")));
        issue("forged", "forger", "forged");
        writeFileSync(file("forged-chain.pem"), served.cert + text("forged.pem") + server.cert);
        return { key: served.key, keyFile: served.keyFile, cert: text("forged-chain.pem"), certFile: file("forged-chain.pem") };
      }),
    serverOfWrongPurpose: () => leaf("server-of-wrong-purpose", "127.0.0.1", serverRoot(), "wrong_purpose"),
    serverUnderNoCa: () =>
      once("server-under-no-ca", () => {
        request("no-ca", "Stand-in intermediate that is no CA");
        issue("no-ca", serverRoot().name, "no_ca");
        request("server-under-no-ca", "127.0.0.1");
        issue("server-under-no-ca", "no-ca", "server");
        writeFileSync(file("server-under-no-ca-chain.pem"), text("server-under-no-ca.pem") + text("no-ca.pem"));
        return {
          key: text("server-under-no-ca.key"),
          keyFile: file("server-under-no-ca.key"),
          cert: text("server-under-no-ca-chain.pem"),
          certFile: file("server-under-no-ca-chain.pem"),
        };
      }),
    serverRootTwin: () =>
      once("server-root-twin", () => {
        run(["req", "-x509", "-new", "-key", `${serverRoot().name}.key`, "-out", "server-root-twin.pem", "-days", "30"].concat(subject("Stand-in server root twin"), ["-config", "openssl.cnf", "-extensions", "root"]));
        return { cert: text("server-root-twin.pem"), certFile: file("server-root-twin.pem") };
      }),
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
    legacyClient: () => {
      clientPair();
      return exported("legacy-client", ["-legacy", "-inkey", "client.key", "-in", "client.pem"]);
    },
    clientWithoutKey: () => {
      clientPair();
      return exported("client-without-key", ["-nokeys", "-in", "client.pem"]);
    },
    keyAlone: () => {
      clientPair();
      return exported("key-alone", ["-nocerts", "-inkey", "client.key"]);
    },
    clientEndingIn: (days) => {
      const name = `client-${String(days)}-days`;
      leaf(name, `Stand-in client of ${String(days)} days`, clientRoot(), "client", days);
      return pkcs12(name, name);
    },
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
