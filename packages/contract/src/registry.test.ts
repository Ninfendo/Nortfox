// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { jsonSchemaOf } from "./json-schema.ts";
import * as contract from "./index.ts";
import { secretPointers } from "./fields.ts";
import { PERMISSIONS, bodySchema, outputSchema, type Operation } from "./operation.ts";
import { ChangeVerification, Me, Verification, createRecoveryCode, deleteMe, enrolTotp, linkOidc, unlinkOidc, updateMe, updateTwoStep } from "./operations/me.ts";
import { fieldIssues } from "./problem.ts";
import { REGISTRY } from "./registry.ts";
import { registryProblems } from "./registry-guard.ts";

describe("REGISTRY", () => {
  it("passes the registry guard", () => {
    expect(registryProblems(REGISTRY, Object.keys(PERMISSIONS))).toEqual([]);
  });

  it("holds getHealth and getCompany, the browser's sign-in, the person's own operations, the companies, the catalogue, the users and their programs, the invitations, the API tokens, the MCP login's step, the consents, the clients of the compatible API, the changes of the person's own login data, the recovery code, the password reset, Kontoaktivitet, the deletion of the identity, the appearance, the login methods and the operator's links", () => {
    expect(
      REGISTRY.map((entry) => {
        const { permission, assistant, writes, list, session, company, personalOutput } = entry["x-nortfox"];
        return [entry.operationId, `${entry.method.toUpperCase()} ${entry.path}`, permission, { assistant, writes, list, session, company, personalOutput }];
      }),
    ).toEqual([
      ["getHealth", "GET /v1/health", "public", { assistant: false, writes: false, list: false, session: null, company: "none", personalOutput: [] }],
      ["getCompany", "GET /v1/company", "company:read", { assistant: true, writes: false, list: false, session: null, company: "credential", personalOutput: [] }],
      [
        "completeSetup",
        "POST /v1/setup/{token}",
        "none",
        { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: ["/user/name", "/user/firstName", "/user/lastName", "/user/email"] },
      ],
      ["loginWithPassword", "POST /v1/auth/password", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["verifyTotp", "POST /v1/auth/totp", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["logout", "POST /v1/auth/logout", "signed-in", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      [
        "getSession",
        "GET /v1/session",
        "signed-in",
        { assistant: false, writes: false, list: false, session: "flow", company: "current", personalOutput: ["/user/name", "/user/firstName", "/user/lastName", "/user/email"] },
      ],
      [
        "getMe",
        "GET /v1/me",
        "signed-in",
        {
          assistant: false,
          writes: false,
          list: false,
          session: null,
          company: "current",
          personalOutput: [
            "/user/name",
            "/user/firstName",
            "/user/lastName",
            "/user/email",
            "/personalIdentityNumber",
            "/mobile",
            "/emailChange/email",
            "/oidcLinks/*/accountLabel",
            "/membership/workEmail",
            "/membership/workPhone",
          ],
        },
      ],
      ["createCompany", "POST /v1/companies", "signed-in", { assistant: false, writes: true, list: false, session: null, company: "new", personalOutput: [] }],
      ["listCompanies", "GET /v1/companies", "signed-in", { assistant: false, writes: false, list: true, session: null, company: "none", personalOutput: [] }],
      [
        "listRecentCompanies",
        "GET /v1/me/companies/recent",
        "signed-in",
        { assistant: false, writes: false, list: false, session: "only", company: "none", personalOutput: [] },
      ],
      [
        "selectCompany",
        "POST /v1/session/company",
        "signed-in",
        { assistant: false, writes: true, list: false, session: "flow", company: { input: "companyId" }, personalOutput: ["/user/name", "/user/firstName", "/user/lastName", "/user/email"] },
      ],
      [
        "updateMyMembership",
        "PATCH /v1/me/companies/{companyId}",
        "signed-in",
        { assistant: false, writes: true, list: false, session: null, company: { input: "companyId" }, personalOutput: ["/workEmail", "/workPhone"] },
      ],
      ["updateCompany", "PATCH /v1/company", "company:update", { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] }],
      ["listPermissions", "GET /v1/permissions", "signed-in", { assistant: false, writes: false, list: false, session: null, company: "none", personalOutput: [] }],
      [
        "listUsers",
        "GET /v1/users",
        "users:read",
        { assistant: false, writes: false, list: true, session: null, company: "credential", personalOutput: ["/items/*/name", "/items/*/workEmail", "/items/*/workPhone"] },
      ],
      [
        "getUser",
        "GET /v1/users/{memberId}",
        "users:read",
        { assistant: false, writes: false, list: false, session: null, company: "credential", personalOutput: ["/name", "/workEmail", "/workPhone"] },
      ],
      [
        "updateUser",
        "PATCH /v1/users/{memberId}",
        "users:admin",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: ["/name", "/workEmail", "/workPhone"] },
      ],
      ["removeUser", "DELETE /v1/users/{memberId}", "users:admin", { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] }],
      [
        "assignProgram",
        "PUT /v1/users/{memberId}/programs/{program}",
        "programs:grant",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] },
      ],
      [
        "removeProgram",
        "DELETE /v1/users/{memberId}/programs/{program}",
        "programs:grant",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] },
      ],
      [
        "moveProgram",
        "POST /v1/users/{memberId}/programs/{program}/move",
        "programs:grant",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] },
      ],
      [
        "updateUserRights",
        "PUT /v1/users/{memberId}/rights",
        "programs:grant",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] },
      ],
      [
        "inviteUser",
        "POST /v1/users",
        "users:admin",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: ["/name", "/workEmail", "/workPhone"] },
      ],
      [
        "resendInvitation",
        "POST /v1/users/{memberId}/invitation",
        "users:admin",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] },
      ],
      [
        "disconnectUserIdentity",
        "POST /v1/users/{memberId}/disconnect",
        "users:admin",
        { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: ["/name", "/workEmail", "/workPhone"] },
      ],
      [
        "getInvitation",
        "GET /v1/invitations/{token}",
        "none",
        { assistant: false, writes: false, list: false, session: "flow", company: "none", personalOutput: ["/name", "/firstName", "/lastName", "/email", "/inviterName"] },
      ],
      [
        "acceptInvitation",
        "POST /v1/invitations/{token}/accept",
        "none",
        {
          assistant: false,
          writes: true,
          list: false,
          session: "flow",
          company: "none",
          personalOutput: ["/user/name", "/user/firstName", "/user/lastName", "/user/email", "/membership/workEmail", "/membership/workPhone"],
        },
      ],
      [
        "leaveCompany",
        "POST /v1/me/companies/{companyId}/leave",
        "signed-in",
        { assistant: false, writes: true, list: false, session: null, company: { input: "companyId" }, personalOutput: [] },
      ],
      ["createApiToken", "POST /v1/api-tokens", "tokens:own", { assistant: false, writes: true, list: false, session: "only", company: "credential", personalOutput: [] }],
      ["listApiTokens", "GET /v1/api-tokens", "tokens:own", { assistant: false, writes: false, list: true, session: null, company: "credential", personalOutput: [] }],
      ["revokeApiToken", "DELETE /v1/api-tokens/{tokenId}", "tokens:own", { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] }],
      [
        "getAuthorizationRequest",
        "GET /v1/oauth/requests/{requestId}",
        "signed-in",
        { assistant: false, writes: false, list: false, session: "flow", company: "none", personalOutput: [] },
      ],
      [
        "approveAuthorizationRequest",
        "POST /v1/oauth/requests/{requestId}/approve",
        "signed-in",
        { assistant: false, writes: true, list: false, session: "flow", company: { input: "companyId" }, personalOutput: [] },
      ],
      [
        "denyAuthorizationRequest",
        "POST /v1/oauth/requests/{requestId}/deny",
        "signed-in",
        { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] },
      ],
      ["listConsents", "GET /v1/consents", "consents:own", { assistant: false, writes: false, list: true, session: null, company: "credential", personalOutput: [] }],
      ["revokeConsent", "DELETE /v1/consents/{consentId}", "consents:own", { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] }],
      // The clients of the compatible API (slice 2e, plan 2.12): clients:admin; registering and a new secret need a browser session.
      ["createClient", "POST /v1/clients", "clients:admin", { assistant: false, writes: true, list: false, session: "only", company: "credential", personalOutput: [] }],
      ["listClients", "GET /v1/clients", "clients:admin", { assistant: false, writes: false, list: true, session: null, company: "credential", personalOutput: [] }],
      ["getClient", "GET /v1/clients/{clientId}", "clients:admin", { assistant: false, writes: false, list: false, session: null, company: "credential", personalOutput: [] }],
      ["updateClient", "PATCH /v1/clients/{clientId}", "clients:admin", { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] }],
      ["rotateClientSecret", "POST /v1/clients/{clientId}/secret", "clients:admin", { assistant: false, writes: true, list: false, session: "only", company: "credential", personalOutput: [] }],
      ["deleteClient", "DELETE /v1/clients/{clientId}", "clients:admin", { assistant: false, writes: true, list: false, session: null, company: "credential", personalOutput: [] }],
      ...(["updateMe", "confirmPersonalEmail", "addPersonalIdentityNumber"] as const).map((id) => [
        id,
        { updateMe: "PATCH /v1/me", confirmPersonalEmail: "POST /v1/me/email/confirm", addPersonalIdentityNumber: "POST /v1/me/personal-identity-number" }[id],
        "signed-in",
        {
          assistant: false,
          writes: true,
          list: false,
          session: "only",
          company: "none",
          personalOutput: ["/user/name", "/user/firstName", "/user/lastName", "/user/email", "/personalIdentityNumber", "/mobile", "/emailChange/email"],
        },
      ]),
      ["changePassword", "POST /v1/me/password", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["enrolTotp", "POST /v1/me/totp", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["confirmTotp", "POST /v1/me/totp/confirm", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["updateTwoStep", "PUT /v1/me/two-step", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["createRecoveryCode", "POST /v1/me/recovery-code", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["useRecoveryCode", "POST /v1/auth/recovery", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["requestPasswordReset", "POST /v1/auth/password/forgot", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["resetPassword", "POST /v1/auth/password/reset", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      [
        "listMyActivity",
        "GET /v1/me/activity",
        "signed-in",
        { assistant: false, writes: false, list: false, session: "only", company: "none", personalOutput: ["/events/*/details/accountLabel"] },
      ],
      ["deleteMe", "DELETE /v1/me", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      [
        "startBankIdVerification",
        "POST /v1/me/verifications/bankid",
        "signed-in",
        { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] },
      ],
      [
        "collectBankIdVerification",
        "POST /v1/me/verifications/bankid/{orderId}/collect",
        "signed-in",
        { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] },
      ],
      [
        "cancelBankIdVerification",
        "POST /v1/me/verifications/bankid/{orderId}/cancel",
        "signed-in",
        { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] },
      ],
      ["startBankIdLogin", "POST /v1/auth/bankid", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["collectBankIdLogin", "POST /v1/auth/bankid/{orderId}/collect", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["cancelBankIdLogin", "POST /v1/auth/bankid/{orderId}/cancel", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["confirmBankIdLogin", "POST /v1/auth/bankid/{orderId}/confirm", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["startOidcLogin", "GET /v1/auth/oidc/{provider}/start", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["completeOidcLogin", "GET /v1/auth/oidc/{provider}/callback", "none", { assistant: false, writes: true, list: false, session: "flow", company: "none", personalOutput: [] }],
      ["startOidcLink", "POST /v1/me/oidc/{provider}/start", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["linkOidc", "POST /v1/me/oidc/{provider}", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      ["unlinkOidc", "DELETE /v1/me/oidc/{provider}", "signed-in", { assistant: false, writes: true, list: false, session: "only", company: "none", personalOutput: [] }],
      // The appearance (slice 2d, plan D10): signed-in, scope profile, closed to the assistant; the read works in the current company, for slice 4g's company style.
      ["getMyAppearance", "GET /v1/me/appearance", "signed-in", { assistant: false, writes: false, list: false, session: null, company: "current", personalOutput: [] }],
      ["updateMyAppearance", "PUT /v1/me/appearance", "signed-in", { assistant: false, writes: true, list: false, session: null, company: "none", personalOutput: [] }],
      ["resetMyAppearance", "DELETE /v1/me/appearance", "signed-in", { assistant: false, writes: true, list: false, session: null, company: "none", personalOutput: [] }],
      ["getAppearanceCatalogue", "GET /v1/appearance/catalogue", "signed-in", { assistant: false, writes: false, list: false, session: null, company: "none", personalOutput: [] }],
      // The login page's methods (plan D15): public, with no scope.
      ["getLoginMethods", "GET /v1/auth/methods", "public", { assistant: false, writes: false, list: false, session: null, company: "none", personalOutput: [] }],
      // The addresses of the operator's privacy notice and terms (issue 245): public, with no scope.
      ["getOperatorLinks", "GET /v1/operator-links", "public", { assistant: false, writes: false, list: false, session: null, company: "none", personalOutput: [] }],
    ]);
  });

  it("gives each operation its MCP tool text", () => {
    expect(Object.fromEntries(REGISTRY.map((entry) => [entry.operationId, entry["x-nortfox"].tool]))).toEqual({
      getHealth: "Checks that the NortFox server is up, and gives its version. It reads no data.",
      getCompany:
        "Gives the company you work in: its id, name, organisation number and database number, and its postal and visiting addresses and its phone number and e-mail address when they are set. Each tool that needs a permission works in this company too, and a tool that takes a companyId works in the company it names. " +
        "Through a token, a companyId may name only the token's company.",
      completeSetup: "Makes the first identity of an empty install. It serves the browser's sign-in, so this tool refuses every call.",
      loginWithPassword: "Signs a browser in with a password. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      verifyTotp: "Gives the TOTP code of a browser's sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      logout: "Signs a browser out. It serves the browser's session, so this tool refuses every call.",
      getSession: "Reads the browser's session. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      getMe:
        "Gives the person you act as: their name, e-mail address, language, personnummer and mobile number when set, and how often a sign-in asks for a TOTP code; " +
        "and the company you work in, with your membership and permissions there. Through a token it gives no personnummer and no mobile number.",
      createCompany: "Creates a company and makes you its owner. Its organisation number never changes.",
      listCompanies: "Lists the companies where you are an active member, with your system administrator's level in each. Through a token it lists the token's company alone.",
      listRecentCompanies:
        "Gives the three companies you chose last, where you are still an active member. It needs a browser session, so this tool refuses a call that comes with a token.",
      selectCompany:
        "Chooses the browser session's company. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      updateMyMembership:
        "Changes your own work e-mail address, work phone number and idle logout in a company where you are an active member. Through a token, only in the token's company.",
      updateCompany: "Changes the company you work in: its name, its addresses, its phone number and its e-mail address. Its organisation number never changes.",
      listPermissions:
        "Gives the permission catalogue: the roles, the programs with their sets, the groups and every permission in order, with the view and manual-only marks.",
      listUsers: "Lists the users of the company you work in, with their status, admin level and programs. A program administrator sees only the programs they administer.",
      getUser: "Gives one user of the company you work in, by the member's id.",
      updateUser:
        "Changes a user of the company you work in: whether they are active, their system administrator's level, the programs they administer, their idle logout and their work contacts.",
      removeUser: "Removes a user from the company you work in, and revokes their API tokens there. You cannot remove yourself.",
      assignProgram: "Grants a program to a user of the company you work in, with Full behörighet or with a list of its rights.",
      removeProgram: "Takes a program from a user of the company you work in.",
      moveProgram: "Moves a program from one user of the company you work in to another, narrowed first if you give a list of its rights.",
      updateUserRights: "Sets the Rapporter and Register/Övrigt rights of a user of the company you work in.",
      inviteUser: "Invites a person to the company you work in, with a first name, a last name and an e-mail address: the invitation goes to that address by mail.",
      resendInvitation: "Sends a new invitation to a user of the company you work in who has not accepted theirs, and stops the old link.",
      disconnectUserIdentity:
        "Disconnects the identity of a user of the company you work in, revokes their API tokens there, and sends the user a new invitation that a new or an existing identity may accept.",
      getInvitation: "Reads an invitation by its link. It serves the browser's sign-in, so this tool refuses every call.",
      acceptInvitation: "Accepts an invitation by its link. It serves the browser's sign-in, so this tool refuses every call.",
      leaveCompany:
        "Leaves a company where you are an active member, and revokes your API tokens there. Only a new invitation lets you back. Through a token, only the token's company.",
      createApiToken: "Makes an API token. It needs a browser session, so this tool refuses a call that comes with a token.",
      listApiTokens: "Lists the live API tokens of the company you work in: your own, or every one for a system administrator.",
      revokeApiToken: "Revokes an API token of the company you work in: your own, or any for a system administrator.",
      getAuthorizationRequest:
        "Reads a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      approveAuthorizationRequest:
        "Approves a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client can never approve its own consent.",
      denyAuthorizationRequest:
        "Denies a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      listConsents: "Lists the live consents of MCP clients and compatible clients in the company you work in: your own, or every one for a system administrator.",
      revokeConsent: "Revokes a consent of an MCP client or a compatible client in the company you work in: your own, or any for a system administrator.",
      createClient: "Registers a client of the compatible API. It needs a browser session, so this tool refuses a call that comes with a token.",
      listClients: "Lists the clients of the compatible API that the company you work in registered, without their secrets.",
      getClient: "Gives one client of the compatible API of the company you work in, by its client id, without its secret.",
      updateClient: "Changes a client of the compatible API of the company you work in: its name, redirect URI, scopes or settings.",
      rotateClientSecret: "Gives a client of the compatible API a new secret. It needs a browser session, so this tool refuses a call that comes with a token.",
      deleteClient: "Deletes a client of the compatible API of the company you work in. Every token it gave stops, in every company.",
      updateMe:
        "Changes your own name, personal e-mail address, mobile number and language. It needs a browser session, so this tool refuses a call that comes with a token.",
      confirmPersonalEmail:
        "Confirms your new personal e-mail address with the code that was sent to it. It needs a browser session, so this tool refuses a call that comes with a token.",
      addPersonalIdentityNumber: "Adds your personnummer, once, confirmed with your password. It needs a browser session, so this tool refuses a call that comes with a token.",
      changePassword: "Changes your password. It needs a browser session, so this tool refuses a call that comes with a token.",
      enrolTotp: "Makes a new TOTP secret for you. It needs a browser session, so this tool refuses a call that comes with a token.",
      confirmTotp: "Confirms your new TOTP secret with a code of it. It needs a browser session, so this tool refuses a call that comes with a token.",
      updateTwoStep: "Changes how often a password sign-in asks you for a TOTP code. It needs a browser session, so this tool refuses a call that comes with a token.",
      createRecoveryCode: "Makes a recovery code for you. It needs a browser session, so this tool refuses a call that comes with a token.",
      useRecoveryCode: "Changes a signed-out person's e-mail address or mobile number with their recovery code. It serves the browser's sign-in, so this tool refuses every call.",
      requestPasswordReset: "Sends a password reset link to a person's e-mail address. It serves the browser's sign-in, so this tool refuses every call.",
      resetPassword: "Sets a new password with a password reset link. It serves the browser's sign-in, so this tool refuses every call.",
      listMyActivity:
        "Gives your Kontoaktivitet, your 100 latest events, or the 100 latest of those that the page Kontoaktivitet lists. It needs a browser session, so this tool refuses a call that comes with a token.",
      deleteMe: "Deletes your NortFox ID. It needs a browser session, so this tool refuses a call that comes with a token.",
      startBankIdVerification: "Starts a BankID verification of a change of your login data. It needs a browser session, so this tool refuses a call that comes with a token.",
      collectBankIdVerification: "Collects a BankID verification of a change of your login data. It needs a browser session, so this tool refuses a call that comes with a token.",
      cancelBankIdVerification: "Cancels a BankID verification of a change of your login data. It needs a browser session, so this tool refuses a call that comes with a token.",
      startBankIdLogin: "Starts a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      collectBankIdLogin: "Collects a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      cancelBankIdLogin: "Cancels a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      confirmBankIdLogin:
        "Ends a browser's first BankID sign-in with the password. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      startOidcLogin: "Starts a browser's sign-in with an OIDC provider. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      completeOidcLogin:
        "Ends a browser's sign-in with an OIDC provider. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
      startOidcLink: "Starts linking an account of an OIDC provider to your NortFox ID. It needs a browser session, so this tool refuses a call that comes with a token.",
      linkOidc: "Links an account of an OIDC provider to your NortFox ID. It needs a browser session, so this tool refuses a call that comes with a token.",
      unlinkOidc: "Unlinks your account of an OIDC provider from your NortFox ID. It needs a browser session, so this tool refuses a call that comes with a token.",
      getMyAppearance:
        "Gives your appearance values, Talformat among them, and whether they are your own or the company style's. The appearance is the person's own, and holds in every company.",
      updateMyAppearance:
        "Saves your appearance values, every one, after a contrast check of the colours they give. A value outside the catalogue is refused. The appearance is the person's own, and holds in every company.",
      resetMyAppearance:
        "Deletes your saved appearance, so you get the company style's again, which is NortFox's default until a company can set a style. The appearance is the person's own, and holds in every company.",
      getAppearanceCatalogue: "Gives every appearance setting's values with their names in your language, which fonts have tabular digits, and the locks with their reasons.",
      getLoginMethods: "Gives the sign-in methods the install offers beside the password: whether it has BankID, and its OIDC providers, each with its id, name and kind.",
      getOperatorLinks: "Gives the addresses of the operator's privacy notice and terms, each only when the install has set it. The operator is whoever runs the install, and writes both texts.",
    });
  });

  it("tells, in the description that openapi.json and the client carry, what a token's call gives where it differs from a session's", () => {
    const descriptions = Object.fromEntries(REGISTRY.map((entry) => [entry.operationId, entry.description]));
    const sentences: Readonly<Record<string, readonly string[]>> = {
      getMe: ["Through a token it gives no personnummer and no mobile number, even when they are set, and the permissions are its person's in the token's company now."],
      listCompanies: ["Through a token it lists the token's company alone."],
      updateMyMembership: ["Through a token, the path must name the token's own company: any other gets 422 company-not-available, as a company that does not exist does."],
      leaveCompany: [
        "its sessions end and its API tokens are revoked",
        "Through a token, the path must name the token's own company: any other gets 422 company-not-available, as a company that does not exist does.",
      ],
      removeUser: ["its sessions end and its API tokens are revoked"],
      disconnectUserIdentity: ["their sessions end, their API tokens are revoked, and their work contacts are erased"],
    };
    for (const [id, expected] of Object.entries(sentences)) {
      for (const sentence of expected) {
        expect(descriptions[id], id).toContain(sentence);
      }
    }
    const me = jsonSchemaOf(Me, "output") as { properties: Record<string, { description?: string }> };
    expect(me.properties["personalIdentityNumber"]?.description).toBe("The person's personnummer, in twelve digits with a hyphen. Absent until one is added, and always through a token.");
    expect(me.properties["mobile"]?.description).toBe("The person's mobile number. Absent when none is set, and always through a token.");
    expect(me.properties["permissions"]?.description).toContain("A token holds its person's there now, on every request.");
  });

  it("tells, in the description, that a session from a BankID login makes no API token, registers no client, gives none a new secret and approves none (the owner's choices G and N)", () => {
    const descriptions = Object.fromEntries(REGISTRY.map((entry) => [entry.operationId, entry.description]));
    for (const id of ["createApiToken", "approveAuthorizationRequest", "createClient", "rotateClientSecret"]) {
      expect(descriptions[id], id).toContain("A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes.");
    }
  });

  it("names each operation's scope, session mark and secret output", () => {
    expect(
      Object.fromEntries(
        REGISTRY.map((entry) => {
          const { scope, session, secretOutput } = entry["x-nortfox"];
          return [entry.operationId, { scope, session, secretOutput }];
        }),
      ),
    ).toEqual({
      getHealth: { scope: null, session: null, secretOutput: [] },
      getCompany: { scope: "companyinformation", session: null, secretOutput: [] },
      completeSetup: { scope: null, session: "flow", secretOutput: ["/totpEnrolment/otpauthUri"] },
      loginWithPassword: { scope: null, session: "flow", secretOutput: ["/challenge"] },
      verifyTotp: { scope: null, session: "flow", secretOutput: [] },
      logout: { scope: null, session: "flow", secretOutput: [] },
      getSession: { scope: null, session: "flow", secretOutput: [] },
      getMe: { scope: "profile", session: null, secretOutput: [] },
      createCompany: { scope: "companies", session: null, secretOutput: [] },
      listCompanies: { scope: "companies", session: null, secretOutput: [] },
      listRecentCompanies: { scope: null, session: "only", secretOutput: [] },
      selectCompany: { scope: null, session: "flow", secretOutput: [] },
      updateMyMembership: { scope: "companies", session: null, secretOutput: [] },
      updateCompany: { scope: "companies", session: null, secretOutput: [] },
      listPermissions: { scope: "users", session: null, secretOutput: [] },
      listUsers: { scope: "users", session: null, secretOutput: [] },
      getUser: { scope: "users", session: null, secretOutput: [] },
      updateUser: { scope: "users", session: null, secretOutput: [] },
      removeUser: { scope: "users", session: null, secretOutput: [] },
      assignProgram: { scope: "users", session: null, secretOutput: [] },
      removeProgram: { scope: "users", session: null, secretOutput: [] },
      moveProgram: { scope: "users", session: null, secretOutput: [] },
      updateUserRights: { scope: "users", session: null, secretOutput: [] },
      inviteUser: { scope: "users", session: null, secretOutput: [] },
      resendInvitation: { scope: "users", session: null, secretOutput: [] },
      disconnectUserIdentity: { scope: "users", session: null, secretOutput: [] },
      getInvitation: { scope: null, session: "flow", secretOutput: [] },
      acceptInvitation: { scope: null, session: "flow", secretOutput: ["/totpEnrolment/otpauthUri"] },
      leaveCompany: { scope: "companies", session: null, secretOutput: [] },
      createApiToken: { scope: null, session: "only", secretOutput: ["/token"] },
      listApiTokens: { scope: "tokens", session: null, secretOutput: [] },
      revokeApiToken: { scope: "tokens", session: null, secretOutput: [] },
      getAuthorizationRequest: { scope: null, session: "flow", secretOutput: [] },
      approveAuthorizationRequest: { scope: null, session: "flow", secretOutput: ["/redirectTo"] },
      denyAuthorizationRequest: { scope: null, session: "flow", secretOutput: ["/redirectTo"] },
      listConsents: { scope: "tokens", session: null, secretOutput: [] },
      revokeConsent: { scope: "tokens", session: null, secretOutput: [] },
      createClient: { scope: null, session: "only", secretOutput: ["/clientSecret"] },
      listClients: { scope: "integrations", session: null, secretOutput: [] },
      getClient: { scope: "integrations", session: null, secretOutput: [] },
      updateClient: { scope: "integrations", session: null, secretOutput: [] },
      rotateClientSecret: { scope: null, session: "only", secretOutput: ["/clientSecret"] },
      deleteClient: { scope: "integrations", session: null, secretOutput: [] },
      updateMe: { scope: null, session: "only", secretOutput: [] },
      confirmPersonalEmail: { scope: null, session: "only", secretOutput: [] },
      addPersonalIdentityNumber: { scope: null, session: "only", secretOutput: [] },
      changePassword: { scope: null, session: "only", secretOutput: [] },
      enrolTotp: { scope: null, session: "only", secretOutput: ["/otpauthUri"] },
      confirmTotp: { scope: null, session: "only", secretOutput: [] },
      updateTwoStep: { scope: null, session: "only", secretOutput: [] },
      createRecoveryCode: { scope: null, session: "only", secretOutput: ["/code"] },
      useRecoveryCode: { scope: null, session: "flow", secretOutput: [] },
      requestPasswordReset: { scope: null, session: "flow", secretOutput: [] },
      resetPassword: { scope: null, session: "flow", secretOutput: [] },
      listMyActivity: { scope: null, session: "only", secretOutput: [] },
      deleteMe: { scope: null, session: "only", secretOutput: [] },
      startBankIdVerification: { scope: null, session: "only", secretOutput: ["/orderId", "/autoStartToken", "/qrData"] },
      collectBankIdVerification: { scope: null, session: "only", secretOutput: ["/qrData"] },
      cancelBankIdVerification: { scope: null, session: "only", secretOutput: [] },
      startBankIdLogin: { scope: null, session: "flow", secretOutput: ["/orderId", "/autoStartToken", "/qrData"] },
      collectBankIdLogin: { scope: null, session: "flow", secretOutput: ["/qrData"] },
      cancelBankIdLogin: { scope: null, session: "flow", secretOutput: [] },
      confirmBankIdLogin: { scope: null, session: "flow", secretOutput: [] },
      startOidcLogin: { scope: null, session: "flow", secretOutput: ["/location"] },
      completeOidcLogin: { scope: null, session: "flow", secretOutput: ["/location"] },
      startOidcLink: { scope: null, session: "only", secretOutput: ["/location"] },
      linkOidc: { scope: null, session: "only", secretOutput: [] },
      unlinkOidc: { scope: null, session: "only", secretOutput: [] },
      getMyAppearance: { scope: "profile", session: null, secretOutput: [] },
      updateMyAppearance: { scope: "profile", session: null, secretOutput: [] },
      resetMyAppearance: { scope: "profile", session: null, secretOutput: [] },
      getAppearanceCatalogue: { scope: "profile", session: null, secretOutput: [] },
      getLoginMethods: { scope: null, session: null, secretOutput: [] },
      getOperatorLinks: { scope: null, session: null, secretOutput: [] },
    });
  });

  it("names what each of the eleven operations that check a verification of the person's verifies, and none else", () => {
    const verifying = REGISTRY.filter((entry) => entry["x-nortfox"].verifies !== null).map((entry) => [entry.operationId, entry["x-nortfox"].verifies]);
    expect(Object.fromEntries(verifying)).toEqual({
      updateMe: "password",
      confirmPersonalEmail: "code",
      addPersonalIdentityNumber: "password",
      changePassword: "password",
      enrolTotp: "password",
      confirmTotp: "code",
      updateTwoStep: "password",
      createRecoveryCode: "password",
      deleteMe: "password",
      linkOidc: "password",
      unlinkOidc: "password",
    });
  });

  // I18 (the owner's choice F of 2026-12-01): the schemas follow the list of
  // what BankID may approve. Only updateMe, unlinkOidc and deleteMe take a
  // BankID order as their verification; the others, linkOidc among them,
  // take the password alone, so their schemas offer no bankIdOrderId, and
  // one sent there gets 400 at /verification.
  it("takes a BankID order as the verification only where BankID may approve the change, and the password alone elsewhere", () => {
    const kinds = Object.fromEntries(
      REGISTRY.flatMap((entry) => {
        const body = bodySchema(entry as Operation);
        const shape: Readonly<Record<string, z.ZodType | undefined>> = body?.shape ?? {};
        const field = shape["verification"];
        const schema = field instanceof z.ZodOptional ? field.unwrap() : field;
        return schema === undefined ? [] : [[entry.operationId, schema === ChangeVerification ? "ChangeVerification" : schema === Verification ? "Verification" : "another"]];
      }),
    );
    expect(kinds).toEqual({
      updateMe: "ChangeVerification",
      enrolTotp: "Verification",
      updateTwoStep: "Verification",
      deleteMe: "ChangeVerification",
      createRecoveryCode: "Verification",
      linkOidc: "Verification",
      unlinkOidc: "ChangeVerification",
    });
    const orderId = `nfb_${"B".repeat(43)}`;
    for (const operation of [enrolTotp, updateTwoStep, createRecoveryCode, linkOidc]) {
      const parsed = bodySchema(operation)?.safeParse(
        { twoStep: "every_login", code: "a-code-of-the-provider", state: `nff_${"S".repeat(43)}`, verification: { bankIdOrderId: orderId } },
        { reportInput: true },
      );
      const pointers = parsed === undefined || parsed.success ? [] : fieldIssues(parsed.error.issues).map((issue) => issue.pointer);
      expect(pointers.filter((pointer) => pointer.startsWith("/verification")), operation.operationId).toEqual(["/verification/password", "/verification/bankIdOrderId"]);
    }
    expect(bodySchema(updateMe)?.safeParse({ firstName: "Alva", lastName: "Ny", verification: { bankIdOrderId: orderId } }).success).toBe(true);
    expect(bodySchema(deleteMe)?.safeParse({ confirmation: true, verification: { bankIdOrderId: orderId } }).success).toBe(true);
    expect(bodySchema(unlinkOidc)?.safeParse({ verification: { bankIdOrderId: orderId } }).success).toBe(true);
  });

  it("lets a token call exactly the operations that name a scope: neither public, nor serving or needing a browser session", () => {
    for (const entry of REGISTRY) {
      const { permission, session, scope } = entry["x-nortfox"];
      expect(scope === null, entry.operationId).toBe(permission === "public" || session !== null);
    }
  });

  it("gives a token no secret: no operation that names a scope has a secret field in its output", () => {
    const reachable = REGISTRY.filter((entry) => entry["x-nortfox"].scope !== null);
    expect(reachable.length).toBeGreaterThan(0);
    for (const entry of reachable) {
      expect(secretPointers(outputSchema(entry)), entry.operationId).toEqual([]);
      expect(entry["x-nortfox"].secretOutput, entry.operationId).toEqual([]);
    }
  });

  it("uses every permission on the list, so none is dead: each is an operation's, or widens what tokens:own or consents:own gives", () => {
    const used = new Set(REGISTRY.map((entry) => entry["x-nortfox"].permission));
    // tokens:all needs no operation of its own: listApiTokens and revokeApiToken, which need tokens:own, reach every token of the company with it.
    // consents:all likewise: listConsents and revokeConsent, which need consents:own, reach every consent of the company with it.
    const widening = ["tokens:all", "consents:all"];
    expect(Object.keys(PERMISSIONS).filter((permission) => !used.has(permission))).toEqual(widening);
    expect(used).toContain("tokens:own");
    expect(used).toContain("consents:own");
  });

  it("describes each permission in a sentence", () => {
    expect(PERMISSIONS).toEqual({
      "company:read": "Read the company: its id, name, organisation number, tenant id, addresses and contact details.",
      "company:update": "Change the company's name, addresses and contact details. Its organisation number never changes.",
      "users:read":
        "Read the company's users: each member's status, admin level, idle logout, work contacts and programs. A program administrator sees only the programs they administer.",
      "users:admin":
        "Run the company's users: invite a person and send a new invitation, activate and deactivate a member, make a member system administrator or no longer one, appoint program administrators, set a member's idle logout and work contacts, disconnect a member's identity, and remove a member.",
      "programs:grant":
        "Grant, narrow, move and remove the members' programs, and set their Rapporter and Register/Övrigt rights. A program administrator does it only for the programs they administer.",
      "tokens:own": "Make API tokens of your own in the company, in a browser session, and list and revoke them.",
      "tokens:all": "List and revoke every API token of the company, beside your own. No operation needs it by itself: it widens what tokens:own gives.",
      "consents:own": "List and revoke the consents you gave MCP clients and clients of the compatible API in the company.",
      "consents:all": "List and revoke every consent of the company, beside your own. No operation needs it by itself: it widens what consents:own gives.",
      "clients:admin":
        "Register the company's clients of the compatible API and give one a new secret, in a browser session, list, read, change and delete them, and activate a client's service account in the company.",
    });
  });

  it("is what the package exports", () => {
    expect(contract.REGISTRY).toBe(REGISTRY);
  });
});
