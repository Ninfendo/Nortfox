// SPDX-License-Identifier: AGPL-3.0-only

// Keeps the backup settings, the log settings, the migrate step, the server
// and Caddy of an install (docs/decisions/0007-self-hosting-and-backups.md and
// 0008-authentication.md) in the files that set them: the compose file,
// pgBackRest's config, the three images (PostgreSQL's, the server's, and
// Caddy's with the web app's build), the first start's script that takes
// the first full backups, and the Caddyfile. It refuses any other service in
// an install's compose file, and any other compose file that it takes in. The
// point-in-time restore test, deploy/backup-test/pitr.sh, checks the backup
// settings on a running stack, and the compose test,
// deploy/compose-test/run.sh, the server and Caddy. This guard makes a changed
// copy of a file fail without one. It also keeps the two tests' own compose
// files from changing a setting, so each test runs the install's own
// settings, and keeps the install's secrets and env files out of the images'
// build context.
//
// The guard reads the compose files and the Caddyfile line by line. So the
// compose files keep to plain block YAML, and the guard refuses another form:
// one document, one key to a line with no quotes, each value ended on the
// line where it starts, a list or a mapping in brackets too, and no anchor,
// alias, merge key or tag. The Caddyfile keeps one directive to a line, opens
// a block at the end of its line and closes it on a line of its own.
//
// The guard compares the lines of the script, pgBackRest's config,
// .dockerignore and the Dockerfiles with the white space around them taken
// off. So it first refuses every white space in them but a space, a tab and
// a line's end.

import { imagesIn, isPostgres } from "./images.ts";

export const COMPOSE = "deploy/compose.yaml";
export const BACKUP_TEST_COMPOSE = "deploy/backup-test/compose.yaml";
export const COMPOSE_TEST_COMPOSE = "deploy/compose-test/compose.yaml";
export const PGBACKREST_CONF = "deploy/postgres/pgbackrest.conf";
export const POSTGRES_IMAGE = "deploy/postgres/Dockerfile";
export const SERVER_IMAGE = "deploy/server/Dockerfile";
export const DOCKERIGNORE = ".dockerignore";
export const STANZA_SCRIPT = "deploy/postgres/initdb/20-stanza.sh";
export const CADDYFILE = "deploy/caddy/Caddyfile";
export const CADDY_IMAGE_FILE = "deploy/caddy/Dockerfile";

/**
 * The paths that Caddy passes to the server (issue 12, Caddy; decision 8):
 * the API under /v1, the OAuth endpoints among them, MCP, the API's
 * description, the OAuth discovery paths under /.well-known/ with the forms
 * that carry a path after them, the compatible API under /3 (slice 2e),
 * which answers each path there that it does not know itself, and its login:
 * the authorization step, the token step and the revoke endpoint. Every
 * other path gets the web app's page, so a client never gets the page in
 * place of the server's answer.
 */
export const SERVER_PATHS: readonly string[] = [
  "/v1",
  "/v1/*",
  "/mcp",
  "/openapi.json",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/*",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-authorization-server/*",
  "/.well-known/openid-configuration",
  "/3",
  "/3/*",
  "/oauth-v1/auth",
  "/oauth-v1/token",
  "/oauth-v1/revoke",
];

/** A path of SERVER_PATHS as a pattern of RE2: its dots literal, and a last /* as the rest of a path, with no query. */
function serverPathPattern(path: string): string {
  return path.replaceAll(".", "[.]").replace(/\/\*$/, "/[^?]*");
}

/**
 * The one line of @server: a CEL expression over the request's URI as Caddy
 * passes it to the server, {http.request.uri}, its path still escaped. It
 * matches exactly SERVER_PATHS, in their letter case, with any query, and no
 * path with a dot segment, written or escaped, which the server's URL parser
 * would resolve to another path. Caddy's path matcher would not do: it
 * ignores letter case, and decodes and cleans the path before it compares,
 * while the server gets the path as it came.
 */
export const SERVER_MATCHER =
  "expression `{http.request.uri}.matches(\"^(" +
  SERVER_PATHS.map(serverPathPattern).join("|") +
  ")([?].*)?$\") && !{http.request.uri}.matches(\"^[^?]*/([.]|%2[Ee])([.]|%2[Ee])?([/?]|$)\")`";

/**
 * The global options, line by line, a block's lines between its head and its
 * end: no trust store, HTTP/1.1 and HTTP/2 alone, and Caddy's log as JSON
 * with every NortFox token in a request's URI replaced, and the value of
 * every code parameter, such as an OIDC provider's authorization code at
 * completeOidcLogin, and of every state parameter, such as the one that a
 * program or an MCP client sends a browser to log in with, and with no
 * address of the client. A NortFox token there is one of the form nf?_, or an
 * access token of the compatible API, which is a JWT. Caddy logs the URI, the
 * headers and the addresses of a request that it cannot pass to the server.
 * A setup link, an invitation and an authorization request travel in a path.
 * Caddy redacts Authorization and Cookie itself. A program written for the
 * established system's older login may still send its token and its secret in
 * Access-Token and Client-Secret, which NortFox reads nowhere, so the log
 * drops those two (slice 2e, plan 2.20). A client's address is personal
 * data, which NortFox keeps only in a sign-in's entries (issue 12), so the
 * log keeps neither the connection's address, the client's, nor an
 * X-Forwarded-For that the client or a proxy before Caddy sent.
 */
export const GLOBAL_OPTIONS: readonly string[] = [
  "skip_install_trust",
  "servers {",
  "protocols h1 h2",
  "}",
  "log default {",
  "format filter {",
  "wrap json",
  "request>uri regexp ([?&](?:code|state)=)[^&]*|nf[a-z]_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]* ${1}REDACTED",
  "request>remote_ip delete",
  "request>client_ip delete",
  "request>headers>X-Forwarded-For delete",
  "request>headers>Access-Token delete",
  "request>headers>Client-Secret delete",
  "}",
  "}",
];

/**
 * The web app's Content-Security-Policy (plan D23): scripts, styles, fonts,
 * images and connections from its own origin alone, no plugin, no base
 * address, forms posted only to its origin, and no frame on another site, so
 * the consent page cannot be framed (RFC 9700, 4.16).
 */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/**
 * The headers that Caddy sets on every answer over HTTPS: HTTPS only, the
 * CSP, no frame on another site in an older browser either, no Referer,
 * which would take a token in a path to another site, and no guessing of a
 * content type.
 */
export const BROWSER_HEADERS: readonly (readonly [name: string, value: string])[] = [
  ["Strict-Transport-Security", "max-age=31536000"],
  ["Content-Security-Policy", CSP],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "no-referrer"],
  ["X-Content-Type-Options", "nosniff"],
];

/**
 * The postgres service's command: WAL archiving through pgBackRest, a closed
 * segment after at most 60 seconds, and a log of a failed statement with no
 * DETAIL, which can hold the failing row, and no parameter, which can hold a
 * secret of the request.
 */
export const POSTGRES_COMMAND = [
  "postgres",
  "-c",
  "wal_level=replica",
  "-c",
  "archive_mode=on",
  "-c",
  "archive_command=pgbackrest --stanza=nortfox archive-push %p",
  "-c",
  "archive_timeout=60",
  "-c",
  "log_error_verbosity=terse",
  "-c",
  "log_parameter_max_length_on_error=0",
];

/**
 * The postgres service's health check: the file that the first start writes
 * in the data folder before its first full backups
 * (deploy/postgres/initdb/20-stanza.sh), no file on the data volume that says
 * those backups are still to come, and then pg_isready over TCP.
 */
export const POSTGRES_HEALTHCHECK =
  '["CMD-SHELL", "test -f /var/lib/postgresql/18/docker/nortfox-first-start-done && test ! -e /var/lib/postgresql/nortfox-first-backups-pending && pg_isready --host 127.0.0.1 --username postgres --dbname nortfox"]';

/** The settings that only the postgres service's command sets. */
const COMMAND_SETTING = /\b(wal_level|archive_mode|archive_command|archive_timeout|log_error_verbosity|log_parameter_max_length_on_error)\b/;

interface Line {
  readonly number: number;
  readonly text: string;
}

interface Entry {
  readonly line: number;
  /** The text after the key's colon. */
  readonly value: string;
  /** The lines under the key. */
  readonly block: readonly Line[];
}

const indentOf = (text: string): number => text.length - text.trimStart().length;

/** A line of one key: the key, and the text after its colon. */
function keyOf(text: string): { key: string; value: string } | undefined {
  const found = /^\s*([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(text);
  return found?.[1] === undefined ? undefined : { key: found[1], value: (found[2] ?? "").trim() };
}

/** What ends a line for a reader of YAML 1.1, such as Docker Compose's: a comment ends there too. */
const YAML_LINE_END = /\r\n|[\n\r\u0085\u2028\u2029]/;

/** The lines that hold YAML: no blank line, no comment line, and no comment after a value. */
function yamlLines(text: string): Line[] {
  return text
    .split(YAML_LINE_END)
    .map((line, index) => ({ number: index + 1, text: CLOSED_LINE.exec(line)?.[1] ?? line.replace(/(?:^|[ \t]+)#.*$/, "").replace(/[ \t]+$/, "") }))
    .filter((line) => line.text !== "");
}

/** The entry of `key` among the lines of a block: the key at the block's first indent, and the lines under it. */
function entryIn(lines: readonly Line[], key: string): Entry | undefined {
  const indent = indentOf(lines[0]?.text ?? "");
  const start = lines.findIndex((line) => indentOf(line.text) === indent && keyOf(line.text)?.key === key);
  const found = lines[start];
  if (found === undefined) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && indentOf(line.text) <= indent);
  return { line: found.number, value: keyOf(found.text)?.value ?? "", block: lines.slice(start + 1, end === -1 ? undefined : end) };
}

/** The entry at a path of keys. */
function entryAt(lines: readonly Line[], path: readonly string[]): Entry | undefined {
  let entry: Entry | undefined = { line: 0, value: "", block: lines };
  for (const key of path) {
    entry = entryIn(entry.block, key);
    if (entry === undefined) {
      return undefined;
    }
  }
  return entry;
}

/** The keys right under a block, each with its entry. */
function keysIn(lines: readonly Line[]): Map<string, Entry> {
  const indent = indentOf(lines[0]?.text ?? "");
  const keys = new Map<string, Entry>();
  for (const line of lines) {
    const key = indentOf(line.text) === indent ? keyOf(line.text)?.key : undefined;
    const entry = key === undefined ? undefined : entryIn(lines, key);
    if (key !== undefined && entry !== undefined && !keys.has(key)) {
      keys.set(key, entry);
    }
  }
  return keys;
}

const trimmed = (entry: Entry | undefined): string[] => entry?.block.map((line) => line.text.trim()) ?? [];

/** Whether `lines` holds `wanted` in a row. */
function holdsInARow(lines: readonly string[], wanted: readonly string[]): boolean {
  return lines.some((_line, start) => wanted.every((line, offset) => lines[start + offset] === line));
}

const sameLines = (found: readonly string[], wanted: readonly string[]): boolean =>
  found.length === wanted.length && found.every((line, index) => line === wanted[index]);

/** A line that the guard reads: an item of a list, or one plain key, indented with spaces. */
const PLAIN_LINE = /^ *(?:-|[A-Za-z0-9_.-]+:)(?: |$)/;

/** What stands before a value on a PLAIN_LINE: the indent, an item's dash, and a plain key. */
const BEFORE_VALUE = /^ *(?:-(?: +|$))?(?:[A-Za-z0-9_.-]+:(?: +|$))?/;

/** A string in quotes, from its first quote to its last. */
const QUOTED = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'`;

/**
 * Plain text: it starts with none of YAML's signs, and holds no colon that
 * ends a key, and no white space but spaces. A quote in it opens nothing. For
 * YAML a no-break space at its end is a part of the value. keyOf and trimmed
 * take it off, so the guard would find a pinned value where Compose reads
 * another one.
 */
const PLAIN = String.raw`(?![-?:](?: |$))[^\s"'[\]{}!&*|>%@#,\x60](?:[^\s:]| |:(?=\S))*`;

/**
 * Plain text in brackets, where a comma and a bracket end it too. It starts
 * with a colon only before a letter or a digit, as ::1 does, and holds no
 * question mark before a space: in {:'a} and in [a? 'b] the quote opens a
 * string for Compose.
 */
const PLAIN_IN_BRACKETS = String.raw`(?::+(?=\w)|(?![-?][\s,[\]{}])[^\s"'[\]{}!&*|>%@#,\x60:])(?:[^\s,[\]{}:?]|\?(?! )|:(?=[^\s,[\]{}])| +(?=[^\s,[\]{}#]))*`;

/** What stands between two commas in a list or a mapping in brackets: plain text or a string in quotes, with a key of either form before it or none. */
const IN_BRACKETS = `(?:${PLAIN_IN_BRACKETS} *: +|(?:${QUOTED}) *: *)?(?:${PLAIN_IN_BRACKETS}|${QUOTED}) *`;

/** What the brackets hold, with a comma after the last or none. */
const ITEMS = ` *(?:${IN_BRACKETS}(?:, *${IN_BRACKETS})*(?:, *)?)?`;

/** A string in quotes, or a list or a mapping in brackets with no other in it. */
const CLOSED = String.raw`${QUOTED}|\[${ITEMS}\]|\{${ITEMS}\}`;

/** A line with a CLOSED value, and a comment after it or none. A hash in one of the value's strings starts no comment. */
const CLOSED_LINE = new RegExp(String.raw`(${BEFORE_VALUE.source}(?:${CLOSED}))[ \t]*(?:[ \t]#.*)?$`);

/**
 * The values that end on their own line, as YAML reads them too. Every other
 * value is refused, also one that would end there, so nothing has to be known
 * of it.
 */
const ENDED_VALUE = new RegExp(`^(?:${CLOSED}|${PLAIN})$`);

/** The text of a PLAIN_LINE after its dash and its key. */
const valueOf = (line: Line): string => line.text.replace(BEFORE_VALUE, "");

/** Whether a line is a PLAIN_LINE with a value that ends on it. */
const givesValue = (line: Line): boolean => PLAIN_LINE.test(line.text) && ENDED_VALUE.test(valueOf(line));

/** Whether a line continues the mapping that starts beside the dash of the item right above it. */
function continuesItem(above: Line, line: Line): boolean {
  const dash = /^ *- +(?=[A-Za-z0-9_.-]+:(?: |$))/.exec(above.text)?.[0];
  return dash?.length === indentOf(line.text) && keyOf(line.text) !== undefined;
}

/**
 * What the guard cannot read: a key given twice under one parent; an anchor,
 * alias or merge key; any line that is no PLAIN_LINE, such as the start of a
 * second document or a key in quotes; a value that is no ENDED_VALUE, such as
 * a string that goes on over the next lines; and a line further in than one
 * that has a value, which YAML may read as more of that value. Compose reads
 * each of those, and merges every document, so each could set what no check
 * sees, or hide from Compose what a check sees (issue #210).
 */
function yamlFormProblems(path: string, lines: readonly Line[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    // In a string in quotes, such a sign is text.
    const signs = givesValue(line) ? line.text.replace(new RegExp(QUOTED, "g"), '""') : line.text;
    const reference = /(?:^|\s)[&*][A-Za-z0-9_-]+|<<\s*:/.test(signs);
    if (reference) {
      problems.push(`${path}:${String(line.number)} uses a YAML anchor, alias or merge key. The guard reads the file line by line, so the file holds none.`);
    }
    if (!PLAIN_LINE.test(line.text)) {
      problems.push(
        `${path}:${String(line.number)} is neither an item of a list nor a plain key, indented with spaces. ` +
          "The guard reads the file line by line, so the file holds one document, and each key in it stands on its own line with no quotes.",
      );
    } else if (!reference && valueOf(line) !== "" && !givesValue(line)) {
      problems.push(
        `${path}:${String(line.number)} gives a value in a form that the guard cannot follow to its end. ` +
          "The guard reads the file line by line, so a value ends on the line where it starts: plain text with no white space but spaces, " +
          "one string in quotes, or one list or mapping in brackets that holds only those two. It has no tag, and is no block of text. " +
          "Write any other list or mapping with one item or key to a line, and any other text in quotes.",
      );
    }
    const above = lines[index - 1];
    if (above !== undefined && givesValue(above) && indentOf(line.text) > indentOf(above.text) && !continuesItem(above, line)) {
      problems.push(
        `${path}:${String(line.number)} stands further in than the line above it, which has a value already. ` +
          "YAML reads an item there as more of that value, and the guard as an item of its own.",
      );
    }
    // The key of a list item belongs to that item; any other key to the nearest line above it that sits further out.
    const item = /^\s*-\s+(.*)$/.exec(line.text)?.[1];
    const key = keyOf(item ?? line.text)?.key;
    const parent =
      item === undefined ? lines.slice(0, index).findLast((above) => indentOf(above.text) < indentOf(line.text))?.number ?? 0 : line.number;
    if (key !== undefined) {
      const id = `${String(parent)}:${key}`;
      if (seen.has(id)) {
        problems.push(`${path}:${String(line.number)} gives the key ${key} a second time. The guard reads the first, and Compose the last.`);
      }
      seen.add(id);
    }
  }
  return problems;
}

const OFFSITE = (variable: string): RegExp => new RegExp(`^\\$\\{${variable}:\\?[^}]+\\}$`);

/** The entry at a path of keys in the compose file. */
type At = (...path: string[]) => Entry | undefined;

/** A service that runs its image's own command, with its environment from the compose file alone. */
function ownCommandProblems(at: At, service: string): string[] {
  return ["command", "entrypoint", "env_file"]
    .filter((key) => at("services", service, key) !== undefined)
    .map(
      (key) =>
        `${COMPOSE}: services.${service} sets ${key}. The service runs its image's own command, ` +
        "and takes its environment from the compose file alone, where the guard reads it.",
    );
}

/** The server's BankID settings and the test-install mark, each of which the compose file passes on from deploy/.env, and gives no value of its own. */
const SERVER_BANKID_SETTINGS = ["NORTFOX_BANKID_ENVIRONMENT", "NORTFOX_BANKID_CERTIFICATE_FILE", "NORTFOX_BANKID_PASSPHRASE_FILE", "NORTFOX_TEST_INSTALL"] as const;

/** The addresses of the operator's privacy notice and terms (issue 245), which the compose file passes on in the same way. */
const SERVER_OPERATOR_LINKS = ["NORTFOX_PRIVACY_NOTICE_URL", "NORTFOX_TERMS_URL"] as const;

/**
 * What is wrong with the server service: the server's image, as the app
 * role, with the install secret and the public origin, reading the
 * client's address from the hop that Caddy adds, with BankID's settings,
 * the test-install mark and the addresses of the operator's privacy notice
 * and terms from deploy/.env alone, with the app role's
 * password and the install secret as its only secrets, once the migrations
 * are applied.
 */
function serverServiceProblems(at: At): string[] {
  const problems: string[] = [];
  const need = (ok: boolean, problem: string): void => {
    if (!ok) {
      problems.push(`${COMPOSE}: ${problem}`);
    }
  };
  const environment = (name: string): string | undefined => at("services", "server", "environment", name)?.value;
  need(
    sameLines(trimmed(at("services", "server", "build")), ["context: ..", "dockerfile: deploy/server/Dockerfile"]),
    "services.server.build must be the context .. and the dockerfile deploy/server/Dockerfile: the server's image.",
  );
  need(
    environment("NORTFOX_DATABASE_URL") === "postgres://nortfox_app@postgres:5432/nortfox",
    "services.server.environment.NORTFOX_DATABASE_URL must be postgres://nortfox_app@postgres:5432/nortfox: " +
      "the server runs as the app role, which row level security holds.",
  );
  need(
    environment("NORTFOX_DATABASE_PASSWORD_FILE") === "/run/secrets/app-password",
    "services.server.environment.NORTFOX_DATABASE_PASSWORD_FILE must be /run/secrets/app-password, the app role's password.",
  );
  need(
    environment("NORTFOX_SECRET_KEY_FILE") === "/run/secrets/install-key",
    "services.server.environment.NORTFOX_SECRET_KEY_FILE must be /run/secrets/install-key, the install secret.",
  );
  need(
    OFFSITE("NORTFOX_PUBLIC_ORIGIN").test(environment("NORTFOX_PUBLIC_ORIGIN") ?? ""),
    "services.server.environment.NORTFOX_PUBLIC_ORIGIN must be the required variable ${NORTFOX_PUBLIC_ORIGIN:?...}, " +
      "so the server does not start without the install's origin.",
  );
  need(
    environment("NORTFOX_TRUST_PROXY") === '"1"',
    'services.server.environment.NORTFOX_TRUST_PROXY must be "1": Caddy stands in front of the server, ' +
      "so the server reads each request's address from the hop that Caddy adds to X-Forwarded-For.",
  );
  // BankID's settings come from the install's deploy/.env, or stay unset (slice 2f, part 4).
  for (const name of SERVER_BANKID_SETTINGS) {
    need(
      environment(name) === `\${${name}:-}`,
      `services.server.environment.${name} must be \${${name}:-}: the install's deploy/.env sets it or leaves it unset, ` +
        "and the compose file gives it no value of its own, so no install gets BankID's test environment or the test-install mark by default.",
    );
  }
  // The operator writes both texts, so only the install's deploy/.env says where they are.
  for (const name of SERVER_OPERATOR_LINKS) {
    need(
      environment(name) === `\${${name}:-}`,
      `services.server.environment.${name} must be \${${name}:-}: the install's deploy/.env sets it or leaves it unset, ` +
        "and the compose file gives it no value of its own, so no install links to a text that its operator did not choose.",
    );
  }
  need(
    environment("NORTFOX_BANKID_PROVIDER") === undefined,
    "services.server.environment sets NORTFOX_BANKID_PROVIDER, which is gone: the server does not start with it. " +
      "BankID's settings are NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE.",
  );
  need(
    sameLines(trimmed(at("services", "server", "secrets")), ["- app-password", "- install-key"]),
    "services.server.secrets must be app-password and install-key alone: the app role's password and the install secret. " +
      "The server gets no other secret.",
  );
  need(
    sameLines(trimmed(at("services", "server", "depends_on")), ["migrate:", "condition: service_completed_successfully"]),
    "services.server.depends_on must be migrate with the condition service_completed_successfully, " +
      "so the server starts once the migrations are applied.",
  );
  need(
    at("secrets", "install-key", "file")?.value === "./secrets/install-key",
    "secrets.install-key.file must be ./secrets/install-key: the install secret, beside the other secrets.",
  );
  return [...problems, ...ownCommandProblems(at, "server")];
}

/** The official caddy image at an exact version; its digest is the image guard's to check. */
const CADDY_IMAGE = /^caddy:\d+\.\d+\.\d+(?:-alpine)?@sha256:[0-9a-f]{64}$/;

/**
 * What is wrong with the caddy service: its image, with the web app's build,
 * from deploy/caddy/Dockerfile; HTTPS and HTTP on the ports that the env
 * file sets; the Caddyfile read-only; its certificates on volumes of their
 * own; the site address from a required variable; and a start once the
 * server answers.
 */
function caddyServiceProblems(at: At): string[] {
  const problems: string[] = [];
  const need = (ok: boolean, problem: string): void => {
    if (!ok) {
      problems.push(`${COMPOSE}: ${problem}`);
    }
  };
  need(
    at("services", "caddy", "image") === undefined &&
      at("services", "caddy", "build", "context")?.value === ".." &&
      at("services", "caddy", "build", "dockerfile")?.value === CADDY_IMAGE_FILE &&
      keysIn(at("services", "caddy", "build")?.block ?? []).size === 2,
    `services.caddy.build must be the context .. and the dockerfile ${CADDY_IMAGE_FILE}, with no image: Caddy's image, with the web app's build.`,
  );
  need(
    sameLines(trimmed(at("services", "caddy", "ports")), ['- "${NORTFOX_HTTPS_PORT:-443}:443"', '- "${NORTFOX_HTTP_PORT:-80}:80"']),
    'services.caddy.ports must be "${NORTFOX_HTTPS_PORT:-443}:443" and "${NORTFOX_HTTP_PORT:-80}:80" alone: ' +
      "HTTPS and HTTP on the ports that deploy/.env sets, 443 and 80 by default.",
  );
  need(
    sameLines(trimmed(at("services", "caddy", "volumes")), ["- ./caddy/Caddyfile:/etc/caddy/Caddyfile:ro", "- caddy-data:/data", "- caddy-config:/config"]),
    "services.caddy.volumes must mount caddy/Caddyfile at /etc/caddy/Caddyfile, read-only, " +
      "and the volumes caddy-data at /data and caddy-config at /config, and nothing else: the web app's files are in the image, and an install's logos come from compose.override.yaml.",
  );
  need(
    OFFSITE("NORTFOX_SITE_ADDRESS").test(at("services", "caddy", "environment", "NORTFOX_SITE_ADDRESS")?.value ?? ""),
    "services.caddy.environment.NORTFOX_SITE_ADDRESS must be the required variable ${NORTFOX_SITE_ADDRESS:?...}, " +
      "so Caddy does not start without the install's host name.",
  );
  need(
    sameLines(trimmed(at("services", "caddy", "depends_on")), ["server:", "condition: service_healthy"]),
    "services.caddy.depends_on must be server with the condition service_healthy, so Caddy starts once the server answers.",
  );
  need(
    at("volumes", "caddy-data") !== undefined && at("volumes", "caddy-config") !== undefined,
    "volumes must declare caddy-data and caddy-config, so Caddy's certificates, its keys and its own certificate authority outlive its container.",
  );
  return [...problems, ...ownCommandProblems(at, "caddy")];
}

/** The keys of the file itself, and no other: an include takes in the services of another file, and so may a key that Compose gets later. */
const TOP_LEVEL: readonly string[] = ["name", "services", "networks", "volumes", "secrets"];

/** The services of an install, and no other. A slice that adds a service adds it here. */
const SERVICES: readonly string[] = ["postgres", "migrate", "server", "caddy"];

/** Names as a sentence has them: a, b and c. */
const listed = (names: readonly string[]): string => `${names.slice(0, -1).join(", ")} and ${String(names.at(-1))}`;

/**
 * Each service that is none of SERVICES, whatever it sets: one built from a
 * Dockerfile, with no image and no port, pins nothing that another check
 * reads (issue #210). And each key of the file that is none of TOP_LEVEL. A
 * name in a form that keyOf cannot read is yamlFormProblems' to refuse.
 */
function otherServiceProblems(lines: readonly Line[]): string[] {
  return [
    ...[...keysIn(lines)]
      .filter(([key]) => !TOP_LEVEL.includes(key))
      .map(
        ([key, entry]) =>
          `${COMPOSE}:${String(entry.line)} sets ${key}. The file sets ${listed(TOP_LEVEL)} alone, ` +
          "and takes in no other compose file, which the guard would not read.",
      ),
    ...[...keysIn(entryAt(lines, ["services"])?.block ?? [])]
      .filter(([service]) => !SERVICES.includes(service))
      .map(
        ([service, entry]) =>
          `${COMPOSE}:${String(entry.line)} adds the service ${service}. An install runs ${listed(SERVICES)} alone. ` +
          "A slice that adds a service adds it to SERVICES in scripts/guards/deploy.ts.",
      ),
  ];
}

/** What is wrong with deploy/compose.yaml; empty when nothing is. */
export function composeProblems(text: string): string[] {
  const lines = yamlLines(text);
  const problems = yamlFormProblems(COMPOSE, lines);
  const at: At = (...path) => entryAt(lines, path);
  const need = (ok: boolean, problem: string): void => {
    if (!ok) {
      problems.push(`${COMPOSE}: ${problem}`);
    }
  };

  need(
    sameLines(trimmed(at("services", "postgres", "build")), ["context: ..", "dockerfile: deploy/postgres/Dockerfile"]),
    "services.postgres.build must be the context .. and the dockerfile deploy/postgres/Dockerfile: PostgreSQL with pgBackRest.",
  );
  const command = at("services", "postgres", "command");
  need(
    command?.value === "" &&
      sameLines(
        trimmed(command),
        POSTGRES_COMMAND.map((part) => `- ${part}`),
      ),
    `services.postgres.command must be exactly ${POSTGRES_COMMAND.join(" ")}, one item to a line. ` +
      "PostgreSQL archives each WAL segment through pgBackRest to both repositories, and closes a segment after at most 60 seconds. " +
      "Its log of a failed statement holds no DETAIL and no parameter, so no row and no secret of a request reaches the log.",
  );
  for (const [option, variable] of [
    ["PGBACKREST_REPO2_TYPE", "NORTFOX_REPO2_TYPE"],
    ["PGBACKREST_REPO2_PATH", "NORTFOX_REPO2_PATH"],
  ] as const) {
    need(
      OFFSITE(variable).test(at("services", "postgres", "environment", option)?.value ?? ""),
      `services.postgres.environment.${option} must be the required variable \${${variable}:?...}, so the stack does not start without the off-site repository.`,
    );
  }
  for (const line of trimmed(at("services", "postgres", "environment"))) {
    const option = /^(?:-\s+)?(PGBACKREST_[A-Z0-9_]*)\s*[:=]/.exec(line)?.[1];
    if (option !== undefined && option !== "PGBACKREST_REPO2_TYPE" && option !== "PGBACKREST_REPO2_PATH") {
      problems.push(
        `${COMPOSE}: services.postgres.environment sets ${option}. pgBackRest's options are in deploy/postgres/pgbackrest.conf ` +
          "and the repo2-options secret; only the off-site repository's type and path come from the environment.",
      );
    }
  }
  for (const key of ["env_file", "entrypoint"]) {
    need(
      at("services", "postgres", key) === undefined,
      `services.postgres sets ${key}. The service runs the image's own entrypoint, with its first-start scripts, ` +
        "and takes its environment from the compose file alone, where the guard reads it.",
    );
  }
  need(
    holdsInARow(trimmed(at("services", "postgres", "secrets")), ["- source: repo2-options", "target: /etc/pgbackrest/conf.d/repo2.conf"]),
    "services.postgres.secrets must mount repo2-options at /etc/pgbackrest/conf.d/repo2.conf: the off-site repository's other options.",
  );
  const volumes = trimmed(at("services", "postgres", "volumes"));
  need(
    volumes.includes("- data:/var/lib/postgresql") && volumes.includes("- backups:/var/lib/pgbackrest"),
    "services.postgres.volumes must mount the volume data at /var/lib/postgresql, and the volume backups, the local repository, at /var/lib/pgbackrest.",
  );
  need(
    at("volumes", "data") !== undefined && at("volumes", "backups") !== undefined,
    "volumes must declare data and backups, so the data and the local repository are volumes of their own.",
  );
  need(
    at("services", "postgres", "healthcheck", "test")?.value === POSTGRES_HEALTHCHECK,
    `services.postgres.healthcheck.test must be ${POSTGRES_HEALTHCHECK}: the mark that the first start finished, no mark that its first backups are still to come, ` +
      "then pg_isready over TCP, on 127.0.0.1. A first start that failed, or stopped during its first backups, is then never healthy, " +
      "and the first start's setup server listens on its socket only, so the migrations wait until the setup is done.",
  );

  need(
    sameLines(trimmed(at("services", "migrate", "build")), ["context: ..", "dockerfile: deploy/server/Dockerfile"]),
    "services.migrate.build must be the context .. and the dockerfile deploy/server/Dockerfile: the server's image.",
  );
  need(
    at("services", "migrate", "command")?.value === '["node", "apps/server/dist/db/migrate-main.js"]',
    'services.migrate.command must be ["node", "apps/server/dist/db/migrate-main.js"]: the migration runner.',
  );
  need(
    at("services", "migrate", "environment", "NORTFOX_DATABASE_URL")?.value === "postgres://nortfox_owner@postgres:5432/nortfox",
    "services.migrate.environment.NORTFOX_DATABASE_URL must be postgres://nortfox_owner@postgres:5432/nortfox: the migrations run as the owner role.",
  );
  need(
    at("services", "migrate", "environment", "NORTFOX_DATABASE_PASSWORD_FILE")?.value === "/run/secrets/owner-password",
    "services.migrate.environment.NORTFOX_DATABASE_PASSWORD_FILE must be /run/secrets/owner-password, the owner role's password.",
  );
  need(at("services", "migrate", "restart")?.value === '"no"', 'services.migrate.restart must be "no": the migrate step runs once.');
  need(
    sameLines(trimmed(at("services", "migrate", "depends_on")), ["postgres:", "condition: service_healthy"]),
    "services.migrate.depends_on must be postgres with the condition service_healthy, so the migrations run once PostgreSQL is set up.",
  );

  need(
    sameLines(trimmed(at("networks")), ["default:", "enable_ipv6: true"]),
    "networks must set the default network's enable_ipv6 to true, and nothing else: Docker then hands a client that comes over IPv6 to Caddy with its own address. " +
      "On a network of IPv4 alone, Caddy sees the network's gateway as every IPv6 client, which then share one limit and record the gateway's address at a sign-in.",
  );
  problems.push(...serverServiceProblems(at), ...caddyServiceProblems(at), ...otherServiceProblems(lines));
  for (const [service, entry] of keysIn(at("services")?.block ?? [])) {
    need(
      entryIn(entry.block, "extends") === undefined,
      `services.${service} sets extends, which takes in the settings of another service or file, such as a port. The guard reads each service's settings where it stands.`,
    );
    for (const key of ["ports", "network_mode"]) {
      if (service !== "caddy" && entryIn(entry.block, key) !== undefined) {
        problems.push(
          `${COMPOSE}: services.${service} sets ${key}. Only Caddy publishes a port: ` +
            "the server, PostgreSQL and the migrate step are reached on the stack's own network alone.",
        );
      }
    }
  }

  const inCommand = new Set([command?.line, ...(command?.block.map((line) => line.number) ?? [])]);
  for (const line of lines) {
    const setting = COMMAND_SETTING.exec(line.text)?.[1];
    if (setting !== undefined && !inCommand.has(line.number)) {
      problems.push(`${COMPOSE}:${String(line.number)} names ${setting} outside services.postgres.command, where the archive and log settings are set.`);
    }
  }
  return problems;
}

/** What may stand at each place in a test's compose file. */
const TEST_COMPOSE_KEYS: ReadonlyMap<string, readonly string[] | "any"> = new Map<string, readonly string[] | "any">([
  ["", ["name", "services", "secrets", "volumes"]],
  ["services", ["postgres", "caddy", "mailpit"]],
  ["services.postgres", ["volumes"]],
  ["services.caddy", ["volumes"]],
  ["services.mailpit", ["image", "ports"]],
  ["secrets", "any"],
  ["secrets.*", ["file"]],
  ["volumes", "any"],
]);

/**
 * What is wrong with a test's compose file, which the test runs on top of
 * deploy/compose.yaml: its own project name, the file of each of the
 * install's secrets, made up by `script`, and a local volume as the off-site
 * repository; and in the compose test's file alone, Caddy's logo folder and
 * the mail sink, Mailpit, with its one pinned image and its web port on
 * 127.0.0.1. Nothing else. So the test runs the install's own settings and
 * never reads an install's own secrets.
 */
function testComposeProblems(path: string, name: string, script: string, text: string, compose: string): string[] {
  const lines = yamlLines(text);
  const problems = yamlFormProblems(path, lines);
  if (entryAt(lines, ["name"])?.value !== name) {
    problems.push(`${path}: name must be ${name}, a project of its own, so the test never touches an install's containers or volumes.`);
  }
  const walk = (block: readonly Line[], where: string, rule: string): void => {
    const allowed = TEST_COMPOSE_KEYS.get(rule);
    for (const [key, entry] of keysIn(block)) {
      const at = where === "" ? key : `${where}.${key}`;
      if (entry.value.startsWith("{")) {
        problems.push(
          `${path}:${String(entry.line)} gives ${at} as a mapping in brackets. The guard reads a mapping's keys from their lines, so each key of it stands on a line of its own.`,
        );
      }
      if (allowed === "any") {
        walk(entry.block, at, `${rule}.*`);
      } else if (allowed?.includes(key) === true) {
        walk(entry.block, at, at);
      } else {
        problems.push(
          `${path}:${String(entry.line)} sets ${at}. On top of deploy/compose.yaml the test sets only its project name, ` +
            "its secrets' files, the off-site volume and, in the compose test, its logo folder and its mail sink, so it runs the install's own settings.",
        );
      }
    }
  };
  walk(lines, "", "");
  if (!sameLines(trimmed(entryAt(lines, ["services", "postgres", "volumes"])), ["- offsite:/var/lib/pgbackrest-offsite"])) {
    problems.push(`${path}: services.postgres.volumes must be offsite at /var/lib/pgbackrest-offsite alone, the stand-in for the off-site repository.`);
  }
  const logos = entryAt(lines, ["services", "caddy", "volumes"]);
  if (logos !== undefined && (path !== COMPOSE_TEST_COMPOSE || !sameLines(trimmed(logos), [`- ${TEST_LOGOS}:/srv/brand-logos:ro`]))) {
    problems.push(
      `${path}: services.caddy.volumes may be set only by the compose test, to ${TEST_LOGOS} at /srv/brand-logos, read-only, alone: ` +
        "the made-up logo that run.sh writes, as an install's compose.override.yaml mounts its logo folder.",
    );
  }
  const sink = entryAt(lines, ["services", "mailpit"]);
  if (
    sink !== undefined &&
    (path !== COMPOSE_TEST_COMPOSE ||
      entryIn(sink.block, "image")?.value !== MAIL_SINK_IMAGE ||
      !sameLines(trimmed(entryIn(sink.block, "ports")), [`- 127.0.0.1:${TEST_MAIL_PORT}:8025`]))
  ) {
    problems.push(
      `${path}: services.mailpit may be set only by the compose test, as the image ${MAIL_SINK_IMAGE} alone, with its web port 8025 on ` +
        `127.0.0.1:${TEST_MAIL_PORT} alone: the mail sink that the browser suite reads (plan D40).`,
    );
  }
  const files = keysIn(entryAt(lines, ["secrets"])?.block ?? []);
  for (const secret of keysIn(entryAt(yamlLines(compose), ["secrets"])?.block ?? []).keys()) {
    if (entryIn(files.get(secret)?.block ?? [], "file") === undefined) {
      problems.push(
        `${path} must set the file of each secret of deploy/compose.yaml, and sets none for ${secret}. ` +
          `So the test reads only the made-up secrets that ${script} makes, never an install's own.`,
      );
    }
  }
  return problems;
}

/** The compose test's logo folder, which run.sh makes with a made-up logo (deploy/compose-test/run.sh). */
const TEST_LOGOS = "${NORTFOX_TEST_LOGOS:?run.sh sets NORTFOX_TEST_LOGOS}";

/**
 * The compose test's mail sink (plan D40): Mailpit, pinned by its digest,
 * which takes the server's mail on its SMTP port 1025 inside the stack, and
 * gives the browser suite its web API on 127.0.0.1 only, at the port that
 * run.sh picks. An install runs none.
 */
export const MAIL_SINK_IMAGE = "axllent/mailpit:v1.34.1@sha256:1c0beb8db617aa61841cfcbb166529a6c246f606059038e3b0bf08d609fbfb3d";

/** The port of this machine where run.sh puts the mail sink's web API. */
const TEST_MAIL_PORT = "${NORTFOX_TEST_MAIL_PORT:?run.sh sets NORTFOX_TEST_MAIL_PORT}";

/** What is wrong with deploy/backup-test/compose.yaml, given deploy/compose.yaml; empty when nothing is. */
export function backupTestProblems(text: string, compose: string): string[] {
  return testComposeProblems(BACKUP_TEST_COMPOSE, "nortfox-backup-test", "pitr.sh", text, compose);
}

/** What is wrong with deploy/compose-test/compose.yaml, given deploy/compose.yaml; empty when nothing is. */
export function composeTestProblems(text: string, compose: string): string[] {
  return testComposeProblems(COMPOSE_TEST_COMPOSE, "nortfox-compose-test", "run.sh", text, compose);
}

/**
 * The lines of a file with a white space that is neither a space, a tab nor
 * a line's end, such as a no-break space, a byte order mark or a wide space.
 * JavaScript's trim and \s take each of them, and the program that reads the
 * file may keep one: for bash it is a part of the word that it stands at. A
 * line could then be right for the guard and do something else.
 */
function whiteSpaceProblems(path: string, text: string): string[] {
  return text.split(/\r?\n/).flatMap((line, index) => {
    const found = /[^\S \t]/.exec(line)?.[0];
    if (found === undefined) {
      return [];
    }
    const sign = `U+${found.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
    return [
      `${path}:${String(index + 1)} holds ${sign}, a white space that is neither a space, a tab nor a line's end. ` +
        "The program that reads the file may keep it as a part of a word, where the guard would take it off and find the line that it wants.",
    ];
  });
}

interface Option {
  readonly line: number;
  readonly section: string;
  readonly key: string;
  readonly value: string;
}

const KEEP_EVERY_BACKUP = "the repository keeps every full backup, and removing one is the operator's step.";

/** The options that pgbackrest.conf sets, each once, in its section. */
const PGBACKREST_PINS: readonly (readonly [section: string, key: string, value: string, why: string])[] = [
  ["global", "repo1-path", "/var/lib/pgbackrest", "the local repository, on its own volume."],
  ["global", "repo1-retention-full", "9999999", KEEP_EVERY_BACKUP],
  ["global", "repo2-retention-full", "9999999", KEEP_EVERY_BACKUP],
  ["nortfox", "pg1-path", "/var/lib/postgresql/18/docker", "the data folder of the PostgreSQL 18 image."],
];

const FROM_VARIABLES =
  "the off-site repository's type and path come from the compose file's required variables, so the stack does not start without them.";

/** The options that pgbackrest.conf never sets. */
const PGBACKREST_FORBIDDEN: ReadonlyMap<string, string> = new Map([
  ["repo2-type", FROM_VARIABLES],
  ["repo2-path", FROM_VARIABLES],
  ["repo1-type", "repo1 is the local repository, a folder on the backups volume."],
  ["archive-push-queue-max", "it drops WAL when the queue is full, and a restore then cannot reach a point after it."],
]);

/** What is wrong with deploy/postgres/pgbackrest.conf; empty when nothing is. */
export function pgbackrestProblems(text: string): string[] {
  const problems = whiteSpaceProblems(PGBACKREST_CONF, text);
  const options: Option[] = [];
  let section: string | undefined;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    const where = `${PGBACKREST_CONF}:${String(index + 1)}`;
    const opened = /^\[([^\]]+)\]$/.exec(line)?.[1];
    const option = /^([a-z0-9-]+)=(.*)$/.exec(line);
    if (line === "" || line.startsWith("#")) {
      continue;
    } else if (opened !== undefined) {
      section = opened;
      if (opened !== "global" && opened !== "nortfox") {
        problems.push(
          `${where} opens the section [${opened}]. The file holds [global] and [nortfox] alone, so no command's own section changes a setting.`,
        );
      }
    } else if (option?.[1] === undefined) {
      problems.push(`${where} is neither a [section] nor an option=value line.`);
    } else if (section === undefined) {
      problems.push(`${where} sets ${option[1]} before any section.`);
    } else {
      const key = option[1];
      if (options.some((found) => found.section === section && found.key === key)) {
        problems.push(`${where} sets ${key} a second time in [${section}].`);
      }
      options.push({ line: index + 1, section, key, value: option[2] ?? "" });
    }
  }
  for (const [pinSection, key, value, why] of PGBACKREST_PINS) {
    const set = options.filter((found) => found.key === key);
    if (set.length !== 1 || set[0]?.section !== pinSection || set[0].value !== value) {
      problems.push(`${PGBACKREST_CONF} must set ${key}=${value} once, in [${pinSection}]: ${why}`);
    }
  }
  for (const [key, why] of PGBACKREST_FORBIDDEN) {
    if (options.some((found) => found.key === key)) {
      problems.push(`${PGBACKREST_CONF} sets ${key}, which it must not: ${why}`);
    }
  }
  return problems;
}

/** A Dockerfile's instructions, each on one line: a backslash at a line's end continues it. */
function instructions(text: string): string[] {
  return text
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/** The words that each `apt-get install` in a Dockerfile installs, its options among them. */
function aptInstalls(text: string): string[] {
  return instructions(text)
    .filter((line) => line.startsWith("RUN "))
    .flatMap((line) => line.split(/&&|;|\|/))
    .map((command) => /\bapt-get install\b(.*)$/.exec(command.trim())?.[1])
    .filter((words) => words !== undefined)
    .flatMap((words) => words.trim().split(" "));
}

const POSTGRES_COPIES: readonly (readonly [line: string, why: string])[] = [
  ["COPY --chmod=0644 deploy/postgres/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf", "pgBackRest's config, where pgBackRest reads it."],
  ["COPY --chmod=0644 db/roles.sql /usr/local/share/nortfox/roles.sql", "the cluster roles, which 10-roles.sh reads there."],
  [
    "COPY --chmod=0644 db/database.sql /usr/local/share/nortfox/database.sql",
    "what a superuser sets in the database nortfox, and in the cluster's other databases, which 10-roles.sh reads there.",
  ],
  [
    "COPY --chmod=0644 db/other-databases.sql /usr/local/share/nortfox/other-databases.sql",
    "what a superuser sets in the cluster's other databases, which 10-roles.sh reads there.",
  ],
  ["COPY --chmod=0755 deploy/postgres/initdb/ /docker-entrypoint-initdb.d/", "the first-start scripts, where the image's entrypoint runs them."],
];

/** What is wrong with deploy/postgres/Dockerfile; empty when nothing is. Its digest is the image guard's to check. */
export function postgresImageProblems(text: string): string[] {
  const problems = whiteSpaceProblems(POSTGRES_IMAGE, text);
  const images = imagesIn(POSTGRES_IMAGE, text);
  if (images.length !== 1 || !images.every((use) => isPostgres(use.image))) {
    problems.push(`${POSTGRES_IMAGE} must build FROM the postgres image, and from nothing else.`);
  }
  const pgbackrest = aptInstalls(text).filter((word) => /^pgbackrest(?:$|=)/.test(word));
  if (pgbackrest.length === 0 || !pgbackrest.every((word) => /^pgbackrest=[0-9][0-9A-Za-z.+~:-]*$/.test(word))) {
    problems.push(`${POSTGRES_IMAGE} must install pgbackrest with apt-get at a pinned version, as pgbackrest=<version>.`);
  }
  const lines = instructions(text);
  for (const [line, why] of POSTGRES_COPIES) {
    if (!lines.includes(line)) {
      problems.push(`${POSTGRES_IMAGE} must hold the line "${line}": ${why}`);
    }
  }
  return problems;
}

/** What is wrong with deploy/server/Dockerfile, given the root package.json; empty when nothing is. */
export function serverImageProblems(text: string, packageJson: string): string[] {
  const problems = whiteSpaceProblems(SERVER_IMAGE, text);
  const manifest: unknown = JSON.parse(packageJson);
  const manager =
    typeof manifest === "object" && manifest !== null && "packageManager" in manifest ? String(manifest.packageManager) : "";
  const wanted = /^pnpm@(\S+)$/.exec(manager)?.[1];
  if (wanted === undefined) {
    return [...problems, "package.json names no pnpm version in packageManager."];
  }
  const lines = instructions(text);
  const installed = [...text.matchAll(/\bpnpm@(\S+)/g)].map((found) => found[1] ?? "");
  if (installed.length === 0) {
    problems.push(`${SERVER_IMAGE} must install pnpm@${wanted}, the version that package.json names.`);
  }
  for (const version of installed.filter((found) => found !== wanted)) {
    problems.push(`${SERVER_IMAGE} installs pnpm@${version}, but package.json names pnpm@${wanted}. The image builds with the pnpm that the repository uses.`);
  }
  const installs = lines.flatMap((line) => line.split("&&")).filter((command) => /\bpnpm install\b/.test(command));
  for (const command of installs) {
    if (!/\s--frozen-lockfile\b/.test(command) || !/\s--ignore-scripts\b/.test(command)) {
      problems.push(
        `${SERVER_IMAGE} runs pnpm install without --frozen-lockfile and --ignore-scripts. Each install keeps to pnpm-lock.yaml and runs no install script.`,
      );
    }
  }
  if (!lines.includes("COPY db/migrations db/migrations")) {
    problems.push(`${SERVER_IMAGE} must hold the line "COPY db/migrations db/migrations": the migrate step applies the migrations of the same commit.`);
  }
  return [...problems, ...serverNodeProblems(text, manifest)];
}

/**
 * What is wrong with deploy/caddy/Dockerfile, given the root package.json;
 * empty when nothing is: a stage on the server's own node image builds the
 * web app with the pnpm that package.json names, from pnpm-lock.yaml and with
 * no install script, and writes the compressed copies; the official caddy
 * image gets the build at /srv. The digests are the image guard's to check.
 */
export function caddyImageProblems(text: string, packageJson: string, serverImage: string): string[] {
  const problems = whiteSpaceProblems(CADDY_IMAGE_FILE, text);
  const manifest: unknown = JSON.parse(packageJson);
  const manager = typeof manifest === "object" && manifest !== null && "packageManager" in manifest ? String(manifest.packageManager) : "";
  const lines = instructions(text);
  const froms = lines.filter((line) => line.startsWith("FROM "));
  const serverNode = imagesIn(SERVER_IMAGE, serverImage).map((use) => use.image)[0] ?? "";
  if (froms.length !== 2 || froms[0] !== `FROM ${serverNode} AS web` || !CADDY_IMAGE.test(froms[1]?.slice("FROM ".length) ?? "")) {
    problems.push(
      `${CADDY_IMAGE_FILE} must have two stages: FROM the server's node image AS web, which builds the web app, and FROM the official caddy image at an exact version, as caddy:2.11.9-alpine@sha256: and its digest.`,
    );
  }
  if (!lines.includes(`RUN npm install --global --no-fund --no-audit ${manager}`)) {
    problems.push(`${CADDY_IMAGE_FILE} must install ${manager}, the pnpm that package.json names, as the server's image does.`);
  }
  const build = 'RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@nortfox/web..." && pnpm --filter @nortfox/web run build && node scripts/web/precompress.ts apps/web/dist';
  if (!lines.includes(build) || lines.flatMap((line) => line.split("&&")).filter((command) => /\bpnpm install\b/.test(command)).length !== 1) {
    problems.push(
      `${CADDY_IMAGE_FILE} must build the web app with the one line "${build}": each install keeps to pnpm-lock.yaml and runs no install script, ` +
        "and each text file of the build gets its compressed copies, which Caddy serves.",
    );
  }
  if (!lines.includes("COPY --from=web /nortfox/apps/web/dist /srv")) {
    problems.push(`${CADDY_IMAGE_FILE} must hold the line "COPY --from=web /nortfox/apps/web/dist /srv": the build, where the Caddyfile serves it from.`);
  }
  return problems;
}

/** A node image at an exact version: the version, and the image without its digest. */
const NODE_IMAGE = /^((?:docker\.io\/library\/)?node:(\d+)\.(\d+)\.(\d+)-[a-z0-9.-]+)@sha256:[0-9a-f]{64}$/;

/** The Node versions that the engines range in package.json allows: from a lowest version up to a major it stays below. */
function enginesOf(manifest: unknown): { range: string; lowest: readonly [number, number, number]; below: number } | string {
  const engines = typeof manifest === "object" && manifest !== null && "engines" in manifest ? manifest.engines : undefined;
  const range = typeof engines === "object" && engines !== null && "node" in engines ? engines.node : undefined;
  const write = 'Write it as ">=24.7 <25", so the guard can tell which Node versions it allows.';
  if (typeof range !== "string") {
    return `The engines range in package.json is missing. ${write}`;
  }
  const bounds = /^>=\s*(\d+)\.(\d+)(?:\.(\d+))?\s+<\s*(\d+)$/.exec(range.trim());
  if (bounds === null) {
    return `The engines range in package.json is ${JSON.stringify(range)}. ${write}`;
  }
  return { range, lowest: [Number(bounds[1]), Number(bounds[2]), Number(bounds[3] ?? "0")], below: Number(bounds[4]) };
}

/**
 * What is wrong with the Node that the server image runs: each stage builds
 * FROM one node image, at an exact version that the engines range in
 * package.json allows. The server needs Node 24.7 or later, for the Argon2id
 * of node:crypto.
 */
function serverNodeProblems(text: string, manifest: unknown): string[] {
  const engines = enginesOf(manifest);
  if (typeof engines === "string") {
    return [engines];
  }
  const uses = imagesIn(SERVER_IMAGE, text);
  const nodes = uses.map((use) => NODE_IMAGE.exec(use.image)).filter((found) => found !== null);
  const [first] = nodes;
  if (first === undefined || nodes.length !== uses.length) {
    return [
      `${SERVER_IMAGE} must build FROM node at an exact version, as node:24.22.2-bookworm-slim@sha256: and its digest, ` +
        "so the guard can tell which Node the image runs.",
    ];
  }
  const other = nodes.find((found) => found[0] !== first[0]);
  if (other !== undefined) {
    return [
      `${SERVER_IMAGE} builds on ${first[1] ?? ""} and runs on ${other[1] ?? ""}. ` +
        "Both stages use one node image, so the server runs on the Node it was built with.",
    ];
  }
  const version = [Number(first[2]), Number(first[3]), Number(first[4])];
  const [low, mid, high] = engines.lowest;
  const [major = 0, minor = 0, patch = 0] = version;
  const fromLowest = (major - low || minor - mid || patch - high) >= 0;
  if (!fromLowest || major >= engines.below) {
    return [
      `${SERVER_IMAGE} runs Node ${version.join(".")}, but the engines range in package.json is ${JSON.stringify(engines.range)}. ` +
        "The server needs Node 24.7 or later, for its Argon2id.",
    ];
  }
  return [];
}

/**
 * The lines of .dockerignore that keep an install's own files out of the
 * images' build context, the repository root. Docker matches each line from
 * the root of the context, not in every folder as git does, so a line for a
 * file in any folder starts with **.
 */
const DOCKERIGNORE_LINES: readonly (readonly [line: string, why: string])[] = [
  ["deploy/secrets", "the install's secret files."],
  ["**/.env", "an env file in any folder, such as deploy/.env, which the install's compose file reads."],
  ["**/.env.*", "an env file in any folder, such as deploy/.env.local."],
];

/** What is wrong with .dockerignore; empty when nothing is. */
export function dockerignoreProblems(text: string): string[] {
  const problems = whiteSpaceProblems(DOCKERIGNORE, text);
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  for (const [line, why] of DOCKERIGNORE_LINES) {
    if (!lines.includes(line)) {
      problems.push(`${DOCKERIGNORE} must hold the line "${line}": ${why}`);
    }
  }
  for (const [index, line] of lines.entries()) {
    if (line.startsWith("!")) {
      problems.push(`${DOCKERIGNORE}:${String(index + 1)} takes files back into the build context with "!". The file only leaves files out.`);
    }
  }
  return problems;
}

const FIRST_START_MARK = '"$PGDATA/nortfox-first-start-done"';
const FIRST_BACKUPS_PENDING = "/var/lib/postgresql/nortfox-first-backups-pending";
const MOUNT_CASE = "posix | cifs)";
const MOUNT_CHECK = 'if ! mountpoint -q -- "${PGBACKREST_REPO2_PATH:-}"; then';

/** The indexes of the lines that are `line`. */
function indexesOf(lines: readonly string[], line: string): number[] {
  return lines.flatMap((found, index) => (found === line ? [index] : []));
}

/**
 * What is wrong with deploy/postgres/initdb/20-stanza.sh; empty when nothing
 * is. Before it makes the stanza, the first start refuses an off-site
 * repository of type posix or cifs whose path is no mount of its own. It
 * writes the mark that the first backups are still to come, outside the data
 * folder, then the mark of a finished first start, in it, and then takes a
 * full backup to each repository, so that the WAL archive has a backup to
 * replay onto from the start, and the backup holds the mark. When a backup
 * fails, the mark goes again, and only when both are taken does the mark of
 * the backups to come go. So a first start that fails, or is killed during
 * the backups, never becomes healthy. A line that is a comment counts for
 * nothing.
 */
export function stanzaScriptProblems(text: string): string[] {
  const problems = whiteSpaceProblems(STANZA_SCRIPT, text);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const stanza = lines.indexOf("pgbackrest --stanza=nortfox stanza-create");
  const mountCase = lines.indexOf(MOUNT_CASE);
  const mountCheck = lines.indexOf(MOUNT_CHECK);
  if (mountCase === -1 || mountCheck <= mountCase || stanza === -1 || mountCheck > stanza) {
    problems.push(
      `${STANZA_SCRIPT} must refuse an off-site repository of type posix or cifs whose path is no mount of its own, before it makes the stanza: ` +
        `${MOUNT_CASE} and ${MOUNT_CHECK} Its backups would otherwise stay in the container, on the same disk as the data.`,
    );
  }
  const markLine = `touch -- ${FIRST_START_MARK}`;
  const marks = indexesOf(lines, markLine);
  const mark = marks.length === 1 ? marks[0] : undefined;
  if (mark === undefined) {
    problems.push(`${STANZA_SCRIPT} must write the mark of a finished first start, once, before the first full backups: ${markLine}.`);
  }
  const pendingLine = `touch -- ${FIRST_BACKUPS_PENDING}`;
  const pendings = indexesOf(lines, pendingLine);
  if (pendings.length !== 1 || mark === undefined || (pendings[0] ?? lines.length) > mark) {
    problems.push(
      `${STANZA_SCRIPT} must write the mark that the first backups are still to come, once, before the mark of a finished first start: ${pendingLine}. ` +
        "It is outside the data folder, so no backup holds it, and a first start killed during its first backups never becomes healthy.",
    );
  }
  let last = mark ?? lines.length;
  for (const repo of [1, 2]) {
    const command = `pgbackrest --stanza=nortfox --repo=${String(repo)} --type=full backup`;
    const at = lines.findIndex((line, index) => mark !== undefined && index > mark && line.includes(command));
    if (at === -1) {
      problems.push(
        `${STANZA_SCRIPT} must take a full backup to repo${String(repo)} after it writes the mark of a finished first start: ${command}. ` +
          "The WAL archive is of use only with a full backup to replay it onto, and the backup then holds the mark.",
      );
    }
    last = Math.max(last, at);
  }
  const unmarkLine = `rm -f -- ${FIRST_START_MARK}`;
  const unmark = lines.findIndex((line, index) => index > last && line === unmarkLine);
  if (unmark === -1) {
    problems.push(`${STANZA_SCRIPT} must remove the mark again, after the backups, when one of them fails: ${unmarkLine}. A failed first start never becomes healthy.`);
  }
  // After the branch for a failed backup, which removes the mark and stops.
  const doneLine = `rm -f -- ${FIRST_BACKUPS_PENDING}`;
  const dones = indexesOf(lines, doneLine);
  if (dones.length !== 1 || (dones[0] ?? -1) <= Math.max(last, unmark)) {
    problems.push(`${STANZA_SCRIPT} must remove the mark that the first backups are still to come, once, only after both backups: ${doneLine}.`);
  }
  return problems;
}

/** A line of the Caddyfile: a directive, or the head of a block with the lines in it. */
interface CaddyNode {
  readonly line: number;
  /** The line without its comment and the brace that opens its block, its spaces made one. */
  readonly text: string;
  /** The lines in its block; undefined for a line that opens none. */
  readonly block: CaddyNode[] | undefined;
}

/** The Caddyfile's lines as a tree of blocks, or the problems that keep the guard from reading it. */
function caddyTree(text: string): { nodes: CaddyNode[]; problems: string[] } {
  const nodes: CaddyNode[] = [];
  const open: CaddyNode[][] = [nodes];
  const problems: string[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.replace(/(?:^|\s)#.*$/, "").trim().replace(/\s+/g, " ");
    const current = open.at(-1) ?? nodes;
    if (line === "") {
      continue;
    } else if (line === "}") {
      if (open.length === 1) {
        problems.push(`${CADDYFILE}:${String(index + 1)} closes a block that is not open.`);
      } else {
        open.pop();
      }
    } else if (line === "{" || line.endsWith(" {")) {
      const node: CaddyNode = { line: index + 1, text: line.slice(0, -1).trim(), block: [] };
      current.push(node);
      open.push(node.block ?? []);
    } else {
      current.push({ line: index + 1, text: line, block: undefined });
    }
  }
  if (open.length > 1) {
    problems.push(`${CADDYFILE} leaves a block open.`);
  }
  return { nodes, problems };
}

/** A block's lines, line by line, each block's lines between its head and its end, as GLOBAL_OPTIONS lists them. */
function linesOf(nodes: readonly CaddyNode[]): string[] {
  return nodes.flatMap((node) => (node.block === undefined ? [node.text] : [`${node.text} {`, ...linesOf(node.block), "}"]));
}

/** The texts of a block's lines, when none of them opens a block of its own. */
function leavesOf(node: CaddyNode | undefined): string[] | undefined {
  const block = node?.block;
  return block === undefined || block.some((child) => child.block !== undefined) ? undefined : block.map((child) => child.text);
}

const sameSet = (found: readonly string[] | undefined, wanted: readonly string[]): boolean =>
  found !== undefined && sameLines([...found].sort(), [...wanted].sort());

/** The site's blocks, by their heads. */
const SITE_BLOCKS = ["header", "@server", "handle @server", "@logo", "handle /brand-logos/*", "@asset", "handle /assets/*", "handle"];

/** The names of the brand logo files that the install may add, which Caddy serves alone under /brand-logos/ (plan D51). */
export const LOGO_FILES = ["bankid.svg", "google.svg", "microsoft.svg", "apple.svg"];

/** The logo path's own CSP: it loads nothing, keeps only the file's inline styles, runs nothing, and no site frames it (plan 2.16). */
export const LOGO_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox";

/**
 * A logo's type, with UTF-8 as its charset. A charset of the answer wins over
 * the encoding that a file's XML declaration names, so a browser reads the
 * file as the server's check read it (apps/server/src/modules/auth/brand-logos.ts).
 */
export const LOGO_TYPE = "image/svg+xml; charset=utf-8";

/** What each block of the web app's files must hold, line by line, each block's lines between its head and its end. */
const WEB_BLOCKS: readonly (readonly [head: string, lines: readonly string[], why: string])[] = [
  [
    "@logo",
    [`path ${LOGO_FILES.map((name) => `/brand-logos/${name}`).join(" ")}`, "file {", "root /srv", "}"],
    "the four names of the install's brand logo files, and no other path, each only when its file is there, so a missing logo's 404 goes out with no SVG type",
  ],
  [
    "handle /brand-logos/*",
    [`header Content-Security-Policy "${LOGO_CSP}"`, 'header Cache-Control "no-cache"', `header @logo Content-Type "${LOGO_TYPE}"`, "route {", "file_server @logo {", "root /srv", "}", "respond 404", "}"],
    "the logo path's own CSP in the site's place, no-cache, a logo file of the four names from /srv/brand-logos in UTF-8 whatever its XML declaration names, and 404 for any other path and for a missing file, never the page",
  ],
  ["@asset", ["path /assets/*", "file {", "root /srv", "}"], "a file under /assets/ that exists"],
  [
    "handle /assets/*",
    ["root * /srv", "route {", 'header Cache-Control "no-cache"', 'header @asset Cache-Control "public, max-age=31536000, immutable"', "file_server {", "precompressed br zstd gzip", "}", "}"],
    "a hashed file that exists cached for a year as immutable, and one that does not 404 with no-cache, never the page; its compressed copies, and no encode",
  ],
  [
    "handle",
    ["root * /srv", 'header Cache-Control "no-cache"', "try_files {path} /index.html", "file_server {", "precompressed br zstd gzip", "}"],
    "the web app's files, and its page for a path that is no file, each no-cache, so an upgrade shows at once; their compressed copies, and no encode",
  ],
];

/**
 * What is wrong with deploy/caddy/Caddyfile; empty when nothing is. It holds
 * the global options, which keep the tokens out of Caddy's log, and one
 * site, the install's host name, whose blocks set the five headers on every
 * answer over HTTPS, Caddy's own errors too, pass exactly the server's paths
 * to the server, and give every other path the web app's files, or its page
 * when the path is no file.
 */
export function caddyfileProblems(text: string): string[] {
  const { nodes, problems } = caddyTree(text);
  if (problems.length > 0) {
    return problems;
  }
  const site = nodes.find((node) => node.text === "{$NORTFOX_SITE_ADDRESS}" && node.block !== undefined);
  const others = nodes.filter((node) => node !== site && !(node.text === "" && node.block !== undefined));
  if (site?.block === undefined || others.length > 0 || nodes.length !== 2) {
    return [
      `${CADDYFILE} must hold the global options and one site, {$NORTFOX_SITE_ADDRESS}, and nothing else: ` +
        "no other site, snippet or import, so no other address or path reaches the server.",
    ];
  }
  const options = nodes.find((node) => node.text === "")?.block ?? [];
  if (!sameLines(linesOf(options), GLOBAL_OPTIONS)) {
    problems.push(
      `${CADDYFILE}: the global options must be exactly skip_install_trust, servers with protocols h1 h2 alone, ` +
        "and log default, whose format filter wraps json, has request>uri regexp " +
        "([?&](?:code|state)=)[^&]*|nf[a-z]_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]* ${1}REDACTED, " +
        "and deletes request>remote_ip, request>client_ip, request>headers>X-Forwarded-For, request>headers>Access-Token and request>headers>Client-Secret, and nothing else. " +
        "Caddy logs the URI, the headers and the addresses of a request that it cannot pass to the server: a setup link, an invitation, an authorization request, an OIDC provider's code or the state of a program's login travels in the URI, " +
        "where a program may put its access token, a JWT, by mistake; an older program sends its token and its secret in the headers Access-Token and Client-Secret; " +
        "and a client's address is personal data, which NortFox keeps only in a sign-in's entries.",
    );
  }
  const seen = new Set<string>();
  for (const node of site.block) {
    if (!SITE_BLOCKS.includes(node.text) || node.block === undefined || seen.has(node.text)) {
      problems.push(
        `${CADDYFILE}:${String(node.line)} sets "${node.text}" in the site. The site holds the header block, @server, handle @server, @logo, handle /brand-logos/*, @asset, handle /assets/* and handle alone, ` +
          "so no other path reaches the server and no answer over HTTPS goes without the five headers.",
      );
    }
    seen.add(node.text);
  }
  const block = (head: string): CaddyNode | undefined => site.block?.find((node) => node.text === head && node.block !== undefined);

  const headers = BROWSER_HEADERS.map(([name, value]) => `${name} "${value}"`);
  if (!sameSet(leavesOf(block("header")), headers)) {
    problems.push(
      `${CADDYFILE}: the site's header block must set exactly these five headers, and nothing else: ${headers.slice(0, -1).join(", ")} and ${headers.at(-1) ?? ""}. ` +
        "Caddy then sets them before it hands a request on, so every answer over HTTPS carries them: the server's, the web app's page, and an error that Caddy writes itself, " +
        "such as a 502 while the server restarts. With defer, such an error would go without them.",
    );
  }

  if (!sameLines(leavesOf(block("@server")) ?? [], [SERVER_MATCHER])) {
    problems.push(
      `${CADDYFILE}: @server must hold one line alone, ${SERVER_MATCHER}. It matches exactly the server's paths, ${SERVER_PATHS.join(", ")}, ` +
        "in their letter case, on the URI that Caddy passes to the server, and no path with a dot segment. Those reach the server, and every other path gets the web app's page. " +
        "Caddy's path matcher ignores letter case and cleans the path first, so it would pass other paths too.",
    );
  }

  if (!sameLines(leavesOf(block("handle @server")) ?? [], ["reverse_proxy server:4100"])) {
    problems.push(`${CADDYFILE}: handle @server must hold reverse_proxy server:4100 alone: the server, on its port in the stack.`);
  }
  for (const [head, lines, why] of WEB_BLOCKS) {
    const found = block(head);
    if (!sameLines(found?.block === undefined ? [] : linesOf(found.block), lines)) {
      problems.push(`${CADDYFILE}: ${head} must hold exactly these lines, in this order: ${lines.join("; ")}. That is ${why}.`);
    }
  }
  return problems;
}

/** What is wrong with the files of an install; empty when nothing is. */
export function deployProblems(read: (path: string) => string | undefined): string[] {
  const files = [
    COMPOSE,
    BACKUP_TEST_COMPOSE,
    COMPOSE_TEST_COMPOSE,
    PGBACKREST_CONF,
    POSTGRES_IMAGE,
    SERVER_IMAGE,
    DOCKERIGNORE,
    STANZA_SCRIPT,
    CADDYFILE,
    CADDY_IMAGE_FILE,
    "package.json",
  ].map((path) => [path, read(path)] as const);
  const missing = files.filter(([, text]) => text === undefined).map(([path]) => `${path} is missing.`);
  if (missing.length > 0) {
    return missing;
  }
  const text = (path: string): string => read(path) ?? "";
  return [
    ...composeProblems(text(COMPOSE)),
    ...backupTestProblems(text(BACKUP_TEST_COMPOSE), text(COMPOSE)),
    ...composeTestProblems(text(COMPOSE_TEST_COMPOSE), text(COMPOSE)),
    ...pgbackrestProblems(text(PGBACKREST_CONF)),
    ...postgresImageProblems(text(POSTGRES_IMAGE)),
    ...serverImageProblems(text(SERVER_IMAGE), text("package.json")),
    ...dockerignoreProblems(text(DOCKERIGNORE)),
    ...stanzaScriptProblems(text(STANZA_SCRIPT)),
    ...caddyfileProblems(text(CADDYFILE)),
    ...caddyImageProblems(text(CADDY_IMAGE_FILE), text("package.json"), text(SERVER_IMAGE)),
  ];
}
