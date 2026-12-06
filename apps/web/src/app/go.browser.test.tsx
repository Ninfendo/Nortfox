// SPDX-License-Identifier: AGPL-3.0-only

// The one module that moves the app between its own pages (plan 2.12).
// React Router pushes any path of the site, a path of the server too, and a
// reload, a form with no action or a link would then send the browser
// there. So appPath, useGo and GoTo take only a path of the app, as the
// browser's own URL parser reads it, and throw on any other.

import { Component, type ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { GoTo, appPath, useGo } from "./go.tsx";

/** A path of each kind that Caddy passes to the server (scripts/guards/deploy.ts), with a query or a hash too. */
const SERVER_PATHS = [
  "/v1",
  "/v1/me",
  "/mcp",
  "/openapi.json",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server/x",
  "/.well-known/openid-configuration",
  "/3",
  "/3/x",
  "/v1?x=1",
  "/mcp#x",
];

let here = "";
let how = "";

/** Notes where the app is, and whether it got there by a push or a replace. */
function Where() {
  const where = useLocation();
  here = `${where.pathname}${where.search}`;
  how = useNavigationType();
  return null;
}

/** Shows an alert in place of its children when they throw as they render. */
class Caught extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <div role="alert" /> : this.props.children;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("appPath", () => {
  it("gives a path of the app as it is", () => {
    for (const path of ["/", "/login", "/login/forgot", "/companies?q=1#top", "/invitations/abc", "/30", "/v10", "/mcpx"]) {
      expect(appPath(path)).toBe(path);
    }
  });

  it("throws on each path of the server, with a query or a hash too", () => {
    for (const path of SERVER_PATHS) {
      expect(() => appPath(path), path).toThrow("The app moves only to a path of its own.");
    }
  });

  it("throws on a path that the browser reads as a path of the server: through a dot segment, an encoded dot, a backslash or a tab", () => {
    for (const path of ["/a/../v1/me", "/companies/../../v1/session", "/a/%2e%2e/v1/me", "/a/.%2E/mcp", "/a\\..\\v1", "/\tv1/me", "/v\t1/me", "/a/./../3/x"]) {
      expect(() => appPath(path), JSON.stringify(path)).toThrow();
    }
  });

  it("throws on another site's address, a relative path, and anything that is not a path", () => {
    for (const path of ["//example.org/x", "/\\example.org/x", "https://example.org/x", `${location.origin}/companies`, "javascript:void(0)", "v1/me", "../v1/me", "companies", "", " /companies", "?x=1", "#top"]) {
      expect(() => appPath(path), JSON.stringify(path)).toThrow();
    }
    for (const value of [0, -1, null, undefined, { pathname: "/v1/me" }]) {
      expect(() => appPath(value as unknown as string), JSON.stringify(value)).toThrow();
    }
  });
});

describe("useGo", () => {
  it("moves the app to a path of the app, as a push or a replace, and throws on any other, also navigate(0)'s number", async () => {
    let go: ReturnType<typeof useGo> = () => undefined;
    function Probe() {
      go = useGo();
      return null;
    }
    await render(
      <MemoryRouter initialEntries={["/login"]}>
        <Probe />
        <Where />
      </MemoryRouter>,
    );
    go("/companies?q=1");
    await expect.poll(() => here).toBe("/companies?q=1");
    expect(how).toBe("PUSH");
    go("/", { replace: true });
    await expect.poll(() => how).toBe("REPLACE");
    expect(here).toBe("/");
    for (const path of ["/v1/me", "/a/../v1/me", "/a/%2e%2e/mcp", "//example.org/x", "v1/me"]) {
      expect(() => {
        go(path);
      }, path).toThrow();
    }
    for (const value of [0, -1]) {
      expect(() => {
        go(value as unknown as string);
      }, String(value)).toThrow();
    }
    expect(here).toBe("/");
  });
});

describe("GoTo", () => {
  it("moves the app to a path of the app as it renders, as a push, or as a replace when asked", async () => {
    const shown = await render(
      <MemoryRouter initialEntries={["/a"]}>
        <Routes>
          <Route path="/a" element={<GoTo to="/companies" />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    await expect.poll(() => here).toBe("/companies");
    expect(how).toBe("PUSH");
    await shown.unmount();
    await render(
      <MemoryRouter initialEntries={["/a"]}>
        <Routes>
          <Route path="/a" element={<GoTo to="/login" replace />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    await expect.poll(() => here).toBe("/login");
    expect(how).toBe("REPLACE");
  });

  it("throws on a path of the server as it renders, and the app stays where it is", async () => {
    // React tells the console of an error that a boundary caught.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await render(
      <MemoryRouter initialEntries={["/a"]}>
        <Caught>
          <GoTo to="/a/../v1/me" replace />
        </Caught>
        <Where />
      </MemoryRouter>,
    );
    await expect.element(page.getByRole("alert")).toBeInTheDocument();
    expect(here).toBe("/a");
  });
});
