// SPDX-License-Identifier: AGPL-3.0-only

// The form of the token step and of the revoke endpoint (plan 2.14, D54; RFC
// 6749, 3.2 and appendix B): application/x-www-form-urlencoded in UTF-8, read
// from the bytes as they came, with each parameter once. The body is read
// before anything else, up to 1 MiB. Any fault is told apart from a value,
// since a value that nobody sent must never be looked up. A form of more
// than 100 parameters is refused before any of them is read, so a body of
// half a million cannot hold the server (issue #268).

import { describe, expect, it, vi } from "vitest";
import { MAX_PARAMETERS, formOf, readFormBody, type FormFault, type FormParameters } from "./form.ts";

const FORM = "application/x-www-form-urlencoded";

function request(body: string | ReadableStream<Uint8Array> | null, headers: Readonly<Record<string, string>> = {}): Request {
  return new Request("https://nortfox.example/oauth-v1/token", { method: "POST", headers: { "content-type": FORM, ...headers }, body, duplex: "half" });
}

/** The parameters or the fault of a body, read as the endpoints read it. */
function read(body: string | Uint8Array, contentType: string | null = FORM): FormFault | [string, string][] {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const form = formOf(contentType, bytes);
  return typeof form === "string" ? form : [...form];
}

describe("formOf", () => {
  it("reads each parameter once, with + and %20 as a space", () => {
    expect(read("grant_type=authorization_code&code=nfe_a&redirect_uri=https%3A%2F%2Fprogram.example.com%2Fcallback&scope=a+b%20c")).toEqual([
      ["grant_type", "authorization_code"],
      ["code", "nfe_a"],
      ["redirect_uri", "https://program.example.com/callback"],
      ["scope", "a b c"],
    ]);
  });

  it("reads UTF-8, sent as its bytes or percent-encoded", () => {
    expect(read("a=åä%C3%B6\u{1F98A}")).toEqual([["a", "åäö\u{1F98A}"]]);
  });

  it("takes a parameter without a value as one that was not sent, and an empty body as no parameter (RFC 6749, 3.2)", () => {
    expect(read("grant_type=&code=a&scope")).toEqual([["code", "a"]]);
    expect(read("")).toEqual([]);
    expect(read("&&code=a&")).toEqual([["code", "a"]]);
  });

  it.each([
    ["with a charset", `${FORM};charset=UTF-8`],
    ["with a space before it", `${FORM} ; charset=utf-8`],
    ["in capitals", FORM.toUpperCase()],
  ])("takes the media type %s", (_form, contentType) => {
    expect(read("code=a", contentType)).toEqual([["code", "a"]]);
  });

  it.each([
    ["none", null],
    ["JSON", "application/json"],
    ["a form with files", "multipart/form-data; boundary=x"],
    ["one that only begins as it", `${FORM}x`],
    ["plain text", "text/plain"],
  ])("refuses another media type: %s", (_form, contentType) => {
    expect(read("code=a", contentType)).toBe("not-a-form");
  });

  it.each([
    ["the same value twice", "code=a&code=a"],
    ["two values", "grant_type=refresh_token&code=a&grant_type=authorization_code"],
    ["an empty value beside another", "code=&code=a"],
    ["one name written in two ways", "code=a&%63ode=b"],
    ["one that the endpoint does not know", "x=1&x=2"],
  ])("refuses a parameter that comes more than once: %s", (_form, body) => {
    expect(read(body)).toBe("repeated");
  });

  it.each([
    ["a byte that begins no character, percent-encoded", "code=%FF"],
    ["a letter in Latin-1, percent-encoded", "code=%E5"],
    ["U+0000", "code=a%00b"],
    ["a name that is no text", "%FF=a&code=b"],
    ["one in a parameter that the endpoint does not know", "code=a&x=%FF"],
  ])("refuses a form that is no text: %s", (_form, body) => {
    expect(read(body)).toBe("no-text");
  });

  it.each([
    ["after it", "grant_type=foo&a=1&a=2&b=%FF"],
    ["before it", "b=%FF&a=1&a=2"],
    ["in it", "a=1&a=%FF"],
  ])("tells of a value that is no text before a parameter that comes more than once, wherever it stands: %s", (_where, body) => {
    expect(read(body)).toBe("no-text");
  });

  it("refuses a form that is no text: a letter in Latin-1 as its byte", () => {
    expect(read(Buffer.from("code=\u00e5", "latin1"))).toBe("no-text");
  });

  /** `count` parameters, each with a name of its own. */
  function parameters(count: number): string {
    return Array.from({ length: count }, (_, index) => `p${String(index)}=${String(index)}`).join("&");
  }

  // Issue #268: each parameter costs some work, and a body of 1 MiB can hold half a million.
  it("takes a form of 100 parameters, and refuses one of 101, where an empty one counts too", () => {
    expect(MAX_PARAMETERS).toBe(100);
    expect(read(parameters(100))).toHaveLength(100);
    expect(read(parameters(101))).toBe("too-many");
    // One after the last sign counts, though it is empty, and so do those between two signs.
    expect(read(`${parameters(100)}&`)).toBe("too-many");
    expect(read(`code=a${"&".repeat(99)}`)).toEqual([["code", "a"]]);
    expect(read(`code=a${"&".repeat(100)}`)).toBe("too-many");
    // A sign in a value is written %26, and makes no parameter.
    expect(read(`code=${"%26".repeat(200)}`)).toEqual([["code", "&".repeat(200)]]);
  });

  it.each([
    ["the most empty ones that 1 MiB holds", "&".repeat(1024 * 1024)],
    ["the most that hold a name", "a&".repeat(512 * 1024)],
    ["one that is no text", `x=%FF&${"a=1&".repeat(100)}`],
  ])("reads none of the parameters of a form that has too many: %s", (_form, body) => {
    const decode = vi.spyOn(TextDecoder.prototype, "decode");
    try {
      expect(read(body)).toBe("too-many");
      expect(decode).not.toHaveBeenCalled();
      expect(read("code=a")).toEqual([["code", "a"]]);
      expect(decode).toHaveBeenCalledTimes(2);
    } finally {
      decode.mockRestore();
    }
  });

  it("tells of another media type before it counts", () => {
    expect(read("&".repeat(1000), "application/json")).toBe("not-a-form");
  });

  it("names a parameter by its exact letters, also one that an object has already", () => {
    const form = formOf(FORM, new TextEncoder().encode("Code=a&__proto__=b")) as FormParameters;
    expect(form.get("code")).toBeUndefined();
    expect(form.get("Code")).toBe("a");
    expect(form.get("__proto__")).toBe("b");
    expect(form.get("constructor")).toBeUndefined();
  });
});

describe("readFormBody", () => {
  it("gives the body's bytes, and none for no body", async () => {
    expect(await readFormBody(request("code=a"))).toEqual({ kind: "read", bytes: Buffer.from("code=a") });
    expect(await readFormBody(request(null))).toEqual({ kind: "read", bytes: new Uint8Array() });
  });

  it("takes a body of 1 MiB, and refuses one byte more, with its length told or not", async () => {
    const whole = await readFormBody(request("a".repeat(1024 * 1024)));
    expect(whole.kind).toBe("read");
    expect(await readFormBody(request("a".repeat(1024 * 1024 + 1)))).toEqual({ kind: "too-large" });
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        pulled += 1;
        controller.enqueue(new Uint8Array(256 * 1024));
      },
    });
    expect(await readFormBody(request(endless))).toEqual({ kind: "too-large" });
    expect(pulled).toBeLessThan(10);
  });

  it("reads no byte of a body whose told length is past the limit", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          pulled += 1;
          controller.enqueue(new Uint8Array(1));
        },
      },
      { highWaterMark: 0 },
    );
    expect(await readFormBody(request(body, { "content-length": String(1024 * 1024 + 1) }))).toEqual({ kind: "too-large" });
    expect(pulled).toBe(0);
  });

  it("tells a body whose read fails, as one that ends early", async () => {
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode("code=a"));
        controller.error(new Error("aborted"));
      },
    });
    expect(await readFormBody(request(body))).toEqual({ kind: "cut" });
  });
});
