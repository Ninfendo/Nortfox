// SPDX-License-Identifier: AGPL-3.0-only

// docs/api.md states facts of the server that the registry does not hold, so
// packages/contract's api-docs.test.ts cannot check them: the paths of the
// MCP login's documents and endpoints, its lifetimes, the limit of each
// address, and the challenge of /mcp. This test reads those places of the
// text and holds them to the code, so a change of either changes both.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WELL_KNOWN } from "../modules/oauth/metadata.ts";
import { LIFETIMES } from "../modules/oauth/protocol.ts";
import { mcpChallenge } from "./mcp.ts";
import { REQUEST_LIMIT } from "./rate-limit.ts";
import { PINNED_V1_ROUTES } from "./route-guard.ts";

/** docs/api.md, as lines. */
const LINES = readFileSync(new URL("../../../../docs/api.md", import.meta.url), "utf8").split(/\r?\n/);

/** The lines of the section under a heading, up to the next heading of its level or higher. */
function section(heading: string): string[] {
  const start = LINES.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/api.md has no heading "${heading}".`);
  }
  const level = /^#+/.exec(heading)?.[0].length ?? 0;
  const end = LINES.findIndex((line, index) => index > start && /^#+ /.test(line) && (/^#+/.exec(line)?.[0].length ?? 0) <= level);
  return LINES.slice(start + 1, end < 0 ? undefined : end);
}

/** Every name that the lines write in backticks. */
function names(lines: readonly string[]): string[] {
  return lines.flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map((match) => String(match[1])));
}

/** The one line of the lines that starts with the text. */
function lineStarting(lines: readonly string[], start: string): string {
  const found = lines.filter((line) => line.startsWith(start));
  expect(found, `docs/api.md has no line, or more than one, that starts with ${start}.`).toHaveLength(1);
  return String(found[0]);
}

describe("docs/api.md's OAuth for MCP clients", () => {
  const oauth = section("## OAuth for MCP clients");

  it.each(Object.values(WELL_KNOWN))("names the document at %s", (path) => {
    const named = names(oauth);
    expect(named.includes(path) || named.includes(`GET ${path}`), `docs/api.md's OAuth for MCP clients does not name ${path}.`).toBe(true);
  });

  it("names exactly the OAuth endpoints that the route guard pins, each with its method", () => {
    const pinned = PINNED_V1_ROUTES.filter((route) => route.method !== "OPTIONS" && route.method !== "ALL").map((route) => `${route.method} ${route.path}`);
    const named = names(oauth).filter((name) => /^[A-Z]+ \/v1\//.test(name));
    expect(new Set(named)).toEqual(new Set(pinned));
  });

  it("gives the lifetimes of a request, a code, an access token and a refresh token", () => {
    const line = lineStarting(oauth, "**Lifetimes**");
    const hours = LIFETIMES.accessTokenSeconds / 3600;
    expect(line).toContain(`an authorization request ${String(LIFETIMES.requestMinutes)} minutes and once;`);
    expect(line).toContain(`a code ${String(LIFETIMES.codeMinutes)} minutes and once;`);
    expect(line).toContain(`an access token ${String(hours)} ${hours === 1 ? "hour" : "hours"};`);
    expect(line).toContain(`a refresh token ${String(LIFETIMES.refreshTokenDays)} days from its own issue, and once.`);
  });

  it("gives the access token's expires_in", () => {
    expect(lineStarting(oauth, "A good grant answers")).toContain(`\`expires_in: ${String(LIFETIMES.accessTokenSeconds)}\``);
  });
});

describe("docs/api.md's limit of each address", () => {
  it("gives the requests at once and the refill of each second", () => {
    const refill = REQUEST_LIMIT.refillPerSecond === 1 ? "one more" : `${String(REQUEST_LIMIT.refillPerSecond)} more`;
    expect(lineStarting(section("## Signing in"), "- Each address gets")).toContain(
      `- Each address gets ${String(REQUEST_LIMIT.capacity)} requests at once, and ${refill} each second,`,
    );
  });
});

describe("docs/api.md's MCP", () => {
  it("gives the challenge of a request without a token, and of one whose token names no actor", () => {
    const who = lineStarting(section("## MCP"), "**Who calls.**");
    expect(who).toContain(`\`WWW-Authenticate: ${mcpChallenge("<origin>")}\``);
    expect(who).toContain('with `error="invalid_token"` in the challenge');
    expect(mcpChallenge("<origin>", "invalid_token")).toBe(`${mcpChallenge("<origin>")}, error="invalid_token"`);
  });
});
