// SPDX-License-Identifier: AGPL-3.0-only

// For every operation of the registry, arguments that succeed: the flat
// input of its MCP tool, as REST takes it too. The generated tests read
// them: api/mcp-session-tools.db.test.ts calls every operation that serves
// the browser's session with them, and later parts' generated tests call
// every operation a token can reach. Each part adds its own operations here,
// and the tests fail on an operation without its entry, so none goes
// unchecked.
//
// An entry asks the test's fixture for what must be live when it is used,
// such as a setup link or a login challenge, and the fixture makes it then.

import { bodySchema, paramsSchema, querySchema, takesIdempotencyKey, type Operation } from "@nortfox/contract";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import type { TestIdentity } from "./sign-in.ts";

/** What the arguments of an operation need from the test's install, made when they are asked for. */
export interface ArgumentsFixture {
  /** The token of a live setup link, on an install that has no identity yet. */
  readonly setupToken: () => Promise<string>;
  /** A person who can sign in. */
  readonly person: () => Promise<TestIdentity>;
  /** A live login challenge of a person, and that person's code at the server's time. */
  readonly challenge: () => Promise<{ readonly challenge: string; readonly code: string }>;
  /** A company that `person` owns, made as the app does. */
  readonly companyOf: (person: TestIdentity) => Promise<string>;
  /**
   * A member of the company that companyOf made last for `person`, another
   * person, made as the app does, holding `program` when one is given: the
   * member's id.
   */
  readonly memberOf: (person: TestIdentity, program?: string) => Promise<string>;
  /** An invited member of the company that companyOf made last for `person`, whom `person` invited: the member's id. */
  readonly invitedOf: (person: TestIdentity) => Promise<string>;
  /** The token of a live invitation link, of a new invitation to a company of another person. */
  readonly invitationToken: () => Promise<string>;
  /** A company where `person` is an active member beside its owner, made as the app does. */
  readonly joinedCompanyOf: (person: TestIdentity) => Promise<string>;
  /** A live API token of `person` in the company that companyOf made last for them, made as the app does: the token's id. */
  readonly tokenOf: (person: TestIdentity) => Promise<string>;
  /**
   * A live authorization request of a new MCP client, opened through the
   * authorization endpoint: the request's id. The fixture keeps the login
   * cookie of the browser that started it, which the test sends with the
   * request's operations.
   */
  readonly authorizationRequest: () => Promise<string>;
  /** A live client of the compatible API of the company that companyOf made last for `person`, registered with createClient as the app does: its client id. */
  readonly clientOf: (person: TestIdentity) => Promise<string>;
  /** A live consent of `person` in the company that companyOf made last for them, given through the person's step of the MCP login: the consent's id. */
  readonly consentOf: (person: TestIdentity) => Promise<string>;
  /** The code of a live change of `person`'s personal e-mail address, opened with updateMe as the app does: the code that the mail to the new address holds. */
  readonly emailCodeOf: (person: TestIdentity) => Promise<string>;
  /** A code of a new TOTP secret of `person`, enrolled with enrolTotp as the app does, at the server's time. */
  readonly totpCodeOf: (person: TestIdentity) => Promise<string>;
  /** The token of a live password reset link of a new person, from the mail that requestPasswordReset sent, as the app does. */
  readonly resetToken: () => Promise<string>;
  /** A new person without a personnummer who made a recovery code with createRecoveryCode, as the app does: the person's e-mail address as the identifier, and the code. */
  readonly recoveryCode: () => Promise<{ readonly identifier: string; readonly recoveryCode: string }>;
  /**
   * A BankID login order of a new person with a personnummer and BankID on,
   * started as the app does and completed through the fake provider: the
   * order's id. The fixture keeps the login cookie of the browser that
   * started it, which the test sends with the order's operations.
   */
  readonly bankIdLogin: () => Promise<string>;
  /**
   * A BankID login order of a new person with a personnummer whose BankID is
   * not on yet, completed through the fake provider and collected, so it
   * waits at the first BankID login's password step: the order's id and the
   * person's password. The fixture keeps the login cookie, as for bankIdLogin.
   */
  readonly bankIdFirstLogin: () => Promise<{ readonly orderId: string; readonly password: string }>;
  /** A session of `person` from a BankID login through the fake provider: the person gets a personnummer of the fixture list and BankID on first, when they have none. */
  readonly bankIdSessionOf: (person: TestIdentity) => Promise<string>;
  /** A BankID verification order of `person` for `operation` and `change`, started in a session of theirs from a BankID login and completed through the fake provider: the order's id. */
  readonly bankIdVerificationOf: (person: TestIdentity, operation: string, change: Readonly<Record<string, unknown>>) => Promise<string>;
  /**
   * An OIDC sign-in at test-idp, the test identity provider, of a new person
   * who linked an account there first, started with startOidcLogin as the
   * app does: the provider's code, state and issuer, which the provider sent
   * the browser back with. The fixture keeps the login cookie of the browser
   * that started it, by the state, which the test sends with the callback.
   */
  readonly oidcLogin: () => Promise<{ readonly code: string; readonly state: string; readonly iss?: string }>;
  /** A link of a new account of `person` at test-idp, started with startOidcLink in a session of theirs as the app does: the provider's code, state and issuer. */
  readonly oidcLinkOf: (person: TestIdentity) => Promise<{ readonly code: string; readonly state: string; readonly iss?: string }>;
  /** A new account of test-idp linked to `person`, as the app links one: the provider's id. */
  readonly oidcLinkedOf: (person: TestIdentity) => Promise<string>;
}

/** The arguments of an operation, from the fixture and, for a signed-in operation, the person whose session calls it. */
export type ArgumentsOf = (fixture: ArgumentsFixture, actor?: TestIdentity) => Promise<Readonly<Record<string, unknown>>>;

/** The person whose session calls a signed-in operation. */
function actorOf(actor: TestIdentity | undefined): TestIdentity {
  if (actor === undefined) {
    throw new Error("A signed-in operation's arguments need the person whose session calls it.");
  }
  return actor;
}

const none: ArgumentsOf = () => Promise.resolve({});

/** Arguments that succeed, by operation id. A signed-in operation runs with a session that the test makes. */
export const OPERATION_ARGUMENTS: Readonly<Record<string, ArgumentsOf>> = {
  getHealth: none,
  getCompany: none,
  completeSetup: async (fixture) => ({ token: await fixture.setupToken(), firstName: "Signe", lastName: "Ek", email: "signe.ek@example.com", password: "signes-första-lösenord" }),
  loginWithPassword: async (fixture) => {
    const person = await fixture.person();
    return { identifier: person.email, password: person.password };
  },
  verifyTotp: async (fixture) => ({ ...(await fixture.challenge()) }),
  logout: () => Promise.resolve({ idempotencyKey: "logout-of-the-test" }),
  getSession: none,
  getMe: none,
  createCompany: () => Promise.resolve({ name: "Testbolaget Lambda AB", organizationNumber: "556000-0167", idempotencyKey: "make-lambda" }),
  listCompanies: none,
  listRecentCompanies: none,
  selectCompany: async (fixture, actor) => ({ companyId: await fixture.companyOf(actorOf(actor)), idempotencyKey: "choose-the-company" }),
  updateMyMembership: async (fixture, actor) => ({ companyId: await fixture.companyOf(actorOf(actor)), idleTimeout: 60, idempotencyKey: "change-my-membership" }),
  updateCompany: () => Promise.resolve({ name: "Testbolaget Lambda AB", city: "Lund", idempotencyKey: "change-the-company" }),
  listPermissions: none,
  listUsers: none,
  getUser: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor)) }),
  updateUser: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor)), idleTimeout: 60, idempotencyKey: "change-the-user" }),
  removeUser: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor)), idempotencyKey: "remove-the-user" }),
  assignProgram: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor)), program: "read", full: true, idempotencyKey: "grant-the-program" }),
  removeProgram: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor), "read"), program: "read", idempotencyKey: "remove-the-program" }),
  moveProgram: async (fixture, actor) => ({
    memberId: await fixture.memberOf(actorOf(actor), "read"),
    program: "read",
    targetMemberId: await fixture.memberOf(actorOf(actor)),
    idempotencyKey: "move-the-program",
  }),
  updateUserRights: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor), "read"), permissions: ["reports.vat"], idempotencyKey: "set-the-rights" }),
  inviteUser: () => Promise.resolve({ firstName: "Klara", lastName: "Ny", email: "klara.ny@example.com", idempotencyKey: "invite-the-user" }),
  resendInvitation: async (fixture, actor) => ({ memberId: await fixture.invitedOf(actorOf(actor)), idempotencyKey: "invite-again" }),
  disconnectUserIdentity: async (fixture, actor) => ({ memberId: await fixture.memberOf(actorOf(actor)), idempotencyKey: "disconnect-the-user" }),
  getInvitation: async (fixture) => ({ token: await fixture.invitationToken() }),
  acceptInvitation: async (fixture) => ({ token: await fixture.invitationToken(), newIdentity: { firstName: "Sixten", lastName: "Ny", password: "sixtens-lösenord" } }),
  leaveCompany: async (fixture, actor) => ({ companyId: await fixture.joinedCompanyOf(actorOf(actor)), idempotencyKey: "leave-the-company" }),
  createApiToken: () => Promise.resolve({ name: "Bokföringsexport", scopes: ["bookkeeping"], idempotencyKey: "make-the-token" }),
  listApiTokens: none,
  revokeApiToken: async (fixture, actor) => ({ tokenId: await fixture.tokenOf(actorOf(actor)), idempotencyKey: "revoke-the-token" }),
  getAuthorizationRequest: async (fixture) => ({ requestId: await fixture.authorizationRequest() }),
  approveAuthorizationRequest: async (fixture, actor) => ({
    requestId: await fixture.authorizationRequest(),
    companyId: await fixture.companyOf(actorOf(actor)),
    scopes: ["companyinformation"],
    idempotencyKey: "approve-the-request",
  }),
  denyAuthorizationRequest: async (fixture) => ({ requestId: await fixture.authorizationRequest(), idempotencyKey: "deny-the-request" }),
  listConsents: none,
  revokeConsent: async (fixture, actor) => ({ consentId: await fixture.consentOf(actorOf(actor)), idempotencyKey: "revoke-the-consent" }),
  createClient: () =>
    Promise.resolve({
      name: "Testprogrammet",
      redirectUri: "https://program.example.com/callback",
      scopes: ["bookkeeping"],
      pkceRequired: false,
      serviceAccountsAllowed: false,
      idempotencyKey: "register-the-client",
    }),
  listClients: none,
  getClient: async (fixture, actor) => ({ clientId: await fixture.clientOf(actorOf(actor)) }),
  updateClient: async (fixture, actor) => ({ clientId: await fixture.clientOf(actorOf(actor)), name: "Testprogrammet två", idempotencyKey: "change-the-client" }),
  rotateClientSecret: async (fixture, actor) => ({ clientId: await fixture.clientOf(actorOf(actor)), idempotencyKey: "renew-the-secret" }),
  deleteClient: async (fixture, actor) => ({ clientId: await fixture.clientOf(actorOf(actor)), idempotencyKey: "delete-the-client" }),
  updateMe: () => Promise.resolve({ language: "en", idempotencyKey: "change-my-language" }),
  confirmPersonalEmail: async (fixture, actor) => ({ code: await fixture.emailCodeOf(actorOf(actor)), idempotencyKey: "confirm-my-email" }),
  addPersonalIdentityNumber: (_fixture, actor) =>
    Promise.resolve({ personalIdentityNumber: "20100101-2382", password: actorOf(actor).password, idempotencyKey: "add-my-personnummer" }),
  changePassword: (_fixture, actor) => Promise.resolve({ oldPassword: actorOf(actor).password, newPassword: "ett-helt-nytt-lösenord", idempotencyKey: "change-my-password" }),
  enrolTotp: (_fixture, actor) => Promise.resolve({ verification: { password: actorOf(actor).password }, idempotencyKey: "enrol-my-totp" }),
  confirmTotp: async (fixture, actor) => ({ code: await fixture.totpCodeOf(actorOf(actor)), idempotencyKey: "confirm-my-totp" }),
  updateTwoStep: (_fixture, actor) => Promise.resolve({ twoStep: "every_login", verification: { password: actorOf(actor).password }, idempotencyKey: "change-my-two-step" }),
  createRecoveryCode: (_fixture, actor) => Promise.resolve({ verification: { password: actorOf(actor).password }, idempotencyKey: "make-my-recovery-code" }),
  useRecoveryCode: async (fixture) => ({ ...(await fixture.recoveryCode()), mobile: "070-174 06 07" }),
  requestPasswordReset: async (fixture) => ({ email: (await fixture.person()).email }),
  resetPassword: async (fixture) => ({ token: await fixture.resetToken(), newPassword: "ett-nytt-lösenord-från-länken" }),
  listMyActivity: none,
  deleteMe: (_fixture, actor) => Promise.resolve({ confirmation: true, verification: { password: actorOf(actor).password }, idempotencyKey: "delete-my-identity" }),
  startBankIdLogin: () => Promise.resolve({ kind: "other-device" }),
  collectBankIdLogin: async (fixture) => ({ orderId: await fixture.bankIdLogin() }),
  cancelBankIdLogin: async (fixture) => ({ orderId: await fixture.bankIdLogin() }),
  confirmBankIdLogin: async (fixture) => ({ ...(await fixture.bankIdFirstLogin()) }),
  startBankIdVerification: () => Promise.resolve({ operation: "updateMe", change: { firstName: "Alva", lastName: "Bankid" }, kind: "other-device", idempotencyKey: "start-my-verification" }),
  // The verification's collect and cancel take no idempotency key (slice 2f, the keyless mark).
  collectBankIdVerification: async (fixture, actor) => ({ orderId: await fixture.bankIdVerificationOf(actorOf(actor), "updateMe", { firstName: "Alva", lastName: "Bankid" }) }),
  cancelBankIdVerification: async (fixture, actor) => ({ orderId: await fixture.bankIdVerificationOf(actorOf(actor), "updateMe", { firstName: "Alva", lastName: "Bankid" }) }),
  startOidcLogin: () => Promise.resolve({ provider: "test-idp" }),
  completeOidcLogin: async (fixture) => ({ provider: "test-idp", ...(await fixture.oidcLogin()) }),
  startOidcLink: () => Promise.resolve({ provider: "test-idp", idempotencyKey: "start-my-link" }),
  linkOidc: async (fixture, actor) => ({
    provider: "test-idp",
    ...(await fixture.oidcLinkOf(actorOf(actor))),
    verification: { password: actorOf(actor).password },
    idempotencyKey: "link-my-account",
  }),
  unlinkOidc: async (fixture, actor) => ({
    provider: await fixture.oidcLinkedOf(actorOf(actor)),
    verification: { password: actorOf(actor).password },
    idempotencyKey: "unlink-my-account",
  }),
  getMyAppearance: none,
  updateMyAppearance: () => Promise.resolve({ ...DEFAULT_APPEARANCE, base: "olive", accent: "teal", mode: "dark", numberFormat: "comma-point", idempotencyKey: "change-my-appearance" }),
  resetMyAppearance: () => Promise.resolve({ idempotencyKey: "reset-my-appearance" }),
  getAppearanceCatalogue: none,
  getLoginMethods: none,
  getOperatorLinks: none,
};

/** A REST request of `operation` from its flat input: the path parameters in the path, the query, the body and the key. */
export function restRequestOf(operation: Operation, args: Readonly<Record<string, unknown>>): { readonly path: string; readonly init: RequestInit } {
  const params = new Set(Object.keys(paramsSchema(operation)?.shape ?? {}));
  const query = new Set(Object.keys(querySchema(operation)?.shape ?? {}));
  let path = operation.path;
  const search = new URLSearchParams();
  const body: Record<string, unknown> = {};
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(args)) {
    if (params.has(name)) {
      path = path.replace(`{${name}}`, encodeURIComponent(String(value)));
    } else if (query.has(name)) {
      search.set(name, String(value));
    } else if (name === "idempotencyKey" && takesIdempotencyKey(operation)) {
      headers["idempotency-key"] = String(value);
    } else {
      body[name] = value;
    }
  }
  const text = search.toString();
  const takesBody = bodySchema(operation) !== undefined;
  return {
    path: text === "" ? path : `${path}?${text}`,
    init: {
      method: operation.method.toUpperCase(),
      headers: { ...headers, ...(takesBody ? { "content-type": "application/json" } : {}) },
      ...(takesBody ? { body: JSON.stringify(body) } : {}),
    },
  };
}
