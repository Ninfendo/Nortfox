// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The registry guard reads each entry as data and names what is wrong with
 * it. The registry's test runs it on the registry. It fails an entry with no
 * permission or no MCP tool text, a write without a required
 * Idempotency-Key header (but a keyless one of its two), a mark it does not know, credentials in security
 * that its permission does not ask for, a scope where no token calls the
 * operation or none where one does, a secret in the answer of an operation
 * that a token may call, an operation that needs an actor and takes a
 * password or a code in its body but does not say what it verifies, and every
 * other entry that REST and MCP could not serve the same way.
 */

import { z } from "zod";
import { personalPointers, secretPointers } from "./fields.ts";
import { IDEMPOTENCY_KEY_ARGUMENT, IDEMPOTENCY_KEY_HEADER } from "./idempotency-key.ts";
import { jsonSchemaOf, type JsonSchema } from "./json-schema.ts";
import { BANKID_MARKS, COMPANY_SOURCES, METHODS, NONE, OPEN_PERMISSIONS, PUBLIC, SIGNED_IN, VERIFIES, securityOf } from "./operation.ts";
import { SCOPES } from "./scopes.ts";

const ID = /^[a-z][A-Za-z0-9]{0,63}$/;
const WORD = "[a-z0-9]+(-[a-z0-9]+)*";
const PARAMETER = String.raw`\{[a-z][A-Za-z0-9]*\}`;
/** /v1, a word, and then words or {parameter} segments. */
const PATH = new RegExp(`^/v1/${WORD}(/(${WORD}|${PARAMETER}))*$`);

/** The marks of x-nortfox, in the order they are read. The last ones are optional: an entry without one has none of it. */
const MARKS = ["permission", "scope", "tool", "assistant", "writes", "list", "session", "company", "personalOutput", "secretOutput", "verifies", "bankId", "keyless"];

/**
 * The operations that may take no idempotency key (slice 2f, the owner's
 * answer N4): the BankID verification's collect and cancel, which change an
 * order at most once, so a retry runs again. Another operation that wants the
 * mark changes this list in its own pull request, with its own review.
 */
const KEYLESS_OPERATIONS: ReadonlySet<string> = new Set(["collectBankIdVerification", "cancelBankIdVerification"]);

/** The operations that ask BankID and answer its errors, with the bankId mark each has (slice 2f, plan F28). */
const BANKID_MARKED: ReadonlyMap<string, string> = new Map([
  ["startBankIdLogin", "start"],
  ["startBankIdVerification", "start"],
  ["collectBankIdLogin", "collect"],
  ["collectBankIdVerification", "collect"],
]);

/** The fields of a body that carry a password or a code of the person's, which an operation that needs an actor checks before it runs. */
const VERIFYING_FIELDS: readonly string[] = ["verification", "password", "oldPassword", "code"];

/** The session marks: one that serves the browser's session, one that needs it, and none. */
const SESSION_MARKS: readonly unknown[] = ["flow", "only", null];

/** The company sources that only a signed-in operation may have: its current company, a new one, or one its input names. */
const PERSON_SOURCES: readonly unknown[] = ["current", "new"];

/** The success statuses, and what each answers. */
const JSON_SUCCESSES = ["200", "201", "303"];
const NO_BODY_SUCCESSES = ["202", "204"];

/**
 * The types a query field may have. /v1 reads a query value as a number for
 * an integer or a number field and as text for any other, so a boolean, a
 * list, an object or null could never arrive as MCP takes it.
 */
const QUERY_TYPES: readonly unknown[] = ["string", "integer", "number"];

/** Keys whose values are data, not schemas, so the strictness walk skips them. */
const DATA_KEYS = new Set(["default", "examples", "const", "enum"]);

type Entry = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Entry {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A value as a problem shows it: as JSON, and a missing value as undefined. */
function shown(value: unknown): string {
  return value === undefined ? "undefined" : JSON.stringify(value);
}

function field(value: unknown, ...path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    current = isRecord(current) ? current[key] : undefined;
  }
  return current;
}

/** Whether every object in a JSON Schema refuses unknown fields. */
function everyObjectStrict(node: unknown): boolean {
  if (Array.isArray(node)) {
    return node.every(everyObjectStrict);
  }
  if (!isRecord(node)) {
    return true;
  }
  if (node["type"] === "object" && node["additionalProperties"] !== false) {
    return false;
  }
  return Object.entries(node).every(([key, value]) => {
    if (key === "properties" && isRecord(value)) {
      // A map from field names to schemas: a field may be named "default".
      return Object.values(value).every(everyObjectStrict);
    }
    return DATA_KEYS.has(key) || everyObjectStrict(value);
  });
}

/**
 * The JSON Schema of a strict object schema, or undefined when the schema is
 * not one. It reads what the schema takes, not what it gives: zod writes
 * additionalProperties false for the output of any object, since it drops
 * unknown fields there, but only a strict object refuses them.
 */
function strictObject(schema: unknown): JsonSchema | undefined {
  if (!(schema instanceof z.ZodObject)) {
    return undefined;
  }
  const json = jsonSchemaOf(schema, "input");
  return everyObjectStrict(json) ? json : undefined;
}

/** The names of an object JSON Schema's fields. */
function fieldNames(json: JsonSchema | undefined): string[] {
  return Object.keys(field(json, "properties") ?? {});
}

/** Whether a strict object's fields are all required strings, as path parameters are. */
function requiredStrings(json: JsonSchema): boolean {
  const required = field(json, "required");
  const names = fieldNames(json);
  return names.every((name) => field(json, "properties", name, "type") === "string" && Array.isArray(required) && required.includes(name));
}

/** The idempotency key header of an entry: "required", "optional", or undefined when it declares none. */
function keyHeader(headers: unknown): "required" | "optional" | undefined {
  if (!(headers instanceof z.ZodObject) || !(IDEMPOTENCY_KEY_HEADER in headers.shape)) {
    return undefined;
  }
  const required = field(jsonSchemaOf(headers, "input"), "required");
  return Array.isArray(required) && required.includes(IDEMPOTENCY_KEY_HEADER) ? "required" : "optional";
}

/** The field that a company source {"input": "<field>"} names, or undefined for any other value. */
function companyField(company: unknown): string | undefined {
  if (!isRecord(company) || Object.keys(company).join() !== "input") {
    return undefined;
  }
  const input = company["input"];
  return typeof input === "string" && input !== "" ? input : undefined;
}

/** Whether a company source is one the registry knows. */
function knownSource(company: unknown): boolean {
  return (COMPANY_SOURCES as readonly unknown[]).includes(company) || companyField(company) !== undefined;
}

/** Whether a value is a list of strings. */
function strings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** What is wrong with the values of x-nortfox, each one by itself. */
function markProblems(name: string, meta: Entry, permissions: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const { permission, scope, tool, writes, assistant, list, session, company, personalOutput, secretOutput, verifies } = meta;
  for (const mark of Object.keys(meta).filter((key) => !MARKS.includes(key))) {
    problems.push(`${name} has the mark ${JSON.stringify(mark)} in x-nortfox, which the registry does not know.`);
  }
  if (typeof permission !== "string" || permission.trim() === "") {
    problems.push(`${name} has no permission. An operation that reads no data says "public".`);
  } else if (!(OPEN_PERMISSIONS as readonly string[]).includes(permission) && !permissions.has(permission)) {
    problems.push(`${name} needs the permission ${JSON.stringify(permission)}, which is not on the list.`);
  }
  if (scope !== null && !(SCOPES as readonly unknown[]).includes(scope)) {
    problems.push(`${name} has the scope ${shown(scope)}. A scope is one of SCOPES, or null.`);
  }
  if (typeof tool !== "string" || tool.trim() === "") {
    problems.push(`${name} has no MCP tool text.`);
  }
  if (typeof writes !== "boolean" || typeof assistant !== "boolean" || typeof list !== "boolean") {
    problems.push(`${name} must say whether it writes, whether it is a list and whether the assistant may call it, each true or false.`);
  }
  if (!SESSION_MARKS.includes(session)) {
    problems.push(`${name} has the session mark ${shown(session)}. It is "flow", "only" or null.`);
  }
  if (!knownSource(company)) {
    problems.push(`${name} has the company source ${shown(company)}. It is "none", "credential", "current", "new" or {"input": "<field>"}.`);
  }
  if (!strings(personalOutput)) {
    problems.push(`${name} has the personal output ${shown(personalOutput)}. It is the list of the JSON Pointers of the output's personal fields.`);
  }
  if (!strings(secretOutput)) {
    problems.push(`${name} has the secret output ${shown(secretOutput)}. It is the list of the JSON Pointers of the output's secret fields.`);
  }
  if (verifies !== null && !(VERIFIES as readonly unknown[]).includes(verifies)) {
    problems.push(`${name} verifies ${shown(verifies)}. It is "password", "code" or null.`);
  }
  return [...problems, ...bankIdMarkProblems(name, meta), ...keylessMarkProblems(name, meta)];
}

/** What is wrong with the keyless mark: it is true, and only the two operations of KEYLESS_OPERATIONS have it, each a signed-in write. */
function keylessMarkProblems(name: string, meta: Entry): string[] {
  if (!Object.hasOwn(meta, "keyless")) {
    return [];
  }
  const mark = meta["keyless"];
  if (mark !== true) {
    return [`${name} has the keyless mark ${shown(mark)}. It is true, or absent.`];
  }
  if (!KEYLESS_OPERATIONS.has(name)) {
    return [`${name} has the keyless mark, which only collectBankIdVerification and cancelBankIdVerification have.`];
  }
  return meta["writes"] === true && meta["permission"] === SIGNED_IN
    ? []
    : [`${name} has the keyless mark, which only a signed-in write has: a write that runs before sign-in takes no key anyway, and a read none.`];
}

/** What is wrong with the bankId mark: it is "start" or "collect", and only the two starts and the two collects have it, each its own. */
function bankIdMarkProblems(name: string, meta: Entry): string[] {
  if (!Object.hasOwn(meta, "bankId")) {
    return [];
  }
  const mark = meta["bankId"];
  if (!(BANKID_MARKS as readonly unknown[]).includes(mark)) {
    return [`${name} has the bankId mark ${shown(mark)}. It is "start" or "collect".`];
  }
  const own = BANKID_MARKED.get(name);
  if (own === undefined) {
    return [`${name} has the bankId mark ${shown(mark)}, which only startBankIdLogin, startBankIdVerification, collectBankIdLogin and collectBankIdVerification have.`];
  }
  return mark === own ? [] : [`${name} has the bankId mark ${shown(mark)}. Its mark is ${JSON.stringify(own)}.`];
}

/** Why an operation names no scope, or undefined for one that a token may call by a scope. */
function noScope(meta: Entry): string | undefined {
  const { permission, session } = meta;
  if (permission === PUBLIC) {
    return "is public, so it";
  }
  if (session === "flow") {
    return "serves the browser's session, so no token calls it and it";
  }
  if (session === "only") {
    return "needs a browser session, so no token calls it and it";
  }
  // One that runs before sign-in and does not serve the session is refused for that already.
  return permission === NONE ? "runs before sign-in, so it" : undefined;
}

/**
 * What is wrong with the scope against the other marks. A token calls by a
 * scope every operation that is not public and neither serves nor needs a
 * browser session, so such an operation names one, and no other does.
 */
function scopeProblems(name: string, meta: Entry): string[] {
  const { scope } = meta;
  const why = noScope(meta);
  if (why === undefined) {
    return scope === null
      ? [`${name} neither is public nor serves or needs a browser session, so a token may call it: it names the scope the token needs, one of SCOPES, not null.`]
      : [];
  }
  return scope === null ? [] : [`${name} ${why} names no scope: its scope is null, not ${JSON.stringify(scope)}.`];
}

/** What is wrong with how the marks of a well-formed x-nortfox go together. */
function pairingProblems(name: string, meta: Entry): string[] {
  const { permission, writes, session, company, verifies } = meta;
  const problems: string[] = [];
  if (verifies !== null && permission !== SIGNED_IN) {
    problems.push(`${name} verifies ${JSON.stringify(verifies)}, which only a signed-in operation does: its permission is "signed-in", not ${JSON.stringify(permission)}.`);
  }
  if (permission === PUBLIC && writes === true) {
    problems.push(`${name} is public and writes. A public operation reads and writes no data.`);
  }
  if (session === "only" && (permission === PUBLIC || permission === NONE)) {
    problems.push(`${name} needs a browser session, so it needs an actor: its permission is "signed-in" or a permission, not ${JSON.stringify(permission)}.`);
  }
  if (permission === NONE && session === null) {
    problems.push(`${name} runs before sign-in, so it serves the browser's session: its session mark must be "flow".`);
  }
  if (session === "flow" && permission !== NONE && permission !== SIGNED_IN) {
    problems.push(`${name} serves the browser's session, so its permission is "none" or "signed-in", not ${JSON.stringify(permission)}.`);
  }
  const open = (OPEN_PERMISSIONS as readonly unknown[]).includes(permission);
  if (company === "credential" && open) {
    problems.push(`${name} takes its company from the credential, which only an operation that needs a permission does.`);
  }
  if (company === "none" && !open) {
    problems.push(`${name} needs the permission ${JSON.stringify(permission)}, so it takes its company from the credential, not "none".`);
  }
  if ((PERSON_SOURCES.includes(company) || companyField(company) !== undefined) && permission !== SIGNED_IN) {
    problems.push(`${name} has the company source ${JSON.stringify(company)}, which only a signed-in operation may have.`);
  }
  return [...problems, ...scopeProblems(name, meta)];
}

/** What is wrong with x-nortfox, which the other checks read. */
function metaProblems(name: string, meta: Entry, permissions: ReadonlySet<string>): string[] {
  const problems = markProblems(name, meta, permissions);
  // How the marks go together is read only when each one is right by itself.
  return problems.length > 0 ? problems : pairingProblems(name, meta);
}

/**
 * What is wrong with the credentials in OpenAPI's security: an operation that
 * needs an actor names the ones that can name it, the session's cookie and,
 * for one that a token may call by its scope, a bearer token; and an
 * operation that needs none names none. So openapi.json says what the
 * permission and the scope ask. The marks are read only once each is right,
 * so the scope here is null or a scope of SCOPES.
 */
function securityProblems(name: string, entry: Entry, meta: Entry): string[] {
  const scope = meta["scope"];
  const wanted = securityOf(String(meta["permission"]), typeof scope === "string" ? scope : null);
  const security = entry["security"];
  if (JSON.stringify(security) === JSON.stringify(wanted)) {
    return [];
  }
  return wanted === undefined
    ? [`${name} needs no actor, so it has no security, not ${shown(security)}.`]
    : [`${name} needs an actor, so its security is ${JSON.stringify(wanted)}, not ${shown(security)}.`];
}

/** What is wrong with a write's key: a write takes one, unless it runs before sign-in or carries the keyless mark, which take none. */
function keyProblems(name: string, entry: Entry, meta: unknown): string[] {
  const header = keyHeader(field(entry, "request", "headers"));
  if (field(meta, "permission") === NONE) {
    return header === undefined ? [] : [`${name} runs before sign-in, so it takes no idempotency key, but it declares the ${IDEMPOTENCY_KEY_HEADER} header.`];
  }
  if (field(meta, "keyless") === true) {
    return header === undefined ? [] : [`${name} is keyless, so it takes no idempotency key, but it declares the ${IDEMPOTENCY_KEY_HEADER} header.`];
  }
  return field(meta, "writes") === true && header !== "required" ? [`${name} writes, but takes no required ${IDEMPOTENCY_KEY_HEADER} header.`] : [];
}

/** The names a path gives in {braces}, in their order. The group always matches, at least an empty name. */
function pathNames(path: string): string[] {
  return [...path.matchAll(/\{([^}]*)\}/g)].map((match) => String(match[1]));
}

/** What is wrong with the path, and with its parameters against the path. */
function pathProblems(name: string, path: unknown, paramsSchema: unknown): { readonly problems: string[]; readonly params: JsonSchema | undefined } {
  const problems: string[] = [];
  if (typeof path !== "string" || !PATH.test(path)) {
    problems.push(
      `${name} has the path ${shown(path)}. A path is /v1/ and a lower-case kebab-case word, then more such words or {parameter} segments, with no trailing slash.`,
    );
  }
  const params = paramsSchema === undefined ? undefined : strictObject(paramsSchema);
  if (paramsSchema !== undefined && (params === undefined || !requiredStrings(params))) {
    problems.push(`${name}: its path parameters must be a strict object of required strings.`);
    return { problems, params: undefined };
  }
  const named = typeof path === "string" ? pathNames(path) : [];
  const taken = fieldNames(params);
  for (const [index, parameter] of named.entries()) {
    if (named.indexOf(parameter) !== index) {
      problems.push(`${name}'s path names {${parameter}} twice.`);
    } else if (!taken.includes(parameter)) {
      problems.push(`${name}'s path names {${parameter}}, but it takes no parameter ${parameter}.`);
    }
  }
  for (const parameter of taken.filter((each) => !named.includes(each))) {
    problems.push(`${name} takes the parameter ${parameter}, which its path does not name.`);
  }
  return { problems, params };
}

/** The success answer of an entry, and what is wrong with it. */
interface Success {
  readonly status: string | undefined;
  readonly output: JsonSchema | undefined;
  readonly problems: readonly string[];
}

/** The success statuses an entry answers: each 2xx and 3xx of its responses. */
function successStatuses(entry: Entry): string[] {
  return Object.keys(field(entry, "responses") ?? {}).filter((status) => /^[23][0-9][0-9]$/.test(status));
}

/** The success answer: exactly one of 200, 201, 202, 204 and 303, with JSON or with no body as its status asks. */
function successOf(name: string, entry: Entry): Success {
  const statuses = successStatuses(entry);
  const [status, ...more] = statuses;
  if (status === undefined) {
    return { status, output: undefined, problems: [`${name} has no success answer: 200 or 201 with JSON, 202 or 204 with no body, or 303.`] };
  }
  if (more.length > 0) {
    return { status: undefined, output: undefined, problems: [`${name} has more than one success answer: ${statuses.join(", ")}.`] };
  }
  const response = field(entry, "responses", status);
  if (NO_BODY_SUCCESSES.includes(status)) {
    const problems = field(response, "content") === undefined ? [] : [`${name} answers ${status}, which has no body, but it declares one.`];
    return { status, output: undefined, problems };
  }
  if (!JSON_SUCCESSES.includes(status)) {
    return { status: undefined, output: undefined, problems: [`${name} answers ${status}. A success is 200 or 201 with JSON, 202 or 204 with no body, or 303.`] };
  }
  const schema = field(response, "content", "application/json", "schema");
  if (schema === undefined) {
    return { status, output: undefined, problems: [`${name} answers ${status} with no application/json schema.`] };
  }
  const output = strictObject(schema);
  return { status, output, problems: output === undefined ? [`${name}: its output must be a strict object, and so must every object in it.`] : [] };
}

/** What is wrong with a redirect, and with a GET that writes. */
function redirectProblems(name: string, entry: Entry, meta: unknown, success: Success): string[] {
  const problems: string[] = [];
  const get = entry["method"] === "get";
  if (success.status === "303") {
    if (!get || field(meta, "permission") !== NONE) {
      problems.push(`${name} answers 303, which only a GET operation that runs before sign-in may do.`);
    }
    const { output } = success;
    if (output !== undefined && (fieldNames(output).join() !== "location" || !requiredStrings(output))) {
      problems.push(`${name} answers 303, so its output is the location alone, a string.`);
    }
    if (field(entry, "responses", "303", "headers", "Location") === undefined) {
      problems.push(`${name} answers 303 without a Location header.`);
    }
  } else if (get && field(meta, "writes") === true) {
    problems.push(`${name} is a GET that writes. Only a GET that runs before sign-in and answers 303 may write.`);
  }
  return problems;
}

/** What is wrong with the flat input of an MCP tool: the path's, the query's and the body's fields share no name, and none is the key's. */
function flatInputProblems(name: string, parts: readonly (readonly [string, readonly string[]])[]): string[] {
  const problems: string[] = [];
  for (const [index, [part, names]] of parts.entries()) {
    for (const [other, otherNames] of parts.slice(index + 1)) {
      for (const shared of names.filter((fieldName) => otherNames.includes(fieldName))) {
        problems.push(`${name}: the ${part} and the ${other} both have a field ${JSON.stringify(shared)}.`);
      }
    }
  }
  if (parts.some(([, names]) => names.includes(IDEMPOTENCY_KEY_ARGUMENT))) {
    problems.push(`${name} has a field "${IDEMPOTENCY_KEY_ARGUMENT}", the name of a write's key on MCP.`);
  }
  return problems;
}

/** Whether an object JSON Schema has the field `name` as a required string. */
function requiredString(json: JsonSchema | undefined, name: string): boolean {
  const required = field(json, "required");
  return field(json, "properties", name, "type") === "string" && Array.isArray(required) && required.includes(name);
}

/** A list of pointers that the registry derives from the output schema: its mark, its name in the texts, and how it is read. */
interface MarkedOutput {
  readonly mark: "personalOutput" | "secretOutput";
  readonly kind: "personal" | "secret";
  readonly pointers: (schema: z.ZodType) => string[];
}

const PERSONAL_OUTPUT: MarkedOutput = { mark: "personalOutput", kind: "personal", pointers: personalPointers };
const SECRET_OUTPUT: MarkedOutput = { mark: "secretOutput", kind: "secret", pointers: secretPointers };

/**
 * The marked fields of the output, as the output schema gives them: none for
 * an answer with no body, and undefined when there is no success answer, or
 * its schema is no zod schema, which other checks refuse.
 */
function markedFields(entry: Entry, success: Success, marked: MarkedOutput): string[] | undefined {
  if (success.status === undefined) {
    return undefined;
  }
  if (NO_BODY_SUCCESSES.includes(success.status)) {
    return [];
  }
  const schema = field(entry, "responses", success.status, "content", "application/json", "schema");
  return schema instanceof z.ZodType ? marked.pointers(schema) : undefined;
}

/**
 * What is wrong with the personal or the secret output: it must be the list
 * that personal() or secret() gives for the output schema, in its order, and
 * empty for an answer with no body. A list that is no list of strings is a
 * mark's problem already.
 */
function markedProblems(name: string, entry: Entry, meta: unknown, success: Success, marked: MarkedOutput): string[] {
  const listed = field(meta, marked.mark);
  const wanted = markedFields(entry, success, marked);
  if (!strings(listed) || wanted === undefined || JSON.stringify(listed) === JSON.stringify(wanted)) {
    return [];
  }
  return [`${name}'s ${marked.kind} output is ${JSON.stringify(listed)}, but the ${marked.kind} fields of its output are ${JSON.stringify(wanted)}.`];
}

/**
 * The secret fields in the output of an operation that a token may call:
 * one that is not public and neither serves nor needs a browser session, so
 * one that names a scope. Its output holds no secret, so no token and no MCP
 * client ever gets a credential in an answer. The fields are read from the
 * output schema, not from the list that x-nortfox gives.
 */
function tokenSecretProblems(name: string, entry: Entry, meta: unknown, success: Success): string[] {
  const secrets = markedFields(entry, success, SECRET_OUTPUT) ?? [];
  if (!isRecord(meta) || noScope(meta) !== undefined || secrets.length === 0) {
    return [];
  }
  return [`${name} may be called with a token, so its output holds no secret, but its secret fields are ${JSON.stringify(secrets)}.`];
}

/** What is wrong with one entry, apart from the duplicates. */
function entryProblems(entry: Entry, name: string, permissions: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const id = entry["operationId"];
  if (typeof id !== "string" || !ID.test(id)) {
    problems.push(`The operation id ${JSON.stringify(id)} is not a camelCase tool name of at most 64 letters and digits.`);
  }
  const meta = entry["x-nortfox"];
  if (!isRecord(meta)) {
    problems.push(
      `${name} declares no x-nortfox: its permission, scope, MCP tool text, assistant flag, writes flag, list flag, session mark, company source, personal output, secret output and what it verifies.`,
    );
  } else {
    const marks = metaProblems(name, meta, permissions);
    // The credentials follow from the permission, so they are read only once the marks are right.
    problems.push(...(marks.length > 0 ? marks : securityProblems(name, entry, meta)));
  }
  problems.push(...keyProblems(name, entry, meta));
  const path = pathProblems(name, entry["path"], field(entry, "request", "params"));
  problems.push(...path.problems);
  const method = entry["method"];
  if (!(METHODS as readonly unknown[]).includes(method)) {
    problems.push(`${name} has the method ${JSON.stringify(method)}. An operation uses get, post, put, patch or delete.`);
  }

  const querySchema = field(entry, "request", "query");
  const query = querySchema === undefined ? undefined : strictObject(querySchema);
  if (querySchema !== undefined && query === undefined) {
    problems.push(`${name}: its query must be a strict object, and so must every object in it.`);
  }
  for (const fieldName of fieldNames(query).filter((each) => !QUERY_TYPES.includes(field(query, "properties", each, "type")))) {
    problems.push(`${name}: its query field ${JSON.stringify(fieldName)} is not a string, an integer or a number, the values a query string carries.`);
  }
  const bodyConfig = field(entry, "request", "body");
  const body = bodyConfig === undefined ? undefined : strictObject(field(bodyConfig, "content", "application/json", "schema"));
  if (bodyConfig !== undefined && body === undefined) {
    problems.push(`${name}: its body must be a strict object, and so must every object in it.`);
  }
  const verifying = fieldNames(body).filter((fieldName) => VERIFYING_FIELDS.includes(fieldName));
  const actor = field(meta, "permission") !== PUBLIC && field(meta, "permission") !== NONE;
  if (verifying.length > 0 && actor && field(meta, "verifies") === null) {
    problems.push(`${name} needs an actor and takes ${JSON.stringify(verifying)} in its body, so it says what it verifies: "password" or "code".`);
  }
  if (bodyConfig !== undefined && method === "get") {
    problems.push(`${name} is a GET with a body. A GET takes its input in the path and the query: HTTP gives a GET's content no meaning, and fetch cannot send it.`);
  }
  const success = successOf(name, entry);
  problems.push(...success.problems, ...redirectProblems(name, entry, meta, success));

  // An MCP tool takes the path's, the query's and the body's fields in one object, beside the key.
  const queryNames = fieldNames(query);
  problems.push(
    ...flatInputProblems(name, [
      ["path", fieldNames(path.params)],
      ["query", queryNames],
      ["body", fieldNames(body)],
    ]),
  );

  const input = companyField(field(meta, "company"));
  if (input !== undefined && ![path.params, query, body].some((part) => requiredString(part, input))) {
    problems.push(`${name} takes its company from the input field ${JSON.stringify(input)}, which its input does not have as a required string.`);
  }
  problems.push(
    ...markedProblems(name, entry, meta, success, PERSONAL_OUTPUT),
    ...markedProblems(name, entry, meta, success, SECRET_OUTPUT),
    ...tokenSecretProblems(name, entry, meta, success),
  );

  if (field(meta, "list") === true) {
    const page = fieldNames(success.output);
    const paged = ["limit", "cursor"].every((fieldName) => queryNames.includes(fieldName));
    if (!paged || !["items", "nextCursor", "total"].every((fieldName) => page.includes(fieldName))) {
      problems.push(`${name} is a list, but lacks limit, cursor or a page of items, nextCursor and total.`);
    }
  }
  return problems;
}

/** A route: its method, and its path cut into segments, each a word or a parameter. */
interface Route {
  readonly label: string;
  readonly method: string;
  readonly segments: readonly string[];
}

function routeOf(entry: Entry): Route {
  const method = String(entry["method"]).toUpperCase();
  const path = String(entry["path"]);
  return { label: `${method} ${path}`, method, segments: path.split("/") };
}

function isParameter(segment: string): boolean {
  return segment.startsWith("{");
}

/**
 * Whether two routes of other methods name one path's parameters in two
 * ways: as many segments, each the same word or a parameter in both, and
 * some parameter with another name. OpenAPI takes such paths as one path,
 * which must not be written twice, and /v1 answers 405 with one path's
 * methods in Allow.
 */
function renamed(a: Route, b: Route): boolean {
  return (
    a.method !== b.method &&
    a.segments.length === b.segments.length &&
    a.segments.join("/") !== b.segments.join("/") &&
    a.segments.every((segment, index) => {
      // The two have as many segments, so b has one at each index of a.
      const other = String(b.segments[index]);
      return segment === other || (isParameter(segment) && isParameter(other));
    })
  );
}

/** Whether two routes can answer the same request: one method, and each segment the same word or a parameter in either. */
function overlap(a: Route, b: Route): boolean {
  return (
    a.method === b.method &&
    a.segments.length === b.segments.length &&
    a.segments.every((segment, index) => {
      // The two have as many segments, so b has one at each index of a.
      const other = String(b.segments[index]);
      return segment === other || isParameter(segment) || isParameter(other);
    })
  );
}

/**
 * Every problem of a registry: each entry's own, then the ids and routes
 * that two entries share. `permissions` lists the permissions an entry may
 * need besides "public", "none" and "signed-in". An empty list means the
 * registry passes.
 */
export function registryProblems(operations: readonly unknown[], permissions: readonly string[]): string[] {
  const known = new Set(permissions);
  const problems: string[] = [];
  const ids = new Set<unknown>();
  const routes: Route[] = [];
  const duplicates: string[] = [];
  for (const [index, entry] of operations.entries()) {
    if (!isRecord(entry)) {
      problems.push(`entry ${String(index)} is not a route object.`);
      continue;
    }
    const id = entry["operationId"];
    problems.push(...entryProblems(entry, typeof id === "string" && id !== "" ? id : `entry ${String(index)}`, known));
    if (ids.has(id)) {
      duplicates.push(`Two operations have the id ${JSON.stringify(id)}.`);
    }
    ids.add(id);
    const route = routeOf(entry);
    const same = routes.find((other) => other.label === route.label);
    if (same !== undefined) {
      duplicates.push(`Two operations have the route ${route.label}.`);
    } else {
      for (const other of routes.filter((each) => overlap(each, route))) {
        duplicates.push(`Two operations can answer the same path: ${other.label} and ${route.label}.`);
      }
    }
    for (const other of routes.filter((each) => renamed(each, route))) {
      duplicates.push(`Two operations name the parameters of one path in two ways: ${other.label} and ${route.label}. A path's parameters have one name in every operation.`);
    }
    routes.push(route);
  }
  return [...problems, ...duplicates];
}
