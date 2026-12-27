// SPDX-License-Identifier: AGPL-3.0-only

// docs/api.md states facts of the server that the registry does not hold, so
// packages/contract's api-docs.test.ts cannot check them: the paths of the
// MCP login's documents and endpoints, the routes under /v1 that the route
// guard pins beside the registry, there and in decision 3, the fields that
// Apple's form POST checks, the MCP login's
// lifetimes, the compatible API's endpoints, there and in the module's own
// page, its authorization step with its texts, its
// token step and its revoke endpoint with their answers, lifetimes and body
// limit, the limit of each address, the challenge of /mcp, the limits on guessing, the lifetimes
// and forms of the person's reset link, e-mail code and recovery code, and
// BankID's: that an install's BankID settings give it its provider, how many
// BankID operations refuse without one, and that the texts in the BankID app
// stand in their own paragraph alone, with a verification's in the person's
// language. This test reads those places of
// the text and holds them to the code, so a change of either changes both.

import { readFileSync } from "node:fs";
import { ChangeVerification, REGISTRY, Verification } from "@nortfox/contract";
import { sv } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { describe, expect, it } from "vitest";
import { TOKEN_LETTERS } from "../auth/tokens.ts";
import { EMAIL_CODE_MINUTES, RESET_LINK_MINUTES, RESET_PAGE, RESET_PASSWORD } from "../mail/texts.ts";
import { PASSWORD_CAP, PASSWORD_FREE_FAILURES, PASSWORD_MAX_DELAY_SECONDS, PASSWORD_WINDOW_MS, TOTP_CAP, TOTP_LOCK_MS, TOTP_WINDOW_MS } from "../modules/auth/limits.ts";
import {
  FORM_REFUSALS,
  invalidClient,
  invalidCode,
  invalidRefreshToken,
  invalidRequest,
  invalidScope,
  revokedAnswer,
  tokensAnswer,
  tooLarge,
  unknownTenant,
  unsupportedGrantType,
  usedCode,
} from "../modules/compatible-api/login/answers.ts";
import { MAX_PARAMETERS } from "../modules/compatible-api/login/form.ts";
import { REDIRECT_URI_MISMATCH, REFUSALS } from "../modules/compatible-api/login/refusals.ts";
import { COMPATIBLE_ROUTES } from "../modules/compatible-api/routes.ts";
import { WELL_KNOWN } from "../modules/oauth/metadata.ts";
import { LIFETIMES } from "../modules/oauth/protocol.ts";
import { RECOVERY_CODE_BYTES, newRecoveryCode } from "../modules/users/recovery.ts";
import { mcpChallenge } from "./mcp.ts";
import { FIELD_MAX, FORWARDED } from "./oidc-callbacks.ts";
import { REQUEST_LIMIT } from "./rate-limit.ts";
import { PINNED_COMPATIBLE_ROUTES, PINNED_V1_ROUTES } from "./route-guard.ts";
import { BODY_LIMIT } from "./v1.ts";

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

/** A span of time as docs/api.md writes it: an hour, or whole minutes. */
function span(ms: number): string {
  const minutes = ms / 60_000;
  return minutes === 60 ? "an hour" : `${String(minutes)} minutes`;
}

describe("docs/api.md's OAuth for MCP clients", () => {
  const oauth = section("## OAuth for MCP clients");

  it.each(Object.values(WELL_KNOWN))("names the document at %s", (path) => {
    const named = names(oauth);
    expect(named.includes(path) || named.includes(`GET ${path}`), `docs/api.md's OAuth for MCP clients does not name ${path}.`).toBe(true);
  });

  it("names exactly the OAuth endpoints that the route guard pins, each with its method", () => {
    const pinned = PINNED_V1_ROUTES.filter((route) => route.method !== "OPTIONS" && route.method !== "ALL" && route.path.startsWith("/v1/oauth/")).map(
      (route) => `${route.method} ${route.path}`,
    );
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

describe("docs/api.md's OIDC", () => {
  it("names exactly the form POSTs of an OIDC provider's answer that the route guard pins, each with its method and its path as the registry writes one", () => {
    const pinned = PINNED_V1_ROUTES.filter((route) => route.method === "POST" && !route.path.startsWith("/v1/oauth/")).map(
      (route) => `${route.method} ${route.path.replace(/:([A-Za-z]+)/g, "{$1}")}`,
    );
    expect(pinned).toEqual(["POST /v1/auth/oidc/{provider}/callback", "POST /v1/me/oidc/apple/callback"]);
    const named = names(section("### OIDC")).filter((name) => name.startsWith("POST /v1/"));
    expect(new Set(named)).toEqual(new Set(pinned));
  });

  // The form routes check only the fields that their 303 carries on; every other field is read nowhere (issue 114).
  it("gives the 400 of Apple's form POST for a field given twice or too long only to the fields that the 303 carries on", () => {
    expect(FORWARDED).toEqual(["code", "error", "state"]);
    const line = lineStarting(section("### OIDC"), "**Apple's form POST.**");
    expect(line).toContain(`and so does a \`code\`, an \`error\` or a \`state\` that is given twice or is longer than ${String(FIELD_MAX)} characters`);
    expect(line).not.toContain("a field given twice");
  });

  // The route guard pins two kinds of route under /v1 outside the registry: the OAuth endpoints and the form POSTs. Each place that says what it lets through names both.
  it.each([
    ["docs/api.md", LINES],
    ["decision 3", readFileSync(new URL("../../../../docs/decisions/0003-contract-first-rest-and-mcp.md", import.meta.url), "utf8").split(/\r?\n/)],
  ])("%s names the form POSTs beside the OAuth endpoints wherever it says what the route guard pins", (_name, lines) => {
    const guarded = lines.filter((line) => line.includes("route guard"));
    expect(guarded.length).toBeGreaterThan(0);
    for (const line of guarded) {
      expect(line).toContain("OAuth endpoints");
      expect(line).toContain("form POST");
    }
  });
});

describe("the endpoints of the compatible API", () => {
  /** The first three cells of each row of the endpoints' table, as names. */
  function endpoints(lines: readonly string[]): readonly (readonly string[])[] {
    const start = lines.findIndex((line) => line.startsWith("| Method and path | Scope |"));
    const rows = lines.slice(start + 2, lines.findIndex((line, index) => index > start && !line.startsWith("|")));
    return rows.map((row) => row.split("|").slice(1, 4).map((cell) => names([cell])[0] ?? ""));
  }

  it("are in docs/api.md's table and in the table of the module's own page, each with its scope and its operation, in the order they are served", () => {
    const served = COMPATIBLE_ROUTES.map(({ method, path, operation }) => [`${method} ${path}`, operation["x-nortfox"].scope, operation.operationId]);
    expect(endpoints(section("## The compatible API"))).toEqual(served);
    const page = readFileSync(new URL("../modules/compatible-api/README.md", import.meta.url), "utf8").split(/\r?\n/);
    expect(endpoints(page)).toEqual(served);
  });
});

describe("docs/api.md's authorization step of the compatible API", () => {
  const compatible = section("## The compatible API");

  it("names exactly the endpoints under /oauth-v1 that the route guard pins, each with its method", () => {
    const pinned = PINNED_COMPATIBLE_ROUTES.map((route) => `${route.method} ${route.path}`).filter((route) => route.includes(" /oauth-v1/"));
    expect(pinned).toEqual(["GET /oauth-v1/auth", "POST /oauth-v1/auth", "POST /oauth-v1/token", "POST /oauth-v1/revoke"]);
    const named = names(compatible).filter((name) => /^[A-Z]+ \/oauth-v1\//.test(name));
    expect(new Set(named)).toEqual(new Set(pinned));
  });

  it("gives the lifetime of a request", () => {
    expect(compatible.join("\n")).toContain(`A good request is kept for ${String(LIFETIMES.requestMinutes)} minutes, bound to a new login cookie`);
  });

  it("gives each fixed text of a refusal once, and no other, and the JSON of a redirect URI that differs", () => {
    const start = compatible.findIndex((line) => /^\| What is wrong +\| The text +\|$/.test(line));
    const rows = compatible.slice(start + 2).slice(0, compatible.slice(start + 2).findIndex((line) => !line.startsWith("|")));
    const texts = rows.map((row) => names([row.split("|")[2] ?? ""]).join());
    expect([...texts].sort()).toEqual([...Object.values(REFUSALS), REDIRECT_URI_MISMATCH].sort());
  });
});

describe("docs/api.md's token step and revoke endpoint of the compatible API", () => {
  const compatible = section("## The compatible API");
  const code = `${String(LIFETIMES.codeMinutes)} minutes`;
  const access = span(LIFETIMES.accessTokenSeconds * 1000).replace(/^an /, "");
  const refresh = `${String(LIFETIMES.refreshTokenDays)} days`;
  const again = `${String(LIFETIMES.refreshReuseSeconds)} seconds`;
  const limit = `${String(BODY_LIMIT / 1024 / 1024)} MiB`;

  it("gives the lifetimes of a code, an access token and a refresh token, and how long a used refresh token is taken again", () => {
    expect(lineStarting(compatible, "- `redirectTo` holds `code`")).toContain(`works once, for ${code})`);
    expect(lineStarting(compatible, "| `authorization_code` | `code` |")).toContain(`within its ${code}, not used before`);
    expect(lineStarting(compatible, "- **A code that comes back**")).toContain(`also after its ${code}.`);
    expect(lineStarting(compatible, "- **The access token**")).toContain(`It lasts an ${access}.`);
    expect(lineStarting(compatible, "| `refresh_token` | `refresh_token` |")).toContain(`within its ${refresh}, and either not used before or used first within the last ${again}.`);
    const token = lineStarting(compatible, "- **The refresh token**");
    expect(token).toContain(`It lasts ${refresh} from its own issue,`);
    expect(token).toContain(`For ${again} after its first use it is taken again,`);
    expect(token).toContain(`The access tokens given before a refresh last out their ${access}.`);
    expect(lineStarting(compatible, "**The revoke endpoint.**")).toContain(`The access tokens it gave last out their ${access}.`);
    expect(lineStarting(compatible, "- The answer is always 200")).toContain(`still taken again for the rest of its ${again}.`);
    expect(lineStarting(compatible, "| The person approves the same client again")).toContain(`last out their ${access}, unless`);
  });

  it("gives the limit of a body and of its parameters, at both endpoints", () => {
    const parameters = `${String(MAX_PARAMETERS)} parameters`;
    expect(lineStarting(compatible, "**The token step.**")).toContain(`of at most ${limit} and ${parameters}, `);
    expect(lineStarting(compatible, "**The revoke endpoint.**")).toContain(`of at most ${limit} and ${parameters}, `);
    expect(lineStarting(compatible, "| More than")).toContain(`| More than ${parameters}, empty ones too |`);
    expect(lineStarting(compatible, "- The refusals are the token step's")).toContain(`a body past ${limit}, `);
  });

  it("gives the good answers: the members in their order, expires_in, the type of each, and the revoke endpoint's one body", async () => {
    const good = tokensAnswer({ accessToken: "a", expiresIn: LIFETIMES.accessTokenSeconds, scopes: ["bookkeeping"], refreshToken: "r" });
    const members = Object.keys((await good.json()) as Readonly<Record<string, unknown>>);
    const line = lineStarting(compatible, "The good answer is 200");
    expect(names([line]).slice(0, 1 + members.length + 1).filter((name) => name !== "bearer")).toEqual([good.headers.get("content-type"), ...members]);
    expect(line).toContain(`\`expires_in\` (${String(LIFETIMES.accessTokenSeconds)})`);
    // A client's own credentials get the same without the last one.
    const own = tokensAnswer({ accessToken: "a", expiresIn: LIFETIMES.accessTokenSeconds, scopes: ["bookkeeping"] });
    expect(Object.keys((await own.json()) as Readonly<Record<string, unknown>>)).toEqual(members.slice(0, -1));
    expect(members.at(-1)).toBe("refresh_token");
    expect(line).toContain("Client credentials get no `refresh_token`");
    const revoked = revokedAnswer();
    expect(lineStarting(compatible, "- The answer is always 200")).toContain(`200 \`${await revoked.text()}\`, as \`${String(revoked.headers.get("content-type"))}\``);
  });

  it("gives each refusal of the token step in the order of its checks, with its error, its text and its type, and no other", async () => {
    const TYPES: Readonly<Record<string, string>> = { HTML: "text/html; charset=UTF-8", plain: "text/plain;charset=UTF-8" };
    expect(lineStarting(compatible, "`HTML` is")).toContain(`\`HTML\` is \`${String(TYPES["HTML"])}\` and \`plain\` is \`${String(TYPES["plain"])}\`.`);
    const start = compatible.findIndex((line) => /^\| What is wrong +\| `error` +\| The text +\| The type +\|$/.test(line));
    const rows = compatible.slice(start + 2, compatible.findIndex((line, index) => index > start && !line.startsWith("|"))).map((row) => row.split("|").map((cell) => cell.trim()));
    const [past, ...others] = rows;
    expect(past?.slice(1, 5)).toEqual([`A body past ${limit}`, `${String(tooLarge().status)}, with no body`, "", ""]);
    // The order of the checks, which login/token.db.test.ts proves with requests that have two faults.
    const answers = [
      invalidRequest("cut"),
      invalidClient(),
      invalidRequest("not-a-form"),
      invalidRequest("too-many"),
      invalidRequest("no-text"),
      invalidRequest("repeated"),
      invalidRequest("grantTypeMissing"),
      unsupportedGrantType("<sent>"),
      invalidRequest("codeMissing"),
      usedCode(),
      invalidRequest("verifierUnasked"),
      invalidCode(),
      invalidRequest("refreshTokenMissing"),
      invalidRefreshToken(),
      unknownTenant(),
      invalidScope(),
    ];
    const given = await Promise.all(
      answers.map(async (answer) => {
        const { error, error_description: text } = (await answer.json()) as { readonly error: string; readonly error_description: string };
        return [answer.status, error, text, answer.headers.get("content-type")].join(" | ");
      }),
    );
    // Each is a 400, but one whose first cell gives another status before its error.
    const written = others.map(([, , error = "", text = "", type = ""]) => [Number(/^([0-9]{3}) /.exec(error)?.[1] ?? 400), names([error]).join(), names([text]).join(), TYPES[type]].join(" | "));
    expect(written).toEqual(given);
    expect(written.filter((row) => !row.startsWith("400"))).toEqual([given.at(-2)]);
    // The list above leaves no text of FORM_REFUSALS out.
    expect(Object.values(FORM_REFUSALS).filter((text) => !given.some((answer) => answer.includes(` | ${text} | `)))).toEqual([]);
  });
});

describe("docs/api.md's limit of each address", () => {
  it("counts the compatible API's authorization step, and neither its token step nor its revoke endpoint", () => {
    const line = lineStarting(section("## Signing in"), "- Each address gets");
    expect(line).toContain("of the compatible API's authorization step");
    expect(line).toContain("The compatible API's token step and revoke endpoint count in no such limit.");
  });

  it("gives the requests at once and the refill of each second", () => {
    const refill = REQUEST_LIMIT.refillPerSecond === 1 ? "one more" : `${String(REQUEST_LIMIT.refillPerSecond)} more`;
    expect(lineStarting(section("## Signing in"), "- Each address gets")).toContain(
      `- Each address gets ${String(REQUEST_LIMIT.capacity)} requests at once, and ${refill} each second,`,
    );
  });
});


/** A small count as docs/api.md writes it at the start of a sentence. */
function countWord(count: number): string {
  const words = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
  return words[count] ?? String(count);
}

/** The password step's delays as docs/api.md writes them. */
const DELAYS = `2^(n-${String(PASSWORD_FREE_FAILURES)}) seconds, at most ${String(PASSWORD_MAX_DELAY_SECONDS)}`;

describe("docs/api.md's limits on guessing", () => {
  const limits = section("## Signing in");

  it("gives the password step's window, delays and cap for each identifier form", () => {
    const line = lineStarting(limits, "- The failures of the password step count per identifier,");
    expect(line).toContain(`, for ${span(PASSWORD_WINDOW_MS)} from the first:`);
    expect(line).toContain(`waits ${DELAYS},`);
    expect(line).toContain(`At ${String(PASSWORD_CAP)} failures the identifier is locked`);
  });

  it("gives the cap of an identity across its two identifier forms", () => {
    expect(lineStarting(limits, "- Beside them, an identity's failures")).toContain(`for ${span(PASSWORD_WINDOW_MS)} from the first, in a cap of ${String(PASSWORD_CAP)}.`);
  });

  it("gives the TOTP step's cap, window and lock", () => {
    expect(lineStarting(limits, "- A challenge takes five codes")).toContain(
      `${countWord(TOTP_CAP)} wrong codes of one identity in ${span(TOTP_WINDOW_MS)} lock its TOTP step for ${span(TOTP_LOCK_MS)} from the tenth`,
    );
  });

  it("gives the verification's delays and cap, in the list and with the person's own login data", () => {
    expect(lineStarting(limits, "- The verifications of a change of login data count")).toContain(
      `waits ${DELAYS}, and at ${String(PASSWORD_CAP)} failures in ${span(PASSWORD_WINDOW_MS)} every verification is locked`,
    );
    expect(lineStarting(section("## The person's own login data"), "**The verification.**")).toContain(
      `after ${String(PASSWORD_FREE_FAILURES)} wrong ones in ${span(PASSWORD_WINDOW_MS)} each next one waits, and ${String(PASSWORD_CAP)} stop every verification until the hour has passed`,
    );
  });

  it("gives the verification's numbers in the contract's description too", () => {
    expect(Verification.meta()?.description).toContain(
      `after ${String(PASSWORD_FREE_FAILURES)} wrong ones in ${span(PASSWORD_WINDOW_MS)} each next one waits, and ${String(PASSWORD_CAP)} stop them until the hour has passed`,
    );
  });

  it("gives each kind of verification its count in the contract's descriptions: a password in the identity's cap, and a BankID order as a code, never in it", () => {
    for (const schema of [Verification, ChangeVerification]) {
      expect(schema.meta()?.description).toContain(
        `after ${String(PASSWORD_FREE_FAILURES)} wrong ones in ${span(PASSWORD_WINDOW_MS)} each next one waits, and ${String(PASSWORD_CAP)} stop them until the hour has passed`,
      );
      expect(schema.meta()?.description).toContain(`It counts in the identity's cap of ${String(PASSWORD_CAP)} failed sign-ins in an hour too`);
    }
    expect(Verification.meta()?.description).toContain("only the password approves");
    expect(Verification.meta()?.description).not.toContain("BankID");
    expect(ChangeVerification.meta()?.description).toContain("counts as a wrong code does, never in the cap of the sign-in");
  });

  it("gives the recovery code's cap", () => {
    expect(lineStarting(limits, "- A recovery code's use counts")).toContain(`the cap of ${String(PASSWORD_CAP)} in ${span(PASSWORD_WINDOW_MS)}`);
  });
});

describe("docs/api.md's reset link, e-mail code and recovery code", () => {
  it("gives the reset link's token, lifetime, page and button", () => {
    const line = lineStarting(section("## Signing in"), "**A forgotten password**");
    expect(line).toContain(`The link's token (\`nf${TOKEN_LETTERS.reset}_\`) works once, for ${String(RESET_LINK_MINUTES)} minutes;`);
    expect(line).toContain(`past its ${String(RESET_LINK_MINUTES)} minutes`);
    expect(line).toContain(`the web app's page \`${RESET_PAGE}<token>\`, "${RESET_PASSWORD}"`);
  });

  it("gives the lifetime of a new personal e-mail address's code", () => {
    const line = lineStarting(section("## The person's own login data"), "**A new personal e-mail address**");
    expect(line).toContain(`${String(EMAIL_CODE_MINUTES)} minutes after it was sent`);
    expect(line).toContain(`one past its ${String(EMAIL_CODE_MINUTES)} minutes`);
  });

  it("gives the recovery code's bits and form, and the lifetime of the code that a new address waits for", () => {
    const line = lineStarting(section("## The person's own login data"), "**The recovery code**");
    const shown = newRecoveryCode();
    const characters = shown.replaceAll("-", "").length;
    expect(line).toContain(
      `${String(RECOVERY_CODE_BYTES * 8)} random bits, as ${String(characters)} characters of base32 in groups of four, \`${shown.replaceAll(/[A-Z2-7]/g, "X")}\``,
    );
    expect(line).toContain(`sends a code of six digits to the new address, for ${String(EMAIL_CODE_MINUTES)} minutes,`);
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

describe("docs/api.md's BankID", () => {
  it("says that an install has a BankID provider once its BankID settings set one up, and nowhere that none has one", () => {
    const methods = lineStarting(section("## Signing in"), "The login page learns the methods from `getLoginMethods`");
    expect(methods).toContain("`bankId`, whether the install has a BankID provider, which it has once its BankID settings set one up (BankID, below);");
    const bankId = section("### BankID")[1] ?? "";
    expect(bankId).toContain("once the install has set up BankID with its settings ([deploy/README.md](../deploy/README.md))");
    for (const line of LINES) {
      expect(line, "docs/api.md says that no install has a BankID provider until a slice ships one.").not.toMatch(/none has until|no provider ships|until a real provider|before slice 2f|until slice 2f/i);
    }
  });

  it("counts, among the operations that refuse with no provider, every BankID operation of the registry, both cancels among them", () => {
    // Each BankID operation's description says how it answers an install with no provider.
    const bankIdOperations = REGISTRY.filter((operation) => operation.operationId.includes("BankId"));
    expect(bankIdOperations.map((operation) => operation.operationId)).toEqual(expect.arrayContaining(["cancelBankIdLogin", "cancelBankIdVerification"]));
    for (const operation of bankIdOperations) {
      expect(operation.description, operation.operationId).toContain("With no BankID provider set up for the install, it gets 422 bankid-not-configured.");
    }
    const refusing = REGISTRY.filter((operation) => operation.description.includes("it gets 422 bankid-not-configured"));
    expect(refusing).toEqual(bankIdOperations);
    const bankId = section("### BankID")[1] ?? "";
    expect(bankId).toContain(`with none of them the install has no provider, each of the ${countWord(bankIdOperations.length).toLowerCase()} BankID operations gets 422 \`bankid-not-configured\`, and nothing is written.`);
  });

  it("gives the texts in the BankID app in their own paragraph alone, with a verification's in the person's language", () => {
    // A catalogue's value is a text, or the forms of a plural; the app's texts are texts.
    const catalogues: readonly Readonly<Record<string, unknown>>[] = [sv, en];
    const texts = catalogues.flatMap((catalogue) => Object.entries(catalogue).flatMap(([key, text]) => (key.startsWith("bankid.app-text.") && typeof text === "string" ? [text] : [])));
    expect(texts).toHaveLength(14);
    const own = lineStarting(section("### BankID"), "**The text in the BankID app.**");
    expect(own).toContain("A verification's is in the person's language");
    expect(own).toContain(`A sign-in's is "${sv["bankid.app-text.login"]}", in Swedish`);
    for (const line of LINES.filter((each) => each !== own)) {
      for (const text of texts) {
        expect(line.includes(text), `docs/api.md gives the BankID app's text "${text}" outside "The text in the BankID app".`).toBe(false);
      }
    }
  });
});
