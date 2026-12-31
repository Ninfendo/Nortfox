// SPDX-License-Identifier: AGPL-3.0-only

// The terms of each slice and their names in /v1 and the code
// (docs/glossary.md). Each schema that a term names keeps its name in
// openapi.json's components and its fields in their order, and the
// glossary's row for the term names it. Each list of values that a term
// names keeps its values in their order, and the glossary's row lists them
// in that order. So a rename or a new value changes this file, the glossary
// and the API together. Each part of a slice pins its own terms here as it
// adds them.

import { OpenAPIHono } from "@hono/zod-openapi";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REGISTRY } from "./registry.ts";

/** The glossary, which lists the terms. */
const GLOSSARY = new URL("../../../docs/glossary.md", import.meta.url);

/** The schemas that the terms name, each with its fields in their order. */
const SCHEMAS: Readonly<Record<string, readonly string[]>> = {
  // Slice 2b, and the addresses and contact details of slice 2c, part 3.
  Company: [
    "id",
    "name",
    "organizationNumber",
    "databaseNumber",
    "address",
    "zipCode",
    "city",
    "countryCode",
    "visitAddress",
    "visitZipCode",
    "visitCity",
    "visitCountryCode",
    "phone",
    "email",
  ],
  // Slice 2c, part 1: the login identity.
  User: ["id", "name", "firstName", "lastName", "email", "number", "language"],
  Me: ["user", "personalIdentityNumber", "mobile", "twoStep", "emailChange", "oidcLinks", "company", "membership", "permissions"],
  Session: ["user", "company", "method", "idleTimeout"],
  // Slice 2c, part 2: the companies and the memberships.
  Membership: ["id", "companyId", "userId", "status", "adminLevel", "idleTimeout", "workEmail", "workPhone", "roles", "programs", "programsAdministered"],
  CompanyChoice: ["company", "adminLevel"],
  // Slice 2c, part 3: the company as the company lists give it.
  CompanySummary: ["id", "name", "organizationNumber", "databaseNumber"],
  RecentCompanies: ["companies"],
  // Slice 2c, part 3: the roles and the programs.
  ProgramGrant: ["program", "permissions", "full", "grantedAt", "expiresAt"],
  ProgramAdmin: ["program"],
  Member: ["id", "companyId", "userId", "name", "status", "adminLevel", "idleTimeout", "workEmail", "workPhone", "roles", "programs", "programsAdministered"],
  UserRights: ["permissions", "programs"],
  Permission: ["key", "group", "label", "view", "manualOnly"],
  PermissionGroup: ["key", "kind", "label"],
  ProgramDefinition: ["key", "label", "lifetimeDays", "permissions"],
  RoleDefinition: ["key", "adminLevel", "program", "full"],
  PermissionCatalogue: ["roles", "programs", "groups", "permissions"],
  Invitation: ["name", "firstName", "lastName", "email", "expiresAt", "companyName", "inviterName"],
  InvitationAcceptance: ["user", "membership", "totpEnrolment"],
  // Slice 2c, part 4: the API tokens.
  ApiToken: ["id", "name", "scopes", "userId", "createdAt"],
  NewApiToken: ["id", "name", "scopes", "userId", "createdAt", "token"],
  // Slice 2c, part 5: the MCP login and its consents; slice 2e, parts 3 and 4a, widened them to the compatible clients.
  ConsentClient: ["clientId", "clientName"],
  Consent: ["id", "kind", "client", "scopes", "userId", "approvedAt"],
  AuthorizationRequest: ["kind", "clientName", "redirectHost", "scopes", "serviceAccount", "companies"],
  AuthorizationRedirect: ["redirectTo"],
  // Slice 2c, part 6: the person's own login data.
  Profile: ["user", "personalIdentityNumber", "mobile", "twoStep", "emailChange"],
  EmailChange: ["email", "expiresAt"],
  Verification: ["password"],
  RecoveryCode: ["code"],
  AccountActivity: ["events"],
  AccountEvent: ["kind", "at", "details"],
  // Slice 2c, part 6, and the device of issue 247.
  AccountEventDetails: [
    "method",
    "secondStep",
    "application",
    "clientId",
    "clientName",
    "ipAddress",
    "outcome",
    "device",
    "browser",
    "platform",
    "step",
    "until",
    "twoStep",
    "language",
    "companyId",
    "name",
    "tokenId",
    "consentId",
    "scopes",
    "token",
    "provider",
    "accountLabel",
  ],
  // Slice 2c, part 7: BankID. ChangeVerification is a union of two objects, so it has no fields of its own.
  ChangeVerification: [],
  BankIdOrder: ["orderId", "kind", "autoStartToken", "qrData"],
  BankIdLoginStatus: ["status", "hintCode", "qrData"],
  BankIdVerificationStatus: ["status", "hintCode", "qrData"],
  // Slice 2c, part 7: OIDC.
  OidcLink: ["provider", "name", "kind", "accountLabel", "linkedAt"],
  OidcLinkStart: ["location"],
  // Slice 2d, part 2: the appearance and the login methods.
  AppearanceValues: ["style", "base", "accent", "chart", "mode", "radius", "menu", "menuAccent", "body", "heading", "density", "rowTint", "numberFormat", "singleKeyShortcuts"],
  MyAppearance: ["source", "values"],
  AppearanceCatalogue: ["style", "base", "accent", "chart", "mode", "radius", "menu", "menuAccent", "body", "heading", "density", "rowTint", "numberFormat", "locks"],
  LoginMethods: ["bankId", "oidcProviders", "logos"],
  // Issue 245: the addresses of the operator's privacy notice and terms.
  OperatorLinks: ["privacyNotice", "terms"],
  // Slice 2e, part 3: the clients of the compatible API.
  Client: ["clientId", "name", "redirectUri", "scopes", "pkceRequired", "serviceAccountsAllowed", "createdAt"],
  NewClient: ["clientId", "name", "redirectUri", "scopes", "pkceRequired", "serviceAccountsAllowed", "createdAt", "clientSecret"],
};

/**
 * The enums that the terms name, each with its values in their order: a
 * schema of its own, or a field as Schema.field.
 */
const VALUES: Readonly<Record<string, readonly (string | number)[]>> = {
  // Slice 2c, part 2.
  SysAdmin: ["owner", "admin"],
  "Membership.status": ["invited", "active", "inactive", "removed", "left"],
  "Membership.idleTimeout": [15, 30, 60, 120, 480],
  "Session.idleTimeout": [15, 30, 60, 120, 480],
  // Slice 2c, part 3.
  Program: ["bookkeeping", "approval-read", "read", "auditor"],
  Role: ["owner", "admin", "bookkeeper", "approver", "viewer", "auditor"],
  PermissionGroupKey: ["vouchers", "supplier-invoices", "reports", "register"],
  // Slice 2c, part 4.
  Scope: [
    "companyinformation",
    "profile",
    "companies",
    "users",
    "tokens",
    "bookkeeping",
    "settings",
    "costcenter",
    "project",
    "currency",
    "supplier",
    "supplierinvoice",
    "payment",
    "connectfile",
    "inbox",
    "archive",
    "deletevoucher",
    "integrations",
  ],
  // Slice 2c, part 6.
  "AccountEvent.kind": [
    "sign-in",
    "sign-in-locked",
    "verification-locked",
    "recovery-locked",
    "logout",
    "password-changed",
    "email-changed",
    "mobile-changed",
    "language-changed",
    "personal-identity-number-added",
    "totp-changed",
    "two-step-changed",
    "recovery-code-made",
    "recovery-code-used",
    "password-reset",
    "oidc-linked",
    "oidc-unlinked",
    "api-token-created",
    "api-token-revoked",
    "consent-given",
    "consent-revoked",
    "mcp-token-revoked",
    "refresh-token-reused",
    "company-created",
    "company-left",
  ],
  // Issue 247.
  "AccountEventDetails.device": ["new"],
  "AccountEventDetails.browser": ["edge", "opera", "samsung", "firefox", "chrome", "safari", "unknown"],
  "AccountEventDetails.platform": ["iphone", "ipad", "android-phone", "android-tablet", "windows", "chromeos", "mac", "linux", "unknown"],
  // Slice 2c, part 7.
  "Session.method": ["password-email", "password-personnummer", "bankid", "oidc"],
  "BankIdLoginStatus.status": ["pending", "failed", "password-step", "complete"],
  "BankIdOrder.kind": ["other-device", "this-device"],
  "BankIdVerificationStatus.status": ["pending", "failed", "complete"],
  "OidcLink.kind": ["google", "microsoft", "apple", "oidc"],
  // Slice 2d, part 2.
  "AppearanceValues.numberFormat": ["browser", "space-comma", "comma-point"],
  "MyAppearance.source": ["company", "own"],
  // Slice 2e, part 3.
  ClientScope: [
    "archive",
    "article",
    "assets",
    "bookkeeping",
    "companyinformation",
    "connectfile",
    "costcenter",
    "currency",
    "customer",
    "deletevoucher",
    "developerapi",
    "inbox",
    "invoice",
    "offer",
    "order",
    "payment",
    "price",
    "print",
    "profile",
    "project",
    "salary",
    "settings",
    "supplier",
    "supplierinvoice",
    "timereporting",
    "warehouse",
    "warehousecustomdocument",
  ],
  ConsentScope: [
    "companyinformation",
    "profile",
    "companies",
    "users",
    "tokens",
    "bookkeeping",
    "settings",
    "costcenter",
    "project",
    "currency",
    "supplier",
    "supplierinvoice",
    "payment",
    "connectfile",
    "inbox",
    "archive",
    "deletevoucher",
    "integrations",
    "article",
    "assets",
    "customer",
    "developerapi",
    "invoice",
    "offer",
    "order",
    "price",
    "print",
    "salary",
    "timereporting",
    "warehouse",
    "warehousecustomdocument",
  ],
  "Consent.kind": ["mcp", "user", "serviceAccount"],
  // Slice 2e, part 4a.
  "AuthorizationRequest.kind": ["mcp", "compatible"],
};

/** The fields that hold a schema that a term names, as Schema.field, each with that schema. */
const REFERENCES: Readonly<Record<string, string>> = {
  // Slice 2c, part 2.
  "Session.company": "Company",
  "Membership.adminLevel": "SysAdmin",
  "CompanyChoice.adminLevel": "SysAdmin",
  "CompanyChoice.company": "CompanySummary",
  // Slice 2c, part 3.
  "ProgramGrant.program": "Program",
  "ProgramAdmin.program": "Program",
  "Member.adminLevel": "SysAdmin",
  "Permission.group": "PermissionGroupKey",
  "PermissionGroup.key": "PermissionGroupKey",
  "ProgramDefinition.key": "Program",
  "RoleDefinition.key": "Role",
  "RoleDefinition.adminLevel": "SysAdmin",
  "RoleDefinition.program": "Program",
  // Slice 2c, part 5.
  "Consent.client": "ConsentClient",
  // Slice 2c, part 6.
  "Profile.user": "User",
  "Profile.emailChange": "EmailChange",
  // Slice 2c, part 7.
  "Me.emailChange": "EmailChange",
  // Slice 2d, part 2.
  "MyAppearance.values": "AppearanceValues",
};

/** The fields that hold a list of a schema that a term names, as Schema.field, each with the schema of its items. */
const LISTS: Readonly<Record<string, string>> = {
  // Slice 2c, part 4.
  "ApiToken.scopes": "Scope",
  "NewApiToken.scopes": "Scope",
  // Slice 2c, part 5.
  "Consent.scopes": "ConsentScope",
  "AuthorizationRequest.scopes": "ConsentScope",
  "AuthorizationRequest.companies": "CompanySummary",
  // Slice 2c, part 6.
  "AccountActivity.events": "AccountEvent",
  // Slice 2e, part 3.
  "Client.scopes": "ClientScope",
  "NewClient.scopes": "ClientScope",
  // Slice 2c, part 7.
  "Me.oidcLinks": "OidcLink",
};

/**
 * Each term, as the glossary's first column writes it, with the names its
 * row gives in the column "Name in /v1 and the code": a schema of SCHEMAS
 * or VALUES, or a field of one as Schema.field. The glossary writes each
 * name in backticks, a field by its own name.
 */
const TERMS: readonly (readonly [string, readonly string[]])[] = [
  ["Företag / company", ["Company", "CompanySummary"]],
  ["Organisationsnummer / organisation number", ["Company.organizationNumber"]],
  ["(no screen word) / tenant id", ["Company.databaseNumber"]],
  // Slice 2e, part 3: the user number, which the compatible API gives as the user's Id.
  ["(no screen word) / user number", ["User.number"]],
  [
    "Användare / user",
    [
      "User",
      "User.id",
      "User.name",
      "User.firstName",
      "User.lastName",
      "User.email",
      "User.language",
      "Membership",
      "Membership.id",
      "Membership.companyId",
      "Membership.userId",
      "Membership.status",
      "Membership.workEmail",
      "Membership.workPhone",
      "Membership.roles",
      "Membership.programs",
      "Membership.programsAdministered",
      "Member",
      "Member.id",
      "Member.name",
    ],
  ],
  // A person's name in two fields (issue 243).
  ["Förnamn / first name", ["User.firstName", "Invitation.firstName"]],
  ["Efternamn / last name", ["User.lastName", "Invitation.lastName"]],
  ["Namn / name", ["User.name", "Member.name", "Invitation.name"]],
  // Slice 2d, part 1: the language of the screens and of the server's texts.
  ["Språk / language", ["User.language"]],
  ["NortFox ID / login identity", ["User", "Me", "Me.emailChange", "Profile", "Profile.emailChange", "EmailChange", "EmailChange.email", "EmailChange.expiresAt"]],
  ["(no screen word) / verification", ["Verification", "Verification.password", "ChangeVerification"]],
  [
    "BankID / BankID",
    [
      "BankIdOrder",
      "BankIdOrder.orderId",
      "BankIdOrder.kind",
      "BankIdOrder.autoStartToken",
      "BankIdOrder.qrData",
      "BankIdLoginStatus",
      "BankIdLoginStatus.status",
      "BankIdVerificationStatus",
      "BankIdVerificationStatus.status",
    ],
  ],
  [
    "(no screen word) / OIDC link",
    ["Me.oidcLinks", "OidcLink", "OidcLink.provider", "OidcLink.name", "OidcLink.kind", "OidcLink.accountLabel", "OidcLink.linkedAt", "OidcLinkStart", "OidcLinkStart.location"],
  ],
  ["Återställningskod / recovery code", ["RecoveryCode", "RecoveryCode.code"]],
  ["Kontoaktivitet / account activity", ["AccountActivity", "AccountActivity.events", "AccountEvent", "AccountEvent.kind", "AccountEvent.at", "AccountEvent.details"]],
  // Issue 247.
  ["Enhet / device", ["AccountEventDetails", "AccountEventDetails.device", "AccountEventDetails.browser", "AccountEventDetails.platform"]],
  ["(no screen word) / session", ["Session", "Session.user", "Session.company", "Session.method"]],
  ["Personnummer / personal identity number", ["Me.personalIdentityNumber"]],
  ["Systemadministratör / system administrator", ["SysAdmin", "Membership.adminLevel", "CompanyChoice.adminLevel"]],
  ["Utloggning efter inaktivitet / idle logout", ["Membership.idleTimeout", "Session.idleTimeout"]],
  ["(no screen word) / role", ["Role", "Membership.roles"]],
  ["Programadministratör / program administrator", ["ProgramAdmin", "ProgramAdmin.program", "Membership.programsAdministered"]],
  [
    "Program / program",
    ["Program", "ProgramGrant", "ProgramGrant.program", "ProgramGrant.permissions", "ProgramGrant.grantedAt", "ProgramGrant.expiresAt", "Membership.programs"],
  ],
  ["Full behörighet / full permission", ["ProgramGrant.full"]],
  [
    "Behörighet / permission",
    ["Permission", "Permission.key", "Permission.group", "Permission.label", "Permission.view", "Permission.manualOnly", "PermissionGroupKey", "PermissionCatalogue"],
  ],
  ["Bokför (permission) / book (permission)", ["Permission.key"]],
  [
    "Inbjudan / invitation",
    [
      "Invitation",
      "Invitation.name",
      "Invitation.firstName",
      "Invitation.lastName",
      "Invitation.email",
      "Invitation.expiresAt",
      "Invitation.companyName",
      "Invitation.inviterName",
      "InvitationAcceptance",
    ],
  ],
  [
    "(no screen word) / API token",
    ["ApiToken", "ApiToken.id", "ApiToken.name", "ApiToken.scopes", "ApiToken.userId", "ApiToken.createdAt", "NewApiToken", "NewApiToken.token"],
  ],
  ["(no screen word) / scope", ["Scope", "ClientScope", "ConsentScope", "ApiToken.scopes", "Consent.scopes", "AuthorizationRequest.scopes", "Client.scopes"]],
  ["(no screen word) / MCP client", ["ConsentClient", "ConsentClient.clientId", "ConsentClient.clientName", "Consent.client"]],
  [
    "Integration / compatible client",
    [
      "Client",
      "Client.clientId",
      "Client.name",
      "Client.redirectUri",
      "Client.scopes",
      "Client.pkceRequired",
      "Client.serviceAccountsAllowed",
      "Client.createdAt",
      "NewClient",
      "NewClient.clientSecret",
    ],
  ],
  [
    "Utseende, Mitt utseende / appearance",
    ["MyAppearance", "MyAppearance.source", "MyAppearance.values", "AppearanceValues", "AppearanceValues.singleKeyShortcuts", "AppearanceCatalogue", "AppearanceCatalogue.locks"],
  ],
  ["Talformat / number format", ["AppearanceValues.numberFormat"]],
  // Slice 2d, part 4b.
  ["Kortkommandon med en tangent / single-key shortcuts", ["AppearanceValues.singleKeyShortcuts"]],
  ["(no screen word) / sign-in methods", ["LoginMethods", "LoginMethods.bankId", "LoginMethods.oidcProviders", "LoginMethods.logos"]],
  // Issue 245.
  ["Integritetsmeddelande / privacy notice", ["OperatorLinks.privacyNotice"]],
  ["Avtal och villkor / terms and conditions", ["OperatorLinks.terms"]],
  ["(no screen word) / the operator", ["OperatorLinks"]],
  [
    "(no screen word) / consent",
    [
      "Consent",
      "Consent.id",
      "Consent.kind",
      "Consent.client",
      "Consent.scopes",
      "Consent.userId",
      "Consent.approvedAt",
      "AuthorizationRequest",
      "AuthorizationRequest.kind",
      "AuthorizationRequest.clientName",
      "AuthorizationRequest.redirectHost",
      "AuthorizationRequest.serviceAccount",
      "AuthorizationRequest.companies",
      "AuthorizationRedirect",
      "AuthorizationRedirect.redirectTo",
    ],
  ],
];

interface DescribedSchema {
  readonly properties?: Readonly<Record<string, DescribedSchema>>;
  readonly enum?: readonly unknown[];
  readonly $ref?: string;
  readonly type?: string;
  readonly items?: DescribedSchema;
}

interface Described {
  readonly components: { readonly schemas: Readonly<Record<string, DescribedSchema>> };
}

/** The API description of the registry, as the server builds it. */
function described(): Described {
  const describer = new OpenAPIHono();
  for (const operation of REGISTRY) {
    describer.openAPIRegistry.registerPath(operation);
  }
  return describer.getOpenAPI31Document({ openapi: "3.1.0", info: { title: "NortFox API", version: "0.0.0" } }) as unknown as Described;
}

/** The rows of the glossary's tables, each as its cells, without the header and separator rows. */
function glossaryRows(): string[][] {
  return readFileSync(GLOSSARY, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("|") && !/^\|[-| ]+\|$/.test(line))
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    )
    .filter((cells) => cells[0] !== "Term (sv / en)");
}

/** The names that a cell writes in backticks. */
function backticked(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map((match) => String(match[1]));
}

describe("the terms in /v1", () => {
  const { schemas } = described().components;

  /** The schema that a name of VALUES or REFERENCES gives: a component, or a field of one. */
  function schemaOf(name: string): DescribedSchema | undefined {
    const [schema = "", field] = name.split(".");
    return field === undefined ? schemas[schema] : schemas[schema]?.properties?.[field];
  }

  it.each(Object.entries(SCHEMAS))("names the schema %s in openapi.json's components, with its fields in their order", (name, fields) => {
    expect(Object.keys(schemas[name]?.properties ?? {})).toEqual(fields);
  });

  it.each(Object.entries(VALUES))("gives %s its values in their order", (name, values) => {
    expect(schemaOf(name)?.enum, name).toEqual(values);
  });

  it.each(Object.entries(REFERENCES))("gives %s the schema %s", (name, schema) => {
    expect(schemaOf(name)?.$ref, name).toBe(`#/components/schemas/${schema}`);
  });

  it.each(Object.entries(LISTS))("gives %s a list of the schema %s", (name, schema) => {
    expect(schemaOf(name)?.type, name).toBe("array");
    expect(schemaOf(name)?.items?.$ref, name).toBe(`#/components/schemas/${schema}`);
  });

  it.each(TERMS)("gives the term %j names that /v1 has", (_term, names) => {
    for (const name of names) {
      const [schema = "", field] = name.split(".");
      if (field === undefined) {
        expect(SCHEMAS[schema] ?? VALUES[schema], name).toBeDefined();
      } else {
        expect(SCHEMAS[schema], name).toContain(field);
      }
    }
  });

  it("knows each schema and field that VALUES, REFERENCES and LISTS name", () => {
    for (const name of [...Object.keys(VALUES), ...Object.keys(REFERENCES), ...Object.values(REFERENCES), ...Object.keys(LISTS), ...Object.values(LISTS)]) {
      const [schema = "", field] = name.split(".");
      if (field === undefined) {
        expect(SCHEMAS[schema] ?? VALUES[schema], name).toBeDefined();
      } else {
        expect(SCHEMAS[schema], name).toContain(field);
      }
    }
  });
});

describe("docs/glossary.md", () => {
  const rows = glossaryRows();

  /** The last part of each name, as the glossary's row writes it in backticks. */
  function wantedOf(names: readonly string[]): string[] {
    return names.map((name) => String(name.split(".").at(-1)));
  }

  /** The glossary's row of the term whose names in /v1 are `names`. */
  function rowOf(term: string, names: readonly string[]): string[] | undefined {
    return rows.find((cells) => cells[0] === term && wantedOf(names).every((name) => backticked(cells[2] ?? "").includes(name)));
  }

  it.each(TERMS)("lists the term %j with its names in /v1 and the code", (term, names) => {
    expect(rowOf(term, names), `docs/glossary.md has no row "${term}" whose names in /v1 are ${wantedOf(names).map((name) => `\`${name}\``).join(", ")}.`).toBeDefined();
  });

  it.each(Object.entries(VALUES))("lists the values of %s in their order, in the row of each term that names it", (name, values) => {
    const terms = TERMS.filter(([, names]) => names.includes(name));
    expect(terms, `No term names ${name}.`).not.toEqual([]);
    const listed = values.map((value) => `\`${String(value)}\``);
    const list = listed.length === 1 ? String(listed[0]) : `${listed.slice(0, -1).join(", ")} or ${String(listed.at(-1))}`;
    for (const [term, names] of terms) {
      expect(rowOf(term, names)?.slice(2).join(" | "), `docs/glossary.md's row "${term}" lists ${name} as ${list}.`).toContain(list);
    }
  });

  it("reads each table row as four cells", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const cells of rows) {
      expect(cells, cells.join(" | ")).toHaveLength(4);
    }
  });
});
