// SPDX-License-Identifier: AGPL-3.0-only

// H3 (issue 12, "Done when", Behandlingshistorik; The behandlingshistorik
// 3): no operation of the slice answers another person's personnummer, or
// the IP address of another person's sign-in. The personnummer and the
// address of a sign-in are in its entry in the company, and the address in
// the person's own Kontoaktivitet, and only those with the right
// Behandlingshistoriken may see them, which no operation of this slice reads.
//
// Generated from the registry, with test/operation-arguments.ts: every
// operation is called, by MCP and then by REST, with arguments that succeed,
// as each of the plan's six roles of one company, Alfa, and as each other
// person: the owner of another company, Beta, and a person in no company,
// who has no MCP token, so /mcp answers that person's calls with 401. Before
// the calls, each of the eight people signs in by every method they have,
// each method from an address of its own: the password with the e-mail
// address, an OIDC account, a wrong password, and the MCP login; the
// bookkeeper and Beta's owner hold a personnummer, and also sign in with it
// and the password, and with BankID, whose first login turns BankID on with
// the password. Each call's answer, by REST and by MCP, holds no personnummer
// of the fixture guard's list but the caller's own, in any of its forms, and
// no address of another person's. The test fails when an operation of the
// registry has no arguments.
//
// An operation on a member names a member who holds what the scan looks
// for: a new person, invited and accepted as the app makes a member, who
// holds a personnummer of the fixture list while one is free, signs in with
// BankID, and chooses the company from an address that no caller has, so
// the member's entry in the company holds both. With no number free, as for
// the second member of moveProgram, the member signs in with the password
// from that address. A token's call of such an operation and the REST call
// each name members of their own, made, called and freed in turn, so each
// can hold the free number.
//
// The calls change the people as they go: the caller's own changes of the
// password, the e-mail address and the TOTP secret are followed, so the next
// sign-in uses them, and a logout ends the session, which the next call
// replaces. A token's call of an operation that a token may call runs, so
// it gets arguments of its own and a key of its own; every other tool
// refuses the call before it reads them. deleteMe comes last for every
// person, and is refused with last-system-administrator, since each person's
// createCompany made a company of their own. The completeSetup of every
// person gets install-not-empty, since the install has identities. A
// personnummer of the fixture list serves one identity at a time, so an
// identity that an argument makes with one, for a BankID sign-in, is deleted
// after its call. The people and the companies are made up.

import { REGISTRY, SCOPES, type Operation } from "@nortfox/contract";
import type { Client as McpClient } from "@modelcontextprotocol/client";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, postToolCall, type AppPool } from "../../../test/api.ts";
import { BANKID_PACE_MS, BANKID_NUMBERS, bankIdSignIn, collectLogin, freeNumber, someFreeNumber, startedLogin, turnOnBankId, verifiedOrder } from "../../../test/bankid.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity, someEmail } from "../../../test/identities.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { addCompanyWithOwner } from "../../../test/ledger.ts";
import { addMembership, asMember } from "../../../test/memberships.ts";
import { makeClient } from "../../../test/clients.ts";
import { approveThroughStep, authorizeOverHttp, expectNoTokensButIssuedFromSignInApps, logInThroughStep, registerOverHttp, someVerifier } from "../../../test/oauth.ts";
import { linkAccount, oidcLinkOf, oidcLinkedOf, oidcLoginOf, oidcSignIn } from "../../../test/oidc.ts";
import { OPERATION_ARGUMENTS, restRequestOf, type ArgumentsFixture } from "../../../test/operation-arguments.ts";
import { codeAt, enrolNewTotp, makeRecoveryCode, openEmailChange, profile, resetTokenFor } from "../../../test/profile.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  cookieHeader,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  totpStep,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, invite, newMember, type ApiCompany } from "../../../test/users.ts";
import { createSetupLink } from "../../setup.ts";

/** The people of the test: the six roles of Alfa, the owner of Beta, and a person in no company. */
const PEOPLE = [
  "the owner",
  "the admin",
  "the bookkeeper",
  "the approver",
  "the viewer",
  "the auditor",
  "the owner of another company",
  "a person in no company",
] as const;
type Who = (typeof PEOPLE)[number];

/** The ways a person's requests come, each from an address of its own: the calls and the sign-in with the e-mail address, and each other sign-in. */
const WAYS = { requests: 0, personnummer: 1, bankid: 2, oidc: 3, failed: 4, mcp: 5 } as const;
type Way = keyof typeof WAYS;

/** The address of a person's way, from the block of the documentation's addresses (RFC 5737): each has three digits at its end, so none is the start of another. */
function addressOf(index: number, way: Way): string {
  return `198.51.100.${String(100 + 10 * index + WAYS[way])}`;
}

/** Every address of a person. */
function addressesOf(index: number): string[] {
  return (Object.keys(WAYS) as Way[]).map((way) => addressOf(index, way));
}

/** A personnummer in each form an answer could hold it: twelve digits with and without the hyphen, and ten. */
function numberForms(number: string): string[] {
  const twelve = number.replace("-", "");
  return [number, twelve, number.slice(2), twelve.slice(2)];
}

/** The personnummer of the bookkeeper and of Beta's owner. */
const NUMBERS: Partial<Record<Who, string>> = { "the bookkeeper": "19900101-2385", "the owner of another company": "20000101-2384" };

/** The address that each member an argument names signs in and chooses the company from: no caller's, so the scan finds it in any answer. */
const MEMBER_ADDRESS = "198.51.100.250";

/** An identity that an argument made with a personnummer, and its membership, if any: freed after the call, so the number serves the next one. */
interface Numbered {
  readonly identity: string;
  readonly membership?: { readonly company: ApiCompany; readonly id: string };
}

/** An id that names nothing: a token or a consent of a person in no company, who can make neither. */
const NOWHERE = "0b1c2d3e-4f50-4617-8899-aabbccddeeff";

/** A client id that names no client, for a person in no company. */
const NOWHERE_CLIENT = "nfg_Nowhere1";

/** A BankID order id that names no order: a verification of a person whose BankID is not on. */
const NO_ORDER = `nfb_${"A".repeat(43)}`;

/** A person of the test, as the calls change them. */
interface Person {
  readonly who: Who;
  readonly index: number;
  /** The person's credentials as they are now: the person's own change of the password, the e-mail address or the TOTP secret moves them. */
  identity: TestIdentity;
  /** The company the person's session works in, and where the MCP client logs in; none for the person in no company. */
  readonly home: ApiCompany | undefined;
  /** A live session that works in the home company, and when it was last used, by the server's clock. */
  session: { readonly cookie: string; usedAt: number } | undefined;
  /** The person's MCP client, and when its token was given, by the server's clock. */
  mcp: { readonly client: McpClient; readonly at: number } | undefined;
  /** A new e-mail address and a new TOTP secret that wait for their code: the arguments of confirmPersonalEmail and confirmTotp make them. */
  pendingEmail?: string;
  pendingTotp?: Buffer;
}

/** The operations in the order of the calls: deleteMe last. */
const IN_ORDER: readonly Operation[] = [
  ...REGISTRY.filter((operation) => operation.operationId !== "deleteMe"),
  ...REGISTRY.filter((operation) => operation.operationId === "deleteMe"),
];

/** Each person with each operation, every person's deleteMe last. */
const CASES: readonly (readonly [Who, string])[] = [
  ...PEOPLE.flatMap((who) => IN_ORDER.filter((operation) => operation.operationId !== "deleteMe").map((operation) => [who, operation.operationId] as const)),
  ...PEOPLE.map((who) => [who, "deleteMe"] as const),
];

/** Whether a token may call the operation: then its tool runs, with arguments of its own. Any other tool refuses every call before it reads them. */
function runsByMcp(id: string): boolean {
  return REGISTRY.some((operation) => operation.operationId === id && operation["x-nortfox"].scope !== null);
}

/** The ways in that a test calls its operation by. */
type By = "by MCP" | "by REST" | "by MCP or by REST";

/**
 * A test for each call that has arguments of its own: each case by MCP and
 * then by REST, or both in one test where they share the arguments. A test
 * whose arguments name a member takes 103 to 159 statements of the database,
 * and one of moveProgram, which names two, 223 to 245. On a loaded machine a
 * statement takes 5 to 200 ms. The two calls in one test took up to 788
 * statements, and ran past their 60 seconds (#223).
 */
const TESTS: readonly (readonly [Who, string, By])[] = CASES.flatMap(([who, id]) =>
  (runsByMcp(id) ? (["by MCP", "by REST"] as const) : (["by MCP or by REST"] as const)).map((by) => [who, id, by] as const),
);

describe("no operation answers another person's personnummer or sign-in address", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let idp: TestIdentityProvider;
  let alfa: ApiCompany;
  let beta: ApiCompany;
  /** The token of a setup link made on the empty install, which completeSetup's arguments take: the install has identities by the calls. */
  let setupToken: string;
  /** The identity of each person, before any sign-in: the owners of the two companies, the five members of Alfa, and the person in no company. */
  const members: Partial<Record<Who, TestIdentity>> = {};
  const people = new Map<Who, Person>();
  /** The login cookie of each authorization request, BankID login order and OIDC sign-in that an argument opened, by the request's or the order's id, or the OIDC request's state. */
  const logins = new Map<string, string>();

  /** The person of `who`. */
  function personOf(who: Who): Person {
    const person = people.get(who);
    if (person === undefined) {
      throw new Error(`The test made no ${who}.`);
    }
    return person;
  }

  // The people are made and signed in by hooks of their own, one after the
  // other, so each has its own 120 seconds. In one hook they took 2,425
  // statements of the database: 45 to 71 seconds on a loaded machine, and
  // once more than the 120 (#223).
  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
    setupToken = new URL((await createSetupLink(pool.database, TEST_ORIGIN, server.clock.now())).url).pathname.split("/").at(-1) ?? "";
    const clients = { app, owner };
    alfa = await apiCompany(server, clients, "Testbolaget Alfa AB");
    beta = await apiCompany(server, clients, "Testbolaget Beta AB");
    members["the owner"] = alfa.creator;
    members["the owner of another company"] = beta.creator;
    members["a person in no company"] = await addSignInIdentity(owner);
  });

  // The other five roles of Alfa, made through the operations.
  beforeAll(async () => {
    const clients = { app, owner };
    const admin = await newMember(server, clients, alfa);
    expect((await calls.updateUser(server, alfa.session, admin.id, { adminLevel: "admin" })).status).toBe(200);
    members["the admin"] = admin.person;
    for (const [who, program] of [
      ["the bookkeeper", "bookkeeping"],
      ["the approver", "approval-read"],
      ["the viewer", "read"],
      ["the auditor", "auditor"],
    ] as const) {
      const member = await newMember(server, clients, alfa);
      expect((await calls.assignProgram(server, alfa.session, member.id, program, { full: true })).status).toBe(200);
      members[who] = member.person;
    }
  });

  // Each person's sign-ins, in the order of PEOPLE.
  for (const [index, who] of PEOPLE.entries()) {
    beforeAll(async () => {
      const identity = members[who];
      if (identity === undefined) {
        throw new Error(`The test made no ${who}.`);
      }
      const home = who === "a person in no company" ? undefined : who === "the owner of another company" ? beta : alfa;
      const person: Person = { who, index, identity, home, session: undefined, mcp: undefined };
      people.set(who, person);
      await signInByEveryMethod(person);
      // A failed sign-in's entries come after its answer.
      await server.app.afterAnswer.idle();
    });
  }

  afterAll(async () => {
    for (const person of people.values()) {
      await person.mcp?.client.close();
    }
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** Chooses the person's home company in `session`, from `address`, which writes the sign-in's entry there. */
  async function chooseHome(person: Person, session: string, address: string): Promise<void> {
    if (person.home !== undefined) {
      const chosen = await chooseCompany(server, session, person.home.id, { ipAddress: address });
      expect(chosen.status, await chosen.clone().text()).toBe(200);
    }
  }

  /** A sign-in with the password and a TOTP code from `address`, by the e-mail address or by `identifier`; gives the session. */
  async function passwordSignIn(person: Person, address: string, identifier = person.identity.email): Promise<string> {
    server.clock.advance(MINUTE);
    const browser = { ipAddress: address };
    const challenge = await challengeOf(await passwordStep(server, identifier, person.identity.password, browser));
    const answer = await totpStep(server, challenge, codeOf(person.identity, server.clock.now()), browser);
    const session = setCookiesOf(answer)["__Host-nortfox-session"]?.value;
    if (answer.status !== 204 || session === undefined) {
      throw new Error(`The TOTP step answered ${String(answer.status)}: ${await answer.text()}`);
    }
    return session;
  }

  /**
   * Signs the person in by every method they have, each from its own
   * address, and chooses the home company after each, which writes its
   * entry there: the password with the e-mail address, which gives the
   * session of the calls; with a personnummer, the password with it, and
   * BankID, whose first login turns BankID on with the password; an OIDC
   * account linked first; a wrong password; and the MCP login, which gives
   * the person's MCP client.
   */
  async function signInByEveryMethod(person: Person): Promise<void> {
    const session = await passwordSignIn(person, addressOf(person.index, "requests"));
    await chooseHome(person, session, addressOf(person.index, "requests"));
    person.session = { cookie: session, usedAt: server.clock.now().getTime() };
    const number = NUMBERS[person.who];
    if (number !== undefined) {
      const added = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: number, password: person.identity.password });
      expect(added.status, await added.clone().text()).toBe(200);
      person.identity = { ...person.identity, personalIdentityNumber: number };
      const byNumber = await passwordSignIn(person, addressOf(person.index, "personnummer"), number);
      await chooseHome(person, byNumber, addressOf(person.index, "personnummer"));
      const byBankId = await bankIdSignIn(server, server.bankId, person.identity, { ipAddress: addressOf(person.index, "bankid") });
      await chooseHome(person, byBankId, addressOf(person.index, "bankid"));
    }
    const account = idp.addAccount("plain-idp", { id: `account-${String(person.index)}`, email: `konto.${String(person.index)}@example.org` }).id;
    await linkAccount(server, idp, session, "plain-idp", account, person.identity.password);
    const { answer } = await oidcSignIn(server, idp, "plain-idp", account, { ipAddress: addressOf(person.index, "oidc") });
    const byOidc = setCookiesOf(answer)["__Host-nortfox-session"]?.value;
    if (answer.status !== 303 || byOidc === undefined) {
      throw new Error(`The OIDC sign-in answered ${String(answer.status)}: ${await answer.text()}`);
    }
    await chooseHome(person, byOidc, addressOf(person.index, "oidc"));
    expect((await passwordStep(server, person.identity.email, "ett-fel-lösenord-här", { ipAddress: addressOf(person.index, "failed") })).status).toBe(422);
    await mcpOf(person);
  }

  /** A live session of the person's that works in the home company: a new one when the last was ended or has not been used for 30 minutes. */
  async function liveSession(person: Person): Promise<string> {
    const now = server.clock.now().getTime();
    if (person.session === undefined || now - person.session.usedAt > 30 * MINUTE) {
      const session = await passwordSignIn(person, addressOf(person.index, "requests"));
      await chooseHome(person, session, addressOf(person.index, "requests"));
      person.session = { cookie: session, usedAt: now };
    }
    person.session.usedAt = server.clock.now().getTime();
    return person.session.cookie;
  }

  /** The person's MCP client, in the home company with every scope: a new login when its token is 30 minutes old. None for the person in no company. */
  async function mcpOf(person: Person): Promise<McpClient | undefined> {
    if (person.home === undefined) {
      return undefined;
    }
    if (person.mcp === undefined || server.clock.now().getTime() - person.mcp.at > 30 * MINUTE) {
      await person.mcp?.client.close();
      const { tokens } = await logInThroughStep(server, await liveSession(person), person.home.id, {
        scopes: SCOPES,
        extra: { scope: SCOPES.join(" ") },
        ipAddress: addressOf(person.index, "mcp"),
      });
      person.mcp = { client: await mcpClient(server.app, { token: tokens.access_token }), at: server.clock.now().getTime() };
    }
    return person.mcp.client;
  }

  /** The person's personnummer as the database holds it now, or none. */
  async function numberOf(person: Person): Promise<string | undefined> {
    const found = await superuser.query<{ number: string | null }>("SELECT personal_identity_number AS number FROM access.identities WHERE id = $1", [person.identity.id]);
    return found.rows[0]?.number ?? undefined;
  }

  /** Whether the person has turned BankID on. */
  async function bankIdOn(person: Person): Promise<boolean> {
    const found = await superuser.query<{ on: boolean }>("SELECT bankid_enabled_at IS NOT NULL AS on FROM access.identities WHERE id = $1", [person.identity.id]);
    return found.rows[0]?.on === true;
  }

  /** Fails when `text` holds a personnummer of the fixture guard's list that is not the person's own, or an address of another person's, a member's that an argument named among them. */
  async function expectNothingOfOthers(person: Person, text: string, where: string): Promise<void> {
    const own = await numberOf(person);
    const facts = [
      ...BANKID_NUMBERS.filter((number) => number !== own).flatMap(numberForms),
      ...[...people.values()].filter((other) => other !== person).flatMap((other) => addressesOf(other.index)),
      MEMBER_ADDRESS,
    ];
    expect(
      facts.filter((fact) => text.includes(fact)),
      where,
    ).toEqual([]);
  }

  /** The company an argument of the person's works in: the home company, or Alfa, where the person in no company is no member. */
  function companyFor(person: Person): ApiCompany {
    return person.home ?? alfa;
  }

  /** The live session of the owner of `company`, which works in it, for an argument that only a system administrator makes. */
  function administratorSession(company: ApiCompany): Promise<string> {
    return liveSession(personOf(company === beta ? "the owner of another company" : "the owner"));
  }

  /** Frees the personnummer of each identity of `numbered`: ends its membership, as the company's owner, while it is active or inactive still, and deletes the identity. */
  async function freeNumbers(numbered: Numbered[]): Promise<void> {
    for (const { identity, membership } of numbered.splice(0)) {
      if (membership !== undefined) {
        await asMember(
          app,
          membership.company.id,
          membership.company.asOwner,
          "UPDATE access.memberships SET status = 'removed' WHERE id = $1 AND user_id = $2 AND status IN ('active', 'inactive')",
          [membership.id, identity],
        );
      }
      await deleteIdentity(app, identity);
    }
  }

  /** The arguments' fixture of the person's calls. An identity that it makes with a personnummer goes in `numbered`, to be freed after the call. */
  function fixtureOf(person: Person, numbered: Numbered[]): ArgumentsFixture {
    const fixture: ArgumentsFixture = {
      setupToken: () => Promise.resolve(setupToken),
      person: () => addSignInIdentity(owner, { twoStep: "every_login" }),
      challenge: async () => {
        const other = await fixture.person();
        return { challenge: await challengeOf(await passwordStep(server, other.email, other.password)), code: codeOf(other, server.clock.now()) };
      },
      companyOf: () => Promise.resolve(companyFor(person).id),
      memberOf: async (_person, program) => {
        // A new person, invited by the company's owner, with the work e-mail that a disconnect mails. The person holds a free personnummer,
        // signs in with BankID from an address of its own, accepts, as the app makes a member, and chooses the company from that address, so
        // the member's entry there holds both; with no number free, the person signs in with the password from that address.
        const company = companyFor(person);
        const session = await administratorSession(company);
        const number = await someFreeNumber(owner);
        const other = await addSignInIdentity(owner, number === undefined ? {} : { personalIdentityNumber: number });
        const { id, token } = await invite(server, session, other.email, "Gunnar Holm");
        if (number !== undefined) {
          numbered.push({ identity: other.id, membership: { company, id } });
        }
        const browser = { ipAddress: MEMBER_ADDRESS };
        // The address may send 20 requests before a sign-in at once, and one more a second.
        server.clock.advance(MINUTE);
        let signedIn: string;
        if (number === undefined) {
          signedIn = (await signIn(server, other, browser)).session;
        } else {
          await turnOnBankId(owner, other.id);
          signedIn = await bankIdSignIn(server, server.bankId, other, browser);
        }
        expect((await calls.acceptInvitation(server, token, {}, signedIn)).status).toBe(200);
        if (program !== undefined) {
          expect((await calls.assignProgram(server, session, id, program, { full: true })).status).toBe(200);
        }
        const chosen = await chooseCompany(server, signedIn, company.id, browser);
        expect(chosen.status, await chosen.clone().text()).toBe(200);
        return id;
      },
      invitedOf: async () => (await invite(server, await administratorSession(companyFor(person)), someEmail(), "Tove Ny")).id,
      invitationToken: async () => {
        const inviter = await apiCompany(server, { app, owner }, "Testbolaget Inbjudan AB");
        return (await invite(server, inviter.session, someEmail(), "Sixten Ny")).token;
      },
      joinedCompanyOf: async () => {
        const other = await addSignInIdentity(owner);
        const made = await addCompanyWithOwner(app, { actor: other.id, kind: "user" }, { name: "Testbolaget Ny AB" });
        await addMembership(app, owner, { ...made, id: made.row.company_id, asOwner: { actor: other.id, kind: "user" } }, { user: person.identity.id });
        return made.row.company_id;
      },
      tokenOf: async () => (person.home === undefined ? NOWHERE : (await makeApiToken(server, await liveSession(person), { name: "Att återkalla" })).id),
      authorizationRequest: async () => {
        const opened = await authorizeOverHttp(server, await registerOverHttp(server), someVerifier());
        logins.set(opened.request, opened.binding);
        return opened.request;
      },
      // A client of the person's company, which a system administrator there registers; none for the person in no company.
      clientOf: async () => (person.home === undefined ? NOWHERE_CLIENT : (await makeClient(server, await administratorSession(person.home), { name: "Att ändra" })).clientId),
      consentOf: async () => {
        if (person.home === undefined) {
          return NOWHERE;
        }
        const session = await liveSession(person);
        const { clientId } = await approveThroughStep(server, session, person.home.id);
        const listed = await jsonOf<{ items: { id: string; client: { clientId: string } }[] }>(await getAs(server, session, "/v1/consents"));
        return listed.items.find((consent) => consent.client.clientId === clientId)?.id ?? NOWHERE;
      },
      emailCodeOf: async () => {
        const address = someEmail();
        person.pendingEmail = address;
        return openEmailChange(server, await liveSession(person), person.identity.password, address);
      },
      totpCodeOf: async () => {
        const secret = await enrolNewTotp(server, await liveSession(person), person.identity.password);
        person.pendingTotp = secret;
        return codeAt(server, secret);
      },
      resetToken: async () => resetTokenFor(server, (await fixture.person()).email),
      recoveryCode: async () => {
        const other = await fixture.person();
        const { session } = await signIn(server, other);
        return { identifier: other.email, recoveryCode: await makeRecoveryCode(server, session, other.password) };
      },
      bankIdLogin: async () => {
        const number = await freeNumber(owner);
        const other = await addSignInIdentity(owner, { personalIdentityNumber: number });
        numbered.push({ identity: other.id });
        await turnOnBankId(owner, other.id);
        const order = await startedLogin(server);
        server.bankId.complete(order, number);
        logins.set(order.orderId, order.login);
        return order.orderId;
      },
      bankIdFirstLogin: async () => {
        const number = await freeNumber(owner);
        const other = await addSignInIdentity(owner, { personalIdentityNumber: number });
        numbered.push({ identity: other.id });
        const order = await startedLogin(server);
        server.bankId.complete(order, number);
        server.clock.advance(BANKID_PACE_MS);
        expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "password-step" });
        logins.set(order.orderId, order.login);
        return { orderId: order.orderId, password: other.password };
      },
      bankIdSessionOf: () => Promise.reject(new Error("No operation's arguments take a session from a BankID login.")),
      bankIdVerificationOf: async (_person, operation, change) => {
        const number = await numberOf(person);
        if (number === undefined || !(await bankIdOn(person))) {
          return NO_ORDER;
        }
        const session = await bankIdSignIn(server, server.bankId, { ...person.identity, personalIdentityNumber: number }, { ipAddress: addressOf(person.index, "bankid") });
        return (await verifiedOrder(server, server.bankId, session, number, operation, change)).orderId;
      },
      oidcLogin: async () => {
        const { login, ...back } = await oidcLoginOf(server, idp, await fixture.person());
        logins.set(back.state, login);
        return back;
      },
      oidcLinkOf: async () => oidcLinkOf(server, idp, person.identity, await liveSession(person)),
      oidcLinkedOf: async () => {
        // One account of a provider per person: the person's earlier one goes first.
        await superuser.query("DELETE FROM access.oidc_links WHERE identity_id = $1 AND provider = 'test-idp'", [person.identity.id]);
        return oidcLinkedOf(server, idp, person.identity);
      },
    };
    return fixture;
  }

  /** The arguments with an idempotency key of their own, for the person and the way in, so no call replays or refuses another's key. */
  function keyed(args: Readonly<Record<string, unknown>>, person: Person, surface: "rest" | "mcp"): Readonly<Record<string, unknown>> {
    const key = args["idempotencyKey"];
    return typeof key === "string" ? { ...args, idempotencyKey: `${key}-${String(person.index)}-${surface}` } : args;
  }

  /** What a call of the person's own changes: the next sign-in takes the new password, e-mail address or TOTP secret, and a logout ends the session. */
  function follow(person: Person, id: string, args: Readonly<Record<string, unknown>>, status: number): void {
    if (id === "logout" && status === 204) {
      person.session = undefined;
    } else if (id === "changePassword" && status === 204) {
      person.identity = { ...person.identity, password: String(args["newPassword"]) };
    } else if (id === "confirmPersonalEmail" && status === 200 && person.pendingEmail !== undefined) {
      person.identity = { ...person.identity, email: person.pendingEmail };
    } else if (id === "confirmTotp" && status === 204 && person.pendingTotp !== undefined) {
      person.identity = { ...person.identity, totpSecret: person.pendingTotp };
    }
  }

  it("covers every operation of the registry, each with its arguments, and every person, each with each operation", () => {
    expect(Object.keys(OPERATION_ARGUMENTS).sort()).toEqual(REGISTRY.map((operation) => operation.operationId).sort());
    expect(CASES).toHaveLength(PEOPLE.length * REGISTRY.length);
    expect(CASES.slice(-PEOPLE.length).map(([, id]) => id)).toEqual(PEOPLE.map(() => "deleteMe"));
    // Each case is called by MCP and by REST, once each and in that order.
    const called = (way: "MCP" | "REST"): (readonly [Who, string])[] => TESTS.filter(([, , by]) => by.includes(way)).map(([who, id]) => [who, id] as const);
    expect(called("MCP")).toEqual(CASES);
    expect(called("REST")).toEqual(CASES);
  });

  it("holds each person's sign-ins by every method, with their addresses and the personnummer of a BankID sign-in, which each person's own answers give", async () => {
    const bookkeeper = personOf("the bookkeeper");
    const entries = await superuser.query<{ details: Record<string, unknown> }>(
      "SELECT details FROM access.events WHERE company_id = $1 AND heading = 'sign-in' AND subject_id = $2 ORDER BY id",
      [alfa.id, bookkeeper.identity.id],
    );
    const facts = entries.rows.map((row) => [row.details["method"], row.details["application"], row.details["outcome"], row.details["personalIdentityNumber"], row.details["ipAddress"]]);
    expect(facts).toEqual(
      expect.arrayContaining([
        ["password-email", "web", "succeeded", undefined, addressOf(bookkeeper.index, "requests")],
        ["password-personnummer", "web", "succeeded", NUMBERS["the bookkeeper"], addressOf(bookkeeper.index, "personnummer")],
        ["bankid", "web", "succeeded", NUMBERS["the bookkeeper"], addressOf(bookkeeper.index, "bankid")],
        ["oidc", "web", "succeeded", undefined, addressOf(bookkeeper.index, "oidc")],
        ["password-email", "web", "failed", undefined, addressOf(bookkeeper.index, "failed")],
        ["password-email", "mcp-client", "succeeded", undefined, addressOf(bookkeeper.index, "mcp")],
      ]),
    );
    // The person's own answers hold the person's own facts, so the scan of the calls would find them in another person's answer.
    const session = await liveSession(bookkeeper);
    expect(await (await getAs(server, session, "/v1/me")).text()).toContain(NUMBERS["the bookkeeper"]);
    const activity = await (await getAs(server, session, "/v1/me/activity")).text();
    for (const way of ["requests", "personnummer", "bankid", "oidc", "failed"] as const) {
      expect(activity).toContain(addressOf(bookkeeper.index, way));
    }
  });

  it("names, in an operation on a member, a member whose entry in the company holds their personnummer and the address of their BankID sign-in", async () => {
    const caller = personOf("the admin");
    const numbered: Numbered[] = [];
    try {
      const member = await fixtureOf(caller, numbered).memberOf(caller.identity);
      const [held] = numbered;
      expect(held?.membership?.id).toBe(member);
      const number = (await superuser.query<{ number: string | null }>("SELECT personal_identity_number AS number FROM access.identities WHERE id = $1", [held?.identity])).rows[0]?.number;
      expect(BANKID_NUMBERS).toContain(number);
      const entries = await superuser.query<{ details: Record<string, unknown> }>(
        "SELECT details FROM access.events WHERE company_id = $1 AND heading = 'sign-in' AND subject_id = $2 ORDER BY id",
        [alfa.id, held?.identity],
      );
      expect(entries.rows.map((row) => [row.details["method"], row.details["personalIdentityNumber"], row.details["ipAddress"]])).toContainEqual(["bankid", number, MEMBER_ADDRESS]);
    } finally {
      await freeNumbers(numbered);
    }
  });

  /** Calls the operation by MCP, as the person's MCP client does: the answer holds nothing of another person's. */
  async function callByMcp(person: Person, id: string, args: Readonly<Record<string, unknown>>): Promise<void> {
    const client = await mcpOf(person);
    if (client === undefined) {
      const answer = await postToolCall(server.app, "2026-07-28", id, args);
      expect(answer.status).toBe(401);
      await expectNothingOfOthers(person, await answer.text(), `${id} by MCP for ${person.who}`);
    } else {
      await expectNothingOfOthers(person, JSON.stringify(await callTool(client, id, args)), `${id} by MCP for ${person.who}`);
    }
  }

  /** Calls the operation by REST, as the person's browser does: the answer holds nothing of another person's. */
  async function callByRest(person: Person, operation: Operation, args: Readonly<Record<string, unknown>>): Promise<void> {
    const id = operation.operationId;
    const session = await liveSession(person);
    // An authorization request's operations, a BankID login order's and an OIDC sign-in's callback work only with the login cookie of the browser that started it.
    const bound = args["requestId"] ?? args["orderId"] ?? args["state"];
    const login = typeof bound === "string" ? logins.get(bound) : undefined;
    const { path, init } = restRequestOf(operation, args);
    const request = {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...cookieHeader({ session, ...(login === undefined ? {} : { login }) }), origin: TEST_ORIGIN },
    };
    const from = { incoming: { socket: { remoteAddress: addressOf(person.index, "requests") } } };
    // The answers of createApiToken, createClient and rotateClientSecret hold a token or a secret, as they must: as makeApiToken and makeClient, they go past the sign-in app's record, so the closing scan of the other answers stays strict.
    const showsSecret = id === "createApiToken" || id === "createClient" || id === "rotateClientSecret";
    const response = showsSecret ? await server.app.hono.request(path, request, from) : await server.send(path, request, from);
    const text = await response.text();
    expect(response.status, `${id} by REST for ${person.who}: ${text}`).not.toBe(401);
    await expectNothingOfOthers(person, text, `${id} by REST for ${person.who}`);
    follow(person, id, args, response.status);
  }

  it.each(TESTS)("as %s, %s never answers another person's personnummer or sign-in address, %s", async (who, id, by) => {
    const person = personOf(who);
    const operation = REGISTRY.find((each) => each.operationId === id);
    const argumentsOf = OPERATION_ARGUMENTS[id];
    if (operation === undefined || argumentsOf === undefined) {
      throw new Error(`${id} is not in the registry, or has no arguments in test/operation-arguments.ts.`);
    }
    const numbered: Numbered[] = [];
    try {
      const args = keyed(await argumentsOf(fixtureOf(person, numbered), person.identity), person, by === "by MCP" ? "mcp" : "rest");
      if (by !== "by REST") {
        await callByMcp(person, id, args);
      }
      if (by !== "by MCP") {
        await callByRest(person, operation, args);
      }
    } finally {
      await freeNumbers(numbered);
    }
  });

  it("leaves no call failed on the server's side, no token in an answer or a report but those the sign-ins and the MCP login give, and no secret in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
