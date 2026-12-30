// SPDX-License-Identifier: AGPL-3.0-only

// The one module that sends the browser away (plan 2.12): to an operation of
// the server that answers 303, such as an OIDC sign-in's start, with its path
// from the client's list of redirects, back to an MCP client or a client of the
// compatible API at its own address, which must be https or http to this
// machine, or to a provider that the person links an account of, at the
// address of startOidcLink's answer, which must be https (issue #148). The
// last two are read in a browser with URL.parse and in one with none, which
// the build's target takes too (test/older-browser.ts). The page never
// navigates in the test: `leaving.to` is replaced.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lacking } from "../../test/older-browser.ts";
import { goToServer, leaveAddress, leaveFor, leaveForProvider, leaving, serverAddress } from "./navigate.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("serverAddress and goToServer", () => {
  it("refuse an operation that does not answer 303, and go nowhere", () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    // @ts-expect-error getMe answers 200, so the type refuses it too.
    expect(() => serverAddress("getMe", {})).toThrow("getMe does not answer 303: the browser goes only to an operation that answers with a redirect.");
    expect(() => {
      // @ts-expect-error logout answers 204.
      goToServer("logout", {});
    }).toThrow("logout does not answer 303");
    expect(to).not.toHaveBeenCalled();
  });

  it("encode the path's parameters and the query, and leave out a query value that is not given", () => {
    expect(serverAddress("startOidcLogin", { provider: "a b/c?d" }, { authorizationRequestId: "nfq_x&y=z" })).toBe(
      "/v1/auth/oidc/a%20b%2Fc%3Fd/start?authorizationRequestId=nfq_x%26y%3Dz",
    );
    expect(serverAddress("startOidcLogin", { provider: "google" }, { authorizationRequestId: undefined })).toBe("/v1/auth/oidc/google/start");
    expect(serverAddress("startOidcLogin", { provider: "google" })).toBe("/v1/auth/oidc/google/start");
  });

  it("refuse a path parameter that is missing or that the path does not have", () => {
    expect(() => serverAddress("startOidcLogin", {})).toThrow("startOidcLogin needs the path parameter provider.");
    expect(() => serverAddress("startOidcLogin", { provider: "google", other: "x" })).toThrow("startOidcLogin has no path parameter other.");
  });

  it("send the browser to the operation's address", () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    goToServer("startOidcLogin", { provider: "microsoft" });
    expect(to).toHaveBeenCalledExactlyOnceWith("/v1/auth/oidc/microsoft/start");
  });
});

describe.each([
  { browser: "a browser with URL.parse", setUp: () => undefined },
  { browser: "a browser with no URL.parse, as Chrome and Firefox before 126 and Safari before 18", setUp: () => lacking(URL, "parse") },
])("leaveAddress, leaveFor and leaveForProvider in $browser", ({ setUp }) => {
  beforeEach(setUp);

  it("refuse every address that is not https, or http to this machine (2c's rule for a client's redirect)", () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    for (const address of [
      "javascript:alert(1)",
      "data:text/html,x",
      "http://example.org/callback",
      "http://192.0.2.10/callback",
      "http://127.0.0.1.example.org/callback",
      "ftp://example.org/x",
      "/v1/me",
      "not an address",
      "",
    ]) {
      expect(() => leaveAddress(address), address).toThrow("The browser leaves only for an https address, or for http to this machine.");
      expect(() => {
        leaveFor(address);
      }, address).toThrow("The browser leaves only for an https address, or for http to this machine.");
    }
    expect(to).not.toHaveBeenCalled();
  });

  it("take https, and http to a loopback host on any port", () => {
    for (const address of ["https://example.org/callback?code=1&state=2", "http://127.0.0.1:8123/callback", "http://localhost:3000/x", "http://[::1]:9/x", "http://localhost/"]) {
      expect(leaveAddress(address), address).toBe(address);
    }
  });

  it("send the browser to the address", () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    leaveFor("http://127.0.0.1:8123/callback?code=c");
    expect(to).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:8123/callback?code=c");
  });

  it("leaveForProvider takes https, and goes to the address as it stands", () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    for (const address of ["https://provider.example.org/authorize?client_id=a%20b&state=s&nonce=n", "https://provider.example.org:8443/x"]) {
      leaveForProvider(address);
      expect(to, address).toHaveBeenLastCalledWith(address);
    }
    expect(to).toHaveBeenCalledTimes(2);
  });

  it("leaveForProvider refuses http, also to loopback, javascript:, data: and an address with a user (S7), and its error says nothing of the address", () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    for (const address of [
      "http://provider.example.org/authorize?state=s",
      "http://127.0.0.1:8123/authorize",
      "http://localhost:3000/authorize",
      "http://[::1]:9/authorize",
      "javascript:alert(1)",
      "data:text/html,x",
      "blob:https://provider.example.org/x",
      "https://elin@provider.example.org/authorize",
      "https://elin:made-up@provider.example.org/authorize",
      "https://:made-up@provider.example.org/authorize",
      "ftp://provider.example.org/x",
      "/v1/me",
      "//provider.example.org/authorize",
      "not an address",
      "",
    ]) {
      expect(() => {
        leaveForProvider(address);
      }, address).toThrow(/^The browser leaves for a provider only at an https address with no user in it\.$/);
    }
    expect(to).not.toHaveBeenCalled();
  });
});
