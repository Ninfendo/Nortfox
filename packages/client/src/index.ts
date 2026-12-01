// SPDX-License-Identifier: MIT

import { createOperations, type Operations } from "./generated.ts";
import { createSend, type ClientOptions } from "./runtime.ts";

export type {
  ApiToken,
  AuthorizationRedirect,
  AuthorizationRequest,
  Company,
  CompanyChoice,
  CompanySummary,
  Consent,
  FieldProblem,
  Health,
  Invitation,
  InvitationAcceptance,
  Me,
  Member,
  Membership,
  NewApiToken,
  OAuthClient,
  PasswordSignIn,
  Permission,
  PermissionCatalogue,
  PermissionGroup,
  Problem,
  ProgramAdmin,
  ProgramDefinition,
  ProgramGrant,
  RecentCompanies,
  RoleDefinition,
  Session,
  SetupResult,
  TotpEnrolment,
  User,
  UserRights,
  Operations
} from "./generated.ts";
export type { PermissionGroupKey, PermissionKey, Program, RightKey, Role, Scope, SysAdmin } from "./generated.ts";
export { ApiError } from "./runtime.ts";
export type { CallOptions, ClientOptions, FetchFunction, WriteOptions } from "./runtime.ts";

/** A client for the NortFox API: one method per operation. */
export function createClient(options: ClientOptions): Operations {
  return createOperations(createSend(options));
}
