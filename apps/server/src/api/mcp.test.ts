// SPDX-License-Identifier: AGPL-3.0-only

// /mcp serves every registry entry as an MCP tool. tools/list lists exactly
// the registry, each tool with its input schema (the idempotency key on a
// write) and its output schema, written out here as the literals a client
// sees. A client of either era lists and calls the tools. A tool call
// answers the same JSON as the REST call, as structured content and as text;
// a refusal and an error the server did not expect answer the same problem
// details as /v1, in a result marked isError. An unknown tool is a protocol
// error, and so is a message that breaks MCP's own schema. A request that names no actor gets HTTP 401 before any message is
// read (no-actor.test.ts), so each client here sends a token that the
// test's resolver knows. The tests here need no database: getHealth reads
// none, and every other case is refused or fails before one would be read.

import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  Client,
  PROTOCOL_VERSION_META_KEY,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { CATALOGUE_PERMISSIONS, INVITED_PATTERN, MAILBOX_PATTERN } from "@nortfox/contract";
import { APPEARANCE_SETTINGS, BASE_COLOURS, FONT_IDS, HEADING_FONTS, LOCKS, MENU_ACCENTS, MENU_COLOURS, MODES, NUMBER_FORMATS, RADII, ROW_TINTS, STYLES, THEME_COLOURS } from "@nortfox/engine";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  CURSOR_KEY,
  TEST_INSTALL_KEY,
  TEST_PUBLIC_ORIGIN,
  MCP_ERAS,
  TEST_VERSION,
  bearer,
  buildTestApp,
  callTool,
  mcpClient,
  personOf,
  principalOf,
  problemIn,
  testResolver,
  untouchedDatabase,
  voucherBody,
  writeHeaders,
  type McpEra,
} from "../../test/api.ts";
import { SHAPES_REGISTRY, SHAPE_OPERATIONS, fakeDatabase, shapeLog, shapesHandlers } from "../../test/shapes.ts";
import { createApp } from "../app.ts";
import type { Database } from "../db/database.ts";
import { startServer } from "../start.ts";
import type { Principal } from "./context.ts";
import { Caller, callerPrincipal } from "./mcp.ts";

const COMPANY = randomUUID();
const TOKENS = {
  reader: await principalOf(COMPANY, { permissions: ["company:read"] }),
  writer: await principalOf(COMPANY),
};

const UUID = {
  type: "string",
  format: "uuid",
  pattern:
    "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
};

const MONEY = {
  type: "object",
  description: "An amount: a decimal string and its ISO 4217 currency code. Never a JSON number.",
  properties: {
    amount: {
      type: "string",
      pattern: "^-?(0|[1-9][0-9]*)(\\.[0-9]+)?$",
      description: 'The amount as a decimal string, such as "1234.50" or "-0.05", with no more decimals than its currency has.',
      examples: ["1234.50"],
    },
    currency: { type: "string", enum: ["SEK"], description: "The currency's ISO 4217 code. This install knows SEK." },
  },
  required: ["amount", "currency"],
  additionalProperties: false,
};

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };

const NO_OUTPUT = { type: "object", properties: {}, additionalProperties: false, description: "Nothing: REST answers with no body, MCP with an empty object." };

/** The two names that a new NortFox ID takes, both required. */
const NEW_IDENTITY_NAMES = {
  firstName: { type: "string", minLength: 1, maxLength: 100, description: "The person's first name, on one line, with no space first or last." },
  lastName: { type: "string", minLength: 1, maxLength: 100, description: "The person's last name, on one line, with no space first or last." },
};

const USER = {
  type: "object",
  properties: {
    id: { ...UUID, description: "The person's id. The person stays the actor of every entry they made." },
    name: { type: "string", description: "The person's whole name: the first name, a space and the last name, when the two are known." },
    firstName: { description: "The person's first name. Absent, with lastName, when NortFox knows only the whole name.", type: "string" },
    lastName: { description: "The person's last name. Absent, with firstName, when NortFox knows only the whole name.", type: "string" },
    email: { type: "string", description: "The person's personal e-mail address. A password sign-in takes it as the identifier, in any letter case." },
    number: {
      type: "integer",
      minimum: 1,
      maximum: 2147483647,
      description: "The person's user number: an integer of the install, unique among people and service accounts and never given out again. The compatible API gives it as the user's Id.",
    },
    language: { type: "string", enum: ["sv", "en"], description: "Språk: sv (Svenska) or en (English). It applies in every company." },
  },
  required: ["id", "name", "email", "number", "language"],
  additionalProperties: false,
  description: "A person: their NortFox ID, the one login identity they use for every company. Me says what it holds for a service account.",
};

const CHALLENGE_PATTERN = "^nfc_[A-Za-z0-9_-]{43}$";

/** The id of a client's authorization request, which a sign-in at its step passes. */
const AUTHORIZATION_REQUEST_ID = {
  type: "string",
  pattern: "^nf[qw]_[A-Za-z0-9_-]{43}$",
  description:
    "At a client's authorization step: the id of its authorization request, which the page passes. The sign-in names the client as its application only while that request lives and this browser started it.",
};

const IDEMPOTENCY_KEY = {
  type: "string",
  minLength: 1,
  maxLength: 255,
  pattern: "^[\\x21\\x23-\\x5b\\x5d-\\x7e]+$",
  description:
    'A key you choose for this write, 1 to 255 characters of visible ASCII without " and \\. Send the same key with the same input again, and you get the first answer back instead of a second write.',
};

/** The key of a write whose answer holds a secret, which is shown only once: a repeat gets 409 answer-shown-once. */
const SECRET_IDEMPOTENCY_KEY = {
  type: "string",
  minLength: 1,
  maxLength: 255,
  pattern: "^[\\x21\\x23-\\x5b\\x5d-\\x7e]+$",
  description:
    'A key you choose for this write, 1 to 255 characters of visible ASCII without " and \\. Send the same key with the same input again, and you get 409 answer-shown-once instead of a second write, with the first answer less its secret, which is shown only once.',
};

/** A company's detail as the company gives it, and as updateCompany takes it. */
const DETAIL = (description: string) => ({ type: "string", description: `${description} Absent when it is not set.` });
const COUNTRY_DETAIL = (description: string) => ({ ...DETAIL(description), pattern: "^[A-Z]{2}$" });
const DETAIL_INPUT = (description: string, maxLength: number) => ({ description: `${description} null takes it away.`, anyOf: [{ type: "string", minLength: 1, maxLength }, { type: "null" }] });
const COUNTRY_INPUT = (description: string) => ({ description: `${description} null takes it away.`, anyOf: [{ type: "string", pattern: "^[A-Z]{2}$" }, { type: "null" }] });

/** What an e-mail address must look like: RFC 6531's, idn-email, with the pattern of one mailbox (packages/contract/src/address.ts). */
const EMAIL = { type: "string", maxLength: 254, format: "idn-email", pattern: MAILBOX_PATTERN };

/** An address that NortFox sends mail to: its local part in ASCII (the owner's rule of 2026-11-09). */
const INVITED_EMAIL = { ...EMAIL, pattern: INVITED_PATTERN };

const COMPANY_SCHEMA = {
  type: "object",
  description: "A company: its id, name, organisation number and tenant id, and its postal and visiting addresses and contact details when they are set.",
  properties: {
    id: { ...UUID, description: "The company's id." },
    name: { type: "string", description: "The company's name." },
    organizationNumber: {
      type: "string",
      pattern: "^[0-9]{6}-[0-9]{4}$",
      description: "The organisation number: ten digits with a hyphen after the sixth. For a sole trader it is the owner's personal identity number.",
    },
    databaseNumber: { type: "integer", minimum: 1, maximum: 2147483647, description: "The company's number for programs, its tenant id. It never changes." },
    address: DETAIL("Adress: the postal address's street or box line."),
    zipCode: DETAIL("Postnummer: the postal address's postal code."),
    city: DETAIL("Ort: the postal address's town."),
    countryCode: COUNTRY_DETAIL("Land: the postal address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE."),
    visitAddress: DETAIL("Besöksadress: the visiting address's street."),
    visitZipCode: DETAIL("The visiting address's postal code."),
    visitCity: DETAIL("The visiting address's town."),
    visitCountryCode: COUNTRY_DETAIL("The visiting address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE."),
    phone: DETAIL("Telefon: the company's phone number."),
    email: DETAIL("E-post: the company's e-mail address."),
  },
  required: ["id", "name", "organizationNumber", "databaseNumber"],
  additionalProperties: false,
};

const SYS_ADMIN = {
  type: "string",
  enum: ["owner", "admin"],
  description:
    "Systemadministratör: owner, the person who made the company, or admin, a member made system administrator later. Both hold the same rights, and neither gives work rights by itself.",
};

const IDLE_TIMEOUT = {
  type: "integer",
  enum: [15, 30, 60, 120, 480],
  description: "Utloggning efter inaktivitet, in whole minutes: 15, 30, 60, 120 (2 hours, the default) or 480 (8 hours).",
};

const PROGRAM = {
  type: "string",
  enum: ["bookkeeping", "approval-read", "read", "auditor"],
  description: "A program: bookkeeping (Bokföring), approval-read (Bokföring - Attest & Läs), read (Läs) or auditor (Revisor).",
};

/** A time in ISO 8601 with Z, as z.iso.datetime() writes its schema. */
const DATE_TIME = {
  type: "string",
  format: "date-time",
  pattern:
    "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z))$",
};

const ROLE = {
  type: "string",
  enum: ["owner", "admin", "bookkeeper", "approver", "viewer", "auditor"],
  description:
    "One of the plan's six roles: owner or admin, a system administrator's level; bookkeeper, Bokföring with Full behörighet; approver, Bokföring - Attest & Läs; viewer, Läs; auditor, Revisor.",
};

const PROGRAM_GRANT = {
  type: "object",
  properties: {
    program: PROGRAM,
    permissions: { type: "array", items: { type: "string" }, description: "The rights the grant holds, as the catalogue's permission keys, in the catalogue's order." },
    full: { type: "boolean", description: "Full behörighet: whether the grant holds every right of its program's Full behörighet, which a grant gets by default." },
    grantedAt: { ...DATE_TIME, description: "When the program was granted." },
    expiresAt: {
      description: "When the grant ends by itself, with no action by anyone: a Revisor grant 30 days after it was granted. From then on it gives nothing. Absent for a grant with no end.",
      ...DATE_TIME,
    },
  },
  required: ["program", "permissions", "full", "grantedAt"],
  additionalProperties: false,
  description: "Program: a program granted to a member, with the rights the grant holds.",
};

const PROGRAM_ADMIN = {
  type: "object",
  properties: { program: PROGRAM },
  required: ["program"],
  additionalProperties: false,
  description: "Programadministratör: the member grants, narrows and removes this program, and its Rapporter and Register/Övrigt rights.",
};

/** The fields of a membership, in their order, without its id, its company and its person. */
const MEMBERSHIP_FIELDS = {
  status: { type: "string", enum: ["invited", "active", "inactive", "removed", "left"], description: "invited, active, inactive, removed or left." },
  adminLevel: SYS_ADMIN,
  idleTimeout: IDLE_TIMEOUT,
  workEmail: {
    type: "string",
    description:
      "The person's work e-mail address in this company, where its notices go. Every active and inactive member has one. An invited member has one only when updateUser gave it, and accepting the invitation sets it to the invitation's address. A removed, a left or a disconnected member has none.",
  },
  workPhone: { type: "string", description: "The person's work phone number in this company. Absent when none is set." },
  roles: {
    type: "array",
    items: ROLE,
    description:
      "The roles the member holds now, in the roles' order: owner or admin by the admin level, bookkeeper by a Bokföring grant with Full behörighet, and approver, viewer and auditor by a grant of their program that has not ended.",
  },
  programs: { type: "array", items: PROGRAM_GRANT, description: "The member's program grants as they are now, in the catalogue's order, also one that has ended." },
  programsAdministered: { type: "array", items: PROGRAM_ADMIN, description: "The programs the member administers, in the catalogue's order." },
};

const MEMBERSHIP_IDS = {
  id: { ...UUID, description: "The membership's id: the member's id in the company, which the paths of /v1/users take as memberId." },
  companyId: { ...UUID, description: "The company's id." },
  userId: { description: "The person's id. Absent while the membership is invited.", ...UUID },
};

const MEMBERSHIP = {
  type: "object",
  properties: { ...MEMBERSHIP_IDS, ...MEMBERSHIP_FIELDS },
  required: ["id", "companyId", "status", "idleTimeout", "roles", "programs", "programsAdministered"],
  additionalProperties: false,
  description:
    "Användare in one company: a person's membership there, with its status, the system administrator's level, the idle logout, the work contacts, the roles, the program grants and the programs administered.",
};

const MEMBER = {
  type: "object",
  properties: { ...MEMBERSHIP_IDS, name: { type: "string", description: "The person's name; for an invited member, the name the latest invitation was sent to. Absent for an invited member with no invitation." }, ...MEMBERSHIP_FIELDS },
  required: ["id", "companyId", "status", "idleTimeout", "roles", "programs", "programsAdministered"],
  additionalProperties: false,
  description:
    "Användare: a member of the company, by the membership's id, with the person's name, the status, the system administrator's level, the idle logout, the work contacts, the roles, the program grants and the programs administered. " +
    "A program administrator sees only the grants and the administration of the programs they administer, and the roles those give.",
};

/** A company as the company lists give it: what names it, and no detail. */
const COMPANY_SUMMARY = {
  type: "object",
  description: "A company as the company lists give it: its id, name, organisation number and tenant id. getCompany gives its addresses and contact details.",
  properties: {
    id: COMPANY_SCHEMA.properties.id,
    name: COMPANY_SCHEMA.properties.name,
    organizationNumber: COMPANY_SCHEMA.properties.organizationNumber,
    databaseNumber: COMPANY_SCHEMA.properties.databaseNumber,
  },
  required: ["id", "name", "organizationNumber", "databaseNumber"],
  additionalProperties: false,
};

const COMPANY_CHOICE = {
  type: "object",
  properties: { company: COMPANY_SUMMARY, adminLevel: SYS_ADMIN },
  required: ["company"],
  additionalProperties: false,
  description: "A company where the person is an active member, with the person's system administrator's level there when they have one.",
};

const SESSION = {
  type: "object",
  properties: {
    user: USER,
    company: COMPANY_SCHEMA,
    method: {
      type: "string",
      enum: ["password-email", "password-personnummer", "bankid", "oidc"],
      description:
        "How the session signed in: password-email or password-personnummer, with the password and its second step; bankid, with BankID; or oidc, with an OIDC provider's account. " +
        "Only a session whose method is bankid may give a BankID verification.",
    },
    idleTimeout: {
      type: "integer",
      enum: [15, 30, 60, 120, 480],
      description:
        "The idle time in force for the session, in whole minutes: the session ends after so long without a request. " +
        "It is the membership's Utloggning efter inaktivitet while the session works in a company, and 120 while it works in none; a session from a BankID login has at most 120.",
    },
  },
  required: ["user", "method", "idleTimeout"],
  additionalProperties: false,
  description: "The browser's session: the person it signed in, how, the company it works in once one is chosen, and its idle time.",
};

const WORK_EMAIL = {
  ...INVITED_EMAIL,
  description:
    "The work e-mail address in this company. It is required, so null is refused: it can be changed but not taken away. " +
    "A disconnect sends the member's new invitation to it, so its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.",
};

const WORK_PHONE = { anyOf: [{ type: "string", minLength: 1, maxLength: 50 }, { type: "null" }], description: "The work phone number in this company, or null for none." };

/** The tools of the companies and of the person's own memberships, as tools/list gives them. */
const COMPANY_TOOLS = [
  {
    name: "createCompany",
    title: "Create a company",
    description: "Creates a company and makes you its owner. Its organisation number never changes.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: 200, description: "The company's name, on one line." },
        organizationNumber: { type: "string", pattern: "^[0-9]{6}-[0-9]{4}$", description: "The organisation number: ten digits with a hyphen after the sixth." },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["name", "organizationNumber", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: COMPANY_SCHEMA,
    annotations: { readOnlyHint: false },
  },
  {
    name: "listCompanies",
    title: "List your companies",
    description: "Lists the companies where you are an active member, with your system administrator's level in each. Through a token it lists the token's company alone.",
    inputSchema: {
      type: "object",
      properties: {
        query: { description: "A part of the company's name, in any letter case, or of its organisation number, with or without the hyphen.", type: "string", minLength: 1, maxLength: 200 },
        limit: { type: "integer", default: 100, description: "How many items a page holds: from 1 to 500. Any other whole number gives 100." },
        cursor: { description: "Where the page starts: the nextCursor of the page before. Leave it out for the first page.", type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        items: { type: "array", items: COMPANY_CHOICE, description: "The items of this page, in the list's order." },
        nextCursor: { description: "Where the next page starts. It is absent on the last page.", type: "string" },
        total: { type: "integer", minimum: 0, maximum: 9007199254740991, description: "How many items the whole list holds." },
      },
      required: ["items", "total"],
      additionalProperties: false,
      description: "A page of the list.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "listRecentCompanies",
    title: "List your recent companies",
    description: "Gives the three companies you chose last, where you are still an active member. It needs a browser session, so this tool refuses a call that comes with a token.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: { companies: { maxItems: 3, type: "array", items: COMPANY_CHOICE, description: "The companies, the latest chosen first." } },
      required: ["companies"],
      additionalProperties: false,
      description: "The three companies the person chose last, where the person is still an active member.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "selectCompany",
    title: "Choose the company",
    description: "Chooses the browser session's company. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: { companyId: { ...UUID, description: "The id of the company to work in." }, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["companyId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: SESSION,
    annotations: { readOnlyHint: false },
  },
  {
    name: "updateMyMembership",
    title: "Change your membership",
    description: "Changes your own work e-mail address, work phone number and idle logout in a company where you are an active member. Through a token, only in the token's company.",
    inputSchema: {
      type: "object",
      properties: {
        companyId: { ...UUID, description: "The company's id." },
        workEmail: WORK_EMAIL,
        workPhone: WORK_PHONE,
        idleTimeout: IDLE_TIMEOUT,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["companyId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: MEMBERSHIP,
    annotations: { readOnlyHint: false },
  },
  {
    name: "updateCompany",
    title: "Change the company",
    description: "Changes the company you work in: its name, its addresses, its phone number and its e-mail address. Its organisation number never changes.",
    inputSchema: {
      type: "object",
      properties: {
        name: { description: "The company's name, on one line.", type: "string", minLength: 1, maxLength: 200 },
        address: DETAIL_INPUT("Adress: the postal address's street or box line.", 200),
        zipCode: DETAIL_INPUT("Postnummer: the postal address's postal code.", 20),
        city: DETAIL_INPUT("Ort: the postal address's town.", 100),
        countryCode: COUNTRY_INPUT("Land: the postal address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE."),
        visitAddress: DETAIL_INPUT("Besöksadress: the visiting address's street.", 200),
        visitZipCode: DETAIL_INPUT("The visiting address's postal code.", 20),
        visitCity: DETAIL_INPUT("The visiting address's town.", 100),
        visitCountryCode: COUNTRY_INPUT("The visiting address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE."),
        phone: DETAIL_INPUT("Telefon: the company's phone number.", 50),
        email: { description: "E-post: the company's e-mail address. null takes it away.", anyOf: [EMAIL, { type: "null" }] },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: COMPANY_SCHEMA,
    annotations: { readOnlyHint: false },
  },
];

const PERMISSION_KEY = {
  type: "string",
  enum: CATALOGUE_PERMISSIONS.map((permission) => permission.key),
  description: "A permission of the catalogue, by its key, such as vouchers.view (Verifikationer) or vouchers.book (Bokför).",
};

const RIGHT_KEY = {
  type: "string",
  enum: CATALOGUE_PERMISSIONS.filter((permission) => permission.group === "reports" || permission.group === "register").map((permission) => permission.key),
  description:
    "A Rapporter or Register/Övrigt right of the catalogue, by its key, such as reports.vat (Momsrapport) or register.sie-export (Sie-export). A right of a program's own group, such as vouchers.view, is not one.",
};

const GROUP_KEY = {
  type: "string",
  enum: ["vouchers", "supplier-invoices", "reports", "register"],
  description:
    "A group of the catalogue, by its key: vouchers (Verifikationer), supplier-invoices (Leverantörsfakturor), reports (Rapporter) or register (Register/Övrigt).",
};

/** The member that a path names, and a program as a path names it. */
const MEMBER_ID = { ...UUID, description: "The member's id: the membership's id, Membership.id." };
const PROGRAM_PARAMETER = { type: "string", enum: ["bookkeeping", "approval-read", "read", "auditor"], description: "The program: bookkeeping, approval-read, read or auditor." };

/** A grant's rights as a change gives them. */
const GRANT_PERMISSIONS = (description: string) => ({ maxItems: 64, type: "array", items: PERMISSION_KEY, description });
const GRANT_RIGHTS = "The rights the grant holds: the program's own, its Rapporter and its Register/Övrigt rights, as the catalogue's keys.";

/** The tools of the catalogue and of the company's users, as tools/list gives them. */
const USER_TOOLS = [
  {
    name: "listPermissions",
    title: "List the permissions",
    description: "Gives the permission catalogue: the roles, the programs with their sets, the groups and every permission in order, with the view and manual-only marks.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: {
        roles: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: ROLE,
              adminLevel: SYS_ADMIN,
              program: PROGRAM,
              full: { description: "For a program's role: whether only a grant with Full behörighet makes it, as for bookkeeper.", type: "boolean" },
            },
            required: ["key"],
            additionalProperties: false,
            description:
              "One of the plan's six roles, as a set in this model: owner and admin by the admin level that adminLevel names; the other four by a grant of the program that program names, with Full behörighet when full is true.",
          },
          description: "The plan's six roles, in their order.",
        },
        programs: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: PROGRAM,
              label: { type: "string", description: "The program's words on the screen, such as Bokföring." },
              lifetimeDays: {
                description: "The days after which a grant of the program ends by itself: 30 for Revisor. Absent for a program whose grant has no end.",
                type: "integer",
                minimum: 1,
                maximum: 9007199254740991,
              },
              permissions: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    key: PERMISSION_KEY,
                    full: { type: "boolean", description: "Whether Full behörighet holds it. A permission that it does not hold is only switched on by hand." },
                  },
                  required: ["key", "full"],
                  additionalProperties: false,
                },
                description: "The program's set: every permission a grant of it may hold, in the catalogue's order.",
              },
            },
            required: ["key", "label", "permissions"],
            additionalProperties: false,
            description: "Program: a program of the catalogue, with its screen words, its end, and its set.",
          },
          description: "The programs, in the catalogue's order.",
        },
        groups: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: GROUP_KEY,
              kind: {
                type: "string",
                enum: ["program", "reports", "register"],
                description: "program, for a Bokföring group of a program's own rights; reports, for Rapporter; or register, for Register/Övrigt.",
              },
              label: { type: "string", description: "The group's words on the screen, such as Verifikationer." },
            },
            required: ["key", "kind", "label"],
            additionalProperties: false,
            description: "A group of permissions, with its kind and its screen words.",
          },
          description: "The groups, in the catalogue's order.",
        },
        permissions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: PERMISSION_KEY,
              group: GROUP_KEY,
              label: { type: "string", description: "The permission's words on the screen, such as Bokför." },
              view: { type: "boolean", description: "Whether it is its group's view right, which every other permission of the group needs." },
              manualOnly: { type: "boolean", description: "Whether it is only switched on by hand: Full behörighet never holds it." },
            },
            required: ["key", "group", "label", "view", "manualOnly"],
            additionalProperties: false,
            description: "Behörighet: a permission of the catalogue, with its group, its screen words and its marks.",
          },
          description: "Every permission, in the catalogue's order.",
        },
      },
      required: ["roles", "programs", "groups", "permissions"],
      additionalProperties: false,
      description: "The permission catalogue: the roles, the programs with their sets, the groups and the permissions, in order.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "listUsers",
    title: "List the users",
    description: "Lists the users of the company you work in, with their status, admin level and programs. A program administrator sees only the programs they administer.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", default: 100, description: "How many items a page holds: from 1 to 500. Any other whole number gives 100." },
        cursor: { description: "Where the page starts: the nextCursor of the page before. Leave it out for the first page.", type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        items: { type: "array", items: MEMBER, description: "The items of this page, in the list's order." },
        nextCursor: { description: "Where the next page starts. It is absent on the last page.", type: "string" },
        total: { type: "integer", minimum: 0, maximum: 9007199254740991, description: "How many items the whole list holds." },
      },
      required: ["items", "total"],
      additionalProperties: false,
      description: "A page of the list.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "getUser",
    title: "Read a user",
    description: "Gives one user of the company you work in, by the member's id.",
    inputSchema: { type: "object", properties: { memberId: MEMBER_ID }, required: ["memberId"], additionalProperties: false },
    outputSchema: MEMBER,
    annotations: { readOnlyHint: true },
  },
  {
    name: "updateUser",
    title: "Change a user",
    description:
      "Changes a user of the company you work in: whether they are active, their system administrator's level, the programs they administer, their idle logout and their work contacts.",
    inputSchema: {
      type: "object",
      properties: {
        memberId: MEMBER_ID,
        active: {
          description: "Aktiv användare: true lets the member work in the company, false stops it, and keeps their rights. An invited member has not accepted yet, and takes neither.",
          type: "boolean",
        },
        adminLevel: {
          description: "admin makes the member a system administrator, or keeps the level of one; null makes them no longer one. Only creating a company gives the owner's level.",
          anyOf: [{ type: "string", enum: ["admin"] }, { type: "null" }],
        },
        programsAdministered: {
          description: "Every program the member administers, Programadministratör: the list replaces the one there was.",
          maxItems: 4,
          type: "array",
          items: PROGRAM_ADMIN,
        },
        idleTimeout: IDLE_TIMEOUT,
        workEmail: WORK_EMAIL,
        workPhone: WORK_PHONE,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["memberId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: MEMBER,
    annotations: { readOnlyHint: false },
  },
  {
    name: "removeUser",
    title: "Remove a user",
    description: "Removes a user from the company you work in, and revokes their API tokens there. You cannot remove yourself.",
    inputSchema: { type: "object", properties: { memberId: MEMBER_ID, idempotencyKey: IDEMPOTENCY_KEY }, required: ["memberId", "idempotencyKey"], additionalProperties: false },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "assignProgram",
    title: "Grant a program",
    description: "Grants a program to a user of the company you work in, with Full behörighet or with a list of its rights.",
    inputSchema: {
      type: "object",
      properties: {
        memberId: MEMBER_ID,
        program: PROGRAM_PARAMETER,
        full: { description: "Full behörighet: every right of the program's Full behörighet.", type: "boolean", const: true },
        permissions: GRANT_PERMISSIONS(GRANT_RIGHTS),
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["memberId", "program", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: PROGRAM_GRANT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "removeProgram",
    title: "Remove a program",
    description: "Takes a program from a user of the company you work in.",
    inputSchema: {
      type: "object",
      properties: { memberId: MEMBER_ID, program: PROGRAM_PARAMETER, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["memberId", "program", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "moveProgram",
    title: "Move a program",
    description: "Moves a program from one user of the company you work in to another, narrowed first if you give a list of its rights.",
    inputSchema: {
      type: "object",
      properties: {
        memberId: MEMBER_ID,
        program: PROGRAM_PARAMETER,
        targetMemberId: { ...UUID, description: "The member who gets the grant, by the membership's id." },
        permissions: GRANT_PERMISSIONS(GRANT_RIGHTS),
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["memberId", "program", "targetMemberId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: PROGRAM_GRANT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "updateUserRights",
    title: "Change a user's rights",
    description: "Sets the Rapporter and Register/Övrigt rights of a user of the company you work in.",
    inputSchema: {
      type: "object",
      properties: {
        memberId: MEMBER_ID,
        permissions: {
          maxItems: 32,
          type: "array",
          items: RIGHT_KEY,
          description: "Every Rapporter and Register/Övrigt right the member is to hold, as the catalogue's keys. A right of a program's own is refused.",
        },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["memberId", "permissions", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        permissions: { type: "array", items: { type: "string" }, description: "The member's Rapporter and Register/Övrigt rights, as the grants hold them now, in the catalogue's order." },
        programs: { type: "array", items: PROGRAM_GRANT, description: "The member's grants as they are now, in the catalogue's order." },
      },
      required: ["permissions", "programs"],
      additionalProperties: false,
      description: "A member's Rapporter and Register/Övrigt rights, and the program grants that hold them.",
    },
    annotations: { readOnlyHint: false },
  },
];

/** The tools of the browser's sign-in and of the person's own operations, as tools/list gives them. */
/** The tools of the invitations, as tools/list gives them, in the registry's order. */
const INVITATION_TOOLS = [
  {
    name: "inviteUser",
    title: "Invite a user",
    description: "Invites a person to the company you work in, with a first name, a last name and an e-mail address: the invitation goes to that address by mail.",
    inputSchema: {
      type: "object",
      properties: {
        firstName: { type: "string", minLength: 1, maxLength: 100, description: "Förnamn: the invited person's first name, on one line, with no space first or last." },
        lastName: { type: "string", minLength: 1, maxLength: 100, description: "Efternamn: the invited person's last name, on one line, with no space first or last." },
        email: {
          ...INVITED_EMAIL,
          description:
            "E-postadress: where the invitation goes, one mailbox. A new identity that accepts takes it as its e-mail address, and the member takes it as the work e-mail address. " +
            "Its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.",
        },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["firstName", "lastName", "email", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: MEMBER,
    annotations: { readOnlyHint: false },
  },
  {
    name: "resendInvitation",
    title: "Send a new invitation",
    description: "Sends a new invitation to a user of the company you work in who has not accepted theirs, and stops the old link.",
    inputSchema: { type: "object", properties: { memberId: MEMBER_ID, idempotencyKey: IDEMPOTENCY_KEY }, required: ["memberId", "idempotencyKey"], additionalProperties: false },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "disconnectUserIdentity",
    title: "Disconnect a user's identity",
    description: "Disconnects the identity of a user of the company you work in, revokes their API tokens there, and sends the user a new invitation that a new or an existing identity may accept.",
    inputSchema: { type: "object", properties: { memberId: MEMBER_ID, idempotencyKey: IDEMPOTENCY_KEY }, required: ["memberId", "idempotencyKey"], additionalProperties: false },
    outputSchema: MEMBER,
    annotations: { readOnlyHint: false },
  },
  {
    name: "getInvitation",
    title: "Read an invitation",
    description: "Reads an invitation by its link. It serves the browser's sign-in, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: { token: { type: "string", pattern: "^nfi_[A-Za-z0-9_-]{43}$", description: "The invitation link's token, from the invitation's mail." } },
      required: ["token"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The whole name the invitation was sent to: the first name, a space and the last name, when the two are known." },
        firstName: { description: "The first name the invitation was sent to. Absent, with lastName, when NortFox knows only the whole name.", type: "string" },
        lastName: { description: "The last name the invitation was sent to. Absent, with firstName, when NortFox knows only the whole name.", type: "string" },
        email: { type: "string", description: "The e-mail address the invitation was sent to. A new identity takes it as its e-mail address." },
        expiresAt: { ...DATE_TIME, description: "When the link stops working: 14 days after the invitation was sent." },
        companyName: { type: "string", description: "The name of the company the invitation is to, as it was when the invitation was sent." },
        inviterName: { type: "string", description: "The name of the system administrator who sent the invitation, as it was then." },
      },
      required: ["name", "email", "expiresAt", "companyName", "inviterName"],
      additionalProperties: false,
      description: "Inbjudan: an invitation to a company, as its link shows it. The link works once, for 14 days, and a newer invitation of the same member stops it.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "acceptInvitation",
    title: "Accept an invitation",
    description: "Accepts an invitation by its link. It serves the browser's sign-in, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", pattern: "^nfi_[A-Za-z0-9_-]{43}$", description: "The invitation link's token, from the invitation's mail." },
        newIdentity: {
          description:
            "Skapa ett nytt NortFox ID: the new identity's first name, last name and password. It takes the invitation's e-mail address. Left out, Koppla ihop med befintligt NortFox ID: the signed-in person accepts.",
          type: "object",
          properties: {
            ...NEW_IDENTITY_NAMES,
            password: { type: "string", description: "The password: 12 to 1024 characters." },
          },
          required: ["firstName", "lastName", "password"],
          additionalProperties: false,
        },
      },
      required: ["token"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        user: USER,
        membership: MEMBERSHIP,
        totpEnrolment: {
          type: "object",
          properties: {
            otpauthUri: {
              type: "string",
              description: "The TOTP secret as an otpauth URI, for an authenticator app: show it as a QR code. The first right code of it confirms it.",
            },
          },
          required: ["otpauthUri"],
          additionalProperties: false,
          description: "A new TOTP secret, which the person adds to an authenticator app.",
        },
      },
      required: ["user", "membership"],
      additionalProperties: false,
      description:
        "An accepted invitation: the person who now holds the membership, and the membership. For a new identity, also its TOTP secret, which no answer gives again: " +
        "the person signs in next, with the password and a code. The TOTP enrolment is absent when the signed-in identity accepted.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "leaveCompany",
    title: "Leave a company",
    description: "Leaves a company where you are an active member, and revokes your API tokens there. Only a new invitation lets you back. Through a token, only the token's company.",
    inputSchema: {
      type: "object",
      properties: { companyId: { ...UUID, description: "The company's id." }, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["companyId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** A scope, as a list of scopes holds it. */
const SCOPE = {
  type: "string",
  enum: [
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
  description:
    "A scope: what a token may be used for. Each operation that a token may call names one. companyinformation and profile are the established API's, as are the scopes that no operation names yet; companies, users, tokens and integrations are NortFox's own. A name is case-sensitive.",
};

/** The scopes of the compatible API's clients (CLIENT_SCOPES). */
const CLIENT_SCOPE_NAMES = [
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
];

/** A scope that a consent holds: those of SCOPE, then those of CLIENT_SCOPE_NAMES that it lacks. */
const CONSENT_SCOPE = {
  type: "string",
  enum: [...SCOPE.enum, ...CLIENT_SCOPE_NAMES.filter((scope) => !SCOPE.enum.includes(scope))],
  description: "A scope that a consent holds: one of an MCP client's scopes, or of a compatible client's. A name is case-sensitive.",
};

/** An API token's fields, as the lists and createApiToken give them. */
const API_TOKEN_FIELDS = {
  id: { ...UUID, description: "The token's id, which revokeApiToken takes." },
  name: { type: "string", description: "The token's name, which its maker gave it." },
  scopes: { type: "array", items: SCOPE, description: "The token's scopes, each once, in the order of the list of scopes." },
  userId: { ...UUID, description: "The person the token acts as: the one who made it." },
  createdAt: { ...DATE_TIME, description: "When the token was made." },
};

const TOKEN_TOOLS = [
  {
    name: "createApiToken",
    title: "Create an API token",
    description: "Makes an API token. It needs a browser session, so this tool refuses a call that comes with a token.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: 100, description: "The token's name, on one line, so its maker knows it again." },
        scopes: {
          minItems: 1,
          maxItems: 18,
          type: "array",
          items: SCOPE,
          description: "The token's scopes, one or more, each by its exact name. Each is kept once, in the order of the list of scopes.",
        },
        idempotencyKey: SECRET_IDEMPOTENCY_KEY,
      },
      required: ["name", "scopes", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        ...API_TOKEN_FIELDS,
        token: {
          type: "string",
          description: "The token, nft_ and 43 characters: send it as Authorization: Bearer <token>. It is shown once, in this answer, and the server keeps only its hash.",
        },
      },
      required: ["id", "name", "scopes", "userId", "createdAt", "token"],
      additionalProperties: false,
      description: "A new API token: its facts, and the token itself, which no other answer gives.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "listApiTokens",
    title: "List the API tokens",
    description: "Lists the live API tokens of the company you work in: your own, or every one for a system administrator.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", default: 100, description: "How many items a page holds: from 1 to 500. Any other whole number gives 100." },
        cursor: { description: "Where the page starts: the nextCursor of the page before. Leave it out for the first page.", type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: API_TOKEN_FIELDS,
            required: ["id", "name", "scopes", "userId", "createdAt"],
            additionalProperties: false,
            description: "An API token of the company, without the token itself, which only the answer of createApiToken gives.",
          },
          description: "The items of this page, in the list's order.",
        },
        nextCursor: { description: "Where the next page starts. It is absent on the last page.", type: "string" },
        total: { type: "integer", minimum: 0, maximum: 9007199254740991, description: "How many items the whole list holds." },
      },
      required: ["items", "total"],
      additionalProperties: false,
      description: "A page of the list.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "revokeApiToken",
    title: "Revoke an API token",
    description: "Revokes an API token of the company you work in: your own, or any for a system administrator.",
    inputSchema: {
      type: "object",
      properties: { tokenId: { ...UUID, description: "The token's id." }, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["tokenId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** An authorization request's id, as the tools of the person's step take it. */
const REQUEST_ID = {
  type: "string",
  pattern: "^nf[qw]_[A-Za-z0-9_-]{43}$",
  description:
    "The authorization request's id, from the query of the web app's page /oauth/authorize: nfq_ and 43 characters for an MCP client's request, and nfw_ and 43 for a compatible client's.",
};

/** The redirect back to the client, which ends its authorization request. */
const AUTHORIZATION_REDIRECT = {
  type: "object",
  properties: {
    redirectTo: {
      type: "string",
      description:
        "The client's redirect URI with the answer's parameters after its own query: code, and state when the request gave one; or error=access_denied and state. " +
        "An MCP client's names iss, the issuer, too, and a compatible client's gives error_description when NortFox refused what the person approved. " +
        "Send the browser there. It is shown once: the code works once, for 10 minutes, and the state is the client's own value, which binds the answer to its request.",
    },
  },
  required: ["redirectTo"],
  additionalProperties: false,
  description: "Where the browser goes back to the client, with the answer to its authorization request.",
};

/** The tools of the person's step of a client's login, which refuse every call, as tools/list gives them. */
const AUTHORIZATION_STEP_TOOLS = [
  {
    name: "getAuthorizationRequest",
    title: "Read an authorization request",
    description: "Reads a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: { type: "object", properties: { requestId: REQUEST_ID }, required: ["requestId"], additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["mcp", "compatible"],
          description: "mcp for an MCP client's request, and compatible for one of a client of the compatible API.",
        },
        clientName: { type: "string", description: "The client's name: an MCP client's as it registered itself, and a compatible client's as its company registered it." },
        redirectHost: { type: "string", description: "The host of the redirect URI that the browser goes back to, without its port: where the code goes." },
        scopes: {
          type: "array",
          items: CONSENT_SCOPE,
          description:
            "The scopes the client asks for, each once: an MCP client's in the order of the list of scopes, every scope when it named none; a compatible client's in the order it asked for them.",
        },
        serviceAccount: {
          type: "boolean",
          description:
            "Whether a compatible client asks for its service account in the company, which acts as the client itself, and not for a consent that acts as the person. False for an MCP client.",
        },
        companies: { type: "array", items: COMPANY_SUMMARY, description: "The companies where the person is an active member, by name: the approval takes one of them." },
      },
      required: ["kind", "clientName", "redirectHost", "scopes", "serviceAccount", "companies"],
      additionalProperties: false,
      description: "A client's authorization request, as the person's step shows it: the client, where the browser goes back to, the scopes asked, and the companies to choose from.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "approveAuthorizationRequest",
    title: "Approve an authorization request",
    description: "Approves a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client can never approve its own consent.",
    inputSchema: {
      type: "object",
      properties: {
        requestId: REQUEST_ID,
        companyId: { ...UUID, description: "The id of the company the client works in: one where the person is an active member." },
        scopes: {
          minItems: 1,
          maxItems: 31,
          type: "array",
          items: CONSENT_SCOPE,
          description:
            "The scopes the person approves. For an MCP client: one or more of those the request asks for, each kept once, in the order of the list of scopes. " +
            "For a compatible client: exactly those it asks for, each once, in any order; the consent keeps the order it asked in.",
        },
        idempotencyKey: SECRET_IDEMPOTENCY_KEY,
      },
      required: ["requestId", "companyId", "scopes", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: AUTHORIZATION_REDIRECT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "denyAuthorizationRequest",
    title: "Deny an authorization request",
    description: "Denies a client's authorization request. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: { requestId: REQUEST_ID, idempotencyKey: SECRET_IDEMPOTENCY_KEY },
      required: ["requestId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: AUTHORIZATION_REDIRECT,
    annotations: { readOnlyHint: false },
  },
];

/** The tools of the consents of the MCP clients and the compatible clients, as tools/list gives them. */
const CONSENT_TOOLS = [
  {
    name: "listConsents",
    title: "List the consents",
    description: "Lists the live consents of MCP clients and compatible clients in the company you work in: your own, or every one for a system administrator.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", default: 100, description: "How many items a page holds: from 1 to 500. Any other whole number gives 100." },
        cursor: { description: "Where the page starts: the nextCursor of the page before. Leave it out for the first page.", type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { ...UUID, description: "The consent's id, which revokeConsent takes." },
              kind: {
                type: "string",
                enum: ["mcp", "user", "serviceAccount"],
                description:
                  "mcp for an MCP client's consent; user for a compatible client's that acts as the person who gave it; serviceAccount for a compatible client's service account in the company, which acts as the client itself.",
              },
              client: {
                type: "object",
                properties: {
                  clientId: {
                    type: "string",
                    description:
                      "The client's id. It is public: an MCP client's, nfk_ and 22 characters, which it registered itself with, or a compatible client's, nfg_ and 8 letters and digits.",
                  },
                  clientName: { type: "string", description: "The client's name: an MCP client's as it registered itself, a compatible client's as its system administrator gave it." },
                },
                required: ["clientId", "clientName"],
                additionalProperties: false,
                description:
                  "The client of a consent: an MCP client, a program that logs in to /mcp through NortFox's OAuth 2.1 server, or a client of the compatible API, which any company may have registered.",
              },
              scopes: {
                type: "array",
                items: CONSENT_SCOPE,
                description: "The scopes approved, each once: an MCP client's in the order of the list of scopes, a compatible client's in the order the client asked for them.",
              },
              userId: {
                ...UUID,
                description: "The person who approved them: the one the client's tokens act as, for the kinds mcp and user, or the one who activated the service account.",
              },
              approvedAt: { ...DATE_TIME, description: "When the person approved them." },
            },
            required: ["id", "kind", "client", "scopes", "userId", "approvedAt"],
            additionalProperties: false,
            description: "A consent: the scopes a person approved for one client in one company, who approved them and when, and its kind.",
          },
          description: "The items of this page, in the list's order.",
        },
        nextCursor: { description: "Where the next page starts. It is absent on the last page.", type: "string" },
        total: { type: "integer", minimum: 0, maximum: 9007199254740991, description: "How many items the whole list holds." },
      },
      required: ["items", "total"],
      additionalProperties: false,
      description: "A page of the list.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "revokeConsent",
    title: "Revoke a consent",
    description: "Revokes a consent of an MCP client or a compatible client in the company you work in: your own, or any for a system administrator.",
    inputSchema: {
      type: "object",
      properties: { consentId: { ...UUID, description: "The consent's id." }, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["consentId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** A scope that a client of the compatible API may register. */
const CLIENT_SCOPE = {
  type: "string",
  enum: CLIENT_SCOPE_NAMES,
  description:
    "A scope that a client of the compatible API may register and ask for: a scope name of the established API. A name for a module that NortFox does not have yet grants nothing. A name is case-sensitive.",
};

/** A client's id, as a path takes it. */
const CLIENT_ID = { type: "string", pattern: "^nfg_[A-Za-z0-9]{8}$", description: "The client's id, nfg_ and 8 letters and digits." };

/** The facts of a client that its system administrator gives and changes. */
const CLIENT_NAME = { type: "string", minLength: 1, maxLength: 100, description: "The client's name, on one line, which the people who activate it see." };
const REDIRECT_URI = {
  type: "string",
  description:
    "The one redirect URI: https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters. The authorization step sends the browser only here.",
};
const CLIENT_SCOPES_INPUT = {
  minItems: 1,
  maxItems: 27,
  type: "array",
  items: CLIENT_SCOPE,
  description: "The scopes the client may ask for, one or more, each by its exact name. Each is kept once, in the order of the list of client scopes.",
};
const PKCE_REQUIRED = { type: "boolean", description: "Whether the client must send a PKCE challenge at the authorization step." };
const SERVICE_ACCOUNTS_ALLOWED = { type: "boolean", description: "Whether a company may activate the client as a service account, which acts as the client itself and as no person." };

/** A client's fields, as the answers give them. */
const CLIENT_FIELDS = {
  clientId: { type: "string", pattern: "^nfg_[A-Za-z0-9]{8}$", description: "The client's id, nfg_ and 8 letters and digits, which NortFox gave it. It is public, and never changes." },
  name: CLIENT_NAME,
  redirectUri: REDIRECT_URI,
  scopes: { type: "array", items: CLIENT_SCOPE, description: "The scopes the client may ask for, each once, in the order of the list of client scopes." },
  pkceRequired: PKCE_REQUIRED,
  serviceAccountsAllowed: SERVICE_ACCOUNTS_ALLOWED,
  createdAt: { ...DATE_TIME, description: "When the client was registered." },
};

const CLIENT_REQUIRED = ["clientId", "name", "redirectUri", "scopes", "pkceRequired", "serviceAccountsAllowed", "createdAt"];

/** A client as the answers give it, without its secret. */
const CLIENT = {
  type: "object",
  properties: CLIENT_FIELDS,
  required: CLIENT_REQUIRED,
  additionalProperties: false,
  description: "A client of the compatible API, registered in the company: a program that logs in with its client id and its secret. No answer but two gives the secret.",
};

/** A client with its secret, shown once. */
const NEW_CLIENT = {
  type: "object",
  properties: {
    ...CLIENT_FIELDS,
    clientSecret: {
      type: "string",
      pattern: "^nfx_[A-Za-z0-9]{28}$",
      description:
        "The client's secret, nfx_ and 28 letters and digits: the program sends it with its client id in HTTP Basic. It is shown once, in this answer, and the server keeps only its hash.",
    },
  },
  required: [...CLIENT_REQUIRED, "clientSecret"],
  additionalProperties: false,
  description: "A client with its secret, which only the answers of createClient and rotateClientSecret give.",
};

/** The tools of the compatible API's clients, as tools/list gives them: registering one and a new secret need a browser session. */
const CLIENT_TOOLS = [
  {
    name: "createClient",
    title: "Register a client",
    description: "Registers a client of the compatible API. It needs a browser session, so this tool refuses a call that comes with a token.",
    inputSchema: {
      type: "object",
      properties: {
        name: CLIENT_NAME,
        redirectUri: REDIRECT_URI,
        scopes: CLIENT_SCOPES_INPUT,
        pkceRequired: PKCE_REQUIRED,
        serviceAccountsAllowed: SERVICE_ACCOUNTS_ALLOWED,
        idempotencyKey: SECRET_IDEMPOTENCY_KEY,
      },
      required: ["name", "redirectUri", "scopes", "pkceRequired", "serviceAccountsAllowed", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NEW_CLIENT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "listClients",
    title: "List the clients",
    description: "Lists the clients of the compatible API that the company you work in registered, without their secrets.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", default: 100, description: "How many items a page holds: from 1 to 500. Any other whole number gives 100." },
        cursor: { description: "Where the page starts: the nextCursor of the page before. Leave it out for the first page.", type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        items: { type: "array", items: CLIENT, description: "The items of this page, in the list's order." },
        nextCursor: { description: "Where the next page starts. It is absent on the last page.", type: "string" },
        total: { type: "integer", minimum: 0, maximum: 9007199254740991, description: "How many items the whole list holds." },
      },
      required: ["items", "total"],
      additionalProperties: false,
      description: "A page of the list.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "getClient",
    title: "Read a client",
    description: "Gives one client of the compatible API of the company you work in, by its client id, without its secret.",
    inputSchema: { type: "object", properties: { clientId: CLIENT_ID }, required: ["clientId"], additionalProperties: false },
    outputSchema: CLIENT,
    annotations: { readOnlyHint: true },
  },
  {
    name: "updateClient",
    title: "Change a client",
    description: "Changes a client of the compatible API of the company you work in: its name, redirect URI, scopes or settings.",
    inputSchema: {
      type: "object",
      properties: {
        clientId: CLIENT_ID,
        name: CLIENT_NAME,
        redirectUri: REDIRECT_URI,
        scopes: CLIENT_SCOPES_INPUT,
        pkceRequired: PKCE_REQUIRED,
        serviceAccountsAllowed: SERVICE_ACCOUNTS_ALLOWED,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["clientId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: CLIENT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "rotateClientSecret",
    title: "Give a client a new secret",
    description: "Gives a client of the compatible API a new secret. It needs a browser session, so this tool refuses a call that comes with a token.",
    inputSchema: {
      type: "object",
      properties: { clientId: CLIENT_ID, idempotencyKey: SECRET_IDEMPOTENCY_KEY },
      required: ["clientId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NEW_CLIENT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "deleteClient",
    title: "Delete a client",
    description: "Deletes a client of the compatible API of the company you work in. Every token it gave stops, in every company.",
    inputSchema: {
      type: "object",
      properties: { clientId: CLIENT_ID, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["clientId", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** A new personal e-mail address that waits for its code. */
const EMAIL_CHANGE = {
  type: "object",
  properties: {
    email: { type: "string", description: "The new personal e-mail address, which the code was sent to." },
    expiresAt: { ...DATE_TIME, description: "When the code stops working: 20 minutes after it was sent." },
  },
  required: ["email", "expiresAt"],
  additionalProperties: false,
  description: "A new personal e-mail address that waits for its code: it takes the place of the person's address only once confirmPersonalEmail takes the code.",
};

/** An account of an OIDC provider linked to the person's NortFox ID. */
const OIDC_LINK = {
  type: "object",
  properties: {
    provider: { type: "string", description: "The provider's id, as the install's providers file names it." },
    name: { type: "string", description: "The provider's name, such as Google. A provider that the install's providers file no longer names has its id as its name." },
    kind: {
      type: "string",
      enum: ["google", "microsoft", "apple", "oidc"],
      description: "The kind of provider: google, microsoft or apple for a preset, and oidc for a provider of the install's own, or one that the providers file no longer names.",
    },
    accountLabel: {
      type: "string",
      description:
        "The linked account as the person knows it, when the link was made: the e-mail address, or else the preferred_username, of the ID token, or else of the provider's UserInfo; or else the subject. It never finds an account.",
    },
    linkedAt: { ...DATE_TIME, description: "When the account was linked." },
  },
  required: ["provider", "name", "kind", "accountLabel", "linkedAt"],
  additionalProperties: false,
  description: "An account of an OIDC provider that is linked to the person's NortFox ID: the person signs in with it.",
};

const SIGN_IN_TOOLS = [
  {
    name: "completeSetup",
    title: "Make the first identity",
    description: "Makes the first identity of an empty install. It serves the browser's sign-in, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", pattern: "^nfu_[A-Za-z0-9_-]{43}$", description: "The setup link's token, which the install's setup command printed." },
        ...NEW_IDENTITY_NAMES,
        email: {
          ...EMAIL,
          description: "The person's personal e-mail address, one mailbox. No character of it has a case fold other than its lower case, such as ß, ς or ſ. Its local part may be in Unicode.",
        },
        password: { type: "string", description: "The password: 12 to 1024 characters." },
      },
      required: ["token", "firstName", "lastName", "email", "password"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        user: USER,
        totpEnrolment: {
          type: "object",
          properties: {
            otpauthUri: {
              type: "string",
              description: "The TOTP secret as an otpauth URI, for an authenticator app: show it as a QR code. The first right code of it confirms it.",
            },
          },
          required: ["otpauthUri"],
          additionalProperties: false,
          description: "A new TOTP secret, which the person adds to an authenticator app.",
        },
      },
      required: ["user", "totpEnrolment"],
      additionalProperties: false,
      description: "The first identity of the install, with its TOTP enrolment. The person signs in next, with the password and a code.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "loginWithPassword",
    title: "Sign in with a password",
    description: "Signs a browser in with a password. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: {
        identifier: { type: "string", minLength: 1, maxLength: 254, description: "The e-mail address, or the personnummer in 10 or 12 digits." },
        password: { type: "string", minLength: 1, description: "The password." },
        authorizationRequestId: AUTHORIZATION_REQUEST_ID,
      },
      required: ["identifier", "password"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        outcome: {
          type: "string",
          enum: ["signed-in", "totp-required"],
          description: "signed-in: the session cookie is set, on a known device inside its 90 days. totp-required: verifyTotp comes next, with the challenge.",
        },
        challenge: {
          type: "string",
          pattern: CHALLENGE_PATTERN,
          description: "The login challenge, for verifyTotp, when the outcome is totp-required. It works for 20 minutes and for five codes.",
        },
      },
      required: ["outcome"],
      additionalProperties: false,
      description: "What a right password gives: a session, or the TOTP step.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "verifyTotp",
    title: "Give the TOTP code",
    description: "Gives the TOTP code of a browser's sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: {
        challenge: { type: "string", pattern: CHALLENGE_PATTERN, description: "The login challenge that loginWithPassword gave." },
        code: { type: "string", pattern: "^[0-9]{6}$", description: "The six digits of the authenticator app." },
      },
      required: ["challenge", "code"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "logout",
    title: "Sign out",
    description: "Signs a browser out. It serves the browser's session, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: {
        idempotencyKey: {
          type: "string",
          minLength: 1,
          maxLength: 255,
          pattern: "^[\\x21\\x23-\\x5b\\x5d-\\x7e]+$",
          description:
            'A key you choose for this write, 1 to 255 characters of visible ASCII without " and \\. Send the same key with the same input again, and you get the first answer back instead of a second write.',
        },
      },
      required: ["idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "getSession",
    title: "Read the session",
    description: "Reads the browser's session. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: NO_INPUT,
    outputSchema: SESSION,
    annotations: { readOnlyHint: true },
  },
  {
    name: "getMe",
    title: "Read yourself",
    description:
      "Gives the person you act as: their name, e-mail address, language, personnummer and mobile number when set, and how often a sign-in asks for a TOTP code; " +
      "and the company you work in, with your membership and permissions there. Through a token it gives no personnummer and no mobile number.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      properties: {
        user: USER,
        personalIdentityNumber: {
          description: "The person's personnummer, in twelve digits with a hyphen. Absent until one is added, and always through a token.",
          type: "string",
          pattern: "^[0-9]{8}-[0-9]{4}$",
        },
        mobile: { description: "The person's mobile number. Absent when none is set, and always through a token.", type: "string" },
        twoStep: {
          type: "string",
          enum: ["new_device_90_days", "every_login"],
          description: "How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.",
        },
        emailChange: EMAIL_CHANGE,
        oidcLinks: {
          description: "The accounts of OIDC providers linked to the person's NortFox ID, by provider: an empty list when none is. Absent through a token.",
          type: "array",
          items: OIDC_LINK,
        },
        company: COMPANY_SCHEMA,
        membership: MEMBERSHIP,
        permissions: {
          type: "array",
          items: { type: "string" },
          description:
            "The permissions the request holds in that company, in alphabetical order: a member's own, the admin level's, a program administrator's while the member administers a program, and the rights of the member's program grants. " +
            "A session holds those it took when it chose the company, less a right whose grant has ended since. A token holds its person's there now, on every request. " +
            "A service account's token holds those that the operations under its scopes need. " +
            "Empty when the request works in no company.",
        },
      },
      required: ["user", "permissions"],
      additionalProperties: false,
      description:
        "The signed-in person, with their own login data, and the company the request works in with the person's membership and permissions there. " +
        "For a service account of a compatible client, which only the compatible API lets in, it gives the account: as the user, its id, its own number, its client's name, an empty e-mail address and the language sv; " +
        "its company and its permissions; and no twoStep and no membership.",
    },
    annotations: { readOnlyHint: true },
  },
];

/** How often a password sign-in asks for a TOTP code. */
const TWO_STEP = {
  type: "string",
  enum: ["new_device_90_days", "every_login"],
  description: "How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.",
};

/** What a wrong password of a verification costs, in both kinds. */
const PASSWORD_COUNTS =
  "A wrong one gets 422 verification-failed, and counts against the person: after 5 wrong ones in an hour each next one waits, and 100 stop them until the hour has passed. " +
  "It counts in the identity's cap of 100 failed sign-ins in an hour too, and while that cap holds a verification gets 429.";

/** The person's current password, as a verification gives it. */
const CURRENT_PASSWORD = {
  type: "object",
  properties: { password: { type: "string", minLength: 1, description: "The person's current password." } },
  required: ["password"],
  additionalProperties: false,
};

/** The verification of a change of login data that only the password approves. */
const VERIFICATION = {
  ...CURRENT_PASSWORD,
  description: `The verification of a change of login data that only the password approves: the person's current password, sent with the change, which it works for alone. ${PASSWORD_COUNTS}`,
};

/** NortFox's id of a BankID order. */
const BANKID_ORDER_PATTERN = "^nfb_[A-Za-z0-9_-]{43}$";

/** The verification of a change that BankID may approve too: the password, or a BankID order. */
const CHANGE_VERIFICATION = {
  anyOf: [
    CURRENT_PASSWORD,
    {
      type: "object",
      properties: {
        bankIdOrderId: {
          type: "string",
          pattern: BANKID_ORDER_PATTERN,
          description:
            "The id of a BankID order of the person's that startBankIdVerification started for exactly this change, and collectBankIdVerification collected as complete, in a session from a BankID login. It works once, for 10 minutes.",
        },
      },
      required: ["bankIdOrderId"],
      additionalProperties: false,
    },
  ],
  description:
    "The verification of a change of login data that BankID may approve too: the person's current password, or, in a session from a BankID login, a BankID order started for exactly this change. " +
    `It works for that change alone. ${PASSWORD_COUNTS} ` +
    "An order that is pending, failed, for another change, used, past its end or another person's gets 422 verification-failed, and counts as a wrong code does, never in the cap of the sign-in. " +
    "In a session from another sign-in, an order gets 422 bankid-login-required.",
};

/** The person's NortFox ID, as the changes of the person's own login data answer it. */
const PROFILE = {
  type: "object",
  properties: {
    user: USER,
    personalIdentityNumber: { type: "string", pattern: "^[0-9]{8}-[0-9]{4}$", description: "The person's personnummer, in twelve digits with a hyphen. Absent until one is added." },
    mobile: { type: "string", description: "The person's mobile number. Absent when none is set." },
    twoStep: TWO_STEP,
    emailChange: EMAIL_CHANGE,
  },
  required: ["user", "twoStep"],
  additionalProperties: false,
  description: "The signed-in person's NortFox ID: their own login data, and a new personal e-mail address that waits for its code, while one does.",
};

/** What each tool of the person's own login data says of a call that comes with a token: every MCP call does. */
const BROWSER_SESSION = "It needs a browser session, so this tool refuses a call that comes with a token.";

/** The two names that updateMe takes together, also as a BankID order's change. */
const BOTH_NAMES = {
  firstName: {
    description: "The person's first name, on one line, with no space first or last. It comes with lastName, or not at all.",
    type: "string",
    minLength: 1,
    maxLength: 100,
  },
  lastName: {
    description: "The person's last name, on one line, with no space first or last. It comes with firstName, or not at all.",
    type: "string",
    minLength: 1,
    maxLength: 100,
  },
};

/** The six digits of a code that the person types. */
const SIX_DIGITS = (description: string) => ({ type: "string", pattern: "^[0-9]{6}$", description });

/** The tools of the changes of the person's own login data, as tools/list gives them: each refuses every call, which comes with a token. */
const PROFILE_TOOLS = [
  {
    name: "updateMe",
    title: "Change your NortFox ID",
    description: `Changes your own name, personal e-mail address, mobile number and language. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        ...BOTH_NAMES,
        email: {
          ...INVITED_EMAIL,
          description:
            "A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, " +
            "and no character of it has a case fold other than its lower case, such as ß, ς or ſ.",
        },
        mobile: { description: "The person's mobile number, or null for none.", anyOf: [{ type: "string", minLength: 1, maxLength: 50 }, { type: "null" }] },
        language: { description: "Språk: sv (Svenska) or en (English). It applies in every company, and needs no verification.", type: "string", enum: ["sv", "en"] },
        verification: CHANGE_VERIFICATION,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: PROFILE,
    annotations: { readOnlyHint: false },
  },
  {
    name: "confirmPersonalEmail",
    title: "Confirm your new e-mail address",
    description: `Confirms your new personal e-mail address with the code that was sent to it. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: { code: SIX_DIGITS("The six digits that were sent to the new address."), idempotencyKey: IDEMPOTENCY_KEY },
      required: ["code", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: PROFILE,
    annotations: { readOnlyHint: false },
  },
  {
    name: "addPersonalIdentityNumber",
    title: "Add your personnummer",
    description: `Adds your personnummer, once, confirmed with your password. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        personalIdentityNumber: {
          type: "string",
          pattern: "^[0-9]{8}-[0-9]{4}$",
          description:
            "The personnummer, in twelve digits with a hyphen: a date from 1800 to 2099, or a coordination number's day plus 60, and a valid check digit. A number that cannot be one gets 400 bad-format.",
        },
        password: { type: "string", minLength: 1, description: "The person's current password, which confirms the change." },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["personalIdentityNumber", "password", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: PROFILE,
    annotations: { readOnlyHint: false },
  },
  {
    name: "changePassword",
    title: "Change your password",
    description: `Changes your password. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        oldPassword: { type: "string", minLength: 1, description: "The person's current password." },
        newPassword: { type: "string", description: "The new password: 12 to 1024 characters." },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["oldPassword", "newPassword", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "enrolTotp",
    title: "Make a new TOTP secret",
    description: `Makes a new TOTP secret for you. ${BROWSER_SESSION}`,
    inputSchema: { type: "object", properties: { verification: VERIFICATION, idempotencyKey: SECRET_IDEMPOTENCY_KEY }, required: ["verification", "idempotencyKey"], additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        otpauthUri: {
          type: "string",
          description: "The TOTP secret as an otpauth URI, for an authenticator app: show it as a QR code. The first right code of it confirms it.",
        },
      },
      required: ["otpauthUri"],
      additionalProperties: false,
      description: "A new TOTP secret, which the person adds to an authenticator app.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "confirmTotp",
    title: "Confirm your new TOTP secret",
    description: `Confirms your new TOTP secret with a code of it. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: { code: SIX_DIGITS("The six digits of the authenticator app, of the new secret."), idempotencyKey: IDEMPOTENCY_KEY },
      required: ["code", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "updateTwoStep",
    title: "Change your two-step choice",
    description: `Changes how often a password sign-in asks you for a TOTP code. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: { twoStep: TWO_STEP, verification: VERIFICATION, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["twoStep", "verification", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "createRecoveryCode",
    title: "Make a recovery code",
    description: `Makes a recovery code for you. ${BROWSER_SESSION}`,
    inputSchema: { type: "object", properties: { verification: VERIFICATION, idempotencyKey: SECRET_IDEMPOTENCY_KEY }, required: ["verification", "idempotencyKey"], additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          pattern: "^[A-Z2-7]{4}(-[A-Z2-7]{4}){5}-[A-Z2-7]{2}$",
          description: "The recovery code: 128 random bits, as 26 characters of base32 in groups of four. No answer gives it again, so keep it where you can find it.",
        },
      },
      required: ["code"],
      additionalProperties: false,
      description: "A new recovery code, Återställning: with it the person changes the e-mail address or the mobile number while signed out.",
    },
    annotations: { readOnlyHint: false },
  },
];

/** The tools of a signed-out person's recovery and password reset, as tools/list gives them: each serves the browser's sign-in, and refuses every call. */
const SIGNED_OUT_TOOLS = [
  {
    name: "useRecoveryCode",
    title: "Use your recovery code",
    description: "Changes a signed-out person's e-mail address or mobile number with their recovery code. It serves the browser's sign-in, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: {
        identifier: { type: "string", minLength: 1, maxLength: 254, description: "The person's e-mail address, in any letter case." },
        recoveryCode: {
          type: "string",
          pattern: "^[A-Za-z2-7]{4}(-?[A-Za-z2-7]{4}){5}-?[A-Za-z2-7]{2}$",
          description: "The recovery code: its 26 characters, in any letter case, with or without the hyphens.",
        },
        mobile: { type: "string", minLength: 1, maxLength: 50, description: "A new mobile number. It holds at once, and uses the recovery code up." },
        email: {
          ...INVITED_EMAIL,
          description:
            "A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, " +
            "and no character of it has a case fold other than its lower case, such as ß, ς or ſ.",
        },
        emailCode: SIX_DIGITS("The six digits that were sent to the new address, in the second call. Only then does the address hold, and the recovery code is used up."),
      },
      required: ["identifier", "recoveryCode"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "requestPasswordReset",
    title: "Ask for a password reset link",
    description: "Sends a password reset link to a person's e-mail address. It serves the browser's sign-in, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: { email: { ...EMAIL, description: "The person's e-mail address, in any letter case." } },
      required: ["email"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "resetPassword",
    title: "Choose a new password with a reset link",
    description: "Sets a new password with a password reset link. It serves the browser's sign-in, so this tool refuses every call.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", pattern: "^nfp_[A-Za-z0-9_-]{43}$", description: "The token of the password reset link, which the mail holds." },
        newPassword: { type: "string", description: "The new password: 12 to 1024 characters." },
      },
      required: ["token", "newPassword"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** A fact of an event of Kontoaktivitet, with its description. */
const FACT = (schema: Readonly<Record<string, unknown>>, description: string) => ({ description, ...schema });

/** An event of Kontoaktivitet, as listMyActivity gives it. */
const ACCOUNT_EVENT = {
  type: "object",
  properties: {
    kind: {
      type: "string",
      enum: [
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
      description: "What happened, as a stable code: docs/api.md, Kontoaktivitet, names each kind and its details.",
    },
    at: { ...DATE_TIME, description: "When it happened, by the database's clock." },
    details: {
      type: "object",
      properties: {
        method: FACT({ type: "string" }, "A sign-in's method: password-email, password-personnummer, bankid or oidc."),
        secondStep: FACT({ type: "string" }, "A sign-in's second step, when it got that far: totp or known-device."),
        application: FACT(
          { type: "string", enum: ["web", "mcp-client", "compatible-client"] },
          "The application: web for the web app, mcp-client for an MCP client, or compatible-client for a client of the compatible API. A client's clientId and clientName stand beside it.",
        ),
        clientId: FACT({ type: "string" }, "The client's public id, of an MCP client or of a compatible client."),
        clientName: FACT({ type: "string" }, "The client's name: an MCP client's as it registered itself, and a compatible client's as its company registered it."),
        ipAddress: FACT({ type: "string" }, "The address the request came from, when the server knows it."),
        outcome: FACT({ type: "string", enum: ["succeeded", "failed"] }, "Whether a sign-in succeeded or failed."),
        device: FACT({ type: "string", enum: ["new"] }, "new on a sign-in that was on a new device: a browser that NortFox did not know for the person. Left out on every other."),
        browser: FACT(
          { type: "string", enum: ["edge", "opera", "samsung", "firefox", "chrome", "safari", "unknown"] },
          "The new device's browser, as the browser told of itself. A browser can lie, so nothing is decided from it.",
        ),
        platform: FACT(
          { type: "string", enum: ["iphone", "ipad", "android-phone", "android-tablet", "windows", "chromeos", "mac", "linux", "unknown"] },
          "The new device's kind, as the browser told of itself. mac with the browser safari or unknown can also be an iPad.",
        ),
        step: FACT({ type: "string", enum: ["password", "totp"] }, "The sign-in step that a lock stopped."),
        until: FACT(DATE_TIME, "When a lock ends."),
        twoStep: TWO_STEP,
        language: FACT({ type: "string", enum: ["sv", "en"] }, "The new value of Språk: sv (Svenska) or en (English)."),
        companyId: FACT(UUID, "The company: one made or left, or the one a token or a consent works in."),
        name: FACT({ type: "string" }, "The name of the company made or left, or of the API token."),
        tokenId: FACT(UUID, "The API token's id."),
        consentId: FACT(UUID, "The consent's id."),
        scopes: FACT({ type: "array", items: { type: "string" } }, "The scopes of the API token or the consent."),
        token: FACT({ type: "string", enum: ["access", "refresh"] }, "The kind of MCP token that its client revoked."),
        provider: FACT({ type: "string" }, "The OIDC provider of an account linked or unlinked, or of a sign-in with it, by its id."),
        accountLabel: FACT({ type: "string" }, "The label of the OIDC account linked or unlinked, or signed in with: its e-mail address or its username, as the link keeps it."),
      },
      additionalProperties: false,
      description: "The facts of an event of Kontoaktivitet: each kind has those that tell of it.",
    },
  },
  required: ["kind", "at", "details"],
  additionalProperties: false,
  description: "One event of the person's Kontoaktivitet.",
};

/** The tools of Kontoaktivitet and of the deletion of the identity, as tools/list gives them: each needs a browser session. */
const ACTIVITY_TOOLS = [
  {
    name: "listMyActivity",
    title: "Read your Kontoaktivitet",
    description: `Gives your Kontoaktivitet, your 100 latest events, or the 100 latest of those that the page Kontoaktivitet lists. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        list: {
          type: "string",
          enum: ["short", "full"],
          description:
            "Which events to give: full, the 100 latest of every kind, which is also given without it, or short, the 100 latest of those that the page Kontoaktivitet lists. " +
            "short leaves out each logout, and each sign-in that neither failed nor says that its device was new.",
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { events: { maxItems: 100, type: "array", items: ACCOUNT_EVENT, description: "The 100 latest events of the list, the newest first." } },
      required: ["events"],
      additionalProperties: false,
      description: "Kontoaktivitet: the signed-in person's own events across companies, the 100 latest of the list that the call asks for.",
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "deleteMe",
    title: "Delete your NortFox ID",
    description: `Deletes your NortFox ID. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        confirmation: {
          type: "boolean",
          const: true,
          description: "true: the person confirms that the NortFox ID is to be deleted. Without it the call gets 400, and nothing changes.",
        },
        verification: CHANGE_VERIFICATION,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      required: ["confirmation", "verification", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** The kind of a BankID order (slice 2f): the BankID app on another device, by the QR code, or on this device. */
const BANKID_KIND = {
  type: "string",
  enum: ["other-device", "this-device"],
  description:
    "How the person uses the BankID app. other-device: the app on another device scans the QR code, from qrData. " +
    "this-device: the app on this device, which autoStartToken opens; when the person is done, the app opens the return URL, which carries the order's nonce.",
};

/** The return path of a start of an order for this device. */
const RETURN_PATH = {
  type: "string",
  maxLength: 512,
  pattern: String.raw`^\/(?!\/)[^\\#]*$`,
  description:
    "Only for this-device: the path, with its query, of the page that starts the order. The BankID app opens it on the install's origin when the person is done, " +
    "so the app most likely returns to that tab. It starts with one /, and has no // at its start, no backslash, no # and no control character. " +
    "The whole return URL, the install's origin, the path and #nonce= with the nonce, stays within BankID's 512 characters: a longer one gets 400 at /returnPath. " +
    "Without it the path is /login for a sign-in and /me for a verification.",
};

/** The nonce that a collect of an order for this device brings. */
const BANKID_NONCE = {
  type: "string",
  pattern: "^nfn_[A-Za-z0-9_-]{43}$",
  description:
    "Only for this-device, once the BankID app has opened the return URL: the nonce from its fragment, #nonce=<nonce>. Send it with every collect from then on, and {} before it comes. " +
    "A nonce that is not the order's fails the order. Until it comes, an order that BankID has completed answers pending, with nothing about the person.",
};

/** A BankID order's answer: NortFox's id of it, its kind, and what the BankID app is started with. */
const BANKID_ORDER = {
  type: "object",
  properties: {
    orderId: { type: "string", pattern: BANKID_ORDER_PATTERN, description: "NortFox's id of the BankID order, for its collect. It works for 10 minutes, and no answer gives it again." },
    kind: BANKID_KIND,
    autoStartToken: {
      type: "string",
      description:
        "Only for this-device: what starts the BankID app on this device, in the link https://app.bankid.com/?autostarttoken=<token> on a phone or a tablet, " +
        "and bankid:///?autostarttoken=<token> on a computer, with no redirect parameter. No answer gives it again, and no answer of an order for another device gives it at all.",
    },
    qrData: { type: "string", description: "Only for other-device: the data of BankID's animated QR code now, for the BankID app on another device. Each collect gives fresh data." },
  },
  required: ["orderId", "kind"],
  additionalProperties: false,
  description: "A BankID order that waits for the person's BankID app.",
};

const HINT_CODE = {
  description:
    "BankID's hint code, which tells the screen what to show: such as outstandingTransaction or userSign while the order waits, " +
    "or userCancel or expiredTransaction once BankID has failed the order. The order keeps BankID's last code: a collect that comes within two seconds of the last ask of BankID gives it, " +
    "and every later collect of a failed order gives BankID's failed code. BankID's answer to the start has none, so the order keeps no code until a collect first asks BankID, two seconds after the start, " +
    "and the collects before it give none. An order that NortFox failed, such as on a wrong nonce, gives none, " +
    "and neither does an order for this device that BankID has completed while its nonce has not come. " +
    "A code is letters, 1 to 64: one of another form that BankID sends is left out, and the server reports it.",
  pattern: "^[A-Za-z]{1,64}$",
  type: "string",
};

const QR_DATA = { description: "While an order for another device is pending: the data of BankID's animated QR code now.", type: "string" };

/** An OIDC provider's id, in a path. */
const OIDC_PROVIDER = {
  type: "string",
  maxLength: 64,
  pattern: "^[a-z0-9]+(-[a-z0-9]+)*$",
  description: "The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.",
};

/** The provider's code, state and issuer of a link, as the web app's page sends them on. */
const OIDC_CODE = { type: "string", minLength: 1, maxLength: 4096, description: "The provider's authorization code, which came back to the web app's page /me/oidc/<provider>/callback." };
const OIDC_STATE = { type: "string", pattern: "^nff_[A-Za-z0-9_-]{43}$", description: "The state that came back with the code: the one in the address that startOidcLink gave." };
const OIDC_ISS = {
  description: "The provider's issuer, when it came back with the code: a provider that names itself in its answer (RFC 9207) needs it.",
  type: "string",
  minLength: 1,
  maxLength: 2048,
};

/** Where the browser goes next, as a 303 gives it. */
const REDIRECT = {
  type: "object",
  properties: { location: { type: "string", description: "The URL the browser goes to next. REST sends it in the Location header too." } },
  required: ["location"],
  additionalProperties: false,
  description: "Where the browser goes next.",
};

/** The tools of OIDC, as tools/list gives them: the sign-in's serve the browser's session, and the links' need it. */
const OIDC_TOOLS = [
  {
    name: "startOidcLogin",
    title: "Start a sign-in with an OIDC provider",
    description: "Starts a browser's sign-in with an OIDC provider. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: { type: "object", properties: { provider: OIDC_PROVIDER, authorizationRequestId: AUTHORIZATION_REQUEST_ID }, required: ["provider"], additionalProperties: false },
    outputSchema: REDIRECT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "completeOidcLogin",
    title: "End a sign-in with an OIDC provider",
    description: "Ends a browser's sign-in with an OIDC provider. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: {
        provider: OIDC_PROVIDER,
        code: { description: "The provider's authorization code, when the person signed in there.", type: "string", minLength: 1, maxLength: 4096 },
        state: { type: "string", pattern: "^nff_[A-Za-z0-9_-]{43}$", description: "The state that startOidcLogin sent to the provider, which comes back with the code." },
        iss: { description: "The provider's issuer, when it names itself in its answer (RFC 9207).", type: "string", minLength: 1, maxLength: 2048 },
        error: {
          description: "The provider's error code in place of a code, such as access_denied when the person cancelled there.",
          type: "string",
          minLength: 1,
          maxLength: 256,
        },
      },
      required: ["provider", "state"],
      additionalProperties: false,
    },
    outputSchema: REDIRECT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "startOidcLink",
    title: "Start linking an OIDC account",
    description: `Starts linking an account of an OIDC provider to your NortFox ID. ${BROWSER_SESSION}`,
    inputSchema: { type: "object", properties: { provider: OIDC_PROVIDER, idempotencyKey: SECRET_IDEMPOTENCY_KEY }, required: ["provider", "idempotencyKey"], additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        location: {
          type: "string",
          description:
            "The provider's address, which the browser goes to: it holds the request's state, and asks the person to pick the account where the provider offers that. It works for 10 minutes, and no answer gives it again.",
        },
      },
      required: ["location"],
      additionalProperties: false,
      description: "Where the browser goes to link an account of an OIDC provider.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "linkOidc",
    title: "Link an OIDC account",
    description: `Links an account of an OIDC provider to your NortFox ID. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: { provider: OIDC_PROVIDER, code: OIDC_CODE, state: OIDC_STATE, iss: OIDC_ISS, verification: VERIFICATION, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["provider", "code", "state", "verification", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "unlinkOidc",
    title: "Unlink an OIDC account",
    description: `Unlinks your account of an OIDC provider from your NortFox ID. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: { provider: OIDC_PROVIDER, verification: CHANGE_VERIFICATION, idempotencyKey: IDEMPOTENCY_KEY },
      required: ["provider", "verification", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** The tools of BankID, as tools/list gives them: the verification's need a browser session, and the sign-in's serve it. */
const BANKID_TOOLS = [
  {
    name: "startBankIdVerification",
    title: "Start a BankID verification",
    description: `Starts a BankID verification of a change of your login data. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["updateMe", "enrolTotp", "updateTwoStep", "createRecoveryCode", "deleteMe", "linkOidc", "unlinkOidc"],
          description: "The change of login data the order is for, by its operation's id.",
        },
        change: {
          type: "object",
          properties: {
            ...BOTH_NAMES,
            email: {
              ...INVITED_EMAIL,
              description:
                "A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, " +
                "and no character of it has a case fold other than its lower case, such as ß, ς or ſ.",
            },
            mobile: { description: "The person's mobile number, or null for none.", anyOf: [{ type: "string", minLength: 1, maxLength: 50 }, { type: "null" }] },
            language: { description: "Språk: sv (Svenska) or en (English). It applies in every company, and needs no verification.", type: "string", enum: ["sv", "en"] },
            twoStep: TWO_STEP,
            confirmation: {
              type: "boolean",
              const: true,
              description: "true: the person confirms that the NortFox ID is to be deleted. Without it the call gets 400, and nothing changes.",
            },
            code: OIDC_CODE,
            state: OIDC_STATE,
            iss: OIDC_ISS,
            provider: OIDC_PROVIDER,
          },
          additionalProperties: false,
          description:
            "The change that a BankID order is started for: the body that the change will send, without its verification, and for linkOidc and unlinkOidc the provider of the path. The order works only for exactly this change.",
        },
        kind: BANKID_KIND,
        returnPath: RETURN_PATH,
        idempotencyKey: SECRET_IDEMPOTENCY_KEY,
      },
      required: ["operation", "change", "kind", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: BANKID_ORDER,
    annotations: { readOnlyHint: false },
  },
  {
    name: "collectBankIdVerification",
    title: "Collect a BankID verification",
    description: `Collects a BankID verification of a change of your login data. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string", pattern: BANKID_ORDER_PATTERN, description: "The order's id, which startBankIdVerification gave." },
        nonce: BANKID_NONCE,
      },
      // The collect takes no idempotency key (slice 2f, the keyless mark).
      required: ["orderId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending", "failed", "complete"],
          description: "pending: the BankID app has not signed yet; collect again. failed: the order works no more. complete: the person signed, and the change may give the order as its verification.",
        },
        hintCode: HINT_CODE,
        qrData: QR_DATA,
      },
      required: ["status"],
      additionalProperties: false,
      description: "Where a BankID verification stands.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "cancelBankIdVerification",
    title: "Cancel a BankID verification",
    description: `Cancels a BankID verification of a change of your login data. ${BROWSER_SESSION}`,
    inputSchema: {
      type: "object",
      properties: { orderId: { type: "string", pattern: BANKID_ORDER_PATTERN, description: "The order's id, which startBankIdVerification gave." } },
      // The cancel takes no idempotency key (slice 2f, the keyless mark).
      required: ["orderId"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "startBankIdLogin",
    title: "Start a BankID sign-in",
    description: "Starts a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: { authorizationRequestId: AUTHORIZATION_REQUEST_ID, kind: BANKID_KIND, returnPath: RETURN_PATH },
      required: ["kind"],
      additionalProperties: false,
    },
    outputSchema: BANKID_ORDER,
    annotations: { readOnlyHint: false },
  },
  {
    name: "collectBankIdLogin",
    title: "Collect a BankID sign-in",
    description: "Collects a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: { orderId: { type: "string", pattern: BANKID_ORDER_PATTERN, description: "The order's id, which startBankIdLogin gave." }, nonce: BANKID_NONCE },
      required: ["orderId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending", "failed", "password-step", "complete"],
          description:
            "pending: the BankID app has not signed yet; collect again. failed: the order works no more. " +
            "password-step: the identity's first BankID login, which confirmBankIdLogin ends with the identity's password. complete: the session cookie is set.",
        },
        hintCode: HINT_CODE,
        qrData: QR_DATA,
      },
      required: ["status"],
      additionalProperties: false,
      description: "Where a BankID sign-in stands.",
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "cancelBankIdLogin",
    title: "Cancel a BankID sign-in",
    description: "Cancels a browser's BankID sign-in. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: { orderId: { type: "string", pattern: BANKID_ORDER_PATTERN, description: "The order's id, which startBankIdLogin gave." } },
      required: ["orderId"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "confirmBankIdLogin",
    title: "Turn BankID on with your password",
    description: "Ends a browser's first BankID sign-in with the password. It serves the browser's sign-in, so this tool refuses every call: an MCP client signs in through OAuth.",
    inputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string", pattern: BANKID_ORDER_PATTERN, description: "The order's id, which startBankIdLogin gave." },
        password: { type: "string", minLength: 1, description: "The identity's password." },
      },
      required: ["orderId", "password"],
      additionalProperties: false,
    },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
];

/** Each appearance setting's description, as the contract writes it. */
const APPEARANCE_DESCRIPTIONS: Readonly<Record<keyof typeof APPEARANCE_SETTINGS, string>> = {
  style: "The style: one of shadcn's styles, which shapes every component. Lyra and Sera have no radius, and Rhea no large one.",
  base: "The base colour, which tints the neutral scale.",
  accent: "The theme colour: the base colour's own grey or one of the 17 hues. A grey of another base gives the base's own grey.",
  chart: "The chart colours: five shades of the base colour's grey or of one of the 17 hues. A grey of another base gives the base's own grey.",
  mode: "Ljust, Mörkt, or System, which follows the device.",
  radius: "The corners: the style's own (default), none, small, medium or large.",
  menu: "The menu's colour: the default or the inverted menu, solid or of glass. In dark mode an inverted menu shows as the default one.",
  menuAccent: "How the menu marks its current entry. A menu of glass always has the subtle accent.",
  body: "The body font. With one that has no tabular digits, amounts in columns show in Inter.",
  heading: "The heading font, or inherit for the body font.",
  density: "The table rows' height: compact or standard.",
  rowTint: "Which table rows show their status's tint: none, those with a warning or an error, or every row with a status.",
  numberFormat:
    "Talformat: how amounts look on screen and how the amount input reads them. browser follows the browser's languages: the first that is Swedish or English decides, and the Swedish form holds with neither. " +
    "space-comma is the Swedish form, -1 234,50, and comma-point the English, -1,234.50. Files and exports keep their fixed formats.",
};

/** The appearance's values, one property per setting with every value it takes, and the one-key shortcuts switch, a boolean (plan 2.10). */
const APPEARANCE_PROPERTIES = {
  ...Object.fromEntries(
    Object.entries(APPEARANCE_SETTINGS).map(([setting, values]) => [setting, { type: "string", enum: [...values], description: APPEARANCE_DESCRIPTIONS[setting as keyof typeof APPEARANCE_SETTINGS] }]),
  ),
  singleKeyShortcuts: {
    type: "boolean",
    description:
      "Kortkommandon med en tangent: whether a shortcut of one character with no modifier, such as ?, works. true by default. Esc and the keys with Ctrl work either way. " +
      "The person's own: no lock, no company layer, and the contrast check ignores it.",
  },
};

/** The fields that a save of the appearance names: every setting's and the switch. */
const APPEARANCE_FIELDS = [...Object.keys(APPEARANCE_SETTINGS), "singleKeyShortcuts"];

const MY_APPEARANCE = {
  type: "object",
  description: "The values a person's screens use, and whether they are the person's own.",
  properties: {
    source: {
      type: "string",
      enum: ["company", "own"],
      description: "own when the person has saved values; company when they have none, and the values are the company style's, which is NortFox's default until a company can set a style.",
    },
    values: {
      type: "object",
      description: "A person's appearance: one id of the catalogue for each setting, and whether the one-key shortcuts work. Never CSS.",
      properties: APPEARANCE_PROPERTIES,
      required: APPEARANCE_FIELDS,
      additionalProperties: false,
    },
  },
  required: ["source", "values"],
  additionalProperties: false,
};

/** A list of a setting's options: each its id and its name, and the fields of `extra`. */
function optionsOf(values: readonly string[], extra: Readonly<Record<string, object>> = {}) {
  return {
    type: "array",
    items: {
      type: "object",
      properties: {
        id: { type: "string", enum: [...values], description: "The value's id, which the values take." },
        name: { type: "string", description: "The value's name in the person's language." },
        ...extra,
      },
      required: ["id", "name", ...Object.keys(extra)],
      additionalProperties: false,
    },
  };
}

const GREY = { grey: { type: "boolean", description: "Whether it is a base colour's own grey: each base offers its own grey and the 17 hues." } };

const APPEARANCE_ANY_COMPANY = "The appearance is the person's own, and holds in every company.";

/** The tools of the appearance and the login methods (slice 2d). */
const APPEARANCE_TOOLS = [
  {
    name: "getMyAppearance",
    title: "Read your appearance",
    description: `Gives your appearance values, Talformat among them, and whether they are your own or the company style's. ${APPEARANCE_ANY_COMPANY}`,
    inputSchema: NO_INPUT,
    outputSchema: MY_APPEARANCE,
    annotations: { readOnlyHint: true },
  },
  {
    name: "updateMyAppearance",
    title: "Change your appearance",
    description: `Saves your appearance values, every one, after a contrast check of the colours they give. A value outside the catalogue is refused. ${APPEARANCE_ANY_COMPANY}`,
    inputSchema: {
      type: "object",
      properties: { ...APPEARANCE_PROPERTIES, idempotencyKey: IDEMPOTENCY_KEY },
      required: [...APPEARANCE_FIELDS, "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: MY_APPEARANCE,
    annotations: { readOnlyHint: false },
  },
  {
    name: "resetMyAppearance",
    title: "Go back to the company style",
    description: `Deletes your saved appearance, so you get the company style's again, which is NortFox's default until a company can set a style. ${APPEARANCE_ANY_COMPANY}`,
    inputSchema: { type: "object", properties: { idempotencyKey: IDEMPOTENCY_KEY }, required: ["idempotencyKey"], additionalProperties: false },
    outputSchema: NO_OUTPUT,
    annotations: { readOnlyHint: false },
  },
  {
    name: "getAppearanceCatalogue",
    title: "Read the appearance's catalogue",
    description: "Gives every appearance setting's values with their names in your language, which fonts have tabular digits, and the locks with their reasons.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      description: "Every setting's values in their order, each with its name in the person's language, and the locks, so every client offers the same options.",
      properties: {
        style: optionsOf(STYLES),
        base: optionsOf(BASE_COLOURS),
        accent: optionsOf(THEME_COLOURS, GREY),
        chart: optionsOf(THEME_COLOURS, GREY),
        mode: optionsOf(MODES),
        radius: optionsOf(RADII),
        menu: optionsOf(MENU_COLOURS),
        menuAccent: optionsOf(MENU_ACCENTS),
        body: optionsOf(FONT_IDS, { tabularDigits: { type: "boolean", description: "Whether the font has tabular digits. Amounts in columns use Inter with a body font that has none." } }),
        heading: optionsOf(HEADING_FONTS),
        density: optionsOf(["compact", "standard"]),
        rowTint: optionsOf(ROW_TINTS),
        numberFormat: optionsOf(NUMBER_FORMATS),
        locks: {
          type: "array",
          description: "The locks: a value that another one overrides when the values are used, never when they are saved, so a saved value comes back when its lock goes.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", enum: LOCKS.map((lock) => lock.id), description: "The lock's id." },
              setting: { type: "string", enum: Object.keys(APPEARANCE_SETTINGS), description: "The setting that the lock holds." },
              reason: { type: "string", description: "Why, in the person's language, as the switcher shows it under the setting." },
            },
            required: ["id", "setting", "reason"],
            additionalProperties: false,
          },
        },
      },
      required: [...Object.keys(APPEARANCE_SETTINGS), "locks"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "getLoginMethods",
    title: "List the sign-in methods",
    description: "Gives the sign-in methods the install offers beside the password: whether it has BankID, and its OIDC providers, each with its id, name and kind.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      description: "The sign-in methods the install has beside the password, which every install has.",
      properties: {
        bankId: { type: "boolean", description: "Whether the install has a BankID provider, so the login page offers BankID." },
        oidcProviders: {
          type: "array",
          description: "The install's OIDC providers, in the order of its providers file.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "The provider's id, which startOidcLogin takes in its path." },
              name: { type: "string", description: "The provider's name: a preset's own, such as Google, or the name the providers file gives one of the install's own." },
              kind: {
                type: "string",
                enum: ["google", "microsoft", "apple", "oidc"],
                description: "google, microsoft or apple for a provider set up from NortFox's preset for it, so the login page shows that brand's button; oidc for one of the install's own.",
              },
            },
            required: ["id", "name", "kind"],
            additionalProperties: false,
          },
        },
        logos: {
          type: "array",
          description:
            "The brands whose logo file the install serves at /brand-logos/<brand>.svg, each checked by the server at start, in the order bankid, google, microsoft, apple. " +
            "The login page shows a brand's logo only when its brand is here; without it the brand's button is NortFox's own, with the brand's title.",
          items: { type: "string", enum: ["bankid", "google", "microsoft", "apple"] },
        },
      },
      required: ["bankId", "oidcProviders", "logos"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

/** The tool of the operator's privacy notice and terms (issue 245). */
const OPERATOR_TOOLS = [
  {
    name: "getOperatorLinks",
    title: "Get the operator's links",
    description: "Gives the addresses of the operator's privacy notice and terms, each only when the install has set it. The operator is whoever runs the install, and writes both texts.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      description: "The addresses of the texts that the operator, whoever runs the install, has written for its people.",
      properties: {
        privacyNotice: {
          type: "string",
          maxLength: 2000,
          pattern: "^https:\\/\\/[\\x21-\\x7e]+$",
          description: "Integritetsmeddelande: the address of the operator's privacy notice, which tells people how their personal data is handled. Absent when the install has not set it.",
          examples: ["https://operator.example/integritet"],
        },
        terms: {
          type: "string",
          maxLength: 2000,
          pattern: "^https:\\/\\/[\\x21-\\x7e]+$",
          description: "Avtal och villkor: the address of the operator's terms for using NortFox. Absent when the install has not set it.",
          examples: ["https://operator.example/villkor"],
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

/** The tools of the test app, as tools/list gives them: the registry's, then the test-only write and list. */
const TOOLS = [
  {
    name: "getHealth",
    title: "Check that the server is up",
    description: "Checks that the NortFox server is up, and gives its version. It reads no data.",
    inputSchema: NO_INPUT,
    outputSchema: {
      type: "object",
      description: "Whether the server is up.",
      properties: {
        status: { type: "string", const: "ok", description: 'Always "ok" when the server answers.' },
        version: { type: "string", description: "The version of the server that answered.", examples: ["0.0.0"] },
      },
      required: ["status", "version"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "getCompany",
    title: "Read the company",
    description:
      "Gives the company you work in: its id, name, organisation number and database number, and its postal and visiting addresses and its phone number and e-mail address when they are set. Each tool that needs a permission works in this company too, and a tool that takes a companyId works in the company it names. " +
      "Through a token, a companyId may name only the token's company.",
    inputSchema: NO_INPUT,
    outputSchema: COMPANY_SCHEMA,
    annotations: { readOnlyHint: true },
  },
  ...SIGN_IN_TOOLS,
  ...COMPANY_TOOLS,
  ...USER_TOOLS,
  ...INVITATION_TOOLS,
  ...TOKEN_TOOLS,
  ...AUTHORIZATION_STEP_TOOLS,
  ...CONSENT_TOOLS,
  ...CLIENT_TOOLS,
  ...PROFILE_TOOLS,
  ...SIGNED_OUT_TOOLS,
  ...ACTIVITY_TOOLS,
  ...BANKID_TOOLS,
  ...OIDC_TOOLS,
  ...APPEARANCE_TOOLS,
  ...OPERATOR_TOOLS,
  {
    name: "testBookVoucher",
    title: "Book a voucher",
    description: "Books a voucher of one amount in the company you work in. Only the tests serve it.",
    inputSchema: {
      type: "object",
      properties: {
        description: { type: "string", minLength: 1, maxLength: 200, description: "The voucher's description." },
        amount: MONEY,
        idempotencyKey: {
          type: "string",
          minLength: 1,
          maxLength: 255,
          pattern: "^[\\x21\\x23-\\x5b\\x5d-\\x7e]+$",
          description:
            'A key you choose for this write, 1 to 255 characters of visible ASCII without " and \\. Send the same key with the same input again, and you get the first answer back instead of a second write.',
        },
      },
      required: ["description", "amount", "idempotencyKey"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { ...UUID, description: "The voucher's id." },
        number: { type: "integer", minimum: -9007199254740991, maximum: 9007199254740991, description: "The voucher's number in series A." },
        amount: MONEY,
      },
      required: ["id", "number", "amount"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "testListAccounts",
    title: "List the accounts",
    description: "Lists the accounts of the company you work in. Only the tests serve it.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", default: 100, description: "How many items a page holds: from 1 to 500. Any other whole number gives 100." },
        cursor: {
          type: "string",
          description: "Where the page starts: the nextCursor of the page before. Leave it out for the first page.",
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      description: "A page of the list.",
      properties: {
        items: {
          type: "array",
          description: "The items of this page, in the list's order.",
          items: {
            type: "object",
            properties: {
              id: { ...UUID, description: "The account's id." },
              number: { type: "integer", minimum: -9007199254740991, maximum: 9007199254740991, description: "The account's number." },
              description: { type: "string", description: "The account's name." },
            },
            required: ["id", "number", "description"],
            additionalProperties: false,
          },
        },
        nextCursor: { type: "string", description: "Where the next page starts. It is absent on the last page." },
        total: { type: "integer", minimum: 0, maximum: 9007199254740991, description: "How many items the whole list holds." },
      },
      required: ["items", "total"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

const HEALTH = { status: "ok", version: TEST_VERSION };

function testApp(database = untouchedDatabase(), report: (error: unknown) => void = () => undefined) {
  return buildTestApp({ database, resolve: testResolver(TOKENS), report });
}

describe("tools/list", () => {
  // One app for these tests: they only list the tools, and the build of an app, the first in the process above all, took most of a test's time (issue #224).
  let app: ReturnType<typeof testApp>;
  beforeAll(() => {
    app = testApp();
  });

  it.each(MCP_ERAS)("lists exactly the registry's operations, in its order, each with the schemas written here, to a client of the %s era", async (era) => {
    const client = await mcpClient(app, { era, token: "reader" });
    const listed = await client.listTools();
    expect(listed.tools).toEqual(TOOLS);
    expect(listed.nextCursor).toBeUndefined();
    await client.close();
  });

  it("lists the same tools to every actor", async () => {
    const reader = await mcpClient(app, { token: "reader" });
    const writer = await mcpClient(app, { token: "writer" });
    expect((await reader.listTools()).tools).toEqual((await writer.listTools()).tools);
    await reader.close();
    await writer.close();
  });

  it("asks a write for its idempotency key, and no read", async () => {
    const client = await mcpClient(app, { token: "reader" });
    const { tools } = await client.listTools();
    const inputOf = (name: string) => tools.find((tool) => tool.name === name)?.inputSchema;
    expect(inputOf("testBookVoucher")?.required).toContain("idempotencyKey");
    expect(inputOf("testBookVoucher")?.properties).toHaveProperty("idempotencyKey");
    for (const read of ["getHealth", "getCompany", "testListAccounts"]) {
      expect(inputOf(read)?.properties).not.toHaveProperty("idempotencyKey");
      expect(inputOf(read)?.required ?? []).not.toContain("idempotencyKey");
    }
    await client.close();
  });
});

describe("a message that breaks the protocol's own schema", () => {
  let app: ReturnType<typeof testApp>;
  beforeAll(() => {
    app = testApp();
  });

  /** What /mcp answers a message that no MCP client would send: the HTTP status, and the code of the JSON-RPC error. */
  async function refusalOf(era: (typeof MCP_ERAS)[number], method: string, params: Record<string, unknown>): Promise<readonly [number, unknown]> {
    const { _meta: own, name } = params;
    const meta = { [PROTOCOL_VERSION_META_KEY]: "2026-07-28", [CLIENT_INFO_META_KEY]: { name: "nortfox-tests", version: "0.0.0" }, [CLIENT_CAPABILITIES_META_KEY]: {} };
    const _meta = own === undefined || typeof own === "object" ? { ...meta, ...own } : own;
    const response = await app.hono.request("/mcp", {
      method: "POST",
      headers: {
        ...bearer("reader"),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(era === "2025" ? { "mcp-protocol-version": "2025-06-18" } : { "mcp-protocol-version": "2026-07-28", "mcp-method": method }),
        ...(era === "2025" || typeof name !== "string" ? {} : { "mcp-name": name }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method, params: era === "2025" ? params : { ...params, _meta } }),
    });
    const text = await response.text();
    const answer = JSON.parse(/^data: (.*)$/mu.exec(text)?.[1] ?? text) as { readonly error?: { readonly code: unknown } };
    return [response.status, answer.error?.code];
  }

  it.each(MCP_ERAS)("answers a method's own parameters that break it as the client's fault, -32602, and not the server's, -32603 (%s)", async (era) => {
    // A cursor is a text.
    expect(await refusalOf(era, "tools/list", { cursor: 5 })).toEqual([200, -32602]);
    for (const params of [{}, { name: 5 }, { name: "getHealth", arguments: "x" }]) {
      expect(await refusalOf(era, "tools/call", params), JSON.stringify(params)).toEqual([200, -32602]);
    }
  });

  it("answers an initialize that breaks it in the same way, which a client of the 2025 era sends", async () => {
    expect(await refusalOf("2025", "initialize", {})).toEqual([200, -32602]);
  });

  it.each(MCP_ERAS)("refuses a message whose _meta breaks it with HTTP 400 and -32600, whatever its method (%s)", async (era) => {
    for (const [method, params] of [
      ["tools/list", {}],
      ["tools/call", { name: "getHealth", arguments: {} }],
    ] as const) {
      for (const _meta of [5, { progressToken: {} }]) {
        expect(await refusalOf(era, method, { ...params, _meta }), `${method} ${JSON.stringify(_meta)}`).toEqual([400, -32600]);
      }
    }
  });
});

describe("tools/call", () => {
  it.each(MCP_ERAS)("answers getHealth as REST does: the same JSON as structured content and as text (%s)", async (era) => {
    const app = testApp();
    const rest = await app.hono.request("/v1/health");
    expect(await rest.json()).toEqual(HEALTH);
    const client = await mcpClient(app, { era, token: "reader" });
    expect(await callTool(client, "getHealth")).toEqual({ isError: false, structured: HEALTH });
    // A call may leave out its arguments when the tool takes none.
    expect(await client.callTool({ name: "getHealth" })).toMatchObject({ structuredContent: HEALTH });
    await client.close();
  });

  it("answers an unknown tool with a protocol error, and runs nothing", async () => {
    const database = untouchedDatabase();
    const client = await mcpClient(testApp(database), { token: "writer" });
    for (const name of ["noSuchTool", "GetCompany", "getcompany", "toString", "__proto__", ""]) {
      const error = await client.callTool({ name, arguments: {} }).then(
        () => undefined,
        (refused: unknown) => refused,
      );
      expect(error).toMatchObject({ code: -32602 });
      expect(String(error)).toContain(`There is no tool named ${JSON.stringify(name)}.`);
    }
    expect(database.asked).toEqual([]);
    await client.close();
  });

  it("answers a call that fails with isError and 500 internal-error, with nothing of the error, and reports the error", async () => {
    const reported: unknown[] = [];
    const database = untouchedDatabase();
    const client = await mcpClient(testApp(database, (error) => reported.push(error)), { token: "reader" });
    expect(await callTool(client, "getCompany")).toEqual({
      isError: true,
      structured: {
        type: "about:blank",
        title: "Internal Server Error",
        status: 500,
        detail: "Servern misslyckades. Svaret innehåller ingenting om felet. Servern har loggat det under felets id, errorId.",
        code: "internal-error",
        errorId: expect.stringMatching(/^[0-9a-f-]{36}$/u) as unknown,
      },
    });
    expect(database.asked).toEqual(["read"]);
    expect(reported.map(String)).toEqual(["Error: The database was asked to read, and this test must not touch it."]);
    await client.close();
  });

  it("answers 500 internal-error to a principal whose company access the one membership function did not make, runs nothing, and reports it", async () => {
    const reported: unknown[] = [];
    const database = untouchedDatabase();
    const plain = { ...TOKENS.reader, company: { companyId: COMPANY, permissions: new Set(["company:read"]) } } as unknown as Principal;
    const app = buildTestApp({ database, resolve: testResolver({ plain }), report: (error) => reported.push(error) });
    const client = await mcpClient(app, { token: "plain" });
    expect(await callTool(client, "getCompany")).toMatchObject({ isError: true, structured: { status: 500, code: "internal-error" } });
    expect(database.asked).toEqual([]);
    expect(reported.map(String)).toEqual([
      "Error: The principal's company access was not made from the one membership function's answer (modules/memberships/resolve.ts).",
    ]);
    await client.close();
    // REST answers the same, from its own authorize step.
    const rest = await app.hono.request("/v1/company", { headers: bearer("plain") });
    expect(rest.status).toBe(500);
    expect(await problemIn(rest)).toMatchObject({ code: "internal-error" });
    expect(reported).toHaveLength(2);
  });

  it("takes an argument the operation does not declare as an unknown field at its pointer, with the text /v1 gives", async () => {
    const database = untouchedDatabase();
    const client = await mcpClient(testApp(database), { token: "writer" });
    const unknown = (pointer: string) => ({ code: "unknown-field", detail: `Fältet ${pointer} hör inte till den här åtgärden.`, pointer });
    const invalid = (...errors: unknown[]) => ({
      isError: true,
      structured: {
        type: "about:blank",
        title: "Bad Request",
        status: 400,
        detail: "Begäran passar inte åtgärden. Varje fältfel anger sitt fält.",
        code: "invalid-request",
        errors,
      },
    });
    expect(await callTool(client, "getCompany", { cursor: "x", idempotencyKey: "k-1" })).toEqual(invalid(unknown("/cursor"), unknown("/idempotencyKey")));
    expect(await callTool(client, "testListAccounts", { limit: 5, Limit: 5, amount: "1.00" })).toEqual(invalid(unknown("/Limit"), unknown("/amount")));
    expect(await callTool(client, "testBookVoucher", { ...voucherBody(), idempotencyKey: "k-1", limit: 5, "a/b~c": 1 })).toEqual(
      invalid(unknown("/limit"), unknown("/a~1b~0c")),
    );
    expect(await callTool(client, "getHealth", { constructor: 2, toString: 3 })).toEqual(invalid(unknown("/constructor"), unknown("/toString")));
    // The SDK's own check of the request drops an argument named __proto__ before any tool sees it.
    const odd = JSON.parse('{"__proto__": {"limit": 1}, "hasOwnProperty": 4}') as Record<string, unknown>;
    expect(await callTool(client, "testListAccounts", odd)).toEqual(invalid(unknown("/hasOwnProperty")));
    expect(database.asked).toEqual([]);
    await client.close();
  });

  it("drops an argument named __proto__ and runs the call, where REST refuses the same body field as unknown, as docs/api.md says", async () => {
    const database = untouchedDatabase();
    const app = testApp(database);
    const fields = '"description": "Kontorsmaterial", "amount": {"amount": "125.00", "currency": "SEK"}, "__proto__": {}';
    const rest = await app.hono.request("/v1/test-vouchers", { method: "POST", headers: writeHeaders("writer", "k-1"), body: `{${fields}}` });
    expect(await problemIn(rest)).toMatchObject({ status: 400, errors: [{ code: "unknown-field", pointer: "/__proto__" }] });
    expect(database.asked).toEqual([]);
    const client = await mcpClient(app, { token: "writer" });
    const args = JSON.parse(`{${fields}, "idempotencyKey": "k-1"}`) as Record<string, unknown>;
    // The write runs: the test's database refuses it, so the call reached it.
    expect(await callTool(client, "testBookVoucher", args)).toMatchObject({ isError: true, structured: { status: 500 } });
    expect(database.asked).toEqual(["write"]);
    await client.close();
  });

  it("answers GET and DELETE on /mcp, the 2025 session operations, with 405, and asks no database", async () => {
    const database = untouchedDatabase();
    const app = testApp(database);
    for (const method of ["GET", "DELETE"]) {
      const response = await app.hono.request("/mcp", { method, headers: { ...bearer("writer"), accept: "application/json, text/event-stream" } });
      expect(response.status).toBe(405);
    }
    expect(database.asked).toEqual([]);
  });
});

describe("the body of a message", () => {
  /** The headers of a tools/call of `name` as a client of `era` sends it, with JSON. */
  function callHeaders(era: McpEra, name: string): Record<string, string> {
    const revision = era === "2025" ? { "mcp-protocol-version": "2025-06-18" } : { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name };
    return { ...bearer("writer"), "content-type": "application/json", accept: "application/json, text/event-stream", ...revision };
  }

  /** A tools/call of the test-only write as a client of `era` sends it, with `bytes` in place of the description's text. */
  function voucherCall(era: McpEra, bytes: readonly number[]): Uint8Array {
    const meta = { [PROTOCOL_VERSION_META_KEY]: "2026-07-28", [CLIENT_INFO_META_KEY]: { name: "nortfox-tests", version: "0.0.0" }, [CLIENT_CAPABILITIES_META_KEY]: {} };
    const args = { ...voucherBody("125.00", "DESCRIPTION"), idempotencyKey: "k-1" };
    const message = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "testBookVoucher", arguments: args, ...(era === "2025" ? {} : { _meta: meta }) } };
    const [before, after] = JSON.stringify(message).split("DESCRIPTION") as [string, string];
    const encoder = new TextEncoder();
    return new Uint8Array([...encoder.encode(before), ...bytes, ...encoder.encode(after)]);
  }

  /** The JSON-RPC error of a body that is not JSON in UTF-8. */
  const PARSE_ERROR = { jsonrpc: "2.0", error: { code: -32700, message: "Parse error: the body is not valid JSON in UTF-8." }, id: null };

  it.each(MCP_ERAS)("refuses bytes that are not UTF-8 with HTTP 400 and a JSON-RPC parse error, as /v1 refuses them, and runs nothing (%s)", async (era) => {
    const database = untouchedDatabase();
    const response = await testApp(database).hono.request("/mcp", { method: "POST", headers: callHeaders(era, "testBookVoucher"), body: voucherCall(era, [0xe5, 0xff]) });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(PARSE_ERROR);
    expect(database.asked).toEqual([]);
  });

  it.each(MCP_ERAS)("runs the same call with the description in UTF-8 (%s)", async (era) => {
    const database = untouchedDatabase();
    const response = await testApp(database).hono.request("/mcp", { method: "POST", headers: callHeaders(era, "testBookVoucher"), body: voucherCall(era, [0xc3, 0xa5]) });
    expect(response.status).toBe(200);
    // The test's database refuses the write, so the call reached it.
    expect(database.asked).toEqual(["write"]);
  });

  it.each([
    ["a body that is not JSON", "{not json"],
    ["an empty body", ""],
    ["a POST with no body", undefined],
  ])("refuses %s with HTTP 400 and the same parse error, and runs nothing", async (_name, body) => {
    const database = untouchedDatabase();
    const headers = callHeaders("2026-07-28", "getHealth");
    const response = await testApp(database).hono.request("/mcp", body === undefined ? { method: "POST", headers } : { method: "POST", headers, body });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(PARSE_ERROR);
    expect(database.asked).toEqual([]);
  });

  it("refuses a body over 1 MiB with 413, by its Content-Length before a byte is read, and as it comes without one", async () => {
    const database = untouchedDatabase();
    const app = testApp(database);
    const TOO_LARGE = { jsonrpc: "2.0", error: { code: -32000, message: "Payload Too Large: Request body must not exceed 1048576 bytes" }, id: null };
    const headers = callHeaders("2026-07-28", "getHealth");
    const counted = await app.hono.request("/mcp", { method: "POST", headers: { ...headers, "content-length": String(1024 * 1024 + 1) }, body: "{}" });
    expect(counted.status).toBe(413);
    expect(await counted.json()).toEqual(TOO_LARGE);
    const streamed = await app.hono.request("/mcp", { method: "POST", headers, body: " ".repeat(1024 * 1024 + 1) });
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toEqual(TOO_LARGE);
    // A body of exactly 1 MiB is read.
    const MESSAGE = JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "getHealth", arguments: {} } });
    const full = await app.hono.request("/mcp", { method: "POST", headers: callHeaders("2025", "getHealth"), body: MESSAGE.padEnd(1024 * 1024, " ") });
    expect(full.status).toBe(200);
    expect(database.asked).toEqual([]);
  });

  it("refuses another media type with 415, and reads no body", async () => {
    const response = await testApp().hono.request("/mcp", {
      method: "POST",
      headers: { ...callHeaders("2026-07-28", "getHealth"), "content-type": "text/plain" },
      body: new ReadableStream({
        pull() {
          throw new Error("The body was read.");
        },
      }),
      duplex: "half",
    });
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32000 } });
  });
});

describe("the shapes of slice 2c by MCP", () => {
  const THING = "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b";
  const PERSON = personOf();
  const SHAPE_TOKENS = { ...TOKENS, person: PERSON };

  function shapeApp(database: Database = untouchedDatabase()) {
    const log = shapeLog();
    return { log, app: buildTestApp({ database, resolve: testResolver(SHAPE_TOKENS), registry: SHAPES_REGISTRY, handlers: shapesHandlers(log), report: () => undefined }) };
  }

  /** Arguments with which each operation that serves the browser's session would succeed by REST. */
  const FLOW_ARGUMENTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
    testSignIn: { email: "anna@example.com" },
    testSendLetter: { email: "anna@example.com" },
    testStartRedirect: { provider: "alfa" },
    testEndSession: { idempotencyKey: "k-1" },
  };

  const FLOW = SHAPE_OPERATIONS.filter((operation) => operation["x-nortfox"].session === "flow");

  it("covers every test-only operation that serves the browser's session", () => {
    expect(FLOW.map((operation) => operation.operationId)).toEqual(Object.keys(FLOW_ARGUMENTS));
  });

  it.each(FLOW.flatMap((operation) => MCP_ERAS.flatMap((era) => ["person", "writer"].map((token) => [operation.operationId, era, token] as const))))(
    "refuses %s with 403 browser-only, before any argument is read, and runs no handler and asks no database (%s, %s)",
    async (name, era, token) => {
      const database = untouchedDatabase();
      const { app, log } = shapeApp(database);
      const client = await mcpClient(app, { era, token });
      for (const args of [FLOW_ARGUMENTS[name] ?? {}, { unknown: 1 }]) {
        expect(await callTool(client, name, args)).toEqual({
          isError: true,
          structured: {
            type: "about:blank",
            title: "Forbidden",
            status: 403,
            detail: "Den här åtgärden hör till webbläsarens inloggning. En MCP-klient loggar in genom OAuth.",
            code: "browser-only",
          },
        });
      }
      expect(log.calls).toEqual([]);
      expect(database.asked).toEqual([]);
      await client.close();
    },
  );

  it("lists each operation of the browser's session with its schemas, as any tool", async () => {
    const client = await mcpClient(shapeApp().app, { token: "person" });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(SHAPES_REGISTRY.map((operation) => operation.operationId));
    expect(tools.find((tool) => tool.name === "testSignIn")?.inputSchema).toEqual({
      type: "object",
      properties: { email: { type: "string", minLength: 1, description: "The e-mail address." } },
      required: ["email"],
      additionalProperties: false,
    });
    await client.close();
  });

  it("takes a path parameter as an argument, and names a bad one at its pointer", async () => {
    const { app } = shapeApp(fakeDatabase());
    const client = await mcpClient(app, { token: "writer" });
    expect(await callTool(client, "testGetThing", { thingId: THING, view: "long" })).toEqual({
      isError: false,
      structured: { id: THING, view: "long", companyId: COMPANY },
    });
    expect(await callTool(client, "testGetThing", { view: "long" })).toMatchObject({
      isError: true,
      structured: { status: 400, errors: [{ code: "missing-field", pointer: "/thingId" }] },
    });
    await client.close();
  });

  it("answers an operation that answers 204 with an empty object", async () => {
    const { app } = shapeApp(fakeDatabase());
    const client = await mcpClient(app, { token: "writer" });
    expect(await callTool(client, "testRemoveThing", { thingId: THING, idempotencyKey: "k-1" })).toEqual({ isError: false, structured: {} });
    await client.close();
  });

  it("answers a signed-in person's operation that does not serve the browser's session", async () => {
    const database = fakeDatabase();
    const { app } = shapeApp(database);
    const client = await mcpClient(app, { token: "person" });
    expect(await callTool(client, "testGetPerson")).toEqual({ isError: false, structured: { personId: PERSON.personId } });
    expect(database.transactions).toEqual([{ mode: "read", settings: { actorId: PERSON.personId, actorKind: "user", channel: "mcp" }, ended: "commit" }]);
    await client.close();
  });
});

describe("the caller of an MCP request", () => {
  it("is the principal that /mcp passes with each request, and nothing else", () => {
    expect(() => callerPrincipal(undefined)).toThrow("The MCP server got no caller");
    expect(() => callerPrincipal({ token: "", clientId: "", scopes: [] })).toThrow("The MCP server got no caller");
    const principal = TOKENS.reader;
    expect(callerPrincipal(new Caller(principal, new URL(`${TEST_PUBLIC_ORIGIN}/mcp`)))).toBe(principal);
  });

  it("names an MCP token by its id, never the token, with the client's id, the scopes and the resource", () => {
    const tokenId = randomUUID();
    const consentId = randomUUID();
    const principal: Principal = {
      ...TOKENS.reader,
      via: { kind: "mcp-client", id: randomUUID() },
      credential: { kind: "mcp-token", tokenId, clientId: "nfk_AAAAAAAAAAAAAAAAAAAAAA", clientName: "Testklienten", consentId, scopes: new Set(["companyinformation", "profile"]) },
    };
    const resource = new URL(`${TEST_PUBLIC_ORIGIN}/mcp`);
    const caller = new Caller(principal, resource);
    expect({ token: caller.token, clientId: caller.clientId, scopes: caller.scopes, resource: caller.resource }).toEqual({
      token: tokenId,
      clientId: "nfk_AAAAAAAAAAAAAAAAAAAAAA",
      scopes: ["companyinformation", "profile"],
      resource,
    });
  });

  it("names no token, client or scope for a session, and an API token by its id and scopes, as the tests' resolvers give them", () => {
    const resource = new URL(`${TEST_PUBLIC_ORIGIN}/mcp`);
    const session = new Caller(personOf(), resource);
    expect({ token: session.token, clientId: session.clientId, scopes: session.scopes }).toEqual({ token: "", clientId: "", scopes: [] });
    const tokenId = randomUUID();
    const apiToken = new Caller({ ...TOKENS.reader, credential: { kind: "api-token", tokenId, scopes: new Set(["bookkeeping"]) } }, resource);
    expect({ token: apiToken.token, clientId: apiToken.clientId, scopes: apiToken.scopes }).toEqual({ token: tokenId, clientId: "", scopes: ["bookkeeping"] });
  });
});

describe("/mcp on the real server", () => {
  // One app for both eras, built outside their time, as for tools/list (issue #224).
  let served: ReturnType<typeof createApp>;
  beforeAll(() => {
    served = createApp({
      version: TEST_VERSION,
      resolve: testResolver(TOKENS),
      database: untouchedDatabase(),
      cursorKey: CURSOR_KEY,
      installKey: TEST_INSTALL_KEY,
      publicOrigin: TEST_PUBLIC_ORIGIN,
    });
  });

  it.each(MCP_ERAS)("serves a client of the %s era over HTTP, as through app.request", async (era) => {
    const server = await startServer({ app: served, port: 0 });
    try {
      const client = new Client(
        { name: "nortfox-tests", version: "0.0.0" },
        era === "2025" ? {} : { versionNegotiation: { mode: { pin: "2026-07-28" } } },
      );
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${String(server.port)}/mcp`), { requestInit: { headers: bearer("reader") } }));
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["getHealth", "getCompany", ...[...SIGN_IN_TOOLS, ...COMPANY_TOOLS, ...USER_TOOLS, ...INVITATION_TOOLS, ...TOKEN_TOOLS, ...AUTHORIZATION_STEP_TOOLS, ...CONSENT_TOOLS, ...CLIENT_TOOLS, ...PROFILE_TOOLS, ...SIGNED_OUT_TOOLS, ...ACTIVITY_TOOLS, ...BANKID_TOOLS, ...OIDC_TOOLS, ...APPEARANCE_TOOLS, ...OPERATOR_TOOLS].map((tool) => tool.name)]);
      expect(await callTool(client, "getHealth")).toEqual({ isError: false, structured: { status: "ok", version: TEST_VERSION } });
      await client.close();
    } finally {
      await server.close();
    }
  });

  it("answers a 2026-07-28 call with one JSON body, never a stream", async () => {
    const app = testApp();
    const response = await app.hono.request("/mcp", {
      method: "POST",
      headers: {
        ...bearer("reader"),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "getHealth",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "getHealth",
          arguments: {},
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
            [CLIENT_INFO_META_KEY]: { name: "nortfox-tests", version: "0.0.0" },
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await response.json()).toMatchObject({ jsonrpc: "2.0", id: 1, result: { structuredContent: HEALTH } });
  });

  it("answers a 2025 call with an event stream that holds its one answer, as the stateless fallback does", async () => {
    const app = testApp();
    const response = await app.hono.request("/mcp", {
      method: "POST",
      headers: { ...bearer("reader"), "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "getHealth", arguments: {} } }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/);
    const events = (await response.text()).split("\n").filter((line) => line.startsWith("data: "));
    expect(events.map((line) => JSON.parse(line.slice("data: ".length)) as unknown)).toEqual([
      { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: JSON.stringify(HEALTH) }], structuredContent: HEALTH } },
    ]);
  });
});
