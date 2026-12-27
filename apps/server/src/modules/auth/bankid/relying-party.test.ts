// SPDX-License-Identifier: AGPL-3.0-only

// The provider for BankID's relying party API (issue section 1, plan F3 to
// F8 and 2.2 to 2.4), against the stand-in on 127.0.0.1: what goes over the
// wire (S3's half), the trust in the environment's root alone (S2), each
// failure's fixed kind, and BankID's error with its code and status and
// nothing of its details (PL9's half). No test reaches BankID: the base URL
// and the root of each environment are only read. Every value is made up,
// and the personnummer is one of the fixture guard's list.

import { execFile, spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { Agent, request } from "node:https";
import { createServer as createTcpServer, type AddressInfo, type Socket } from "node:net";
import { connect, getCACertificates, setDefaultCACertificates, type ConnectionOptions, type PeerCertificate, type TLSSocket } from "node:tls";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { testCertificates } from "../../../../test/bankid-certificates.ts";
import { standIn, type StandIn } from "../../../../test/bankid-stand-in.ts";
import { BankIdProviderError, RelyingPartyError, guardedBankId, type BankIdStart } from "./provider.ts";
import { ENVIRONMENTS, MAX_ANSWER_BYTES, REQUEST_TIMEOUT_MS, bankIdCredentials, relyingParty, relyingPartyProvider, type BankIdCredentials } from "./relying-party.ts";
import { PRODUCTION_ROOT, TEST_ROOT } from "./roots.ts";

const NUMBER = "19900101-2385";

/** A made-up secret that BankID's details might hold, which nothing may carry on. */
const DETAILS_SECRET = "nf-made-up-secret-7d1e";

/** A start of an order for another device, from a documentation address. */
const START: BankIdStart = { endUserIp: "192.0.2.10", kind: "other-device" };

/** The error that `promise` rejects with, which must be the relying party's. */
async function errorOf(promise: Promise<unknown>): Promise<RelyingPartyError> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(RelyingPartyError);
  return error as RelyingPartyError;
}

/** The PEM blocks of a chain, in its order. */
function pemsOf(chain: string): string[] {
  return chain.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [];
}

/** Waits by the real clock until `done`, or `ms` have passed. setImmediate is never faked, so it runs under fake timers too. */
async function waitFor(done: () => boolean, ms: number): Promise<void> {
  const end = performance.now() + ms;
  while (!done() && performance.now() < end) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A server for a test, at its base URL, and what stops it. */
interface TestServer {
  readonly endpoint: { readonly baseUrl: string };
  close(): Promise<void>;
}

/** A server on 127.0.0.1 that speaks no TLS, and does `act` with each connection. */
async function plainServer(act: (socket: Socket) => void): Promise<TestServer> {
  const sockets = new Set<Socket>();
  const server = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    act(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: { baseUrl: `https://127.0.0.1:${String(port)}/rp/v6.0/` },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** A server on 127.0.0.1 that speaks no TLS: it drops each connection at once or at the client's first bytes, with a reset or a plain close. */
function dropping(when: "at-once" | "at-hello", how: "reset" | "close"): Promise<TestServer> {
  return plainServer((socket) => {
    const drop = (): void => {
      if (how === "reset") {
        socket.resetAndDestroy();
      } else {
        socket.end();
      }
    };
    if (when === "at-once") {
      drop();
    } else {
      socket.once("data", drop);
    }
  });
}

/** A server on 127.0.0.1 that answers the client's first bytes, its ClientHello, with `bytes`, and keeps the connection open. */
function answeringHello(bytes: Buffer): Promise<TestServer> {
  return plainServer((socket) => {
    socket.once("data", () => {
      socket.write(bytes);
    });
  });
}

/**
 * OpenSSL's own TLS server on 127.0.0.1, at a free port, that speaks TLS 1.2
 * alone or TLS 1.3 alone: openssl s_server with the stand-in's server
 * certificate, which asks for a client certificate of the client root. It
 * verifies that certificate in the handshake, and refuses any other with its
 * alert, as a server built on OpenSSL does. Under TLS 1.2 the alert comes
 * within the handshake; under TLS 1.3 it comes once the client's side of the
 * handshake has ended. Node's own server verifies after the handshake and
 * closes with no alert, so the stand-in cannot show this.
 */
async function opensslServer(version: "1.2" | "1.3"): Promise<TestServer> {
  const certificates = testCertificates();
  const { certFile, keyFile } = certificates.server();
  const only = version === "1.2" ? "-tls1_2" : "-tls1_3";
  const args = ["s_server", "-accept", "127.0.0.1:0", only, "-cert", certFile, "-key", keyFile, "-Verify", "1", "-verify_return_error", "-CAfile", certificates.clientRoot().certFile, "-www"];
  const child = spawn(process.env["NORTFOX_TEST_OPENSSL"] ?? "openssl", args, { stdio: ["pipe", "pipe", "pipe"] });
  const ended = new Promise<void>((resolve) => {
    child.once("close", () => {
      resolve();
    });
  });
  // Its output is read to its end, so a full pipe never stops it.
  let output = "";
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
      const accept = /^ACCEPT .*:(\d+)\r?$/m.exec(output);
      if (accept?.[1] !== undefined) {
        resolve(accept[1]);
      }
    });
    child.once("error", reject);
    child.once("close", (code) => {
      reject(new Error(`openssl s_server ended with ${String(code)} before it listened: ${output}`));
    });
  });
  return {
    endpoint: { baseUrl: `https://127.0.0.1:${port}/rp/v6.0/` },
    close: async () => {
      child.kill();
      await ended;
    },
  };
}

/** What a plain POST over node:https to a server gives, as the provider sends one on a new connection: "answered", or the error's code. */
function requestCode(server: { readonly endpoint: { readonly baseUrl: string } }, credentials: BankIdCredentials): Promise<string> {
  const agent = new Agent({ secureContext: credentials.secureContext, checkServerIdentity: credentials.checkServerIdentity, rejectUnauthorized: true });
  const given = new Promise<string>((resolve) => {
    const outgoing = request(new URL("auth", server.endpoint.baseUrl), { method: "POST", agent, headers: { "content-type": "application/json", "content-length": 2 } }, (incoming) => {
      incoming.resume();
      resolve("answered");
    });
    outgoing.on("error", (error: NodeJS.ErrnoException) => {
      resolve(error.code ?? error.message);
    });
    outgoing.end("{}");
  });
  return given.finally(() => {
    agent.destroy();
  });
}

/** What a raw TLS connection to a server gives: by default "connected", or the error's code. */
function connectCode(server: { readonly endpoint: { readonly baseUrl: string } }, options: ConnectionOptions, give: (socket: TLSSocket) => string = () => "connected"): Promise<string> {
  const url = new URL(server.endpoint.baseUrl);
  return new Promise((resolve) => {
    const socket = connect({ host: url.hostname, port: Number(url.port), ...options }, () => {
      const given = give(socket);
      socket.destroy();
      resolve(given);
    });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      resolve(error.code ?? error.message);
    });
  });
}

describe("the relying party provider", { timeout: 60_000 }, () => {
  let stand: StandIn;

  beforeAll(async () => {
    stand = await standIn();
  }, 60_000);

  afterAll(async () => {
    await stand.close();
  });

  /** A provider of the stand-in's own credentials. */
  const provider = (timeoutMs?: number): ReturnType<typeof relyingParty> =>
    relyingParty(stand.endpoint, stand.credentials, timeoutMs === undefined ? {} : { timeoutMs });

  /** The body of the stand-in's last request. */
  const lastBody = (): Readonly<Record<string, unknown>> => stand.requests.at(-1)?.body as Readonly<Record<string, unknown>>;

  it("ENVIRONMENTS maps production to https://appapi2.bankid.com/rp/v6.0/ with PRODUCTION_ROOT, and test to https://appapi2.test.bankid.com/rp/v6.0/ with TEST_ROOT", () => {
    expect(ENVIRONMENTS).toEqual({
      production: { baseUrl: "https://appapi2.bankid.com/rp/v6.0/", root: PRODUCTION_ROOT },
      test: { baseUrl: "https://appapi2.test.bankid.com/rp/v6.0/", root: TEST_ROOT },
    });
    expect(ENVIRONMENTS.production.root.pem).not.toBe(ENVIRONMENTS.test.root.pem);
    // Each environment's provider is made, and calls nothing until asked. relying-party-environment.test.ts pins the base URL and the root that each one uses.
    const { client } = stand;
    for (const environment of ["production", "test"] as const) {
      const made = relyingPartyProvider(environment, client.pfx, client.passphrase);
      expect(Object.keys(made).sort()).toEqual(["cancel", "collect", "start"]);
    }
  });

  it("the stand-in sees HTTP/1.1, application/json with no charset, and the client certificate", async () => {
    const before = stand.requests.length;
    const rp = provider();
    const { orderRef } = await rp.start(START);
    await rp.collect(orderRef);
    await rp.cancel(orderRef);
    const seen = stand.requests.slice(before);
    expect(seen.map((each) => each.path)).toEqual(["/rp/v6.0/auth", "/rp/v6.0/collect", "/rp/v6.0/cancel"]);
    for (const each of seen) {
      expect(each).toMatchObject({ httpVersion: "1.1", method: "POST", contentType: "application/json" });
      expect(each.clientSubject).toContain("CN=Stand-in client");
    }
    expect(seen[1]?.body).toEqual({ orderRef });
    expect(seen[2]?.body).toEqual({ orderRef });
  });

  it("the personnummer goes as 12 digits and comes back as YYYYMMDD-NNNN", async () => {
    const rp = provider();
    const { orderRef } = await rp.start({ ...START, personalIdentityNumber: NUMBER });
    expect(lastBody()["requirement"]).toEqual({ personalNumber: "199001012385" });
    stand.complete(orderRef, NUMBER, "198.51.100.9");
    expect(await rp.collect(orderRef)).toEqual({ status: "complete", personalIdentityNumber: NUMBER, deviceIpAddress: "198.51.100.9" });
    // A personnummer that is not in NortFox's form is the server's fault: nothing is sent.
    const before = stand.requests.length;
    await expect(rp.start({ ...START, personalIdentityNumber: "199001012385" })).rejects.toThrow(/personnummer/);
    expect(stand.requests.length).toBe(before);
  });

  it("the text goes as base64 of UTF-8 with plaintext", async () => {
    const rp = provider();
    const text = "Godkänn borttagning av ditt NortFox ID";
    await rp.start({ ...START, userVisibleData: text });
    const sent = stand.requests.at(-1);
    expect(sent?.body).toMatchObject({ userVisibleData: text, userVisibleDataFormat: "plaintext" });
    // The stand-in decodes base64 as UTF-8: a text sent as Latin-1 would not read back as å, ä and ö.
    await rp.start({ ...START, userVisibleData: "åäö ÅÄÖ é" });
    expect(lastBody()["userVisibleData"]).toBe("åäö ÅÄÖ é");
    // A text over BankID's 1,500 characters of base64 is the server's fault: nothing is sent.
    const before = stand.requests.length;
    await expect(rp.start({ ...START, userVisibleData: "å".repeat(600) })).rejects.toThrow(/1,500/);
    expect(stand.requests.length).toBe(before);
  });

  it("a start sends endUserIp, and returnUrl and the requirement only when given, and never web, returnRisk or userNonVisibleData", async () => {
    const rp = provider();
    await rp.start(START);
    expect(lastBody()).toEqual({ endUserIp: "192.0.2.10" });
    await rp.start({ endUserIp: "2001:db8::7", kind: "this-device", returnUrl: "https://nortfox.example/login#nonce=nfn_made-up", personalIdentityNumber: NUMBER, userVisibleData: "Logga in på NortFox" });
    expect(Object.keys(lastBody()).sort()).toEqual(["endUserIp", "requirement", "returnUrl", "userVisibleData", "userVisibleDataFormat"]);
    expect(lastBody()).toMatchObject({ endUserIp: "2001:db8::7", returnUrl: "https://nortfox.example/login#nonce=nfn_made-up" });
    for (const each of stand.requests) {
      const body = each.body as Readonly<Record<string, unknown>>;
      expect(body).not.toHaveProperty("web");
      expect(body).not.toHaveProperty("returnRisk");
      expect(body).not.toHaveProperty("userNonVisibleData");
      expect(body).not.toHaveProperty("app");
      expect(body).not.toHaveProperty("kind");
    }
  });

  it("refuses the stand-in when its server certificate has another issuer", async () => {
    const { client } = stand;
    const before = stand.requests.length;
    for (const root of [testCertificates().otherRoot().cert, TEST_ROOT.pem, PRODUCTION_ROOT.pem]) {
      const error = await errorOf(relyingParty(stand.endpoint, bankIdCredentials(client.pfx, client.passphrase, root)).start(START));
      expect(error).toMatchObject({ source: "transport", code: "tls", status: undefined });
    }
    expect(stand.requests.length).toBe(before);
  });

  it("refuses with tls a stand-in server certificate issued by the client root that the client's PKCS#12 carries", async () => {
    const byClientRoot = await standIn({ serverCertificate: "issued-by-client-root" });
    try {
      const { client } = byClientRoot;
      const credentials = bankIdCredentials(client.pfx, client.passphrase, byClientRoot.serverRoot);
      const check = vi.fn(credentials.checkServerIdentity);
      const error = await errorOf(relyingParty(byClientRoot.endpoint, { ...credentials, checkServerIdentity: check }).start(START));
      expect(error).toMatchObject({ source: "transport", code: "tls" });
      // The chain passed through the CA inside the PKCS#12, and the pin of the root refused it.
      expect(check).toHaveBeenCalledTimes(1);
      expect(byClientRoot.requests).toEqual([]);
      // With the client root as the given root, the same server passes.
      const trusting = relyingParty(byClientRoot.endpoint, bankIdCredentials(client.pfx, client.passphrase, testCertificates().clientRoot().cert));
      await expect(trusting.start(START)).resolves.toMatchObject({ orderRef: expect.any(String) as unknown });
      expect(byClientRoot.requests).toHaveLength(1);
    } finally {
      await byClientRoot.close();
    }
  });

  it("refuses with tls a certificate of the client root that comes with a forged intermediate and the server root", async () => {
    const forged = await standIn({ serverCertificate: "forged-chain" });
    try {
      const credentials = bankIdCredentials(forged.client.pfx, forged.client.passphrase, forged.serverRoot);
      const check = vi.fn(credentials.checkServerIdentity);
      const error = await errorOf(relyingParty(forged.endpoint, { ...credentials, checkServerIdentity: check }).start(START));
      expect(error).toMatchObject({ source: "transport", code: "tls", status: undefined });
      // The chain passed through the CA inside the PKCS#12, its names reach the server root, and the pin refused the forged link.
      expect(check).toHaveBeenCalledTimes(1);
      expect(forged.requests).toEqual([]);
    } finally {
      await forged.close();
    }
  });

  it("checks the host name first, and then each link's signature up to the given root", () => {
    const certificates = testCertificates();
    const { checkServerIdentity } = bankIdCredentials(stand.client.pfx, stand.client.passphrase, certificates.serverRoot().cert);
    /** A certificate as Node gives a peer's, linked to the issuer that Node found for it. */
    const peer = (pem: string, issuer?: PeerCertificate | "self"): PeerCertificate => {
      const certificate: PeerCertificate & { issuerCertificate?: PeerCertificate } = new X509Certificate(pem).toLegacyObject();
      if (issuer === "self") {
        certificate.issuerCertificate = certificate;
      } else if (issuer !== undefined) {
        certificate.issuerCertificate = issuer;
      }
      return certificate;
    };
    const refused = (certificate: PeerCertificate, why: string): void => {
      expect(checkServerIdentity("127.0.0.1", certificate), why).toMatchObject({ name: "RootNotPinned" });
    };
    const serverRoot = peer(certificates.serverRoot().cert, "self");
    const server = certificates.server().cert;
    expect(checkServerIdentity("127.0.0.1", peer(server, serverRoot))).toBeUndefined();
    // Another host name fails before the pin is read.
    expect(checkServerIdentity("192.0.2.1", peer(server, serverRoot))).toMatchObject({ code: "ERR_TLS_CERT_ALTNAME_INVALID" });
    refused(peer(server), "a chain that ends before the given root");
    refused(peer(certificates.serverByClientRoot().cert, peer(certificates.clientRoot().cert, "self")), "a chain that ends at another root");
    refused(peer(server, peer(certificates.serverRootTwin().cert, serverRoot)), "links to a CA whose key signed them but whose name issued nothing");
    const [underNoCa, noCa] = pemsOf(certificates.serverUnderNoCa().cert);
    refused(peer(String(underNoCa), peer(String(noCa), serverRoot)), "a link to an issuer that is no CA");
    const [leaf, intermediate] = pemsOf(certificates.serverWithForgedChain().cert);
    refused(peer(String(leaf), peer(String(intermediate), serverRoot)), "a link whose signature fails");
  });

  it("refuses with tls a server certificate that verification refuses with a code of its own, such as one for client authentication alone", async () => {
    const wrong = await standIn({ serverCertificate: "wrong-purpose" });
    try {
      expect(await connectCode(wrong, { secureContext: wrong.credentials.secureContext, rejectUnauthorized: true })).toBe("INVALID_PURPOSE");
      const error = await errorOf(relyingParty(wrong.endpoint, wrong.credentials).start(START));
      expect(error).toMatchObject({ source: "transport", code: "tls", status: undefined });
      expect(wrong.requests).toEqual([]);
    } finally {
      await wrong.close();
    }
  });

  describe("trusts the given root alone, never the default store", () => {
    it("in this process, with the stand-in's root in the default store", async () => {
      const before = getCACertificates("default");
      setDefaultCACertificates([...before, stand.serverRoot]);
      try {
        const { client } = stand;
        // The default store now trusts the stand-in: a connection with it passes.
        expect(await connectCode(stand, { pfx: client.pfx, passphrase: client.passphrase })).toBe("connected");
        // The secure context alone, with no check of the provider's, fails the chain's verification.
        const credentials = bankIdCredentials(client.pfx, client.passphrase, TEST_ROOT.pem);
        expect(await connectCode(stand, { secureContext: credentials.secureContext, rejectUnauthorized: true })).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
        // The provider refuses it with tls, before its pin runs.
        const check = vi.fn(credentials.checkServerIdentity);
        const error = await errorOf(relyingParty(stand.endpoint, { ...credentials, checkServerIdentity: check }).start(START));
        expect(error).toMatchObject({ source: "transport", code: "tls" });
        expect(check).not.toHaveBeenCalled();
      } finally {
        setDefaultCACertificates(before);
      }
    });

    it("in a child process, with the stand-in's root in NODE_EXTRA_CA_CERTS", async () => {
      const script = `
        import { connect } from "node:tls";
        import { readFileSync } from "node:fs";
        const { bankIdCredentials, relyingParty } = await import(${JSON.stringify(new URL("./relying-party.ts", import.meta.url).href)});
        const { TEST_ROOT } = await import(${JSON.stringify(new URL("./roots.ts", import.meta.url).href)});
        const base = new URL(process.env.STAND_IN_URL);
        const pfx = readFileSync(process.env.STAND_IN_PFX);
        const passphrase = process.env.STAND_IN_PASSPHRASE;
        const code = (options) => new Promise((resolve) => {
          const socket = connect({ host: base.hostname, port: Number(base.port), ...options }, () => { socket.destroy(); resolve("connected"); });
          socket.on("error", (error) => resolve(error.code ?? error.message));
        });
        const credentials = bankIdCredentials(pfx, passphrase, TEST_ROOT.pem);
        let checks = 0;
        const provider = relyingParty({ baseUrl: base.href }, { ...credentials, checkServerIdentity: (host, certificate) => { checks += 1; return credentials.checkServerIdentity(host, certificate); } });
        const started = await provider.start({ endUserIp: "192.0.2.10", kind: "other-device" }).then(() => "started", (error) => error.source + " " + error.code);
        console.log(JSON.stringify({ plain: await code({ pfx, passphrase }), raw: await code({ secureContext: credentials.secureContext, rejectUnauthorized: true }), started, checks }));
      `;
      // The child runs while this process serves the stand-in, so it is waited for without blocking.
      const child = await new Promise<{ readonly stdout: string; readonly stderr: string }>((resolve) => {
        execFile(process.execPath, ["--input-type=module", "-e", script], {
        env: {
          ...process.env,
          NODE_EXTRA_CA_CERTS: testCertificates().serverRoot().certFile,
          STAND_IN_URL: stand.endpoint.baseUrl,
          STAND_IN_PFX: stand.client.file,
          STAND_IN_PASSPHRASE: stand.client.passphrase,
        },
        }, (_error, stdout, stderr) => {
          resolve({ stdout, stderr });
        });
      });
      expect(child.stderr).toBe("");
      expect(JSON.parse(child.stdout)).toEqual({ plain: "connected", raw: "UNABLE_TO_VERIFY_LEAF_SIGNATURE", started: "transport tls", checks: 0 });
    });
  });

  it("a client certificate that the stand-in refuses gives kind tls at a start, a collect and a cancel", async () => {
    const before = stand.requests.length;
    const { orderRef } = await provider().start(START);
    const after = stand.requests.length;
    for (const refused of [testCertificates().expiredClient(), testCertificates().otherClient()]) {
      for (const call of ["start", "collect", "cancel"] as const) {
        const rp = relyingParty(stand.endpoint, bankIdCredentials(refused.pfx, refused.passphrase, stand.serverRoot));
        const error = await errorOf(call === "start" ? rp.start(START) : rp[call](orderRef));
        expect(error, `${call} with ${refused.file}`).toMatchObject({ source: "transport", code: "tls", status: undefined });
      }
    }
    expect(stand.requests.length).toBe(after);
    expect(after).toBe(before + 1);
  });

  // Node gives the alert of a refused client certificate under TLS 1.2 on the request's write, as EPROTO, and under TLS 1.3, once the handshake has ended, as an ERR_SSL_ alert code.
  for (const [version, when, given] of [
    ["1.2", "in the handshake", /^EPROTO$/],
    ["1.3", "after the handshake", /^ERR_SSL_.*ALERT/],
  ] as const) {
    it(`under TLS ${version}, a client certificate that the server refuses with its alert ${when} gives kind tls at a start, a collect and a cancel`, async () => {
      const server = await opensslServer(version);
      try {
        // The server speaks this version alone, and takes the client of the client root: the refusals below are the certificates'.
        const { credentials } = stand;
        const trusted = { secureContext: credentials.secureContext, checkServerIdentity: credentials.checkServerIdentity };
        expect(await connectCode(server, trusted, (socket) => String(socket.getProtocol()))).toBe(`TLSv${version}`);
        for (const refused of [testCertificates().expiredClient(), testCertificates().otherClient()]) {
          const refusedCredentials = bankIdCredentials(refused.pfx, refused.passphrase, stand.serverRoot);
          // The code that Node gives such a request, which the provider must read as tls.
          expect(await requestCode(server, refusedCredentials), `the code with ${refused.file}`).toMatch(given);
          for (const call of ["start", "collect", "cancel"] as const) {
            const rp = relyingParty(server.endpoint, refusedCredentials);
            const error = await errorOf(call === "start" ? rp.start(START) : rp[call]("made-up-order"));
            expect(error, `${call} with ${refused.file}`).toMatchObject({ source: "transport", code: "tls", status: undefined });
          }
        }
      } finally {
        await server.close();
      }
    });
  }

  it("a TLS alert, or bytes that are not TLS, in answer to the ClientHello give kind tls, not connection", async () => {
    const answers: readonly (readonly [string, Buffer])[] = [
      // A record of TLS 1.2: a fatal alert, handshake_failure.
      ["an alert", Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x28])],
      ["an answer of plain HTTP", Buffer.from("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n")],
    ];
    for (const [what, bytes] of answers) {
      const server = await answeringHello(bytes);
      try {
        const rp = relyingParty(server.endpoint, stand.credentials);
        expect(await errorOf(rp.start(START)), what).toMatchObject({ source: "transport", code: "tls", status: undefined });
        expect(await errorOf(rp.collect("made-up-order")), what).toMatchObject({ source: "transport", code: "tls", status: undefined });
      } finally {
        await server.close();
      }
    }
  });

  it("a time-out, a closed connection, a TLS failure and an unreadable answer give their fixed kinds", async () => {
    // No call's time-out runs by itself: the test ends the one wait that is to end, and a slow machine ends none (issue #224).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const before = stand.requests.length;
    stand.hangNext();
    const hanging = errorOf(provider(200).start(START));
    // Only once the stand-in holds the request: a time-out before that leaves the hang to the next request, which then ends with its own time-out.
    await waitFor(() => stand.requests.length > before, 30_000);
    expect(stand.requests).toHaveLength(before + 1);
    vi.advanceTimersByTime(200);
    expect(await hanging).toMatchObject({ source: "transport", code: "timeout", status: undefined });
    // A connection that closes after it served a call.
    const rp = provider();
    const { orderRef } = await rp.start(START);
    stand.closeNext();
    expect(await errorOf(rp.collect(orderRef))).toMatchObject({ source: "transport", code: "connection", status: undefined });
    // A reset before any answer, on a connection made for this call, counts as tls: under TLS 1.3 a client certificate that BankID refuses can come so.
    stand.closeNext();
    expect(await errorOf(provider().start(START))).toMatchObject({ source: "transport", code: "tls", status: undefined });
    // No server at the address.
    const gone = await standIn();
    const goneProvider = relyingParty(gone.endpoint, gone.credentials);
    await gone.close();
    expect(await errorOf(goneProvider.start(START))).toMatchObject({ source: "transport", code: "connection" });
    // A server of another issuer.
    const other = relyingParty(stand.endpoint, bankIdCredentials(stand.client.pfx, stand.client.passphrase, testCertificates().otherRoot().cert));
    expect(await errorOf(other.collect(orderRef))).toMatchObject({ source: "transport", code: "tls" });
    // An answer of 200 that is no JSON, and one over 64 KiB.
    stand.answerNext(200, "{ not json");
    expect(await errorOf(rp.collect(orderRef))).toMatchObject({ source: "transport", code: "unreadable-answer", status: 200 });
    stand.answerNext(200, { orderRef, status: "pending", hintCode: "outstandingTransaction", padding: "x".repeat(MAX_ANSWER_BYTES) });
    expect(await errorOf(rp.collect(orderRef))).toMatchObject({ source: "transport", code: "unreadable-answer", status: 200 });
    // The provider goes on after each.
    await expect(rp.collect(orderRef)).resolves.toEqual({ status: "pending", hintCode: "outstandingTransaction" });
  });

  it("a connection that drops before its TLS handshake ends is a connection failure, not tls", async () => {
    for (const when of ["at-once", "at-hello"] as const) {
      for (const how of ["reset", "close"] as const) {
        const server = await dropping(when, how);
        try {
          const rp = relyingParty(server.endpoint, stand.credentials);
          expect(await errorOf(rp.start(START)), `${when} ${how}`).toMatchObject({ source: "transport", code: "connection", status: undefined });
          expect(await errorOf(rp.collect("made-up-order")), `${when} ${how}`).toMatchObject({ source: "transport", code: "connection", status: undefined });
        } finally {
          await server.close();
        }
      }
    }
  });

  it("a connection that breaks after the answer started is a connection failure, on a connection made for the call and on a kept one", async () => {
    stand.breakNext();
    expect(await errorOf(provider().start(START))).toMatchObject({ source: "transport", code: "connection", status: undefined });
    const rp = provider();
    await rp.start(START);
    stand.breakNext();
    expect(await errorOf(rp.start(START))).toMatchObject({ source: "transport", code: "connection", status: undefined });
  });

  it("a body that stalls after the status times out at the same 10 seconds, counted from the request's start", async () => {
    const rp = provider();
    const sent = stand.stallNext();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let outcome: unknown = "pending";
      void rp
        .start(START)
        .then(
          () => "answered",
          (error: unknown) => error,
        )
        .then((value) => {
          outcome = value;
        });
      // The status and the body's start reach the provider meanwhile.
      await sent;
      await waitFor(() => false, 200);
      vi.advanceTimersByTime(REQUEST_TIMEOUT_MS - 1);
      await waitFor(() => false, 50);
      expect(outcome).toBe("pending");
      vi.advanceTimersByTime(1);
      await waitFor(() => outcome !== "pending", 5000);
      expect(outcome).toMatchObject({ source: "transport", code: "timeout", status: undefined });
    } finally {
      vi.useRealTimers();
    }
  });

  it("each request's time-out is 10 seconds, from its start to the answer's end", async () => {
    expect(REQUEST_TIMEOUT_MS).toBe(10_000);
    const rp = provider();
    const before = stand.requests.length;
    stand.hangNext();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let outcome: unknown = "pending";
      const started = rp.start(START).then(
        () => "answered",
        (error: unknown) => error,
      );
      void started.then((value) => {
        outcome = value;
      });
      // setImmediate is not faked: the request reaches the stand-in meanwhile.
      for (let tick = 0; tick < 10_000 && stand.requests.length === before; tick += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(stand.requests.length).toBe(before + 1);
      vi.advanceTimersByTime(REQUEST_TIMEOUT_MS - 1);
      await new Promise((resolve) => setImmediate(resolve));
      expect(outcome).toBe("pending");
      vi.advanceTimersByTime(1);
      expect(await started).toMatchObject({ source: "transport", code: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("an error gives BankID's errorCode and status, and nothing of details", async () => {
    const rp = provider();
    const details = `Personnummer ${NUMBER.replace("-", "")} and ${NUMBER}, ${DETAILS_SECRET}`;
    stand.answerNext(400, { errorCode: "invalidParameters", details });
    const error = await errorOf(rp.collect("made-up-order"));
    expect(error).toMatchObject({ source: "bankid", code: "invalidParameters", status: 400 });
    stand.answerNext(400, { errorCode: "alreadyInProgress", details });
    const guarded = await guardedBankId(rp)
      .start({ ...START, personalIdentityNumber: NUMBER })
      .catch((caught: unknown) => caught);
    expect(guarded).toBeInstanceOf(BankIdProviderError);
    expect(guarded).toMatchObject({ call: "start", source: "bankid", kind: "alreadyInProgress", status: 400 });
    for (const each of [error, guarded as BankIdProviderError]) {
      const seen = `${each.message} ${JSON.stringify(each)} ${String(each.stack)} ${String(each.cause)}`;
      expect(seen).not.toContain(DETAILS_SECRET);
      expect(seen).not.toContain(NUMBER);
      expect(seen).not.toContain(NUMBER.replace("-", ""));
      expect(seen).not.toContain("details");
    }
  });

  it("an errorCode of another form, or none, gives the status's code: 401 and 403 unauthorized, 404 notFound, 405 methodNotAllowed, 415 unsupportedMediaType, and unknown-code for any other status", async () => {
    const rp = provider();
    const cases: readonly (readonly [number, unknown, string])[] = [
      [401, { details: "x" }, "unauthorized"],
      [403, "", "unauthorized"],
      [404, "not json", "notFound"],
      [405, { errorCode: "", details: "" }, "methodNotAllowed"],
      [415, { errorCode: "has space" }, "unsupportedMediaType"],
      [400, { errorCode: "x".repeat(65) }, "unknown-code"],
      [400, { errorCode: 7 }, "unknown-code"],
      [400, [], "unknown-code"],
      [502, {}, "unknown-code"],
      [503, null, "unknown-code"],
      [405, { errorCode: "x".repeat(64) }, "x".repeat(64)],
      [408, { errorCode: "requestTimeout", details: "" }, "requestTimeout"],
      [500, { errorCode: "internalError", details: "" }, "internalError"],
      [503, { errorCode: "maintenance", details: "" }, "maintenance"],
      [400, { errorCode: "aNewCode2", details: "" }, "aNewCode2"],
      [404, { errorCode: "notFound", details: "x".repeat(MAX_ANSWER_BYTES) }, "notFound"],
      [400, { errorCode: "invalidParameters", details: "x".repeat(MAX_ANSWER_BYTES) }, "unknown-code"],
    ];
    for (const [status, body, code] of cases) {
      stand.answerNext(status, body);
      expect(await errorOf(rp.collect("made-up-order")), `${String(status)} ${JSON.stringify(body).slice(0, 40)}`).toMatchObject({ source: "bankid", code, status });
    }
  });

  it("reads only the fields it needs, and an unknown field changes nothing", async () => {
    const rp = provider();
    const tokens = { orderRef: "a1b2-made-up", autoStartToken: "c3d4-made-up", qrStartToken: "e5f6-made-up", qrStartSecret: "g7h8-made-up-qr-secret" };
    stand.answerNext(200, { ...tokens, somethingNew: { nested: true }, risk: "low" });
    expect(await rp.start(START)).toEqual(tokens);
    stand.answerNext(200, { orderRef: tokens.orderRef, status: "pending", hintCode: "userSign", somethingNew: 1 });
    expect(await rp.collect(tokens.orderRef)).toEqual({ status: "pending", hintCode: "userSign" });
    stand.answerNext(200, { orderRef: tokens.orderRef, status: "failed", hintCode: "a code BankID adds later", extra: [] });
    expect(await rp.collect(tokens.orderRef)).toEqual({ status: "failed", hintCode: "a code BankID adds later" });
    stand.answerNext(200, {
      orderRef: tokens.orderRef,
      status: "complete",
      newField: "x",
      completionData: {
        user: { personalNumber: "199001012385", name: "Saga Provperson", givenName: "Saga", surname: "Provperson", newUserField: 1 },
        device: { ipAddress: "::ffff:198.51.100.9", uhi: "made-up", newDeviceField: true },
        bankIdIssueDate: "2025-03-14Z",
        signature: "bWFkZS11cA==",
        ocspResponse: "bWFkZS11cA==",
        risk: "low",
        somethingNew: {},
      },
    });
    expect(await rp.collect(tokens.orderRef)).toEqual({ status: "complete", personalIdentityNumber: NUMBER, deviceIpAddress: "::ffff:198.51.100.9" });
    // A cancel's 200 counts, whatever its body.
    stand.answerNext(200, "anything at all");
    await expect(rp.cancel(tokens.orderRef)).resolves.toBeUndefined();
  });

  it("a missing or malformed needed field is unreadable", async () => {
    const rp = provider();
    const tokens = { orderRef: "a1b2-made-up", autoStartToken: "c3d4-made-up", qrStartToken: "e5f6-made-up", qrStartSecret: "g7h8-made-up-qr-secret" };
    const user = { personalNumber: "199001012385" };
    const device = { ipAddress: "198.51.100.9" };
    const starts: readonly unknown[] = [
      null,
      [],
      "text",
      { ...tokens, qrStartSecret: undefined },
      { ...tokens, orderRef: "" },
      { ...tokens, orderRef: "has space" },
      { ...tokens, autoStartToken: 7 },
      { ...tokens, qrStartToken: "x".repeat(256) },
      { ...tokens, qrStartSecret: "x".repeat(15) },
      { ...tokens, qrStartSecret: "x".repeat(257) },
      { ...tokens, qrStartSecret: "åäö-made-up-secret" },
    ];
    for (const body of starts) {
      stand.answerNext(200, body);
      expect(await errorOf(rp.start(START)), JSON.stringify(body)).toMatchObject({ source: "transport", code: "unreadable-answer", status: 200 });
    }
    const collects: readonly unknown[] = [
      {},
      { status: "done" },
      { status: "pending" },
      { status: "failed", hintCode: 3 },
      { status: "complete" },
      { status: "complete", completionData: { device } },
      { status: "complete", completionData: { user } },
      { status: "complete", completionData: { user: { personalNumber: "19900101238" }, device } },
      { status: "complete", completionData: { user: { personalNumber: "19900101-2385" }, device } },
      { status: "complete", completionData: { user, device: { ipAddress: "not an address" } } },
      { status: "complete", completionData: { user, device: { ipAddress: 5 } } },
      { status: "complete", completionData: "user" },
    ];
    for (const body of collects) {
      stand.answerNext(200, body);
      expect(await errorOf(rp.collect(tokens.orderRef)), JSON.stringify(body)).toMatchObject({ source: "transport", code: "unreadable-answer", status: 200 });
    }
  });

  it("reuses one connection across calls", async () => {
    const before = stand.requests.length;
    const rp = provider();
    const { orderRef } = await rp.start(START);
    await rp.collect(orderRef);
    await rp.collect(orderRef);
    await rp.cancel(orderRef);
    const connections = new Set(stand.requests.slice(before).map((each) => each.connection));
    expect(connections.size).toBe(1);
    // Another provider has a connection of its own.
    await provider().start(START);
    expect(stand.requests.at(-1)?.connection).not.toBe([...connections][0]);
  });
});
