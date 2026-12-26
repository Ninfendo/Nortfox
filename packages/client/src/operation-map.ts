// SPDX-License-Identifier: MIT

// Generated from openapi.json by scripts/generate.ts. Do not edit it by hand:
// change the API, then run `pnpm openapi`.
//
// Each operation by its id: its method, its path with each path parameter
// as {name}, the status of its success, and its permission. A screen reads
// here what it needs to know of an operation, without the whole API
// description.

/** What the map holds of one operation. */
export interface OperationEntry {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** The path, with each path parameter as {name}. */
  readonly path: string;
  /** The status of a success: 200, 201, 202, 204 or 303. */
  readonly status: number;
  /** The permission a call needs: public, none, signed-in or a permission's key. */
  readonly permission: string;
}

export const OPERATION_MAP = {
  listApiTokens: { method: "GET", path: "/v1/api-tokens", status: 200, permission: "tokens:own" },
  createApiToken: { method: "POST", path: "/v1/api-tokens", status: 201, permission: "tokens:own" },
  revokeApiToken: { method: "DELETE", path: "/v1/api-tokens/{tokenId}", status: 204, permission: "tokens:own" },
  getAppearanceCatalogue: { method: "GET", path: "/v1/appearance/catalogue", status: 200, permission: "signed-in" },
  startBankIdLogin: { method: "POST", path: "/v1/auth/bankid", status: 200, permission: "none" },
  cancelBankIdLogin: { method: "POST", path: "/v1/auth/bankid/{orderId}/cancel", status: 204, permission: "none" },
  collectBankIdLogin: { method: "POST", path: "/v1/auth/bankid/{orderId}/collect", status: 200, permission: "none" },
  confirmBankIdLogin: { method: "POST", path: "/v1/auth/bankid/{orderId}/confirm", status: 204, permission: "none" },
  logout: { method: "POST", path: "/v1/auth/logout", status: 204, permission: "signed-in" },
  getLoginMethods: { method: "GET", path: "/v1/auth/methods", status: 200, permission: "public" },
  completeOidcLogin: { method: "GET", path: "/v1/auth/oidc/{provider}/callback", status: 303, permission: "none" },
  startOidcLogin: { method: "GET", path: "/v1/auth/oidc/{provider}/start", status: 303, permission: "none" },
  loginWithPassword: { method: "POST", path: "/v1/auth/password", status: 200, permission: "none" },
  requestPasswordReset: { method: "POST", path: "/v1/auth/password/forgot", status: 202, permission: "none" },
  resetPassword: { method: "POST", path: "/v1/auth/password/reset", status: 204, permission: "none" },
  useRecoveryCode: { method: "POST", path: "/v1/auth/recovery", status: 204, permission: "none" },
  verifyTotp: { method: "POST", path: "/v1/auth/totp", status: 204, permission: "none" },
  listClients: { method: "GET", path: "/v1/clients", status: 200, permission: "clients:admin" },
  createClient: { method: "POST", path: "/v1/clients", status: 201, permission: "clients:admin" },
  getClient: { method: "GET", path: "/v1/clients/{clientId}", status: 200, permission: "clients:admin" },
  deleteClient: { method: "DELETE", path: "/v1/clients/{clientId}", status: 204, permission: "clients:admin" },
  updateClient: { method: "PATCH", path: "/v1/clients/{clientId}", status: 200, permission: "clients:admin" },
  rotateClientSecret: { method: "POST", path: "/v1/clients/{clientId}/secret", status: 200, permission: "clients:admin" },
  listCompanies: { method: "GET", path: "/v1/companies", status: 200, permission: "signed-in" },
  createCompany: { method: "POST", path: "/v1/companies", status: 201, permission: "signed-in" },
  getCompany: { method: "GET", path: "/v1/company", status: 200, permission: "company:read" },
  updateCompany: { method: "PATCH", path: "/v1/company", status: 200, permission: "company:update" },
  listConsents: { method: "GET", path: "/v1/consents", status: 200, permission: "consents:own" },
  revokeConsent: { method: "DELETE", path: "/v1/consents/{consentId}", status: 204, permission: "consents:own" },
  getHealth: { method: "GET", path: "/v1/health", status: 200, permission: "public" },
  getInvitation: { method: "GET", path: "/v1/invitations/{token}", status: 200, permission: "none" },
  acceptInvitation: { method: "POST", path: "/v1/invitations/{token}/accept", status: 200, permission: "none" },
  getMe: { method: "GET", path: "/v1/me", status: 200, permission: "signed-in" },
  deleteMe: { method: "DELETE", path: "/v1/me", status: 204, permission: "signed-in" },
  updateMe: { method: "PATCH", path: "/v1/me", status: 200, permission: "signed-in" },
  listMyActivity: { method: "GET", path: "/v1/me/activity", status: 200, permission: "signed-in" },
  getMyAppearance: { method: "GET", path: "/v1/me/appearance", status: 200, permission: "signed-in" },
  updateMyAppearance: { method: "PUT", path: "/v1/me/appearance", status: 200, permission: "signed-in" },
  resetMyAppearance: { method: "DELETE", path: "/v1/me/appearance", status: 204, permission: "signed-in" },
  listRecentCompanies: { method: "GET", path: "/v1/me/companies/recent", status: 200, permission: "signed-in" },
  updateMyMembership: { method: "PATCH", path: "/v1/me/companies/{companyId}", status: 200, permission: "signed-in" },
  leaveCompany: { method: "POST", path: "/v1/me/companies/{companyId}/leave", status: 204, permission: "signed-in" },
  confirmPersonalEmail: { method: "POST", path: "/v1/me/email/confirm", status: 200, permission: "signed-in" },
  linkOidc: { method: "POST", path: "/v1/me/oidc/{provider}", status: 204, permission: "signed-in" },
  unlinkOidc: { method: "DELETE", path: "/v1/me/oidc/{provider}", status: 204, permission: "signed-in" },
  startOidcLink: { method: "POST", path: "/v1/me/oidc/{provider}/start", status: 201, permission: "signed-in" },
  changePassword: { method: "POST", path: "/v1/me/password", status: 204, permission: "signed-in" },
  addPersonalIdentityNumber: { method: "POST", path: "/v1/me/personal-identity-number", status: 200, permission: "signed-in" },
  createRecoveryCode: { method: "POST", path: "/v1/me/recovery-code", status: 201, permission: "signed-in" },
  enrolTotp: { method: "POST", path: "/v1/me/totp", status: 201, permission: "signed-in" },
  confirmTotp: { method: "POST", path: "/v1/me/totp/confirm", status: 204, permission: "signed-in" },
  updateTwoStep: { method: "PUT", path: "/v1/me/two-step", status: 204, permission: "signed-in" },
  startBankIdVerification: { method: "POST", path: "/v1/me/verifications/bankid", status: 201, permission: "signed-in" },
  cancelBankIdVerification: { method: "POST", path: "/v1/me/verifications/bankid/{orderId}/cancel", status: 204, permission: "signed-in" },
  collectBankIdVerification: { method: "POST", path: "/v1/me/verifications/bankid/{orderId}/collect", status: 200, permission: "signed-in" },
  getAuthorizationRequest: { method: "GET", path: "/v1/oauth/requests/{requestId}", status: 200, permission: "signed-in" },
  approveAuthorizationRequest: { method: "POST", path: "/v1/oauth/requests/{requestId}/approve", status: 200, permission: "signed-in" },
  denyAuthorizationRequest: { method: "POST", path: "/v1/oauth/requests/{requestId}/deny", status: 200, permission: "signed-in" },
  getOperatorLinks: { method: "GET", path: "/v1/operator-links", status: 200, permission: "public" },
  listPermissions: { method: "GET", path: "/v1/permissions", status: 200, permission: "signed-in" },
  getSession: { method: "GET", path: "/v1/session", status: 200, permission: "signed-in" },
  selectCompany: { method: "POST", path: "/v1/session/company", status: 200, permission: "signed-in" },
  completeSetup: { method: "POST", path: "/v1/setup/{token}", status: 201, permission: "none" },
  listUsers: { method: "GET", path: "/v1/users", status: 200, permission: "users:read" },
  inviteUser: { method: "POST", path: "/v1/users", status: 201, permission: "users:admin" },
  getUser: { method: "GET", path: "/v1/users/{memberId}", status: 200, permission: "users:read" },
  removeUser: { method: "DELETE", path: "/v1/users/{memberId}", status: 204, permission: "users:admin" },
  updateUser: { method: "PATCH", path: "/v1/users/{memberId}", status: 200, permission: "users:admin" },
  disconnectUserIdentity: { method: "POST", path: "/v1/users/{memberId}/disconnect", status: 200, permission: "users:admin" },
  resendInvitation: { method: "POST", path: "/v1/users/{memberId}/invitation", status: 204, permission: "users:admin" },
  assignProgram: { method: "PUT", path: "/v1/users/{memberId}/programs/{program}", status: 200, permission: "programs:grant" },
  removeProgram: { method: "DELETE", path: "/v1/users/{memberId}/programs/{program}", status: 204, permission: "programs:grant" },
  moveProgram: { method: "POST", path: "/v1/users/{memberId}/programs/{program}/move", status: 200, permission: "programs:grant" },
  updateUserRights: { method: "PUT", path: "/v1/users/{memberId}/rights", status: 200, permission: "programs:grant" },
} as const satisfies Readonly<Record<string, OperationEntry>>;

/** The id of an operation. */
export type OperationId = keyof typeof OPERATION_MAP;
