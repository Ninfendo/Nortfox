// SPDX-License-Identifier: AGPL-3.0-only

// The stand-in for BankID's relying party API (plan F10 and 2.5): an HTTPS
// server on 127.0.0.1 in the test's process, which asks for a client
// certificate of its own client root, refuses what BankID refuses, answers
// as BankID does, and records each request. These tests speak to it with
// node:https alone, not through the provider, so they hold whatever the
// provider does. The file under test lives in apps/server/test, which no
// Vitest project runs, so its test sits here. Every value is made up, and
// the personnummer is one of the fixture guard's list.

import { request } from "node:https";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testCertificates, type Pkcs12 } from "../../../../test/bankid-certificates.ts";
import { standIn, type StandIn } from "../../../../test/bankid-stand-in.ts";

/** An answer as the test reads it. */
interface Answer {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly body: unknown;
}

/** How a test call goes: its method, content type and client certificate, and the body as it is sent. */
interface Sending {
  readonly method?: string;
  readonly contentType?: string;
  readonly client?: Pkcs12 | "none";
  readonly raw?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("the stand-in", { timeout: 60_000 }, () => {
  let stand: StandIn;

  beforeAll(async () => {
    stand = await standIn();
  }, 60_000);

  afterAll(async () => {
    await stand.close();
  });

  /** Sends `body` to the stand-in's `path` under its base URL, over a connection of its own. */
  function send(path: string, body: unknown, sending: Sending = {}): Promise<Answer> {
    const client = sending.client ?? stand.client;
    const text = sending.raw ?? JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const outgoing = request(
        new URL(path, stand.endpoint.baseUrl),
        {
          method: sending.method ?? "POST",
          agent: false,
          ca: [stand.serverRoot],
          ...(client === "none" ? {} : { pfx: client.pfx, passphrase: client.passphrase }),
          headers: { "content-type": sending.contentType ?? "application/json", "content-length": Buffer.byteLength(text) },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
          incoming.on("end", () => {
            const read = Buffer.concat(chunks).toString("utf8");
            try {
              resolve({ status: incoming.statusCode ?? 0, contentType: incoming.headers["content-type"], body: read === "" ? undefined : (JSON.parse(read) as unknown) });
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          });
        },
      );
      outgoing.on("error", reject);
      outgoing.end(text);
    });
  }

  it("refuses a connection without a client certificate of its client root", async () => {
    const before = stand.requests.length;
    await expect(send("auth", { endUserIp: "192.0.2.10" }, { client: "none" })).rejects.toThrow();
    await expect(send("auth", { endUserIp: "192.0.2.10" }, { client: testCertificates().otherClient() })).rejects.toThrow();
    await expect(send("auth", { endUserIp: "192.0.2.10" }, { client: testCertificates().expiredClient() })).rejects.toThrow();
    expect(stand.requests.length).toBe(before);
    // Its own client's certificate passes.
    await expect(send("auth", { endUserIp: "192.0.2.10" })).resolves.toMatchObject({ status: 200 });
  });

  it("refuses a charset, another path and another method as BankID does", async () => {
    const json = "application/json";
    expect(await send("auth", { endUserIp: "192.0.2.10" }, { contentType: "application/json; charset=utf-8" })).toMatchObject({
      status: 415,
      contentType: json,
      body: { errorCode: "unsupportedMediaType", details: expect.any(String) as unknown },
    });
    expect(await send("auth", { endUserIp: "192.0.2.10" }, { contentType: "text/plain" })).toMatchObject({ status: 415, body: { errorCode: "unsupportedMediaType" } });
    expect(await send("sign", { endUserIp: "192.0.2.10" })).toMatchObject({ status: 404, contentType: json, body: { errorCode: "notFound" } });
    expect(await send("/rp/v5.1/auth", { endUserIp: "192.0.2.10" })).toMatchObject({ status: 404, body: { errorCode: "notFound" } });
    expect(await send("auth", { endUserIp: "192.0.2.10" }, { method: "PUT" })).toMatchObject({ status: 405, contentType: json, body: { errorCode: "methodNotAllowed" } });
    // A body that is not BankID's form.
    for (const [path, body] of [
      ["auth", { endUserIp: "192.0.2.10", nortfox: true }],
      ["auth", { endUserIp: "no address" }],
      ["auth", {}],
      ["auth", { endUserIp: "192.0.2.10", requirement: { personalNumber: "19900101-2385" } }],
      ["auth", { endUserIp: "192.0.2.10", userVisibleData: "inte base64!" }],
      ["auth", { endUserIp: "192.0.2.10", userVisibleData: "SGVq", userVisibleDataFormat: "html" }],
      ["auth", { endUserIp: "192.0.2.10", returnUrl: "http://nortfox.example/login#nonce=x" }],
      ["collect", { orderRef: 7 }],
      ["collect", { orderRef: "a", extra: 1 }],
      ["cancel", []],
    ] as const) {
      expect(await send(path, body), JSON.stringify(body)).toMatchObject({ status: 400, contentType: json, body: { errorCode: "invalidParameters" } });
    }
    expect(await send("auth", undefined, { raw: "{not json" })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
    // An order it does not know.
    expect(await send("collect", { orderRef: "00000000-0000-4000-8000-000000000000" })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
    expect(await send("cancel", { orderRef: "00000000-0000-4000-8000-000000000000" })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
  });

  it("answers a start with four tokens, and a collect by the order's state", async () => {
    const started = await send("auth", { endUserIp: "192.0.2.10" });
    expect(started.status).toBe(200);
    const tokens = started.body as Readonly<Record<string, string>>;
    expect(Object.keys(tokens).sort()).toEqual(["autoStartToken", "orderRef", "qrStartSecret", "qrStartToken"]);
    for (const token of Object.values(tokens)) {
      expect(token).toMatch(UUID);
    }
    expect(new Set(Object.values(tokens)).size).toBe(4);
    const orderRef = tokens["orderRef"] ?? "";

    expect(await send("collect", { orderRef })).toEqual({ status: 200, contentType: "application/json", body: { orderRef, status: "pending", hintCode: "outstandingTransaction" } });
    stand.hint(orderRef, "userSign");
    expect((await send("collect", { orderRef })).body).toEqual({ orderRef, status: "pending", hintCode: "userSign" });
    stand.complete(orderRef, "19900101-2385", "198.51.100.9");
    const completed = (await send("collect", { orderRef })).body as Readonly<Record<string, unknown>>;
    expect(completed).toMatchObject({
      orderRef,
      status: "complete",
      completionData: {
        user: { personalNumber: "199001012385", name: expect.any(String) as unknown, givenName: expect.any(String) as unknown, surname: expect.any(String) as unknown },
        device: { ipAddress: "198.51.100.9", uhi: expect.any(String) as unknown },
        stepUp: { mrtd: false },
        bankIdIssueDate: expect.stringMatching(/^[0-9]{4}-[0-9]{2}-[0-9]{2}Z$/) as unknown,
        signature: expect.any(String) as unknown,
        ocspResponse: expect.any(String) as unknown,
      },
    });
    expect(Object.keys(completed).sort()).toEqual(["completionData", "orderRef", "status"]);

    const failing = ((await send("auth", { endUserIp: "192.0.2.10" })).body as { orderRef: string }).orderRef;
    stand.fail(failing, "expiredTransaction");
    expect((await send("collect", { orderRef: failing })).body).toEqual({ orderRef: failing, status: "failed", hintCode: "expiredTransaction" });

    const cancelled = ((await send("auth", { endUserIp: "192.0.2.10" })).body as { orderRef: string }).orderRef;
    expect(await send("cancel", { orderRef: cancelled })).toEqual({ status: 200, contentType: "application/json", body: {} });
    expect((await send("collect", { orderRef: cancelled })).body).toEqual({ orderRef: cancelled, status: "failed", hintCode: "userCancel" });
    // An order that is no longer pending is not cancelled again.
    expect(await send("cancel", { orderRef: cancelled })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
  });

  it("answers a further collect of an order that it has answered failed or complete with invalidParameters", async () => {
    const completing = ((await send("auth", { endUserIp: "192.0.2.10" })).body as { orderRef: string }).orderRef;
    stand.complete(completing, "19900101-2385", "198.51.100.9");
    expect((await send("collect", { orderRef: completing })).status).toBe(200);
    expect(await send("collect", { orderRef: completing })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });

    const failing = ((await send("auth", { endUserIp: "192.0.2.10" })).body as { orderRef: string }).orderRef;
    stand.fail(failing);
    expect((await send("collect", { orderRef: failing })).body).toMatchObject({ status: "failed", hintCode: "userCancel" });
    expect(await send("collect", { orderRef: failing })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
  });

  it("records the HTTP version, the content type, the client's subject and the decoded text", async () => {
    const text = "Logga in på NortFox";
    const body = {
      endUserIp: "203.0.113.7",
      requirement: { personalNumber: "199001012385" },
      userVisibleData: Buffer.from(text, "utf8").toString("base64"),
      userVisibleDataFormat: "plaintext",
      returnUrl: "https://nortfox.example/login#nonce=nfn_made-up",
    };
    await send("auth", body);
    expect(stand.requests.at(-1)).toMatchObject({
      httpVersion: "1.1",
      method: "POST",
      path: "/rp/v6.0/auth",
      contentType: "application/json",
      clientSubject: expect.stringContaining("CN=Stand-in client") as unknown,
      body: { ...body, userVisibleData: text },
    });
  });

  it("answers the next request as a test asks: any status and body, none at all, or a closed connection", async () => {
    stand.answerNext(503, { errorCode: "maintenance", details: "Made up." });
    expect(await send("auth", { endUserIp: "192.0.2.10" })).toEqual({ status: 503, contentType: "application/json", body: { errorCode: "maintenance", details: "Made up." } });
    stand.answerNext(200, "{ not json");
    await expect(send("collect", { orderRef: "x" })).rejects.toThrow(SyntaxError);
    stand.closeNext();
    await expect(send("collect", { orderRef: "x" })).rejects.toThrow();
    stand.hangNext();
    const hanging = send("collect", { orderRef: "x" });
    const outcome = await Promise.race([hanging.then(() => "answered", () => "failed"), new Promise((resolve) => {
        setTimeout(() => {
          resolve("no answer");
        }, 300);
      })]);
    expect(outcome).toBe("no answer");
    // The next request is answered as usual again.
    expect((await send("auth", { endUserIp: "192.0.2.10" })).status).toBe(200);
  });

  it("sends the status and the start of a body, and then stalls or closes the connection, as a test asks", async () => {
    /** The status, the body's first bytes, and what comes after them within 300 ms: the body's end, an error, or nothing. */
    const partly = (): Promise<{ readonly status: number; readonly start: string; readonly after: "end" | "error" | "nothing" }> =>
      new Promise((resolve, reject) => {
        const text = JSON.stringify({ orderRef: "x" });
        const outgoing = request(
          new URL("collect", stand.endpoint.baseUrl),
          {
            method: "POST",
            agent: false,
            ca: [stand.serverRoot],
            pfx: stand.client.pfx,
            passphrase: stand.client.passphrase,
            headers: { "content-type": "application/json", "content-length": Buffer.byteLength(text) },
          },
          (incoming) => {
            incoming.once("data", (chunk: Buffer) => {
              const settle = (after: "end" | "error" | "nothing"): void => {
                clearTimeout(timer);
                resolve({ status: incoming.statusCode ?? 0, start: chunk.toString("utf8"), after });
                outgoing.destroy();
              };
              const timer = setTimeout(() => {
                settle("nothing");
              }, 300);
              incoming.on("end", () => {
                settle("end");
              });
              incoming.on("error", () => {
                settle("error");
              });
            });
          },
        );
        outgoing.on("error", reject);
        outgoing.end(text);
      });
    const sent = stand.stallNext();
    expect(await partly()).toEqual({ status: 200, start: '{"orderRef":"', after: "nothing" });
    await sent;
    stand.breakNext();
    expect(await partly()).toEqual({ status: 200, start: '{"orderRef":"', after: "error" });
    // The next request is answered as usual again.
    expect((await send("auth", { endUserIp: "192.0.2.10" })).status).toBe(200);
  });

  it("holds its answer to the next request, made when the request came, until the test releases it", async () => {
    const orderRef = ((await send("auth", { endUserIp: "192.0.2.10" })).body as { orderRef: string }).orderRef;
    stand.complete(orderRef, "19900101-2385", "198.51.100.9");
    const held = stand.holdNext();
    const collected = send("collect", { orderRef });
    await held.reached;
    // The order ended when the request came: a further collect is refused at once, while the first answer waits.
    expect(await send("collect", { orderRef })).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
    held.release();
    expect(await collected).toMatchObject({ status: 200, body: { orderRef, status: "complete" } });
    // A refusal is held the same way.
    const refusing = stand.holdNext();
    const refused = send("collect", { orderRef });
    await refusing.reached;
    refusing.release();
    expect(await refused).toMatchObject({ status: 400, body: { errorCode: "invalidParameters" } });
  });

  it("adds an unknown field to each answer of a start and a collect, and to the completion data, when it is made to", async () => {
    const other = await standIn({ unknownFields: true });
    try {
      const at = (path: string, body: unknown): Promise<Answer> =>
        new Promise((resolve, reject) => {
          const text = JSON.stringify(body);
          const outgoing = request(
            new URL(path, other.endpoint.baseUrl),
            {
              method: "POST",
              agent: false,
              ca: [other.serverRoot],
              pfx: other.client.pfx,
              passphrase: other.client.passphrase,
              headers: { "content-type": "application/json", "content-length": Buffer.byteLength(text) },
            },
            (incoming) => {
              const chunks: Buffer[] = [];
              incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
              incoming.on("end", () => {
                resolve({ status: incoming.statusCode ?? 0, contentType: incoming.headers["content-type"], body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown });
              });
            },
          );
          outgoing.on("error", reject);
          outgoing.end(text);
        });
      const started = (await at("auth", { endUserIp: "192.0.2.10" })).body as Readonly<Record<string, string>>;
      expect(started).toHaveProperty("futureField");
      const orderRef = started["orderRef"] ?? "";
      expect((await at("collect", { orderRef })).body).toEqual({ orderRef, status: "pending", hintCode: "outstandingTransaction", futureField: expect.any(String) as unknown });
      other.complete(orderRef, "19900101-2385", "198.51.100.9");
      expect((await at("collect", { orderRef })).body).toMatchObject({
        futureField: expect.any(String) as unknown,
        completionData: { futureField: expect.any(String) as unknown, user: { futureField: expect.any(String) as unknown }, device: { futureField: expect.any(String) as unknown } },
      });
    } finally {
      await other.close();
    }
  });
});
