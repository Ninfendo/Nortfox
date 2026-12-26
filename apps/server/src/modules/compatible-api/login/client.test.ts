// SPDX-License-Identifier: AGPL-3.0-only

// How a program names itself at the token step and at the revoke endpoint
// (plan 2.14, D36): HTTP Basic with its client id and its secret (RFC 6749,
// 2.3.1; RFC 7617). Anything else names no client, and gets the one answer
// that a wrong secret gets, so the answer never tells which part was wrong.
// The secrets are made up.

import { describe, expect, it } from "vitest";
import { basicHeader, someCompatibleClientId, someCompatibleSecret } from "../../../../test/clients.ts";
import { sentCredentials } from "./client.ts";

const CLIENT_ID = someCompatibleClientId();
const SECRET = someCompatibleSecret();
const ENCODED = Buffer.from(`${CLIENT_ID}:${SECRET}`, "utf8").toString("base64");

function read(authorization: string | undefined): ReturnType<typeof sentCredentials> {
  return sentCredentials(new Headers(authorization === undefined ? {} : { authorization }));
}

describe("sentCredentials", () => {
  it("reads the client id and the secret of HTTP Basic", () => {
    expect(read(basicHeader(CLIENT_ID, SECRET))).toEqual({ clientId: CLIENT_ID, secret: SECRET });
    expect(basicHeader(CLIENT_ID, SECRET)).toBe(`Basic ${ENCODED}`);
  });

  it.each([
    ["in small letters", `basic ${ENCODED}`],
    ["in capitals", `BASIC ${ENCODED}`],
    ["with more than one space", `Basic   ${ENCODED}`],
    ["without the padding", `Basic ${ENCODED.replace(/=+$/, "")}`],
  ])("reads the scheme %s", (_form, authorization) => {
    expect(read(authorization)).toEqual({ clientId: CLIENT_ID, secret: SECRET });
  });

  it.each([
    ["no header", undefined],
    ["an empty header", ""],
    ["the scheme alone", "Basic"],
    ["the scheme and a space", "Basic "],
    ["another scheme", `Bearer ${ENCODED}`],
    ["no space after the scheme", `Basic${ENCODED}`],
    ["text that is no base64", "Basic nfg_*"],
    ["two values", `Basic ${ENCODED} ${ENCODED}`],
    ["two headers in one", `Basic ${ENCODED}, Basic ${ENCODED}`],
    ["no colon", `Basic ${Buffer.from(CLIENT_ID).toString("base64")}`],
    ["no secret", basicHeader(CLIENT_ID, "")],
    ["no client id", basicHeader("", SECRET)],
    ["the two the other way round", basicHeader(SECRET, CLIENT_ID)],
    ["a client id that no client can have", basicHeader("nfg_*", SECRET)],
    ["an MCP client's id", basicHeader("nfk_AAAAAAAAAAAAAAAAAAAAAA", SECRET)],
    ["a secret that no client can have", basicHeader(CLIENT_ID, "made-up")],
    ["a secret with something after it", basicHeader(CLIENT_ID, `${SECRET}:x`)],
    ["a line's end after the secret", basicHeader(CLIENT_ID, `${SECRET}\n`)],
  ])("names no client for %s", (_form, authorization) => {
    expect(read(authorization)).toBeUndefined();
  });
});
