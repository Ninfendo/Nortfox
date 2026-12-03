// SPDX-License-Identifier: MIT

import { createOperations, type Operations } from "./generated.ts";
import { createSend, type ClientOptions } from "./runtime.ts";

export type {
  AccountActivity,
  AccountEvent,
  AccountEventDetails,
  ApiToken,
  AppearanceCatalogue,
  AppearanceValues,
  AuthorizationRedirect,
  AuthorizationRequest,
  BankIdLoginStatus,
  BankIdOrder,
  BankIdVerificationStatus,
  Company,
  CompanyChoice,
  CompanySummary,
  Consent,
  EmailChange,
  FieldProblem,
  Health,
  Invitation,
  InvitationAcceptance,
  LoginMethods,
  Me,
  Member,
  Membership,
  MyAppearance,
  NewApiToken,
  OAuthClient,
  OidcLink,
  OidcLinkStart,
  PasswordSignIn,
  Permission,
  PermissionCatalogue,
  PermissionGroup,
  Problem,
  Profile,
  ProgramAdmin,
  ProgramDefinition,
  ProgramGrant,
  RecentCompanies,
  RecoveryCode,
  Redirect,
  RoleDefinition,
  Session,
  SetupResult,
  TotpEnrolment,
  User,
  UserRights,
  Verification,
  VerifiedChangeBody,
  Operations
} from "./generated.ts";
export type { ChangeVerification, PermissionGroupKey, PermissionKey, Program, RightKey, Role, Scope, SysAdmin } from "./generated.ts";
export { ApiError } from "./runtime.ts";
export type { CallOptions, ClientOptions, FetchFunction, WriteOptions } from "./runtime.ts";

/** A client for the NortFox API: one method per operation. */
export function createClient(options: ClientOptions): Operations {
  return createOperations(createSend(options));
}
