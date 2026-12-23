// SPDX-License-Identifier: AGPL-3.0-only

// docs/api.md lists what a client of /v1 relies on: each operation with its
// method, path, permission and whether the assistant may call it, each
// problem code with its status, each field problem code, each scope with the
// operations that name it, the operations that serve or need a browser
// session, the permissions that a member and an administrator hold by being
// one, the kinds of Kontoaktivitet with the facts each gives, and the
// operations whose verification is the password alone, where a BankID order
// gets 400, the hint code that a failed BankID order keeps, and what a
// BankID collect answers at the pace. This test reads those places and holds them to the contract, so a new
// operation, code, scope, permission, kind of event or fact changes
// docs/api.md in the same change, and a stale row fails. The ledger's rules are not listed one by one
// there: one row stands for them, and db/README.md lists every reason.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MEMBER_PERMISSIONS, PROGRAM_ADMINISTRATOR_PERMISSIONS, SYSTEM_ADMINISTRATOR_PERMISSIONS } from "./access/permissions.ts";
import { bodySchema, type Operation } from "./operation.ts";
import { BankIdLoginStatus, OIDC_LOGIN_REFUSALS } from "./operations/auth.ts";
import { ACCOUNT_ACTIVITY_LENGTH, ACCOUNT_EVENT_KINDS, AccountEventDetails, BankIdVerificationStatus, ChangeVerification, Verification } from "./operations/me.ts";
import { FIELD_PROBLEM_CODES, LEDGER_RULES, PROBLEM_CODES } from "./problem.ts";
import { REGISTRY } from "./registry.ts";
import { SCOPES } from "./scopes.ts";

/** docs/api.md, as lines. */
const LINES = readFileSync(new URL("../../../docs/api.md", import.meta.url), "utf8").split(/\r?\n/);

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

/** The cells of a table row. */
function cellsOf(line: string): string[] {
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

/** The body rows, as cells, of the table in a section whose header row has these cells. */
function table(heading: string, header: readonly string[]): string[][] {
  const lines = section(heading);
  const start = lines.findIndex((line) => line.startsWith("|") && cellsOf(line).join("|") === header.join("|"));
  if (start < 0) {
    throw new Error(`docs/api.md has no table "${header.join(" | ")}" under "${heading}".`);
  }
  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) {
      break;
    }
    rows.push(cellsOf(line));
  }
  return rows;
}

/** The one name that a cell writes in backticks and nothing else, or undefined. */
function onlyName(cell: string | undefined): string | undefined {
  return /^`([^`]+)`$/.exec(cell ?? "")?.[1];
}

/** Every name that a cell writes in backticks. */
function names(cell: string | undefined): string[] {
  return [...(cell ?? "").matchAll(/`([^`]+)`/g)].map((match) => String(match[1]));
}

const RULES: ReadonlySet<string> = new Set(LEDGER_RULES);

describe("docs/api.md's operations", () => {
  const rows = table("## Operations", ["Operation", "Method and path", "Output", "Permission", "Open to the assistant"]);

  it.each(REGISTRY.map((operation) => [operation.operationId, operation] as const))("lists %s with its method, path, permission and the assistant's access", (id, operation) => {
    const row = rows.find((cells) => onlyName(cells[0]) === id);
    expect(row, `docs/api.md's table of operations has no row for ${id}.`).toBeDefined();
    const meta = operation["x-nortfox"];
    expect(row?.[1]).toBe(`\`${operation.method.toUpperCase()} ${operation.path}\``);
    expect(row?.[3]).toBe(`\`${meta.permission}\``);
    expect(row?.[4]).toBe(meta.assistant ? "yes" : "no");
  });

  it("lists only the registry's operations, each once", () => {
    expect(rows.map((cells) => onlyName(cells[0]))).toEqual(REGISTRY.map((operation) => operation.operationId));
  });
});

describe("docs/api.md's problem codes", () => {
  const rows = table("### Codes", ["Status", "Code", "When"]);
  const listed = rows.filter((cells) => onlyName(cells[1]) !== undefined);

  it.each(Object.entries(PROBLEM_CODES).filter(([code]) => !RULES.has(code)))("lists %s with the status %i", (code, status) => {
    const row = listed.find((cells) => onlyName(cells[1]) === code);
    expect(row, `docs/api.md's table of codes has no row for ${code}.`).toBeDefined();
    expect(row?.[0]).toBe(String(status));
  });

  it("lists each code once, and only codes of the contract that are no ledger rule", () => {
    const codes = listed.map((cells) => String(onlyName(cells[1])));
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(Object.keys(PROBLEM_CODES), code).toContain(code);
      expect(RULES.has(code), `${code} is a ledger rule, which the row "a rule's code" stands for.`).toBe(false);
    }
  });

  it("gives the ledger's rules one row of their own, with the status 422", () => {
    const others = rows.filter((cells) => onlyName(cells[1]) === undefined);
    expect(others.map((cells) => [cells[0], cells[1]])).toEqual([["422", "a rule's code"]]);
  });

  it("names in that row only codes of the ledger's rules", () => {
    const row = rows.find((cells) => cells[1] === "a rule's code");
    for (const code of names(row?.[2])) {
      expect(RULES.has(code), code).toBe(true);
    }
  });
});

describe("docs/api.md's field problem codes", () => {
  const rows = table("### Codes", ["Code", "When"]);
  const listed = rows.flatMap((cells) => names(cells[0]));

  it.each([...FIELD_PROBLEM_CODES])("lists %s", (code) => {
    expect(listed).toContain(code);
  });

  it("lists each code once, and only codes of the contract", () => {
    expect(new Set(listed).size).toBe(listed.length);
    for (const code of listed) {
      expect(FIELD_PROBLEM_CODES, code).toContain(code);
    }
  });
});

describe("docs/api.md's scopes", () => {
  const rows = table("### Scopes", ["Scope", "Operations"]);

  it("lists every scope of SCOPES once, in its order", () => {
    expect(rows.flatMap((cells) => names(cells[0]))).toEqual([...SCOPES]);
  });

  it("names in each row exactly the operations whose scope is one of the row's, in the registry's order", () => {
    for (const cells of rows) {
      const scopes = names(cells[0]);
      const wanted = REGISTRY.filter((operation) => scopes.includes(String(operation["x-nortfox"].scope))).map((operation) => operation.operationId);
      expect(names(cells[1]), scopes.join(", ")).toEqual(wanted);
    }
  });
});

describe("docs/api.md's operations of a browser session", () => {
  /** The ids of the registry's operations that pass the test, in its order. */
  function ids(test: (meta: (typeof REGISTRY)[number]["x-nortfox"]) => boolean): string[] {
    return REGISTRY.filter((operation) => test(operation["x-nortfox"])).map((operation) => operation.operationId);
  }

  it("lists, in the registry's order, the operations that serve the session with an actor, those that serve it before sign-in, and those that need it", () => {
    const rows = table("### Scopes", ["Session", "Operations", "A token's call"]);
    expect(rows.map((cells) => names(cells[0]))).toEqual([["flow"], ["flow"], ["only"]]);
    expect(rows.map((cells) => names(cells[1]))).toEqual([
      ids((meta) => meta.session === "flow" && meta.permission !== "none"),
      ids((meta) => meta.session === "flow" && meta.permission === "none"),
      ids((meta) => meta.session === "only"),
    ]);
  });

  it("gives a token's call of each the problem codes that the server gives", () => {
    const rows = table("### Scopes", ["Session", "Operations", "A token's call"]);
    const codes = rows.map((cells) => names(cells[2]).filter((name) => Object.hasOwn(PROBLEM_CODES, name)));
    expect(codes).toEqual([["session-required", "browser-only"], ["browser-only"], ["session-required"]]);
  });
});

describe("docs/api.md's Kontoaktivitet", () => {
  /** The facts of an event, in the order of AccountEventDetails. */
  const FACTS: readonly string[] = Object.keys(AccountEventDetails.shape);

  it("lists every kind of event once, in the order of ACCOUNT_EVENT_KINDS", () => {
    const rows = table("## Kontoaktivitet", ["Kind", "When", "Details"]);
    expect(rows.map((cells) => onlyName(cells[0]))).toEqual([...ACCOUNT_EVENT_KINDS]);
  });

  it("names as a kind's details only facts of AccountEventDetails, and each fact for a kind", () => {
    const rows = table("## Kontoaktivitet", ["Kind", "When", "Details"]);
    for (const cells of rows) {
      for (const name of names(cells[2])) {
        expect(FACTS, `docs/api.md's Kontoaktivitet gives ${String(cells[0])} the detail ${name}, which AccountEventDetails does not hold.`).toContain(name);
      }
    }
    expect(new Set(rows.flatMap((cells) => names(cells[2])))).toEqual(new Set(FACTS));
  });

  it("says what each fact of AccountEventDetails holds, once each, in its order", () => {
    const rows = table("## Kontoaktivitet", ["Detail", "What it holds"]);
    expect(rows.map((cells) => onlyName(cells[0]))).toEqual(FACTS);
  });

  it("gives as many events as listMyActivity gives", () => {
    expect(section("## Kontoaktivitet").join("\n")).toContain(`the ${String(ACCOUNT_ACTIVITY_LENGTH)} latest, the newest first`);
  });
});

describe("docs/api.md's permissions in a company", () => {
  it("lists what every member, a system administrator and a program administrator hold by being one, in the contract's order", () => {
    const rows = table("## The companies", ["Who", "Holds"]);
    expect(rows.map((cells) => names(cells[1]))).toEqual([[...MEMBER_PERMISSIONS], [...SYSTEM_ADMINISTRATOR_PERMISSIONS], [...PROGRAM_ADMINISTRATOR_PERMISSIONS]]);
  });
});

/** The kind of verification an operation's body takes: the password alone, or a change's verification, which takes a BankID order too; undefined for none. */
function verificationKind(operation: Operation): "password" | "change" | undefined {
  const shape: Readonly<Record<string, z.ZodType | undefined>> = bodySchema(operation)?.shape ?? {};
  const field = shape["verification"];
  const schema = field instanceof z.ZodOptional ? field.unwrap() : field;
  return schema === Verification ? "password" : schema === ChangeVerification ? "change" : undefined;
}

/** The ids of the registry's operations whose verification is of `kind`. */
function verifiedBy(kind: "password" | "change"): string[] {
  return REGISTRY.filter((operation) => verificationKind(operation) === kind).map((operation) => operation.operationId);
}

describe("docs/api.md's BankID verification", () => {
  const line = section("## The person's own login data").find((each) => each.startsWith("**A BankID verification**")) ?? "";

  it("names exactly the operations whose verification is the password alone as getting 400 for a BankID order", () => {
    const sentence = /((?:`[A-Za-z]+`(?:, | and ))*`[A-Za-z]+`) take the password alone, so a body that gives a BankID order gets 400 `invalid-request`/.exec(line);
    expect(sentence, "docs/api.md's BankID verification does not say which operations take the password alone.").not.toBeNull();
    expect(new Set(names(sentence?.[1]))).toEqual(new Set(verifiedBy("password")));
  });

  // startBankIdVerification refuses such a change at /operation or /change, and only a change whose verification takes an order gets it at /verification.
  it("gives password-verification-required to an operation of the password alone only from startBankIdVerification, and at /verification only to one that takes an order", () => {
    const row = table("### Codes", ["Status", "Code", "When"]).find((cells) => onlyName(cells[1]) === "password-verification-required");
    const sentences = (row?.[2] ?? "").split(/\.\s+/);
    const passwordOnly = verifiedBy("password");
    const operations = new Set(REGISTRY.map((operation) => operation.operationId));
    for (const name of passwordOnly) {
      expect(sentences.filter((sentence) => names(sentence).includes(name)).length, `The row of password-verification-required does not name ${name}.`).toBeGreaterThan(0);
    }
    for (const sentence of sentences) {
      const named = names(sentence);
      if (named.some((name) => passwordOnly.includes(name))) {
        expect(named, sentence).toContain("startBankIdVerification");
        expect(named, sentence).not.toContain("/verification");
      }
      if (named.includes("/verification")) {
        expect(named, sentence).not.toContain("startBankIdVerification");
        for (const name of named.filter((each) => operations.has(each))) {
          expect(verifiedBy("change"), `${name} answers a BankID order with 400, never at /verification.`).toContain(name);
        }
      }
    }
  });
});

// A refused OIDC sign-in sends the browser to a page that shows it, with
// the refusal's code alone (issue 117). docs/api.md names each code, so the
// pages of the web app know them.
describe("docs/api.md's refused OIDC sign-in", () => {
  it("names exactly the codes that a refused OIDC sign-in carries to its page, and the pages it goes to", () => {
    const line = section("### OIDC").find((each) => each.startsWith("**A refused sign-in.**")) ?? "";
    expect(line, "docs/api.md's OIDC has no paragraph on a refused sign-in.").not.toBe("");
    expect(names(line).filter((name) => /^[a-z]+(-[a-z]+)+$/.test(name))).toEqual([...OIDC_LOGIN_REFUSALS]);
    expect(names(line)).toEqual(expect.arrayContaining(["<origin>/oauth/authorize?request=<id>&error=<code>", "<origin>/login?error=<code>"]));
  });

  it("says in each sign-in operation's description that a refusal goes to a page, and never that it gets 422", () => {
    for (const operationId of ["startOidcLogin", "completeOidcLogin"]) {
      const description = REGISTRY.find((operation) => operation.operationId === operationId)?.description ?? "";
      expect(description, operationId).not.toContain("422");
      expect(description, operationId).toContain("/login?error=");
    }
  });

  // A field problem of the address, 403 origin-not-allowed, 429, 500 and 503 come before any rule or from none, so they stay problem details.
  it("sends only a refusal by a rule to a page, and says that every other refusal stays problem details", () => {
    const lines = section("### OIDC");
    const refused = lines.find((each) => each.startsWith("**A refused sign-in.**")) ?? "";
    expect(refused).toContain("a refusal by a rule of either is no problem details");
    expect(refused).not.toMatch(/every refusal of|a refusal of either/);
    const others = lines.find((each) => each.startsWith("Only a refusal by a rule goes to a page.")) ?? "";
    expect(others, "docs/api.md's OIDC does not say which refusals stay problem details.").toContain("400 problem details");
    expect(names(others)).toEqual(expect.arrayContaining(["state", "origin-not-allowed", "too-many-requests"]));
    for (const operationId of ["startOidcLogin", "completeOidcLogin"]) {
      const description = REGISTRY.find((operation) => operation.operationId === operationId)?.description ?? "";
      expect(description, operationId).toContain("by a rule");
      expect(description, operationId).not.toMatch(/(^|\. )A refusal sends/);
      for (const status of ["400 problem details", "403 origin-not-allowed", "429 too-many-requests", "500 and 503"]) {
        expect(description, operationId).toContain(status);
      }
    }
  });
});

// BankID gives the hint code of a failed order once, in the collect that
// finds the failure, and since slice 2f's part 3a the order keeps it: every
// later collect of the failed order answers failed with BankID's failed code,
// and an order that NortFox failed, such as on a wrong nonce or by another
// personnummer, answers failed with none. The collects' descriptions, the
// hint code's field and docs/api.md say so, and none says any more that a
// later collect gives the failed order alone.
describe("the hint code of a failed BankID order", () => {
  const KEPT = "at every later collect of the failed order too";
  const NONE = "or with none when NortFox failed the order";
  /** The description of a status's hint code. */
  const hintOf = (schema: typeof BankIdLoginStatus | typeof BankIdVerificationStatus): string => String(schema.shape.hintCode.description);

  it("is kept for every later collect, but of an order that NortFox failed, in the collects' descriptions and the hint code's field", () => {
    for (const operationId of ["collectBankIdLogin", "collectBankIdVerification"]) {
      const description = REGISTRY.find((operation) => operation.operationId === operationId)?.description ?? "";
      expect(description, operationId).not.toContain("alone in a later collect");
      expect(description, operationId).toContain(KEPT);
      expect(description, operationId).toContain(NONE);
    }
    for (const schema of [BankIdLoginStatus, BankIdVerificationStatus]) {
      expect(hintOf(schema)).not.toContain("A later collect of a failed order gives none.");
      expect(hintOf(schema)).toContain("every later collect of a failed order gives BankID's failed code");
      expect(hintOf(schema)).toContain("An order that NortFox failed, such as on a wrong nonce, gives none");
    }
  });

  it("is kept for every later collect, but of an order that NortFox failed, in docs/api.md", () => {
    const login = LINES.find((line) => line.startsWith("2. `collectBankIdLogin` takes the order id")) ?? "";
    const verification = section("## The person's own login data").find((each) => each.startsWith("**A BankID verification**")) ?? "";
    for (const line of [login, verification]) {
      expect(line).not.toContain("alone in a later collect");
      expect(line).not.toContain("the server keeps none");
      expect(line).toContain(KEPT);
      expect(line).toContain(NONE);
    }
  });
});

// Since slice 2f's part 3a the server asks BankID at most once every two
// seconds per order, and the start counts as the first ask (The pace). So of
// two collects at once of a pending order only one asks, and the other
// answers pending with the hint code that the order kept. BankID's answer to
// the start has no hint code, so the order keeps none until a collect first
// asks BankID, and the collects before it answer pending with none. The race
// of two collects that bring the nonce of a held order is as before.
describe("the pace of a BankID collect", () => {
  const FIRST_ASK = "until a collect first asks BankID";
  const login = LINES.find((line) => line.startsWith("2. `collectBankIdLogin` takes the order id")) ?? "";
  const pace = LINES.find((line) => line.startsWith("**The pace.**")) ?? "";

  it("answers pending to the other of two collects at once of a pending order, in docs/api.md", () => {
    expect(login).not.toContain("Of two collects at once, one gets the session");
    expect(login).toContain("The other answers `pending`, with the hint code that the order kept");
    expect(login).toContain("Of two collects at once that bring the nonce of a held order");
  });

  it("gives no hint code before a collect first asks BankID, in docs/api.md and the hint code's field", () => {
    expect(pace).toContain(FIRST_ASK);
    for (const schema of [BankIdLoginStatus, BankIdVerificationStatus]) {
      expect(String(schema.shape.hintCode.description)).toContain(FIRST_ASK);
    }
  });

  // Slice 2f's part 3b: the claim holds the order for its whole ask and the write of its answer (the lease), and the ask starts within a
  // second of the claim, so its time-out ends 10 seconds before the lease.
  it("says that the ask starts within a second of its claim, and that the lease ends 21 seconds after the claim, with 10 for the answer's write, in docs/api.md", () => {
    expect(pace).not.toContain("it counts the ask as lasting the provider's time-out, 10 seconds, until BankID's answer comes");
    expect(pace).toContain("A collect whose claim waited longer than a second for the database asks BankID nothing");
    expect(pace).not.toContain("11 seconds after the claim");
    expect(pace).not.toContain("or a slow database, lets no second collect ask");
    expect(pace).toContain("NortFox's own write of BankID's answer gets 10 seconds more, so the lease ends 21 seconds after the claim");
  });
});

// Slice 2f's part 3b: BankID's errors at a collect. When NortFox failed the
// order while a collect asked BankID, only BankID's pending, failed and
// maintenance answers give the order as it is; BankID's failure still answers
// 502 and an error of NortFox's own 500, by the table. And the 429 of the
// BankID sign-in's collect and cancel can come from the login cookie's bucket.
describe("BankID's errors and limits in docs/api.md", () => {
  const errors = LINES.find((line) => line.startsWith("502 `bankid-failed` is final")) ?? "";
  const tooMany = LINES.find((line) => line.startsWith("| 429 | `too-many-requests` |")) ?? "";

  it("answers the order as it is, when NortFox failed it meanwhile, only for BankID's pending, failed and maintenance answers", () => {
    expect(errors).not.toContain("A collect that asked BankID answers the order as it is when NortFox failed it meanwhile, such as by a cancel or a wrong nonce: `failed`");
    expect(errors).toContain("BankID's pending, failed or maintenance answer");
    expect(errors).toContain("BankID's failure still answers 502 `bankid-failed`, and an error of NortFox's own 500 `internal-error`");
  });

  it("names the login cookie's bucket in the row of 429 too-many-requests", () => {
    expect(tooMany).toContain("login cookie");
  });
});

// Slice 2f's part 3b: a new start cancels the browser's or the session's own
// pending and held orders (plan F26), and leaves a sign-in at the first
// login's password step as it is, so the step still takes the password
// (apps/server/src/modules/auth/bankid-cancel.db.test.ts). docs/api.md and
// cancelBankIdLogin's description say so, and never that a new start cancels
// such an order the way a cancel does.
describe("what a new BankID start cancels, in docs/api.md and the registry", () => {
  it("names the pending and held orders, and leaves a sign-in at the password step as it is", () => {
    const cancel = LINES.find((line) => line.startsWith("**Cancel** (the owner's answer 2).")) ?? "";
    expect(cancel).toContain("first cancels that browser's or session's own pending and held orders the same way");
    expect(cancel).toContain("It leaves a sign-in at the first login's password step as it is, so the step still takes the password.");
    const description = REGISTRY.find((operation) => operation.operationId === "cancelBankIdLogin")?.description ?? "";
    expect(description).not.toContain("A new startBankIdLogin in the same browser cancels its earlier orders the same way.");
    expect(description).toContain("A new startBankIdLogin in the same browser cancels its earlier pending and held orders the same way, and leaves one at the password step as it is.");
  });
});

// An MCP client can make a company: createCompany has a scope, so a
// consent's token may call it, and the company it makes is the one it works
// in (apps/server/src/api/token-company.db.test.ts). What a client cannot make
// is the person's first company, since the approval needs a company where the
// person is an active member (issue 92). docs/api.md says both, and never
// that a client cannot make a company at all.
describe("docs/api.md's MCP client and createCompany", () => {
  it("says that a client's token makes a company, and that a client cannot make the person's first one", () => {
    const createCompany = REGISTRY.find((operation) => operation.operationId === "createCompany");
    expect(createCompany?.["x-nortfox"].scope).toBe("companies");
    const registration = LINES.find((line) => line.startsWith("**Registration.**")) ?? "";
    expect(registration).not.toContain("after making a company, which an MCP client cannot make");
    expect(registration).toContain("after making their first company, which an MCP client cannot make: the approval needs a company where the person is an active member.");
    const calls = LINES.find((line) => line.startsWith("**Who calls.**")) ?? "";
    expect(calls).toContain("`createCompany` makes the person a new company, while the token stays in its own.");
  });
});

// A new identity whose acceptInvitation answer is lost has a way back, which
// apps/server/src/modules/memberships/lost-acceptance.db.test.ts walks
// (issue 115): a system administrator's disconnect, or a removal and a new
// invitation, after which a new identity takes the place of the one that
// never confirmed its TOTP secret. docs/api.md says it beside
// acceptInvitation.
describe("docs/api.md's lost answer of acceptInvitation", () => {
  it("says the way back beside acceptInvitation, and which identities keep their address", () => {
    const invitations = section("## The invitations");
    const accept = invitations.findIndex((line) => line.startsWith("- `acceptInvitation` accepts the invitation once."));
    const lost = invitations.findIndex((line) => line.startsWith("- **A lost answer.**"));
    expect(accept).toBeGreaterThanOrEqual(0);
    expect(lost).toBeGreaterThan(accept);
    const text = invitations[lost] ?? "";
    for (const part of [
      "`disconnectUserIdentity`, which sends a new invitation",
      "`removeUser` and a new `inviteUser`",
      "has never confirmed a TOTP secret and is an active or inactive member of no company",
      "keeps its address: the new identity gets 422 `email-taken`",
      "a retry gets 422 `invitation-link-invalid`, and `selectCompany` chooses the company",
    ]) {
      expect(text).toContain(part);
    }
  });
});
