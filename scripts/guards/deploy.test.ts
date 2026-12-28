// SPDX-License-Identifier: AGPL-3.0-only

// The deploy guard: the files of an install keep the backup settings, the
// migrate step, the server and Caddy in front of it, and a copy with any of
// them changed fails.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BACKUP_TEST_COMPOSE,
  BROWSER_HEADERS,
  CADDYFILE,
  CADDY_IMAGE_FILE,
  COMPOSE,
  COMPOSE_TEST_COMPOSE,
  DOCKERIGNORE,
  GLOBAL_OPTIONS,
  PGBACKREST_CONF,
  POSTGRES_HEALTHCHECK,
  POSTGRES_IMAGE,
  SERVER_IMAGE,
  SERVER_MATCHER,
  SERVER_PATHS,
  STANZA_SCRIPT,
  backupTestProblems,
  CSP,
  LOGO_CSP,
  LOGO_TYPE,
  LOGO_FILES,
  caddyImageProblems,
  caddyfileProblems,
  composeProblems,
  composeTestProblems,
  MAIL_SINK_IMAGE,
  deployProblems,
  dockerignoreProblems,
  pgbackrestProblems,
  postgresImageProblems,
  serverImageProblems,
  stanzaScriptProblems,
} from "./deploy.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

function read(path: string): string | undefined {
  try {
    return readFileSync(`${ROOT}/${path}`, "utf8");
  } catch {
    return undefined;
  }
}

function file(path: string): string {
  const text = read(path);
  if (text === undefined) {
    throw new Error(`${path} is missing.`);
  }
  return text;
}

const compose = file(COMPOSE);
const backupTest = file(BACKUP_TEST_COMPOSE);
const conf = file(PGBACKREST_CONF);
const postgresImage = file(POSTGRES_IMAGE);
const serverImage = file(SERVER_IMAGE);
const packageJson = file("package.json");
const dockerignore = file(DOCKERIGNORE);
const stanzaScript = file(STANZA_SCRIPT);
// Each test of these two fails on its own while they are missing.
const caddyfile = read(CADDYFILE) ?? "";
const composeTest = read(COMPOSE_TEST_COMPOSE) ?? "";

/** The text with one part replaced; the part must be there exactly once. */
function changed(text: string, from: string, to: string): string {
  expect(text.split(from).length - 1).toBe(1);
  return text.replace(from, to);
}

/** The text with every copy of a part replaced; the part must be there. */
function changedEach(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replaceAll(from, to);
}

/** The line number of the first line that is `line`, trimmed. */
function lineOf(text: string, line: string): number {
  return text.split(/\r?\n/).findIndex((found) => found.trim() === line) + 1;
}

describe("the repository", () => {
  it("keeps the backup settings, the migrate step, the server and Caddy in the files of an install", () => {
    expect(deployProblems(read)).toEqual([]);
  });

  it.each([CADDYFILE, COMPOSE_TEST_COMPOSE])("reports %s when it is missing", (path) => {
    expect(deployProblems((wanted) => (wanted === path ? undefined : read(wanted)))).toEqual([`${path} is missing.`]);
  });

  it("reports a file of an install that is missing", () => {
    expect(deployProblems((path) => (path === PGBACKREST_CONF ? undefined : read(path)))).toEqual([
      "deploy/postgres/pgbackrest.conf is missing.",
    ]);
  });
});

/** The problem of a line of a compose file in a form that the guard cannot read. */
const UNREAD = (path: string, line: number): string =>
  `${path}:${String(line)} is neither an item of a list nor a plain key, indented with spaces. ` +
  "The guard reads the file line by line, so the file holds one document, and each key in it stands on its own line with no quotes.";

/** The problem of a value of a compose file that the guard cannot follow to its end. */
const OPEN = (path: string, line: number): string =>
  `${path}:${String(line)} gives a value in a form that the guard cannot follow to its end. ` +
  "The guard reads the file line by line, so a value ends on the line where it starts: plain text with no white space but spaces, " +
  "one string in quotes, or one list or mapping in brackets that holds only those two. It has no tag, and is no block of text. " +
  "Write any other list or mapping with one item or key to a line, and any other text in quotes.";

/** The problem of a line of a compose file that YAML may read as more of the value above it. */
const JOINED = (path: string, line: number): string =>
  `${path}:${String(line)} stands further in than the line above it, which has a value already. ` +
  "YAML reads an item there as more of that value, and the guard as an item of its own.";

describe("the compose file", () => {
  it("passes as it is, also with Windows line ends", () => {
    expect(composeProblems(compose)).toEqual([]);
    expect(composeProblems(compose.replaceAll("\n", "\r\n"))).toEqual([]);
  });

  const COMMAND =
    "deploy/compose.yaml: services.postgres.command must be exactly postgres -c wal_level=replica -c archive_mode=on " +
    "-c archive_command=pgbackrest --stanza=nortfox archive-push %p -c archive_timeout=60 " +
    "-c log_error_verbosity=terse -c log_parameter_max_length_on_error=0, one item to a line. " +
    "PostgreSQL archives each WAL segment through pgBackRest to both repositories, and closes a segment after at most 60 seconds. " +
    "Its log of a failed statement holds no DETAIL and no parameter, so no row and no secret of a request reaches the log.";
  const REPO2_TYPE =
    "deploy/compose.yaml: services.postgres.environment.PGBACKREST_REPO2_TYPE must be the required variable ${NORTFOX_REPO2_TYPE:?...}, " +
    "so the stack does not start without the off-site repository.";
  const REPO2_PATH =
    "deploy/compose.yaml: services.postgres.environment.PGBACKREST_REPO2_PATH must be the required variable ${NORTFOX_REPO2_PATH:?...}, " +
    "so the stack does not start without the off-site repository.";
  const HEALTHCHECK =
    `deploy/compose.yaml: services.postgres.healthcheck.test must be ${POSTGRES_HEALTHCHECK}: the mark that the first start finished, no mark that its first backups are still to come, ` +
    "then pg_isready over TCP, on 127.0.0.1. A first start that failed, or stopped during its first backups, is then never healthy, " +
    "and the first start's setup server listens on its socket only, so the migrations wait until the setup is done.";
  const VOLUMES =
    "deploy/compose.yaml: services.postgres.volumes must mount the volume data at /var/lib/postgresql, and the volume backups, " +
    "the local repository, at /var/lib/pgbackrest.";

  it.each([
    ["archive_mode off", "      - archive_mode=on\n", "      - archive_mode=off\n", [COMMAND]],
    ["a longer archive_timeout", "      - archive_timeout=60\n", "      - archive_timeout=300\n", [COMMAND]],
    [
      "another archive_command",
      "archive_command=pgbackrest --stanza=nortfox archive-push %p",
      "archive_command=/bin/true",
      [COMMAND],
    ],
    ["wal_level minimal", "      - wal_level=replica\n", "      - wal_level=minimal\n", [COMMAND]],
    ["a setting dropped", "      - -c\n      - archive_timeout=60\n", "", [COMMAND]],
    ["a setting added", "      - archive_timeout=60\n", "      - archive_timeout=60\n      - -c\n      - archive_mode=off\n", [COMMAND]],
    [
      "the command as one string",
      "    command:\n      - postgres\n      - -c\n      - wal_level=replica\n      - -c\n      - archive_mode=on\n      - -c\n" +
        "      - archive_command=pgbackrest --stanza=nortfox archive-push %p\n      - -c\n      - archive_timeout=60\n" +
        "      - -c\n      - log_error_verbosity=terse\n      - -c\n      - log_parameter_max_length_on_error=0\n",
      "    command: postgres -c wal_level=replica -c archive_mode=on -c archive_timeout=60 -c log_error_verbosity=terse -c log_parameter_max_length_on_error=0\n",
      [COMMAND],
    ],
    ["the log's default error verbosity, with DETAIL", "      - log_error_verbosity=terse\n", "      - log_error_verbosity=default\n", [COMMAND]],
    ["the log's verbose errors", "      - log_error_verbosity=terse\n", "      - log_error_verbosity=verbose\n", [COMMAND]],
    [
      "the parameters of a failed statement in the log",
      "      - log_parameter_max_length_on_error=0\n",
      "      - log_parameter_max_length_on_error=-1\n",
      [COMMAND],
    ],
    [
      "the log settings dropped",
      "      - -c\n      - log_error_verbosity=terse\n      - -c\n      - log_parameter_max_length_on_error=0\n",
      "",
      [COMMAND],
    ],
    ["the error verbosity dropped", "      - -c\n      - log_error_verbosity=terse\n", "", [COMMAND]],
    ["a default for the off-site type", "${NORTFOX_REPO2_TYPE:?", "${NORTFOX_REPO2_TYPE:-posix", [REPO2_TYPE]],
    ["no off-site path", "      PGBACKREST_REPO2_PATH: ${NORTFOX_REPO2_PATH:?", "      REPO2_PATH: ${NORTFOX_REPO2_PATH:?", [REPO2_PATH]],
    ["a fixed off-site type", "${NORTFOX_REPO2_TYPE:?Set NORTFOX_REPO2_TYPE to the type of the off-site repository, as deploy/README.md says.}", "posix", [
      REPO2_TYPE,
    ]],
    [
      "the local repository on another path",
      "      - backups:/var/lib/pgbackrest\n",
      "      - backups:/var/lib/elsewhere\n",
      [VOLUMES],
    ],
    ["the data on no volume", "      - data:/var/lib/postgresql\n", "", [VOLUMES]],
  ])("fails %s", (_case, from, to, problems) => {
    expect(composeProblems(changed(compose, from, to))).toEqual(problems);
  });

  it.each([
    ["PGBACKREST_REPO1_PATH: /tmp", "PGBACKREST_REPO1_PATH"],
    ["PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX: 1MB", "PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX"],
  ])("fails another pgBackRest option in the environment: %s", (line, option) => {
    const text = changed(compose, "      POSTGRES_PASSWORD_FILE:", `      ${line}\n      POSTGRES_PASSWORD_FILE:`);
    expect(composeProblems(text)).toEqual([
      `deploy/compose.yaml: services.postgres.environment sets ${option}. pgBackRest's options are in deploy/postgres/pgbackrest.conf ` +
        "and the repo2-options secret; only the off-site repository's type and path come from the environment.",
    ]);
  });

  it.each([["env_file"], ["entrypoint"]])("fails a postgres service with its own %s", (key) => {
    const text = changed(compose, "    stop_grace_period: 2m\n", `    ${key}: ./elsewhere\n    stop_grace_period: 2m\n`);
    expect(composeProblems(text)).toEqual([
      `deploy/compose.yaml: services.postgres sets ${key}. The service runs the image's own entrypoint, with its first-start scripts, ` +
        "and takes its environment from the compose file alone, where the guard reads it.",
    ]);
  });

  it("fails an archive setting outside the postgres command", () => {
    const text = changed(compose, "    restart: \"no\"\n", "    restart: \"no\"\n    labels:\n      archive_timeout: \"600\"\n");
    const line = text.split("\n").findIndex((found) => found.includes('archive_timeout: "600"')) + 1;
    expect(composeProblems(text)).toEqual([
      `deploy/compose.yaml:${String(line)} names archive_timeout outside services.postgres.command, where the archive and log settings are set.`,
    ]);
  });

  it.each([
    ["log_error_verbosity", "      PGOPTIONS: -c log_error_verbosity=verbose\n"],
    ["log_parameter_max_length_on_error", "      PGOPTIONS: -c log_parameter_max_length_on_error=-1\n"],
  ])("fails the log setting %s outside the postgres command", (setting, line) => {
    const text = changed(compose, "      POSTGRES_PASSWORD_FILE:", `${line}      POSTGRES_PASSWORD_FILE:`);
    const number = text.split("\n").indexOf(line.slice(0, -1)) + 1;
    expect(composeProblems(text)).toEqual([
      `deploy/compose.yaml:${String(number)} names ${setting} outside services.postgres.command, where the archive and log settings are set.`,
    ]);
  });

  it.each([
    [
      "the image without pgBackRest",
      "      dockerfile: deploy/postgres/Dockerfile\n",
      "      dockerfile: Dockerfile\n",
      "deploy/compose.yaml: services.postgres.build must be the context .. and the dockerfile deploy/postgres/Dockerfile: PostgreSQL with pgBackRest.",
    ],
    [
      "the off-site options elsewhere",
      "        target: /etc/pgbackrest/conf.d/repo2.conf\n",
      "        target: /tmp/repo2.conf\n",
      "deploy/compose.yaml: services.postgres.secrets must mount repo2-options at /etc/pgbackrest/conf.d/repo2.conf: the off-site repository's other options.",
    ],
    [
      "a health check on the socket",
      "pg_isready --host 127.0.0.1 --username",
      "pg_isready --username",
      HEALTHCHECK,
    ],
    [
      "a health check that a failed first start passes",
      "test -f /var/lib/postgresql/18/docker/nortfox-first-start-done && ",
      "",
      HEALTHCHECK,
    ],
    [
      "a health check that reads the mark elsewhere",
      "/var/lib/postgresql/18/docker/nortfox-first-start-done",
      "/tmp/nortfox-first-start-done",
      HEALTHCHECK,
    ],
    [
      "a health check that passes without the mark",
      "nortfox-first-start-done && test",
      "nortfox-first-start-done || test",
      HEALTHCHECK,
    ],
    [
      "a health check that a first start killed during its first backups passes",
      "test ! -e /var/lib/postgresql/nortfox-first-backups-pending && ",
      "",
      HEALTHCHECK,
    ],
    [
      "a health check that reads the mark of the first backups in the data folder, where a restore would bring it back",
      "test ! -e /var/lib/postgresql/nortfox-first-backups-pending",
      "test ! -e /var/lib/postgresql/18/docker/nortfox-first-backups-pending",
      HEALTHCHECK,
    ],
    [
      "no volume for the local repository",
      "  backups:\n",
      "  other:\n",
      "deploy/compose.yaml: volumes must declare data and backups, so the data and the local repository are volumes of their own.",
    ],
    [
      "the migrate step from another image",
      "      dockerfile: deploy/server/Dockerfile\n    command:",
      "      dockerfile: deploy/other/Dockerfile\n    command:",
      "deploy/compose.yaml: services.migrate.build must be the context .. and the dockerfile deploy/server/Dockerfile: the server's image.",
    ],
    [
      "the migrate step running something else",
      'command: ["node", "apps/server/dist/db/migrate-main.js"]',
      'command: ["node", "apps/server/dist/main.js"]',
      'deploy/compose.yaml: services.migrate.command must be ["node", "apps/server/dist/db/migrate-main.js"]: the migration runner.',
    ],
    [
      "the migrations as the app role",
      "postgres://nortfox_owner@postgres:5432/nortfox",
      "postgres://nortfox_app@postgres:5432/nortfox",
      "deploy/compose.yaml: services.migrate.environment.NORTFOX_DATABASE_URL must be postgres://nortfox_owner@postgres:5432/nortfox: " +
        "the migrations run as the owner role.",
    ],
    [
      "another password for the migrations",
      "      NORTFOX_DATABASE_PASSWORD_FILE: /run/secrets/owner-password\n",
      "      NORTFOX_DATABASE_PASSWORD_FILE: /run/secrets/app-password\n",
      "deploy/compose.yaml: services.migrate.environment.NORTFOX_DATABASE_PASSWORD_FILE must be /run/secrets/owner-password, the owner role's password.",
    ],
    [
      "a migrate step that restarts",
      '    restart: "no"\n',
      "    restart: on-failure\n",
      'deploy/compose.yaml: services.migrate.restart must be "no": the migrate step runs once.',
    ],
    [
      "a migrate step that does not wait for the setup",
      '        condition: service_healthy\n    restart: "no"\n',
      '        condition: service_started\n    restart: "no"\n',
      "deploy/compose.yaml: services.migrate.depends_on must be postgres with the condition service_healthy, " +
        "so the migrations run once PostgreSQL is set up.",
    ],
  ])("fails %s", (_case, from, to, problem) => {
    expect(composeProblems(changed(compose, from, to))).toEqual([problem]);
  });

  it("fails a compose file without its services", () => {
    expect(composeProblems("name: nortfox\n")).toEqual(
      expect.arrayContaining([
        expect.stringContaining("services.postgres.command must be exactly"),
        expect.stringContaining("services.migrate.restart must be"),
      ]),
    );
  });

  it("fails a key given twice, at any level, but not the same key under two parents", () => {
    const twice = changed(compose, '    restart: "no"\n', '    restart: "no"\n    restart: always\n');
    const line = twice.split("\n").indexOf("    restart: always") + 1;
    expect(composeProblems(twice)).toEqual([
      `deploy/compose.yaml:${String(line)} gives the key restart a second time. The guard reads the first, and Compose the last.`,
    ]);
    const item = changed(compose, "        target: /etc/pgbackrest/conf.d/repo2.conf\n", "        target: /etc/pgbackrest/conf.d/repo2.conf\n        target: /tmp/x\n");
    expect(composeProblems(item)).toEqual([
      `deploy/compose.yaml:${String(item.split("\n").indexOf("        target: /tmp/x") + 1)} gives the key target a second time. The guard reads the first, and Compose the last.`,
    ]);
  });

  it.each([
    ["an anchor", "\n  postgres:\n", "\n  postgres: &db\n"],
    ["an alias", '    restart: "no"\n', '    restart: "no"\n    labels: *db\n'],
    ["a merge key", '    restart: "no"\n', '    restart: "no"\n    <<: {}\n'],
  ])("fails %s, which the guard cannot follow", (_case, from, to) => {
    const text = changed(compose, from, to);
    const line = text.split("\n").indexOf(to.split("\n").filter((part) => part !== "").at(-1) ?? "") + 1;
    expect(composeProblems(text)).toContain(
      `deploy/compose.yaml:${String(line)} uses a YAML anchor, alias or merge key. The guard reads the file line by line, so the file holds none.`,
    );
  });

  // Issue #210: a service built from a Dockerfile, with no image and no port, passed this guard and the image test.
  const ONLY_FOUR =
    "An install runs postgres, migrate, server and caddy alone. " +
    "A slice that adds a service adds it to SERVICES in scripts/guards/deploy.ts.";
  const SINK_BUILD = "    build:\n      context: ..\n      dockerfile: deploy/mailpit/Dockerfile\n";

  it.each([
    ["at the end of the services", "\nnetworks:\n", `\n  mailpit:\n${SINK_BUILD}\nnetworks:\n`, "mailpit:"],
    ["before the first service", "\n  postgres:\n", `\n  mailpit:\n${SINK_BUILD}\n  postgres:\n`, "mailpit:"],
    ["behind a profile", "\nnetworks:\n", `\n  worker:\n    profiles: [extra]\n${SINK_BUILD}\nnetworks:\n`, "worker:"],
    ["written on one line", "\nnetworks:\n", "\n  mailpit: { build: ./mailpit }\n\nnetworks:\n", "mailpit: { build: ./mailpit }"],
  ])("fails a fifth service that has only a build: %s", (_case, from, to, written) => {
    const text = changed(compose, from, to);
    expect(composeProblems(text)).toEqual([`deploy/compose.yaml:${String(lineOf(text, written))} adds the service ${written.replace(/:.*$/, "")}. ${ONLY_FOUR}`]);
  });

  // YAML ends a line at each of these, so a comment ends there too.
  it.each([
    ["a carriage return alone", "\r"],
    ["a next line", "\u0085"],
    ["a line separator", "\u2028"],
    ["a paragraph separator", "\u2029"],
  ])("fails a fifth service that stands in a comment after %s", (_case, end) => {
    const text = changed(compose, "\nnetworks:\n", `\n  # A note.${["", "  mailpit:", "    build: ../mailpit"].join(end)}\n\nnetworks:\n`);
    expect(composeProblems(text)).toEqual([expect.stringMatching(/^deploy\/compose\.yaml:\d+ adds the service mailpit\. /)]);
  });

  // Docker Compose merges every document of a file, and reads each of these names. The guard cannot follow them, so it refuses the form.
  it.each([
    ["a name in quotes", '  "mailpit":', ['"mailpit":']],
    ["a name with a tag", "  !!str mailpit:", ["!!str mailpit:"]],
    ["a name with a space before its colon", "  mailpit :", ["mailpit :"]],
    ["a name on a line of its own", "  ? mailpit\n  :", ["? mailpit", ":"]],
  ])("fails a fifth service in a form of YAML that the guard cannot read: %s", (_case, name, written) => {
    const text = changed(compose, "\nnetworks:\n", `\n${name}\n${SINK_BUILD}\nnetworks:\n`);
    expect(composeProblems(text)).toEqual(written.map((line) => UNREAD(COMPOSE, lineOf(text, line))));
  });

  it.each([
    ["a second document", "---\n  services:\n    mailpit:\n      build: ../mailpit\n", ["---"]],
    ["a second document after the end of the first", "...\n---\n  services:\n    mailpit:\n      build: ../mailpit\n", ["...", "---"]],
    ["a second document, its services in quotes", '---\n"services":\n  mailpit:\n    build: ../mailpit\n', ["---", '"services":']],
    ["a second document, its services a key on a line of its own", "---\n? services\n: mailpit:\n    build: ../mailpit\n", ["---", "? services", ": mailpit:"]],
    ["a second document on one line", "--- { services: { mailpit: { build: ../mailpit } } }\n", ["--- { services: { mailpit: { build: ../mailpit } } }"]],
    ["a second document in one flow mapping", "---\n{ services: { mailpit: { build: ../mailpit } } }\n", ["---", "{ services: { mailpit: { build: ../mailpit } } }"]],
    ["a second document that takes in a file", "---\n  include:\n    - mailpit.yaml\n", ["---"]],
    ["an include in quotes", '"include":\n  - mailpit.yaml\n', ['"include":']],
    ["an include with an escaped letter", '"\\x69nclude":\n  - mailpit.yaml\n', ['"\\x69nclude":']],
    ["an include with a tag", "!!str include:\n  - mailpit.yaml\n", ["!!str include:"]],
    ["an include on a line of its own", "? include\n: - mailpit.yaml\n", ["? include", ": - mailpit.yaml"]],
    ["an include in a merge key on a line of its own", "? <<\n: { include: [mailpit.yaml] }\n", ["? <<", ": { include: [mailpit.yaml] }"]],
  ])("fails a file that ends with a form of YAML that the guard cannot read: %s", (_case, rest, written) => {
    const text = `${compose}${rest}`;
    expect(composeProblems(text)).toEqual(expect.arrayContaining(written.map((line) => UNREAD(COMPOSE, lineOf(text, line)))));
  });

  // YAML lets a value go on over the next line, also one that stands at the start of the line and looks like an item or a key. The
  // guard would take that line for the end of the services, and never see the service after it.
  const CADDY_END = "      server:\n        condition: service_healthy\n    restart: unless-stopped\n";
  const SINK_PORT = "  mailpit:\n    build: ../mailpit\n    ports:\n      - 8025:8025\n";

  it.each([
    ["a string in double quotes", '    labels:\n      note: "a note that goes on\n- here"\n'],
    ["a string in single quotes", "    labels:\n      note: 'a note that goes on\n- here'\n"],
    ["an item in quotes", '    labels:\n      - "a note that goes on\n- here"\n'],
    ["a string of an item's key", '    secrets:\n      - source: "app-password\n- here"\n'],
    ["a string with an escaped quote in it", '    labels:\n      note: "a note\\"\n- here"\n'],
    ["a string with two single quotes in it", "    labels:\n      note: 'a note''\n- here'\n"],
    ["a string that escapes the end of its line", '    labels:\n      note: "a note\\\n- here"\n'],
    ["a string with a tag before it", '    labels:\n      note: !!str "a note\n- here"\n'],
    ["a string in a list in brackets", '    dns_search: [a, "b\n- c"]\n'],
    ["a string in a mapping in brackets", '    labels: { note: "a note\n- here" }\n'],
    ["a string after a quote that is plain text", "    dns_search: [ a 'b, 'c ]\n- here' ]\n"],
    ["a list in brackets in a mapping", '    healthcheck: { test: ["CMD", "a\n- b"] }\n'],
    ["a string right after a colon in brackets", "    labels: {:'a}\n- b' }\n"],
    ["a string after a question mark in brackets", "    dns_search: [a? 'b]\n- c' ]\n"],
    ["a string right after the colons of a key in brackets", "    labels: {\"a\"::'b}\n- c' }\n"],
  ])("fails a fifth service after a value that goes on over the next line: %s", (_case, open) => {
    const text = changed(compose, CADDY_END, `${CADDY_END}${open}${SINK_PORT}`);
    const line = text.split("\n").findIndex((found) => found.startsWith("- ")) + 1;
    expect(composeProblems(text)).toContain(OPEN(COMPOSE, line - 1));
  });

  it.each([
    ["a mapping in brackets", "{ note: a,", "name: b }"],
    ["a mapping in brackets, whose end is in a comment", "{ note: a,#}", "name: b }"],
    ["a mapping in brackets, whose end is in a comment after a word", "{ note: a #}", "name: b }"],
    ["a mapping in brackets, whose end is in a comment after a string", "{ note: 'a # b' # }", "name: b }"],
    ["a mapping in brackets, whose end is in a comment with a string", '{ note: a # "b" }', "name: b }"],
  ])("fails a fifth service after %s, which goes on over the line of the file's name", (_case, open, end) => {
    const text = changed(changed(compose, "\nname: nortfox\n", "\n"), CADDY_END, `${CADDY_END}    labels: ${open}\n${end}\n${SINK_PORT}`);
    expect(composeProblems(text)).toContain(OPEN(COMPOSE, lineOf(text, `labels: ${open}`)));
  });

  // All that the guard reads here of the services, or of one of them, is for YAML the text of one label. The file has no comment and
  // no single quote of its own then, so the string in single quotes ends where the case ends it.
  const FOUR = '"postgres": { "build": ".." }, "migrate": { "build": ".." }, "server": { "build": ".." }, "caddy": { "build": ".." }';
  const HIDES = `{ "mailpit": { "build": "../mailpit", "labels": { "note": '`;

  it.each([
    ["the services, up to a line that starts with a hash", [["\nservices:\n", `\nservices: ${HIDES}\n`], ["\nnetworks:\n", `\n  # ' } }, ${FOUR} }\nnetworks:\n`]], `services: ${HIDES}`],
    ["the services, up to an item", [["\nservices:\n", `\nservices: ${HIDES}\n`], ["\nnetworks:\n", `\n  - ' } }, ${FOUR} }\nnetworks:\n`]], `services: ${HIDES}`],
    [
      "the server, which then has a port",
      [["\n  server:\n", `\n  server: { "build": "..", "ports": ["4100:4100"], "labels": { "note": '\n`], ["\n  caddy:\n", "\n    # ' } }\n  caddy:\n"]],
      `server: { "build": "..", "ports": ["4100:4100"], "labels": { "note": '`,
    ],
    [
      "the server's secrets and what it waits for",
      [["    secrets:\n      - app-password\n", "    labels:\n      - 'x\n    secrets:\n      - app-password\n"], ["service_completed_successfully\n", "service_completed_successfully\n    # '\n"]],
      "- 'x",
    ],
  ] as const)("fails a string that takes in %s", (_case, changes, written) => {
    const bare = compose
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n")
      .replace(/"fetch\('.*$/m, '"true"]');
    const text = changes.reduce((before, [from, to]) => changed(before, from, to), bare);
    expect(composeProblems(text)).toContain(OPEN(COMPOSE, lineOf(text, written)));
  });

  it.each([
    ["a block of text", "note: |\n        - here"],
    ["a folded block of text", "note: >-\n        - here"],
    ["a tag alone", "note: !!null"],
    ["brackets in brackets", "note: [[a]]"],
    ["text after a string", 'note: "a" b'],
    ["a key in a value", "note: a: b"],
    ["two keys to one text in brackets", "note: { a: b: c }"],
    ["a mapping in a list in brackets", "note: [{ a: b }]"],
    ["a key after a question mark in brackets", "note: [? a]"],
    ["a key with nothing after it in brackets", "note: { a: }"],
    ["a dash alone in brackets", "note: [-]"],
    ["a tag in brackets", "note: [!!str a]"],
    ["text after a string in brackets", 'note: ["a" b]'],
    ["a no-break space in plain text", "note: a\u00a0b"],
    ["a no-break space in brackets", "note: [a\u00a0]"],
    ["an item in an item", "- - a"],
    ["an item whose key has a space in it", "- a note: b"],
    ["an item whose key is in quotes", '- "note": b'],
  ])("fails a value in a form that the guard cannot follow, though it ends on its line: %s", (_case, written) => {
    const text = changed(compose, CADDY_END, `${CADDY_END}    labels:\n      ${written}\n`);
    expect(composeProblems(text)).toEqual([OPEN(COMPOSE, lineOf(text, written.replace(/\n.*$/, "")))]);
  });

  // The guard finds each item that it wants on a line of its own here, and Compose gets one item in place of two.
  it.each([
    ["an argument of PostgreSQL's command", "      - archive_timeout=60\n", "      - -c\n      - log_error_verbosity=terse\n"],
    ["a volume of PostgreSQL", "      - data:/var/lib/postgresql\n", "      - backups:/var/lib/pgbackrest\n"],
    ["a secret of the server", "      - app-password\n", "      - install-key\n"],
  ])("fails an item that stands further in than the item above it, which YAML reads as one: %s", (_case, above, item) => {
    const text = changed(compose, `${above}${item}`, `${above}  ${item}`);
    expect(composeProblems(text)).toContain(JOINED(COMPOSE, text.slice(0, text.indexOf(`${above}  ${item}`)).split("\n").length + 1));
  });

  // For YAML only a space or a tab before the hash makes a comment. Here the line is text, and the whole command one string with it.
  it("fails a line that starts with a no-break space and a hash, which is no comment", () => {
    const text = changed(compose, "    command:\n      - postgres\n", "    command:\n      \u00a0# A note.\n      - postgres\n");
    expect(composeProblems(text)).toContain(UNREAD(COMPOSE, lineOf(text, "# A note.")));
  });

  // JavaScript's trim takes these off, and YAML keeps them. So the guard would find the value that it wants, where Compose reads another one.
  it.each([
    ["the command that archives the WAL", "- archive_command=pgbackrest --stanza=nortfox archive-push %p", "\u00a0"],
    ["a log setting of PostgreSQL", "- log_parameter_max_length_on_error=0", "\u3000"],
    ["Caddy's Dockerfile", "dockerfile: deploy/caddy/Dockerfile", "\ufeff"],
    ["the server's database", "NORTFOX_DATABASE_URL: postgres://nortfox_app@postgres:5432/nortfox", "\u2009"],
  ])("fails a value that ends with white space of another kind than YAML's: %s", (_case, written, end) => {
    const text = changed(compose, `${written}\n`, `${written}${end}\n`);
    expect(composeProblems(text)).toEqual([OPEN(COMPOSE, lineOf(text, written))]);
  });

  it.each([
    ["plain text with quotes in it, before a comment", "plain, with a \"quote\" and 'one' # A note."],
    ["plain text with a hash in it", "it's the hash of a#b"],
    ["a string with two single quotes in it", "'it''s'"],
    ["a string with an escaped quote in it", '"a \\" b"'],
    ["a string with a hash in it", '"a # b"'],
    ["a string in single quotes with a hash in it", "'a # b'"],
    ["a string with a hash in it, before a comment", "\"a # b\" # A 'note'."],
    ["a string with the signs of an anchor and an alias in it", '"a # &b *c"'],
    ["an empty string before a comment", '"" # A note.'],
    ["a number", "-1"],
    ["an empty list", "[]"],
    ["an empty mapping", "{ }"],
    ["a list of texts", "[a, 'b', \"c, ]\"]"],
    ["a list with a hash in a string, before a comment", "['a # b', \"c # d\"] # A note."],
    ["a list that ends with a comma", "[a, 'b', ]"],
    ["a mount with an option", "[/tmp:size=64m]"],
    ["a security option", "[no-new-privileges:true]"],
    ["a host with its address", "[a=127.0.0.1, 'b=::1']"],
    ["a list of plain texts with a quote and a hash in them", "[it's a, b#c, -d]"],
    ["a list of plain texts with a question mark in them", "[a?b=c, ?d, e?]"],
    ["a list of plain texts that start with a colon", "[::1, a :b]"],
    ["a mapping of texts", "{ a: b, c: 'd }', e: \"f\" }"],
    ["a mapping with two words", "{ note: two words }"],
    ["a mapping with a hash in a string", "{ note: 'a # b' }"],
    ["a mapping with a key in quotes and one with a slash", '{ "a b": c, example.org/d: e }'],
    ["a mapping as JSON writes it", '{"a":"b","c":"d"}'],
  ])("passes a value in a form that the guard can follow: %s", (_case, value) => {
    const text = changed(compose, CADDY_END, `${CADDY_END}    labels:\n      - ${value}\n      - note: ${value}\n        more: ${value}\n`);
    expect(composeProblems(text)).toEqual([]);
  });

  it("names a fifth service once more for each port or network mode it sets", () => {
    const text = changed(compose, "\nnetworks:\n", `\n  mailpit:\n${SINK_BUILD}    ports:\n      - "8025:8025"\n\nnetworks:\n`);
    expect(composeProblems(text)).toEqual([
      `deploy/compose.yaml:${String(lineOf(text, "mailpit:"))} adds the service mailpit. ${ONLY_FOUR}`,
      expect.stringContaining("services.mailpit sets ports. Only Caddy publishes a port"),
    ]);
  });

  it.each([
    ["include:", "  - mailpit.yaml\n"],
    ["include: [mailpit.yaml]", ""],
    ["x-note:", "  mailpit: here\n"],
  ])("fails a key of the file but name, services, networks, volumes and secrets: %s", (key, rest) => {
    const text = changed(compose, "\nname: nortfox\n", `\nname: nortfox\n${key}\n${rest}`);
    expect(composeProblems(text)).toEqual([
      `deploy/compose.yaml:${String(lineOf(text, key))} sets ${key.replace(/:.*$/, "")}. The file sets name, services, networks, volumes and secrets alone, ` +
        "and takes in no other compose file, which the guard would not read.",
    ]);
  });

  // The guard would not see what the other service sets, such as a port.
  it.each([
    ["postgres", "    stop_grace_period: 2m\n", "    extends:\n      file: mailpit.yaml\n      service: base\n    stop_grace_period: 2m\n"],
    ["migrate", '    restart: "no"\n', '    extends: { file: mailpit.yaml, service: base }\n    restart: "no"\n'],
    ["server", "    restart: unless-stopped\n\n  # Caddy", "    extends:\n      file: mailpit.yaml\n      service: base\n    restart: unless-stopped\n\n  # Caddy"],
    ["caddy", "    ports:\n", "    extends:\n      service: server\n    ports:\n"],
  ])("fails a service that takes its settings from another one: %s", (service, from, to) => {
    expect(composeProblems(changed(compose, from, to))).toEqual([
      `deploy/compose.yaml: services.${service} sets extends, which takes in the settings of another service or file, such as a port. The guard reads each service's settings where it stands.`,
    ]);
  });
});

describe("the compose file's server and Caddy", () => {
  const SERVER_SECRETS =
    "deploy/compose.yaml: services.server.secrets must be app-password and install-key alone: the app role's password and the install secret. " +
    "The server gets no other secret.";
  const NO_PORT = (service: string, key: string): string =>
    `deploy/compose.yaml: services.${service} sets ${key}. Only Caddy publishes a port: ` +
    "the server, PostgreSQL and the migrate step are reached on the stack's own network alone.";
  const PORTS =
    'deploy/compose.yaml: services.caddy.ports must be "${NORTFOX_HTTPS_PORT:-443}:443" and "${NORTFOX_HTTP_PORT:-80}:80" alone: ' +
    "HTTPS and HTTP on the ports that deploy/.env sets, 443 and 80 by default.";
  const VOLUMES =
    "deploy/compose.yaml: services.caddy.volumes must mount caddy/Caddyfile at /etc/caddy/Caddyfile, read-only, " +
    "and the volumes caddy-data at /data and caddy-config at /config, and nothing else: the web app's files are in the image, and an install's logos come from compose.override.yaml.";
  const IMAGE =
    "deploy/compose.yaml: services.caddy.build must be the context .. and the dockerfile deploy/caddy/Dockerfile, with no image: Caddy's image, with the web app's build.";
  /** Caddy's build, which its environment follows. */
  const CADDY_BUILD = "      dockerfile: deploy/caddy/Dockerfile\n    environment:\n";
  const NETWORK =
    "deploy/compose.yaml: networks must set the default network's enable_ipv6 to true, and nothing else: Docker then hands a client that comes over IPv6 to Caddy with its own address. " +
    "On a network of IPv4 alone, Caddy sees the network's gateway as every IPv6 client, which then share one limit and record the gateway's address at a sign-in.";
  const ORIGIN =
    "deploy/compose.yaml: services.server.environment.NORTFOX_PUBLIC_ORIGIN must be the required variable ${NORTFOX_PUBLIC_ORIGIN:?...}, " +
    "so the server does not start without the install's origin.";
  const SITE =
    "deploy/compose.yaml: services.caddy.environment.NORTFOX_SITE_ADDRESS must be the required variable ${NORTFOX_SITE_ADDRESS:?...}, " +
    "so Caddy does not start without the install's host name.";
  /** The server's environment, which follows its build. */
  const SERVER_BUILD = "      dockerfile: deploy/server/Dockerfile\n    environment:\n";
  /** The problem of a BankID setting that the compose file gives a value of its own, or leaves out. */
  const BANKID_SETTING = (name: string): string =>
    `deploy/compose.yaml: services.server.environment.${name} must be \${${name}:-}: the install's deploy/.env sets it or leaves it unset, ` +
    "and the compose file gives it no value of its own, so no install gets BankID's test environment or the test-install mark by default.";

  /** The problem of an operator's link that the compose file gives a value of its own, or leaves out. */
  const OPERATOR_LINK = (name: string): string =>
    `deploy/compose.yaml: services.server.environment.${name} must be \${${name}:-}: the install's deploy/.env sets it or leaves it unset, ` +
    "and the compose file gives it no value of its own, so no install links to a text that its operator did not choose.";

  it.each([
    [
      "the server from another image",
      SERVER_BUILD,
      "      dockerfile: deploy/other/Dockerfile\n    environment:\n",
      "deploy/compose.yaml: services.server.build must be the context .. and the dockerfile deploy/server/Dockerfile: the server's image.",
    ],
    [
      "the server as the owner role",
      "postgres://nortfox_app@postgres:5432/nortfox",
      "postgres://nortfox_owner@postgres:5432/nortfox",
      "deploy/compose.yaml: services.server.environment.NORTFOX_DATABASE_URL must be postgres://nortfox_app@postgres:5432/nortfox: " +
        "the server runs as the app role, which row level security holds.",
    ],
    [
      "the server with the owner's password",
      "      NORTFOX_DATABASE_PASSWORD_FILE: /run/secrets/app-password\n",
      "      NORTFOX_DATABASE_PASSWORD_FILE: /run/secrets/owner-password\n",
      "deploy/compose.yaml: services.server.environment.NORTFOX_DATABASE_PASSWORD_FILE must be /run/secrets/app-password, the app role's password.",
    ],
    [
      "the install secret from elsewhere",
      "      NORTFOX_SECRET_KEY_FILE: /run/secrets/install-key\n",
      "      NORTFOX_SECRET_KEY_FILE: /tmp/install-key\n",
      "deploy/compose.yaml: services.server.environment.NORTFOX_SECRET_KEY_FILE must be /run/secrets/install-key, the install secret.",
    ],
    ["a fixed public origin", "${NORTFOX_PUBLIC_ORIGIN:?Set NORTFOX_PUBLIC_ORIGIN to the origin people open NortFox at, as deploy/README.md says.}", "https://nortfox.example", ORIGIN],
    ["a default for the public origin", "${NORTFOX_PUBLIC_ORIGIN:?", "${NORTFOX_PUBLIC_ORIGIN:-https://localhost", ORIGIN],
    [
      "a server that does not read the proxy's hop",
      '      NORTFOX_TRUST_PROXY: "1"\n',
      '      NORTFOX_TRUST_PROXY: "0"\n',
      'deploy/compose.yaml: services.server.environment.NORTFOX_TRUST_PROXY must be "1": Caddy stands in front of the server, ' +
        "so the server reads each request's address from the hop that Caddy adds to X-Forwarded-For.",
    ],
    ["a fixed BankID environment", "${NORTFOX_BANKID_ENVIRONMENT:-}", "test", BANKID_SETTING("NORTFOX_BANKID_ENVIRONMENT")],
    ["a default for the BankID environment", "${NORTFOX_BANKID_ENVIRONMENT:-}", "${NORTFOX_BANKID_ENVIRONMENT:-test}", BANKID_SETTING("NORTFOX_BANKID_ENVIRONMENT")],
    ["a fixed BankID certificate file", "${NORTFOX_BANKID_CERTIFICATE_FILE:-}", "/run/secrets/bankid-certificate", BANKID_SETTING("NORTFOX_BANKID_CERTIFICATE_FILE")],
    ["no line for the BankID passphrase file", "      NORTFOX_BANKID_PASSPHRASE_FILE: ${NORTFOX_BANKID_PASSPHRASE_FILE:-}\n", "", BANKID_SETTING("NORTFOX_BANKID_PASSPHRASE_FILE")],
    ["a fixed test-install mark", "${NORTFOX_TEST_INSTALL:-}", '"1"', BANKID_SETTING("NORTFOX_TEST_INSTALL")],
    ["a default for the test-install mark", "${NORTFOX_TEST_INSTALL:-}", "${NORTFOX_TEST_INSTALL:-1}", BANKID_SETTING("NORTFOX_TEST_INSTALL")],
    ["no line for the privacy notice", "      NORTFOX_PRIVACY_NOTICE_URL: ${NORTFOX_PRIVACY_NOTICE_URL:-}\n", "", OPERATOR_LINK("NORTFOX_PRIVACY_NOTICE_URL")],
    ["a fixed privacy notice", "${NORTFOX_PRIVACY_NOTICE_URL:-}", "https://operator.example/integritet", OPERATOR_LINK("NORTFOX_PRIVACY_NOTICE_URL")],
    ["a default for the privacy notice", "${NORTFOX_PRIVACY_NOTICE_URL:-}", "${NORTFOX_PRIVACY_NOTICE_URL:-https://operator.example/integritet}", OPERATOR_LINK("NORTFOX_PRIVACY_NOTICE_URL")],
    ["a privacy notice that every install must set", "${NORTFOX_PRIVACY_NOTICE_URL:-}", "${NORTFOX_PRIVACY_NOTICE_URL:?Set it.}", OPERATOR_LINK("NORTFOX_PRIVACY_NOTICE_URL")],
    ["no line for the terms", "      NORTFOX_TERMS_URL: ${NORTFOX_TERMS_URL:-}\n", "", OPERATOR_LINK("NORTFOX_TERMS_URL")],
    ["a fixed address of the terms", "${NORTFOX_TERMS_URL:-}", "https://operator.example/villkor", OPERATOR_LINK("NORTFOX_TERMS_URL")],
    ["the terms' line with the privacy notice's address", "${NORTFOX_TERMS_URL:-}", "${NORTFOX_PRIVACY_NOTICE_URL:-}", OPERATOR_LINK("NORTFOX_TERMS_URL")],
    [
      "the gone NORTFOX_BANKID_PROVIDER",
      "      NORTFOX_TEST_INSTALL: ${NORTFOX_TEST_INSTALL:-}\n",
      "      NORTFOX_TEST_INSTALL: ${NORTFOX_TEST_INSTALL:-}\n      NORTFOX_BANKID_PROVIDER: ${NORTFOX_BANKID_PROVIDER:-}\n",
      "deploy/compose.yaml: services.server.environment sets NORTFOX_BANKID_PROVIDER, which is gone: the server does not start with it. BankID's settings are NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE.",
    ],
    ["the server with the owner's password as a secret", "      - app-password\n      - install-key\n", "      - app-password\n      - install-key\n      - owner-password\n", SERVER_SECRETS],
    ["the server without the install secret", "      - app-password\n      - install-key\n", "      - app-password\n", SERVER_SECRETS],
    [
      "a server that starts before the migrations are applied",
      "        condition: service_completed_successfully\n",
      "        condition: service_started\n",
      "deploy/compose.yaml: services.server.depends_on must be migrate with the condition service_completed_successfully, " +
        "so the server starts once the migrations are applied.",
    ],
    ["a port on the server", "    restart: unless-stopped\n\n  # Caddy", '    ports:\n      - "4100:4100"\n    restart: unless-stopped\n\n  # Caddy', NO_PORT("server", "ports")],
    ["the server on the host's network", "    restart: unless-stopped\n\n  # Caddy", "    network_mode: host\n    restart: unless-stopped\n\n  # Caddy", NO_PORT("server", "network_mode")],
    ["a port on PostgreSQL", "    stop_grace_period: 2m\n", '    ports:\n      - "5432:5432"\n    stop_grace_period: 2m\n', NO_PORT("postgres", "ports")],
    ["a port on the migrate step", '    restart: "no"\n', '    ports:\n      - "5433:5432"\n    restart: "no"\n', NO_PORT("migrate", "ports")],
    ["Caddy from another Dockerfile", CADDY_BUILD, "      dockerfile: deploy/other/Dockerfile\n    environment:\n", IMAGE],
    ["Caddy from an image beside its build", CADDY_BUILD, "      dockerfile: deploy/caddy/Dockerfile\n    image: caddy:2.11.9-alpine\n    environment:\n", IMAGE],
    ["Caddy's build with a target of its own", CADDY_BUILD, "      dockerfile: deploy/caddy/Dockerfile\n      target: web\n    environment:\n", IMAGE],
    ["a fixed HTTPS port", '      - "${NORTFOX_HTTPS_PORT:-443}:443"\n', '      - "8443:443"\n', PORTS],
    ["no HTTP port", '      - "${NORTFOX_HTTP_PORT:-80}:80"\n', "", PORTS],
    ["a port on Caddy's admin endpoint", '      - "${NORTFOX_HTTP_PORT:-80}:80"\n', '      - "${NORTFOX_HTTP_PORT:-80}:80"\n      - "2019:2019"\n', PORTS],
    ["another Caddyfile", "      - ./caddy/Caddyfile:/etc/caddy/Caddyfile:ro\n", "      - ./Caddyfile:/etc/caddy/Caddyfile:ro\n", VOLUMES],
    ["a Caddyfile that Caddy may write", "      - ./caddy/Caddyfile:/etc/caddy/Caddyfile:ro\n", "      - ./caddy/Caddyfile:/etc/caddy/Caddyfile\n", VOLUMES],
    ["the web app's files mounted over the image's", "      - caddy-data:/data\n", "      - ../apps/web/dist:/srv:ro\n      - caddy-data:/data\n", VOLUMES],
    ["an install's logos in the install's own compose file", "      - caddy-data:/data\n", "      - ./brand-logos:/srv/brand-logos:ro\n      - caddy-data:/data\n", VOLUMES],
    ["Caddy's certificates in the container", "      - caddy-data:/data\n", "", VOLUMES],
    ["a fixed site address", "${NORTFOX_SITE_ADDRESS:?Set NORTFOX_SITE_ADDRESS to the host name people open NortFox at, as deploy/README.md says.}", "localhost", SITE],
    [
      "Caddy before the server answers",
      "        condition: service_healthy\n    restart: unless-stopped\n",
      "        condition: service_started\n    restart: unless-stopped\n",
      "deploy/compose.yaml: services.caddy.depends_on must be server with the condition service_healthy, so Caddy starts once the server answers.",
    ],
    [
      "no volume for Caddy's certificates",
      "  caddy-data:\n",
      "",
      "deploy/compose.yaml: volumes must declare caddy-data and caddy-config, so Caddy's certificates, its keys and its own certificate authority outlive its container.",
    ],
    ["a network of IPv4 alone", "    enable_ipv6: true\n", "    enable_ipv6: false\n", NETWORK],
    ["no network of its own", "  default:\n    enable_ipv6: true\n", "", NETWORK],
    ["a network with a subnet that may meet another's", "    enable_ipv6: true\n", "    enable_ipv6: true\n    ipam:\n      config:\n        - subnet: fd00:1::/64\n", NETWORK],
    [
      "the install secret from another file",
      "    file: ./secrets/install-key\n",
      "    file: ./install-key\n",
      "deploy/compose.yaml: secrets.install-key.file must be ./secrets/install-key: the install secret, beside the other secrets.",
    ],
  ])("fails %s", (_case, from, to, problem) => {
    expect(composeProblems(changed(compose, from, to))).toEqual([problem]);
  });

  it.each([
    ["server", "command", "    restart: unless-stopped\n\n  # Caddy", '    command: ["node", "apps/server/dist/setup-main.js"]\n    restart: unless-stopped\n\n  # Caddy'],
    ["server", "entrypoint", "    restart: unless-stopped\n\n  # Caddy", "    entrypoint: /bin/sh\n    restart: unless-stopped\n\n  # Caddy"],
    ["server", "env_file", "    restart: unless-stopped\n\n  # Caddy", "    env_file: .env\n    restart: unless-stopped\n\n  # Caddy"],
    ["caddy", "command", "        condition: service_healthy\n    restart: unless-stopped\n", "        condition: service_healthy\n    command: caddy file-server\n    restart: unless-stopped\n"],
    ["caddy", "env_file", "        condition: service_healthy\n    restart: unless-stopped\n", "        condition: service_healthy\n    env_file: .env\n    restart: unless-stopped\n"],
  ])("fails the %s service with its own %s", (service, key, from, to) => {
    expect(composeProblems(changed(compose, from, to))).toEqual([
      `deploy/compose.yaml: services.${service} sets ${key}. The service runs its image's own command, ` +
        "and takes its environment from the compose file alone, where the guard reads it.",
    ]);
  });
});

describe("the Caddyfile", () => {
  it("passes as it is, also with Windows line ends and spaces in place of tabs", () => {
    expect(caddyfile).not.toBe("");
    expect(caddyfileProblems(caddyfile)).toEqual([]);
    expect(caddyfileProblems(caddyfile.replaceAll("\n", "\r\n"))).toEqual([]);
    expect(caddyfileProblems(caddyfile.replaceAll("\t", "    "))).toEqual([]);
  });

  it("names the server's paths and the five headers as the plan sets them", () => {
    expect(SERVER_PATHS).toEqual([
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
    ]);
    expect(BROWSER_HEADERS).toEqual([
      ["Strict-Transport-Security", "max-age=31536000"],
      [
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      ],
      ["X-Frame-Options", "DENY"],
      ["Referrer-Policy", "no-referrer"],
      ["X-Content-Type-Options", "nosniff"],
    ]);
  });

  it("matches the server's paths on the URI as it goes to the server, in their letter case and with no dot segment", () => {
    expect(SERVER_MATCHER).toBe(
      "expression `{http.request.uri}.matches(\"^(/v1|/v1/[^?]*|/mcp|/openapi[.]json|/[.]well-known/oauth-protected-resource|/[.]well-known/oauth-protected-resource/[^?]*|" +
        "/[.]well-known/oauth-authorization-server|/[.]well-known/oauth-authorization-server/[^?]*|/[.]well-known/openid-configuration|/3|/3/[^?]*|/oauth-v1/auth|/oauth-v1/token|/oauth-v1/revoke)([?].*)?$\") && " +
        "!{http.request.uri}.matches(\"^[^?]*/([.]|%2[Ee])([.]|%2[Ee])?([/?]|$)\")`",
    );
    expect(GLOBAL_OPTIONS).toEqual([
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
    ]);
  });

  /** A request's URI as Caddy logs it when it cannot pass the request on: the filter of the global options, as JavaScript reads its pattern, which RE2 reads the same. */
  function logged(uri: string): string {
    const [, pattern, to] = /^request>uri regexp (\S+) (\S+)$/m.exec(GLOBAL_OPTIONS.join("\n")) ?? [];
    if (pattern === undefined || to === undefined) {
      throw new Error("The global options hold no filter of a request's URI.");
    }
    return uri.replaceAll(new RegExp(pattern, "g"), to.replace("${1}", "$1"));
  }

  /** A made-up access token of the compatible API, a JWT, whose signature holds the form of another token. */
  const JWT = "eyJ0eXAiOiJKV1QifQ.eyJ1c2VySWQiOjF9.c2ln-bmF0dX_nfo_Jl";

  // What stands in the query of each step that a program, an MCP client or a provider sends a browser to, and an access token that a program puts in an address by mistake.
  it.each([
    ["/oauth-v1/auth?client_id=nfg_AAAAAAAA&response_type=code&state=made-up%26state&scope=bookkeeping", "/oauth-v1/auth?client_id=REDACTED&response_type=code&state=REDACTED&scope=bookkeeping"],
    ["/oauth-v1/auth?state=first&state=last", "/oauth-v1/auth?state=REDACTED&state=REDACTED"],
    ["/oauth-v1/auth?code=made-up&state=", "/oauth-v1/auth?code=REDACTED&state=REDACTED"],
    ["/v1/oauth/authorize?code_challenge_method=S256&state=made-up-state", "/v1/oauth/authorize?code_challenge_method=S256&state=REDACTED"],
    ["/v1/auth/oidc/google/callback?state=made-up&code=made-up-code", "/v1/auth/oidc/google/callback?state=REDACTED&code=REDACTED"],
    [`/3/companyinformation?access_token=${JWT}&limit=1`, "/3/companyinformation?access_token=REDACTED&limit=1"],
    [`/3/${JWT}/x`, "/3/REDACTED/x"],
    [`/oauth-v1/revoke?token=${JWT.slice(0, -18)}`, "/oauth-v1/revoke?token=REDACTED"],
    ["/oauth-v1/token?refresh_token=nfh_0123456789abcdef0123456789abcdef0123&client_secret=nfx_AbCdEfGhIjKlMnOpQrStUvWx1234", "/oauth-v1/token?refresh_token=REDACTED&client_secret=REDACTED"],
    ["/v1/company?estate=1", "/v1/company?estate=1"],
    ["/3/eyJvdXJuYWw/x.y", "/3/eyJvdXJuYWw/x.y"],
  ])("logs %s with no code, no state and no token in it", (uri, kept) => {
    expect(logged(uri)).toBe(kept);
  });

  /**
   * Whether @server passes a request's URI to the server: its two patterns,
   * read from the matcher, as JavaScript reads them. They use nothing that
   * RE2 and JavaScript read differently.
   */
  function reachesServer(uri: string): boolean {
    const [passes, refuses] = [...SERVER_MATCHER.matchAll(/matches\("([^"]+)"\)/g)].map((found) => new RegExp(String(found[1])));
    return passes !== undefined && refuses !== undefined && passes.test(uri) && !refuses.test(uri);
  }

  it.each([
    "/3",
    "/3/",
    "/3/companyinformation",
    "/3/companyinformation/",
    "/3/companyinformation?limit=abc",
    "/3/CompanyInformation",
    "/3/nosuch/1",
    "/v1/company",
    "/mcp",
  ])("passes %s to the server, in its letter case: the compatible API answers a path it does not know itself", (uri) => {
    expect(reachesServer(uri)).toBe(true);
  });

  it.each(["/3x", "/3x/companyinformation", "/30/companyinformation", "/3/../v1/company", "/3/%2e%2e/v1/company", "/3/./companyinformation", "/x/3/companyinformation"])(
    "gives %s the web app's page",
    (uri) => {
      expect(reachesServer(uri)).toBe(false);
    },
  );

  it.each(["/oauth-v1/auth", "/oauth-v1/auth?", "/oauth-v1/auth?client_id=x&redirect_uri=https%3A%2F%2Fprogram.example%2Fback%2F..%2Fx"])("passes %s, the authorization step, to the server", (uri) => {
    expect(reachesServer(uri)).toBe(true);
  });

  it.each(["/oauth-v1/token", "/oauth-v1/revoke", "/oauth-v1/revoke?x=1"])("passes %s, where a program gets its tokens and gives one back, to the server", (uri) => {
    expect(reachesServer(uri)).toBe(true);
  });

  it.each([
    "/OAUTH-V1/auth",
    "/oauth-v1/AUTH",
    "/OAUTH-V1/token",
    "/oauth-v1/Revoke",
    "/oauth-v1x",
    "/oauth-v1",
    "/oauth-v1/",
    "/oauth-v1/auth/",
    "/oauth-v1/auth/x",
    "/oauth-v1/token/",
    "/oauth-v1/tokens",
    "/oauth-v1/revoke/x",
    "/oauth-v1/authorize",
    "/oauth-v1/../v1/company",
    "/oauth-v1/./auth",
    "/oauth-v1/x/../token",
    "/oauth-v1%2Fauth",
    "/oauth-v1%2Ftoken",
  ])("gives %s the web app's page: only the login's own three paths reach the server", (uri) => {
    expect(reachesServer(uri)).toBe(false);
  });

  const MATCHER =
    `deploy/caddy/Caddyfile: @server must hold one line alone, ${SERVER_MATCHER}. It matches exactly the server's paths, ${SERVER_PATHS.join(", ")}, ` +
    "in their letter case, on the URI that Caddy passes to the server, and no path with a dot segment. Those reach the server, and every other path gets the web app's page. " +
    "Caddy's path matcher ignores letter case and cleans the path first, so it would pass other paths too.";
  const HEADERS =
    "deploy/caddy/Caddyfile: the site's header block must set exactly these five headers, and nothing else: " +
    `Strict-Transport-Security "max-age=31536000", Content-Security-Policy "${CSP}", X-Frame-Options "DENY", ` +
    'Referrer-Policy "no-referrer" and X-Content-Type-Options "nosniff". ' +
    "Caddy then sets them before it hands a request on, so every answer over HTTPS carries them: the server's, the web app's page, and an error that Caddy writes itself, " +
    "such as a 502 while the server restarts. With defer, such an error would go without them.";
  const GLOBAL =
    "deploy/caddy/Caddyfile: the global options must be exactly skip_install_trust, servers with protocols h1 h2 alone, " +
    "and log default, whose format filter wraps json, has request>uri regexp " +
    "([?&](?:code|state)=)[^&]*|nf[a-z]_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]* ${1}REDACTED, " +
    "and deletes request>remote_ip, request>client_ip, request>headers>X-Forwarded-For, request>headers>Access-Token and request>headers>Client-Secret, and nothing else. " +
    "Caddy logs the URI, the headers and the addresses of a request that it cannot pass to the server: a setup link, an invitation, an authorization request, an OIDC provider's code or the state of a program's login travels in the URI, " +
    "where a program may put its access token, a JWT, by mistake; an older program sends its token and its secret in the headers Access-Token and Client-Secret; " +
    "and a client's address is personal data, which NortFox keeps only in a sign-in's entries.";
  const PATH_LINES = SERVER_PATHS.map((path) => `\t\tpath ${path}\n`).join("");
  /** The log filter's line of a request's URI, as the Caddyfile writes it. */
  const URI_FILTER = "\t\t\trequest>uri regexp ([?&](?:code|state)=)[^&]*|nf[a-z]_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]* ${1}REDACTED\n";
  const PROXY = "deploy/caddy/Caddyfile: handle @server must hold reverse_proxy server:4100 alone: the server, on its port in the stack.";
  /** The problem of a block of the web app's files, as the guard writes it for a line too many there. */
  const BLOCK = (head: string): string => {
    const problems = caddyfileProblems(changed(caddyfile, `\t${head} {\n`, `\t${head} {\n\t\tprobe\n`));
    expect(problems).toHaveLength(1);
    return problems[0] ?? "";
  };
  const WEB = BLOCK("handle");
  const LOGOS = BLOCK("handle /brand-logos/*");
  const LOGO_NAMES = BLOCK("@logo");
  const ASSETS = BLOCK("handle /assets/*");
  const ASSET = BLOCK("@asset");
  const TOP =
    "deploy/caddy/Caddyfile must hold the global options and one site, {$NORTFOX_SITE_ADDRESS}, and nothing else: " +
    "no other site, snippet or import, so no other address or path reaches the server.";
  const IN_SITE = (text: string, line: number): string =>
    `deploy/caddy/Caddyfile:${String(line)} sets "${text}" in the site. The site holds the header block, @server, handle @server, @logo, handle /brand-logos/*, @asset, handle /assets/* and handle alone, ` +
    "so no other path reaches the server and no answer over HTTPS goes without the five headers.";

  it.each([
    ["a server path dropped", "|/[.]well-known/openid-configuration|", "|", MATCHER],
    ["the compatible API's paths dropped", "|/3|/3/[^?]*|", "|", MATCHER],
    ["the compatible API's paths below /3 alone", "|/3|/3/[^?]*|", "|/3/[^?]*|", MATCHER],
    ["any path that starts with /3", "|/3|/3/[^?]*|", "|/3[^?]*|", MATCHER],
    ["the authorization step's path dropped", "|/oauth-v1/auth|", "|", MATCHER],
    ["the token step's path dropped", "|/oauth-v1/token|", "|", MATCHER],
    ["the revoke endpoint's path dropped", "|/oauth-v1/revoke)", ")", MATCHER],
    ["the whole of /oauth-v1", "|/oauth-v1/auth|/oauth-v1/token|/oauth-v1/revoke)", "|/oauth-v1/[^?]*)", MATCHER],
    ["a path added", "|/mcp|", "|/mcp|/admin/[^?]*|", MATCHER],
    ["the whole of /.well-known", "|/[.]well-known/openid-configuration|", "|/[.]well-known/[^?]*|", MATCHER],
    ["a path in any letter case", "{http.request.uri}.matches(\"^(", "{http.request.uri}.matches(\"(?i)^(", MATCHER],
    ["no refusal of a dot segment", ' && !{http.request.uri}.matches("^[^?]*/([.]|%2[Ee])([.]|%2[Ee])?([/?]|$)")', "", MATCHER],
    ["the decoded and cleaned path", "{http.request.uri}.matches(\"^(", "{http.request.uri.path}.matches(\"^(", MATCHER],
    ["Caddy's path matcher, which ignores letter case", `\t\t${SERVER_MATCHER}\n`, PATH_LINES, MATCHER],
    ["a second line in @server", `\t\t${SERVER_MATCHER}\n`, `\t\t${SERVER_MATCHER}\n\t\tnot path /v1/oauth/*\n`, MATCHER],
    ["a header dropped", '\t\tReferrer-Policy "no-referrer"\n', "", HEADERS],
    ["a header with another value", '"no-referrer"', '"strict-origin-when-cross-origin"', HEADERS],
    ["a header twice", '\t\tX-Frame-Options "DENY"\n', '\t\tX-Frame-Options "DENY"\n\t\tX-Frame-Options "SAMEORIGIN"\n', HEADERS],
    ["a sixth header", '\t\tX-Frame-Options "DENY"\n', '\t\tX-Frame-Options "DENY"\n\t\tX-Probe "1"\n', HEADERS],
    ["the headers set as the answer goes out, which skips Caddy's own errors", '\t\tX-Content-Type-Options "nosniff"\n', '\t\tX-Content-Type-Options "nosniff"\n\t\tdefer\n', HEADERS],
    [
      "no log filter",
      "\tlog default {\n\t\tformat filter {\n\t\t\twrap json\n" +
        `${URI_FILTER}\t\t\trequest>remote_ip delete\n\t\t\trequest>client_ip delete\n\t\t\trequest>headers>X-Forwarded-For delete\n` +
        "\t\t\trequest>headers>Access-Token delete\n\t\t\trequest>headers>Client-Secret delete\n\t\t}\n\t}\n",
      "",
      GLOBAL,
    ],
    ["a log that keeps the tokens", URI_FILTER, "", GLOBAL],
    ["a log that keeps a program's access token, a JWT", "|eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]* ${1}", " ${1}", GLOBAL],
    ["a log that keeps an older program's token", "\t\t\trequest>headers>Access-Token delete\n", "", GLOBAL],
    ["a log that keeps an older program's secret", "\t\t\trequest>headers>Client-Secret delete\n", "", GLOBAL],
    ["a log filter of one token kind", "|nf[a-z]_", "|nfq_", GLOBAL],
    ["a log that keeps every code and state", "regexp ([?&](?:code|state)=)[^&]*|nf[a-z]_", "regexp nf[a-z]_", GLOBAL],
    ["a log that keeps an OIDC provider's code", "(?:code|state)=", "(?:state)=", GLOBAL],
    ["a log that keeps the state of a program", "(?:code|state)=", "(?:code)=", GLOBAL],
    ["a log that drops the parameter's name with its code", "${1}REDACTED", "REDACTED", GLOBAL],
    ["a log that keeps the connection's address", "\t\t\trequest>remote_ip delete\n", "", GLOBAL],
    ["a log that keeps the client's address", "\t\t\trequest>client_ip delete\n", "", GLOBAL],
    ["a log that keeps the address of X-Forwarded-For", "\t\t\trequest>headers>X-Forwarded-For delete\n", "", GLOBAL],
    ["a log that masks the client's address in place of deleting it", "request>client_ip delete", "request>client_ip ip_mask 16 32", GLOBAL],
    ["a log in the console's format", "\t\t\twrap json\n", "\t\t\twrap console\n", GLOBAL],
    ["HTTP/3", "\t\tprotocols h1 h2\n", "\t\tprotocols h1 h2 h3\n", GLOBAL],
    ["a trust store", "\tskip_install_trust\n", "", GLOBAL],
    ["another upstream", "reverse_proxy server:4100", "reverse_proxy server:4200", PROXY],
    ["a second upstream", "reverse_proxy server:4100", "reverse_proxy server:4100 web:80", PROXY],
    ["a proxy with its own block", "\t\treverse_proxy server:4100\n", "\t\treverse_proxy server:4100 {\n\t\t\theader_up X-Probe 1\n\t\t}\n", PROXY],
    ["no fallback to the page", "\t\ttry_files {path} /index.html\n", "", WEB],
    ["a web path passed to the server", "\t\ttry_files {path} /index.html\n", "\t\ttry_files {path} /index.html\n\t\treverse_proxy server:4100\n", WEB],
    ["the page cached", '\t\theader Cache-Control "no-cache"\n\t\ttry_files', "\t\ttry_files", WEB],
    ["Caddy's own compression", "\t\ttry_files {path} /index.html\n", "\t\ttry_files {path} /index.html\n\t\tencode zstd gzip\n", WEB],
    ["no compressed copies of the page", "\t\tfile_server {\n\t\t\tprecompressed br zstd gzip\n\t\t}\n\t}\n}", "\t\tfile_server\n\t}\n}", WEB],
    ["the web app's files from elsewhere", "\troot * /srv\n\t\theader Cache-Control", "\troot * /\n\t\theader Cache-Control", WEB],
    ["a logo path that falls back to the page", "\t\t\trespond 404\n", "\t\t\ttry_files {path} /index.html\n", LOGOS],
    ["the site's CSP on the logo path", `\t\theader Content-Security-Policy "${LOGO_CSP}"\n`, "", LOGOS],
    ["a logo path that runs a script", "frame-ancestors 'none'; sandbox", "frame-ancestors 'none'; script-src 'self'", LOGOS],
    ["a logo path that may be framed", "frame-ancestors 'none'; sandbox", "sandbox", LOGOS],
    ["a logo cached", '\t\theader Cache-Control "no-cache"\n\t\theader @logo', "\t\theader @logo", LOGOS],
    ["a logo without UTF-8 as its charset", `\t\theader @logo Content-Type "${LOGO_TYPE}"\n`, "", LOGOS],
    ["a logo in another charset", "charset=utf-8", "charset=iso-2022-jp", LOGOS],
    ["every file of the logo folder", "\t\t\tfile_server @logo {", "\t\t\tfile_server {", LOGOS],
    ["another name of a logo", "/brand-logos/apple.svg", "/brand-logos/*.svg", LOGO_NAMES],
    // Without the file matcher, the header labels a missing logo's 404 as SVG (#162).
    ["a logo that need not be there", "/brand-logos/apple.svg\n\t\tfile {\n\t\t\troot /srv\n\t\t}\n", "/brand-logos/apple.svg\n", LOGO_NAMES],
    ["a logo looked for outside /srv", "/brand-logos/apple.svg\n\t\tfile {\n\t\t\troot /srv\n", "/brand-logos/apple.svg\n\t\tfile {\n\t\t\troot /\n", LOGO_NAMES],
    ["a missing asset given the page", "\t\t\theader @asset", "\t\t\ttry_files {path} /index.html\n\t\t\theader @asset", ASSETS],
    ["a missing asset cached", '\t\t\theader Cache-Control "no-cache"\n', "", ASSETS],
    ["every asset cached for a year", "\t\t\theader @asset Cache-Control", "\t\t\theader Cache-Control", ASSETS],
    ["an asset that need not exist", "\t\tpath /assets/*\n\t\tfile {\n\t\t\troot /srv\n\t\t}\n", "\t\tpath /assets/*\n", ASSET],
    ["a fixed site", "{$NORTFOX_SITE_ADDRESS} {", "nortfox.example {", TOP],
  ])("fails %s", (_case, from, to, problem) => {
    expect(caddyfileProblems(changed(caddyfile, from, to))).toEqual([problem]);
  });

  it.each([
    ["a rewrite into /v1", "\thandle @server {\n", "\trewrite /api/* /v1{path}\n\n\thandle @server {\n", "rewrite /api/* /v1{path}"],
    ["a second handle for the server", "\thandle @server {\n", "\thandle /api/* {\n\t\treverse_proxy server:4100\n\t}\n\n\thandle @server {\n", "handle /api/*"],
    ["an import", "\thandle @server {\n", "\timport more.caddy\n\n\thandle @server {\n", "import more.caddy"],
    ["headers for one path alone", "\theader {\n", "\theader /v1/* {\n", "header /v1/*"],
  ])("fails %s in the site", (_case, from, to, found) => {
    const text = changed(caddyfile, from, to);
    const problems = caddyfileProblems(text);
    expect(problems[0]).toBe(IN_SITE(found, lineOf(text, `${found} {`) || lineOf(text, found)));
    expect(problems.slice(1)).toEqual(found.startsWith("header ") ? [HEADERS] : []);
  });

  it.each([
    ["a second site", "\n{$NORTFOX_SITE_ADDRESS} {", "\n:8080 {\n\treverse_proxy server:4100\n}\n\n{$NORTFOX_SITE_ADDRESS} {"],
    ["a snippet", "\n{$NORTFOX_SITE_ADDRESS} {", "\n(probe) {\n\tfile_server\n}\n\n{$NORTFOX_SITE_ADDRESS} {"],
    ["an import", "\n{$NORTFOX_SITE_ADDRESS} {", "\nimport sites/*\n\n{$NORTFOX_SITE_ADDRESS} {"],
  ])("fails %s beside the site", (_case, from, to) => {
    expect(caddyfileProblems(changed(caddyfile, from, to))).toEqual([TOP]);
  });

  it("fails a block that is not closed, or one closed that is not open", () => {
    expect(caddyfileProblems(`${caddyfile}}\n`)).toEqual([`deploy/caddy/Caddyfile:${String(caddyfile.split("\n").length)} closes a block that is not open.`]);
    expect(caddyfileProblems(changed(caddyfile, "\t\treverse_proxy server:4100\n\t}\n", "\t\treverse_proxy server:4100\n"))).toEqual(["deploy/caddy/Caddyfile leaves a block open."]);
  });

  it("reads a comment as nothing, also after a directive", () => {
    expect(caddyfileProblems(changed(caddyfile, `\t\t${SERVER_MATCHER}\n`, `\t\t# ${SERVER_MATCHER}\n`))).toEqual([MATCHER]);
    expect(caddyfileProblems(changed(caddyfile, `\t\t${SERVER_MATCHER}\n`, `\t\t${SERVER_MATCHER} # the server\n`))).toEqual([]);
  });
});

// deploy/README.md tells an operator which paths reach the server and which
// headers every answer carries. These tests hold its two tables to the
// guard's lists, so a path or a header that 2d or 2e adds to the Caddyfile
// changes the README in the same change.
describe("deploy/README.md's Caddy section", () => {
  const README = file("deploy/README.md").split(/\r?\n/);

  /** The body rows, as cells, of the table under "## Caddy" whose header row has these cells. */
  function table(header: readonly string[]): string[][] {
    const start = README.indexOf("## Caddy");
    const end = README.findIndex((line, index) => index > start && line.startsWith("## "));
    const lines = README.slice(start + 1, end < 0 ? undefined : end);
    const cellsOf = (line: string): string[] =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim());
    const first = lines.findIndex((line) => line.startsWith("|") && cellsOf(line).join("|") === header.join("|"));
    expect(start, 'deploy/README.md has no section "## Caddy".').toBeGreaterThanOrEqual(0);
    expect(first, `deploy/README.md has no table "${header.join(" | ")}" under "## Caddy".`).toBeGreaterThanOrEqual(0);
    const rows: string[][] = [];
    for (const line of lines.slice(first + 2)) {
      if (!line.startsWith("|")) {
        break;
      }
      rows.push(cellsOf(line));
    }
    return rows;
  }

  /** Every name that a cell writes in backticks. */
  function names(cell: string | undefined): string[] {
    return [...(cell ?? "").matchAll(/`([^`]+)`/g)].map((match) => String(match[1]));
  }

  it("lists exactly the paths that Caddy passes to the server, in the guard's order", () => {
    expect(table(["Paths", "What the server serves there"]).flatMap((cells) => names(cells[0]))).toEqual([...SERVER_PATHS]);
  });

  it("lists exactly the five headers with their values, in the guard's order", () => {
    expect(table(["Header", "Value", "Why"]).map((cells) => [...names(cells[0]), ...names(cells[1])])).toEqual(BROWSER_HEADERS.map(([name, value]) => [name, value]));
  });

  it("lists exactly the logo files that Caddy serves and the server checks", () => {
    const files = table(["File", "Where the brand offers it", "What the button wants"]).flatMap((cells) => names(cells[0]));
    expect(files.toSorted()).toEqual(LOGO_FILES.toSorted());
  });
});

// The browser suite's fixture fails a test on a request to the server's
// paths that is not the client's fetch (issue #13, G1). Its pattern must know
// every path that Caddy passes to the server, so a path that a slice adds to
// the Caddyfile reaches the fixture in the same change.
describe("the browser suite's fixture", () => {
  const FIXTURE = "apps/web/e2e/support/fixture.ts";

  /** The fixture's pattern of the server's paths, as its source writes it. */
  function serverPath(): RegExp {
    const found = /^const SERVER_PATH = \/(.+)\/([a-z]*);$/m.exec(file(FIXTURE));
    expect(found, `${FIXTURE} has no line "const SERVER_PATH = /.../;".`).not.toBeNull();
    return new RegExp(String(found?.[1]), found?.[2]);
  }

  it("knows each path that Caddy passes to the server", () => {
    const pattern = serverPath();
    for (const path of SERVER_PATHS) {
      expect(pattern.test(path.replace(/\*$/, "x")), path).toBe(true);
    }
  });

  it("knows no path of the web app as the server's", () => {
    const pattern = serverPath();
    for (const path of ["/", "/login", "/companies", "/30", "/v10", "/oauth/authorize", "/oauth-v1x", "/brand-logos/google.svg", "/assets/index.js"]) {
      expect(pattern.test(path), path).toBe(false);
    }
  });
});

// The dev server passes the server's paths to the server as Caddy does (D36),
// so the compatible API answers there too, and a path of the web app gets the
// page.
describe("the dev server's proxy", () => {
  const CONFIG = "apps/web/vite.config.ts";

  /** The proxy's pattern of the server's paths, as the config writes it. */
  function serverPath(): RegExp {
    const found = /^const SERVER_PATH = String\.raw`(.+)`;$/m.exec(file(CONFIG));
    expect(found, `${CONFIG} has no line "const SERVER_PATH = String.raw\`...\`;".`).not.toBeNull();
    return new RegExp(String(found?.[1]));
  }

  it("passes each path that Caddy passes to the server, with a query too, and nothing else", () => {
    const pattern = serverPath();
    for (const path of SERVER_PATHS.map((path) => path.replace(/\*$/, "x"))) {
      expect(pattern.test(path), path).toBe(true);
      expect(pattern.test(`${path}?a=1`), `${path}?a=1`).toBe(true);
    }
    for (const path of ["/", "/login", "/companies", "/30", "/3x", "/v10", "/v1x", "/mcpx", "/mcp/x", "/.well-known/x", "/oauth/authorize", "/oauth-v1/tokens", "/oauth-v1x", "/brand-logos/google.svg", "/assets/index.js", "/@vite/client"]) {
      expect(pattern.test(path), path).toBe(false);
    }
  });

  it("takes the pattern as its one key, to the server on port 4100", () => {
    expect(file(CONFIG)).toContain('proxy: { [SERVER_PATH]: "http://localhost:4100" },');
  });
});

// deploy/README.md has an install put its brand logo files in deploy/brand-logos,
// inside the checkout, beside the secrets. No brand logo enters the
// repository (D51, logo policy A), so git ignores both folders. Docker
// Compose reads deploy/.env and an override file by itself, beside
// deploy/compose.yaml: one in the repository would change every install, and
// no other guard reads it (issue #210).
describe("the install's own files", () => {
  const OVERRIDES = ["compose.override.yaml", "compose.override.yml", "docker-compose.override.yaml", "docker-compose.override.yml"].map((name) => `deploy/${name}`);

  it.each(["deploy/secrets/app-db-password", "deploy/brand-logos/google.svg", "deploy/.env", ...OVERRIDES])("are ignored by git: %s", (path) => {
    expect(() => execFileSync("git", ["check-ignore", "--quiet", "--no-index", path], { cwd: ROOT })).not.toThrow();
  });

  // On Windows, and on a Mac as it comes, a file is found by its name in any letter case, and so by Compose (seen on Windows).
  it("are not in the repository in any letter case, neither deploy/.env nor an override of the compose file", () => {
    const tracked = (paths: readonly string[]): string =>
      execFileSync("git", ["ls-files", "--", ...paths.map((path) => `:(icase)${path}`)], { cwd: ROOT, encoding: "utf8" }).trim();
    expect(tracked(["deploy/.env", ...OVERRIDES])).toBe("");
    // The same question finds a file that is there, by its name in other letters.
    expect(tracked(["deploy/Compose.YAML", ...OVERRIDES])).toBe(COMPOSE);
  });
});

// The containers run as other users than the operator, so each secret file
// must have mode 0644 (deploy/README.md, The secrets). A file that cp or a
// redirect makes takes its mode from the operator's umask, which a hardened
// host sets to 077 or 027. So each shell block of the README that writes a
// file under secrets/ gives it mode 0644 after, in the same block.
describe("deploy/README.md's secret files", () => {
  const README = file("deploy/README.md").replace(/\r\n/g, "\n");
  const BLOCKS = [...README.matchAll(/```sh\n([\s\S]*?)```/g)].map((match) => String(match[1]));

  /** The files under secrets/ that a block's lines write, by a redirect or as cp's target, each with its line. */
  function writtenIn(lines: readonly string[]): { readonly path: string; readonly line: number }[] {
    return lines.flatMap((text, line) => {
      const found = />\s*"?(secrets\/[^\s"]+)"?/.exec(text) ?? /^cp\s+(?:-\S+\s+)*\S+\s+"?(secrets\/[^\s"]+)"?/.exec(text);
      return found === null ? [] : [{ path: String(found[1]), line }];
    });
  }

  /** The files that a block's lines give mode 0644 after `line`. */
  function readableAfter(lines: readonly string[], line: number): string[] {
    return lines.slice(line + 1).flatMap((text) => /^chmod 0644 (.+)$/.exec(text)?.[1]?.split(/\s+/) ?? []);
  }

  /** The writes of the blocks whose file no chmod 0644 after them covers, as "line: path". */
  function unreadable(blocks: readonly string[]): string[] {
    return blocks.flatMap((block) => {
      const lines = block.split("\n");
      return writtenIn(lines)
        .filter(({ path, line }) => !readableAfter(lines, line).some((target) => target === path || target === "secrets/*"))
        .map(({ path, line }) => `${String(line + 1)}: ${path}`);
    });
  }

  it("holds shell blocks that write the secrets", () => {
    expect(BLOCKS.map((block) => writtenIn(block.split("\n")).map(({ path }) => path)).filter((paths) => paths.length > 0)).toEqual([
      ['secrets/$name', "secrets/install-key"],
      ["secrets/install-key"],
      ["secrets/old-install-key-1", "secrets/install-key"],
    ]);
  });

  it("gives each file that a shell block writes under secrets/ mode 0644 in the same block", () => {
    expect(BLOCKS.flatMap((block) => unreadable([block]))).toEqual([]);
  });

  it("fails a block that copies an old key file and makes it readable nowhere", () => {
    expect(unreadable(["cp secrets/install-key secrets/old-install-key-1\n{ echo 2; openssl rand -hex 32; } > secrets/install-key\nchmod 0644 secrets/install-key\n"])).toEqual([
      "1: secrets/old-install-key-1",
    ]);
    expect(unreadable(["chmod 0644 secrets/*\nopenssl rand -hex 32 > secrets/postgres-password\n"])).toEqual(["2: secrets/postgres-password"]);
  });
});

// deploy/README.md's section "The compose test" tells what the test checks.
// So it names each script that run.sh runs, and a script that a slice adds
// changes the README in the same change.
describe("deploy/README.md's compose test", () => {
  it("names each script that run.sh runs, in run.sh's order", () => {
    const scripts = [...file("deploy/compose-test/run.sh").matchAll(/\$here\/([a-z-]+\.ts)/g)].map((match) => `compose-test/${String(match[1])}`);
    const README = file("deploy/README.md").split(/\r?\n/);
    const start = README.indexOf("## The compose test");
    const end = README.findIndex((line, index) => index > start && line.startsWith("## "));
    const section = README.slice(start + 1, end < 0 ? undefined : end).join("\n");
    expect(start, 'deploy/README.md has no section "## The compose test".').toBeGreaterThanOrEqual(0);
    expect(scripts).toContain("compose-test/mcp-login.ts");
    expect([...section.matchAll(/`(compose-test\/[a-z-]+\.ts)`/g)].map((match) => String(match[1]))).toEqual(scripts);
  });
});

// The compose test sets each variable that the compose files read itself.
// Compose takes a variable of the shell before one of --env-file, so run.sh
// unsets each first, and one left in the caller's shell decides nothing.
describe("the compose test's variables", () => {
  it("unsets in run.sh each variable that the compose files read", () => {
    const read = new Set(
      ["deploy/compose.yaml", "deploy/compose-test/compose.yaml"].flatMap((path) => [...file(path).matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g)].map((match) => String(match[1]))),
    );
    const unset = /^unset ((?:\\\r?\n|[^\n])*)$/m.exec(file("deploy/compose-test/run.sh"))?.[1]?.split(/[\s\\]+/).filter((name) => name !== "") ?? [];
    expect(read.size).toBeGreaterThan(0);
    expect([...read].filter((name) => !unset.includes(name)).sort()).toEqual([]);
  });
});

describe("the server image's Node", () => {
  const ENGINES = 'the engines range in package.json is ">=24.7 <25"';
  const EXACT =
    "deploy/server/Dockerfile must build FROM node at an exact version, as node:24.22.2-bookworm-slim@sha256: and its digest, " +
    "so the guard can tell which Node the image runs.";

  it.each([
    ["24.6.0", `deploy/server/Dockerfile runs Node 24.6.0, but ${ENGINES}. The server needs Node 24.7 or later, for its Argon2id.`],
    ["23.11.0", `deploy/server/Dockerfile runs Node 23.11.0, but ${ENGINES}. The server needs Node 24.7 or later, for its Argon2id.`],
    ["25.0.0", `deploy/server/Dockerfile runs Node 25.0.0, but ${ENGINES}. The server needs Node 24.7 or later, for its Argon2id.`],
  ])("fails Node %s", (version, problem) => {
    expect(serverImageProblems(changedEach(serverImage, "node:24.22.2-", `node:${version}-`), packageJson)).toEqual([problem]);
  });

  it("passes the first version that the engines range allows", () => {
    expect(serverImageProblems(changedEach(serverImage, "node:24.22.2-", "node:24.7.0-"), packageJson)).toEqual([]);
  });

  it.each([
    ["a major alone", "node:24-"],
    ["a minor alone", "node:24.22-"],
    ["no version", "node:lts-"],
  ])("fails a node image with %s", (_case, tag) => {
    expect(serverImageProblems(changedEach(serverImage, "node:24.22.2-", tag), packageJson)).toEqual([EXACT]);
  });

  it("fails a build and a run on two Nodes", () => {
    const lines = serverImage.split("\n");
    const last = lines.findLastIndex((line) => line.startsWith("FROM node:24.22.2-"));
    const text = [...lines.slice(0, last), (lines[last] ?? "").replace("node:24.22.2-", "node:24.23.0-"), ...lines.slice(last + 1)].join("\n");
    expect(serverImageProblems(text, packageJson)).toEqual([
      "deploy/server/Dockerfile builds on node:24.22.2-bookworm-slim and runs on node:24.23.0-bookworm-slim. " +
        "Both stages use one node image, so the server runs on the Node it was built with.",
    ]);
  });

  it("fails an engines range it cannot read", () => {
    const manifest = JSON.stringify({ packageManager: "pnpm@12.16.1", engines: { node: "^24.7.0" } });
    expect(serverImageProblems(serverImage, manifest)).toEqual([
      'The engines range in package.json is "^24.7.0". Write it as ">=24.7 <25", so the guard can tell which Node versions it allows.',
    ]);
    expect(serverImageProblems(serverImage, JSON.stringify({ packageManager: "pnpm@12.16.1" }))).toEqual([
      'The engines range in package.json is missing. Write it as ">=24.7 <25", so the guard can tell which Node versions it allows.',
    ]);
  });
});

describe("Caddy's image, with the web app's build (plan 2.16, D22)", () => {
  const caddyImage = read(CADDY_IMAGE_FILE) ?? "";
  const serverImage = read(SERVER_IMAGE) ?? "";
  const packageJson = read("package.json") ?? "";
  const STAGES =
    "deploy/caddy/Dockerfile must have two stages: FROM the server's node image AS web, which builds the web app, and FROM the official caddy image at an exact version, as caddy:2.11.9-alpine@sha256: and its digest.";
  const BUILD =
    'deploy/caddy/Dockerfile must build the web app with the one line "RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@nortfox/web..." && pnpm --filter @nortfox/web run build && node scripts/web/precompress.ts apps/web/dist": ' +
    "each install keeps to pnpm-lock.yaml and runs no install script, and each text file of the build gets its compressed copies, which Caddy serves.";

  it("passes as it is", () => {
    expect(caddyImageProblems(caddyImage, packageJson, serverImage)).toEqual([]);
  });

  it.each([
    ["a node image other than the server's", "FROM node:24.22.2-", "FROM node:24.23.0-", STAGES],
    ["Caddy at a moving tag", "FROM caddy:2.11.9-alpine@", "FROM caddy:2-alpine@", STAGES],
    ["Caddy from another image", "FROM caddy:", "FROM example/caddy:", STAGES],
    ["the build stage under another name", " AS web\n", " AS build\n", STAGES],
    ["another pnpm", "pnpm@12.16.1", "pnpm@12.0.0", "deploy/caddy/Dockerfile must install pnpm@12.16.1, the pnpm that package.json names, as the server's image does."],
    ["an install that may run scripts", " --ignore-scripts", "", BUILD],
    ["an install off the lockfile", " --frozen-lockfile", "", BUILD],
    ["no compressed copies", " \\\n  && node scripts/web/precompress.ts apps/web/dist", "", BUILD],
    ["a second install", "COPY . .\n", "COPY . .\nRUN pnpm install\n", BUILD],
    [
      "the build somewhere else",
      "COPY --from=web /nortfox/apps/web/dist /srv",
      "COPY --from=web /nortfox/apps/web /srv",
      'deploy/caddy/Dockerfile must hold the line "COPY --from=web /nortfox/apps/web/dist /srv": the build, where the Caddyfile serves it from.',
    ],
  ])("fails %s", (_case, from, to, problem) => {
    expect(caddyImageProblems(changed(caddyImage, from, to), packageJson, serverImage)).toEqual([problem]);
  });
});

describe.each([
  ["the backup test's compose file", BACKUP_TEST_COMPOSE, "nortfox-backup-test", "pitr.sh", backupTest, backupTestProblems],
  ["the compose test's compose file", COMPOSE_TEST_COMPOSE, "nortfox-compose-test", "run.sh", composeTest, composeTestProblems],
] as const)("%s", (_file, path, name, script, overlay, problemsOf) => {
  it("passes as it is", () => {
    expect(problemsOf(overlay, compose)).toEqual([]);
  });

  it("fails another project name, or none", () => {
    const problem = `${path}: name must be ${name}, a project of its own, so the test never touches an install's containers or volumes.`;
    expect(problemsOf(changed(overlay, `name: ${name}\n`, "name: nortfox\n"), compose)).toEqual([problem]);
    expect(problemsOf(changed(overlay, `name: ${name}\n`, ""), compose)).toEqual([problem]);
  });

  it.each([
    ["a command", "  postgres:\n    volumes:\n", "  postgres:\n    command: postgres -c archive_mode=off\n    volumes:\n", "services.postgres.command"],
    ["an environment", "  postgres:\n    volumes:\n", "  postgres:\n    environment:\n      PGBACKREST_REPO1_PATH: /tmp\n    volumes:\n", "services.postgres.environment"],
    ["another image", "  postgres:\n    volumes:\n", "  postgres:\n    image: postgres:18\n    volumes:\n", "services.postgres.image"],
    ["another service", "\nsecrets:\n", "  migrate:\n    restart: always\n\nsecrets:\n", "services.migrate"],
    ["a port on the server", "\nsecrets:\n", "  server:\n    ports:\n      - 4100:4100\n\nsecrets:\n", "services.server"],
    ["a top-level key", "\nvolumes:\n", "\nnetworks:\n  default:\n\nvolumes:\n", "networks"],
    ["a secret from the environment", "  owner-password:\n", "  owner-password:\n    environment: OWNER\n", "secrets.owner-password.environment"],
  ])("fails %s", (_case, from, to, where) => {
    const text = changed(overlay, from, to);
    const key = where.split(".").at(-1) ?? "";
    const line = text.split("\n").findIndex((found) => found.trimStart().startsWith(`${key}:`)) + 1;
    expect(problemsOf(text, compose)).toEqual([
      `${path}:${String(line)} sets ${where}. On top of deploy/compose.yaml the test sets only its project name, ` +
        "its secrets' files, the off-site volume and, in the compose test, its logo folder and its mail sink, so it runs the install's own settings.",
    ]);
  });

  it.each([
    ["a second document", "---\n  services:\n    migrate:\n      restart: always\n", "---"],
    ["a key in quotes", '"networks":\n  default:\n', '"networks":'],
  ])("fails a form of YAML that the guard cannot read: %s", (_case, rest, written) => {
    const text = `${overlay}${rest}`;
    expect(problemsOf(text, compose)).toEqual(expect.arrayContaining([UNREAD(path, lineOf(text, written))]));
  });

  it("fails a value that goes on over the next line", () => {
    const text = changed(overlay, "\nsecrets:\n", '  caddy: { image: "a\n- b" }\n\nsecrets:\n');
    expect(problemsOf(text, compose)).toContain(OPEN(path, lineOf(text, 'caddy: { image: "a')));
  });

  // The guard reads the keys of a mapping from its lines, so it would see none of these.
  it.each([
    ["the off-site volume", "  offsite:\n", "  offsite: { external: true }\n", "volumes.offsite"],
    ["a secret", "\nsecrets:\n", "\nsecrets:\n  extra: { environment: OWNER }\n", "secrets.extra"],
    ["Caddy", /\n(?: {2}caddy:\n(?: {4}.*\n)+)?((?: {2}mailpit:\n(?: {4}.*\n)+)?\nsecrets:\n)/, "\n  caddy: { command: [a] }\n$1", "services.caddy"],
  ])("fails a mapping in brackets: %s", (_case, from, to, where) => {
    const text = overlay.replace(from, to);
    const key = where.split(".").at(-1) ?? "";
    const line = text.split("\n").findIndex((found) => found.startsWith(`  ${key}: {`)) + 1;
    expect(line).toBeGreaterThan(0);
    expect(problemsOf(text, compose)).toContain(
      `${path}:${String(line)} gives ${where} as a mapping in brackets. The guard reads a mapping's keys from their lines, so each key of it stands on a line of its own.`,
    );
  });

  it("fails a mount on Caddy but the compose test's own logo folder", () => {
    const logos = "${NORTFOX_TEST_LOGOS:?run.sh sets NORTFOX_TEST_LOGOS}";
    const text = overlay.includes("  caddy:\n")
      ? changed(overlay, "/srv/brand-logos:ro", "/srv:ro")
      : changed(overlay, "\nsecrets:\n", `  caddy:\n    volumes:\n      - ${logos}:/srv/brand-logos:ro\n\nsecrets:\n`);
    expect(problemsOf(text, compose)).toEqual([
      `${path}: services.caddy.volumes may be set only by the compose test, to ${logos} at /srv/brand-logos, read-only, alone: ` +
        "the made-up logo that run.sh writes, as an install's compose.override.yaml mounts its logo folder.",
    ]);
  });

  it("fails a mail sink but the compose test's own, as the guard pins it", () => {
    const port = "${NORTFOX_TEST_MAIL_PORT:?run.sh sets NORTFOX_TEST_MAIL_PORT}";
    const sink = `  mailpit:\n    image: ${MAIL_SINK_IMAGE}\n    ports:\n      - 127.0.0.1:${port}:8025\n`;
    const problem =
      `${path}: services.mailpit may be set only by the compose test, as the image ${MAIL_SINK_IMAGE} alone, with its web port 8025 on ` +
      `127.0.0.1:${port} alone: the mail sink that the browser suite reads (plan D40).`;
    if (overlay.includes("  mailpit:\n")) {
      expect(overlay).toContain(sink);
      expect(problemsOf(changed(overlay, MAIL_SINK_IMAGE, "axllent/mailpit:latest"), compose)).toEqual([problem]);
      expect(problemsOf(changed(overlay, `127.0.0.1:${port}:8025`, `${port}:8025`), compose)).toEqual([problem]);
      expect(problemsOf(changed(overlay, `      - 127.0.0.1:${port}:8025\n`, `      - 127.0.0.1:${port}:8025\n      - 127.0.0.1:1025:1025\n`), compose)).toEqual([problem]);
      expect(problemsOf(changed(overlay, sink, `  mailpit:\n    image: ${MAIL_SINK_IMAGE}\n`), compose)).toEqual([problem]);
    } else {
      expect(problemsOf(changed(overlay, "\nsecrets:\n", `${sink}\nsecrets:\n`), compose)).toEqual([problem]);
    }
  });

  it("fails another key on the mail sink", () => {
    const environment = "    environment:\n      MP_SMTP_AUTH_ACCEPT_ANY: 1\n";
    const text = overlay.includes("  mailpit:\n")
      ? changed(overlay, "  mailpit:\n", `  mailpit:\n${environment}`)
      : changed(overlay, "\nsecrets:\n", `  mailpit:\n${environment}\nsecrets:\n`);
    const line = text.split("\n").findIndex((found) => found.trimStart().startsWith("environment:")) + 1;
    expect(problemsOf(text, compose)).toContain(
      `${path}:${String(line)} sets services.mailpit.environment. On top of deploy/compose.yaml the test sets only its project name, ` +
        "its secrets' files, the off-site volume and, in the compose test, its logo folder and its mail sink, so it runs the install's own settings.",
    );
  });

  it("fails another volume on the postgres service", () => {
    const text = changed(overlay, "      - offsite:/var/lib/pgbackrest-offsite\n", "      - offsite:/var/lib/pgbackrest\n");
    expect(problemsOf(text, compose)).toEqual([
      `${path}: services.postgres.volumes must be offsite at /var/lib/pgbackrest-offsite alone, the stand-in for the off-site repository.`,
    ]);
  });

  it.each(["install-key", "app-password", "repo2-options"])("fails a secret of the install's compose file whose file it does not set: %s", (secret) => {
    const lines = overlay.split("\n");
    const at = lines.indexOf(`  ${secret}:`);
    expect(at).toBeGreaterThan(0);
    const text = [...lines.slice(0, at), ...lines.slice(at + 2)].join("\n");
    expect(problemsOf(text, compose)).toEqual([
      `${path} must set the file of each secret of deploy/compose.yaml, and sets none for ${secret}. ` +
        `So the test reads only the made-up secrets that ${script} makes, never an install's own.`,
    ]);
  });
});

describe("pgbackrest.conf", () => {
  it("passes as it is, also with Windows line ends", () => {
    expect(pgbackrestProblems(conf)).toEqual([]);
    expect(pgbackrestProblems(conf.replaceAll("\n", "\r\n"))).toEqual([]);
  });

  const PG1 =
    "deploy/postgres/pgbackrest.conf must set pg1-path=/var/lib/postgresql/18/docker once, in [nortfox]: the data folder of the PostgreSQL 18 image.";
  const REPO1 = "deploy/postgres/pgbackrest.conf must set repo1-path=/var/lib/pgbackrest once, in [global]: the local repository, on its own volume.";
  const KEEP1 =
    "deploy/postgres/pgbackrest.conf must set repo1-retention-full=9999999 once, in [global]: the repository keeps every full backup, and removing one is the operator's step.";

  it.each([
    ["another data folder", "pg1-path=/var/lib/postgresql/18/docker", "pg1-path=/var/lib/postgresql/data", [PG1]],
    ["the data folder in [global]", "[nortfox]\npg1-path=/var/lib/postgresql/18/docker\n", "pg1-path=/var/lib/postgresql/18/docker\n[nortfox]\n", [PG1]],
    ["the local repository elsewhere", "repo1-path=/var/lib/pgbackrest\n", "repo1-path=/tmp/pgbackrest\n", [REPO1]],
    ["a shorter retention", "repo1-retention-full=9999999\n", "repo1-retention-full=2\n", [KEEP1]],
    ["the local repository twice", "pg1-path=/var/lib/postgresql/18/docker\n", "pg1-path=/var/lib/postgresql/18/docker\nrepo1-path=/var/lib/pgbackrest\n", [REPO1]],
  ])("fails %s", (_case, from, to, problems) => {
    expect(pgbackrestProblems(changed(conf, from, to))).toEqual(problems);
  });

  it("fails the off-site repository's retention lowered", () => {
    expect(pgbackrestProblems(changed(conf, "repo2-retention-full=9999999\n", "repo2-retention-full=7\n"))).toEqual([
      "deploy/postgres/pgbackrest.conf must set repo2-retention-full=9999999 once, in [global]: the repository keeps every full backup, and removing one is the operator's step.",
    ]);
  });

  it.each([
    ["repo2-type=posix", "repo2-type", "the off-site repository's type and path come from the compose file's required variables, so the stack does not start without them."],
    ["repo2-path=/var/lib/pgbackrest", "repo2-path", "the off-site repository's type and path come from the compose file's required variables, so the stack does not start without them."],
    ["repo1-type=s3", "repo1-type", "repo1 is the local repository, a folder on the backups volume."],
    ["archive-push-queue-max=1GB", "archive-push-queue-max", "it drops WAL when the queue is full, and a restore then cannot reach a point after it."],
  ])("fails %s", (line, option, why) => {
    expect(pgbackrestProblems(changed(conf, "start-fast=y\n", `start-fast=y\n${line}\n`))).toEqual([
      `deploy/postgres/pgbackrest.conf sets ${option}, which it must not: ${why}`,
    ]);
  });

  it("fails another section, an option before any section, a line it cannot read, and an option twice", () => {
    const lines = conf.split("\n");
    const at = (text: string, part: string): number => text.split("\n").indexOf(part) + 1;
    const section = changed(conf, "[nortfox]\n", "[nortfox:archive-push]\nprocess-max=4\n\n[nortfox]\n");
    expect(pgbackrestProblems(section)).toEqual([
      `deploy/postgres/pgbackrest.conf:${String(at(section, "[nortfox:archive-push]"))} opens the section [nortfox:archive-push]. ` +
        "The file holds [global] and [nortfox] alone, so no command's own section changes a setting.",
    ]);
    const before = `log-level-console=warn\n${conf}`;
    expect(pgbackrestProblems(before)).toEqual([
      "deploy/postgres/pgbackrest.conf:1 sets log-level-console before any section.",
    ]);
    const junk = changed(conf, "start-fast=y\n", "start-fast=y\nstart fast\n");
    expect(pgbackrestProblems(junk)).toEqual([
      `deploy/postgres/pgbackrest.conf:${String(at(junk, "start fast"))} is neither a [section] nor an option=value line.`,
    ]);
    const twice = changed(conf, "start-fast=y\n", "start-fast=y\nstart-fast=n\n");
    expect(pgbackrestProblems(twice)).toEqual([
      `deploy/postgres/pgbackrest.conf:${String(at(twice, "start-fast=n"))} sets start-fast a second time in [global].`,
    ]);
    expect(lines.length).toBeGreaterThan(10);
  });
});

describe("the PostgreSQL image", () => {
  it("passes as it is", () => {
    expect(postgresImageProblems(postgresImage)).toEqual([]);
  });

  const PIN = "deploy/postgres/Dockerfile must install pgbackrest with apt-get at a pinned version, as pgbackrest=<version>.";

  it.each([
    ["pgbackrest at whatever version", "pgbackrest=2.60.0-1.pgdg12+1", "pgbackrest"],
    ["pgbackrest at a wildcard", "pgbackrest=2.60.0-1.pgdg12+1", "pgbackrest=2.60*"],
    ["no pgbackrest", "pgbackrest=2.60.0-1.pgdg12+1", "barman"],
    ["a second, unpinned pgbackrest", "pgbackrest=2.60.0-1.pgdg12+1", "pgbackrest=2.60.0-1.pgdg12+1 pgbackrest"],
  ])("fails %s", (_case, from, to) => {
    expect(postgresImageProblems(changed(postgresImage, from, to))).toEqual([PIN]);
  });

  it("fails another base image", () => {
    const text = changed(postgresImage, "FROM postgres:18-bookworm@", "FROM timescale/timescaledb:18-bookworm@");
    expect(postgresImageProblems(text)).toEqual(["deploy/postgres/Dockerfile must build FROM the postgres image, and from nothing else."]);
  });

  it.each([
    [
      "COPY --chmod=0644 deploy/postgres/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf",
      "pgBackRest's config, where pgBackRest reads it.",
    ],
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
  ])("fails without %s", (line, why) => {
    expect(postgresImageProblems(changed(postgresImage, `${line}\n`, ""))).toEqual([
      `deploy/postgres/Dockerfile must hold the line "${line}": ${why}`,
    ]);
  });
});

describe("the server image", () => {
  it("passes as it is", () => {
    expect(serverImageProblems(serverImage, packageJson)).toEqual([]);
  });

  it("fails another pnpm than package.json names, or none", () => {
    expect(serverImageProblems(changed(serverImage, "pnpm@12.16.1", "pnpm@11.0.0"), packageJson)).toEqual([
      "deploy/server/Dockerfile installs pnpm@11.0.0, but package.json names pnpm@12.16.1. The image builds with the pnpm that the repository uses.",
    ]);
    expect(serverImageProblems(changed(serverImage, "pnpm@12.16.1", "pnpm"), packageJson)).toEqual([
      "deploy/server/Dockerfile must install pnpm@12.16.1, the version that package.json names.",
    ]);
    expect(serverImageProblems(serverImage, "{}")).toEqual(["package.json names no pnpm version in packageManager."]);
  });

  it("fails an install off the lockfile, or one that runs install scripts", () => {
    const problem =
      "deploy/server/Dockerfile runs pnpm install without --frozen-lockfile and --ignore-scripts. Each install keeps to pnpm-lock.yaml and runs no install script.";
    const offTheLockfile = changed(serverImage, "RUN pnpm install --frozen-lockfile --ignore-scripts --prod", "RUN pnpm install --ignore-scripts --prod");
    expect(serverImageProblems(offTheLockfile, packageJson)).toEqual([problem]);
    const withScripts = changed(serverImage, '--ignore-scripts --filter-prod "@nortfox/server..." \\', '--filter-prod "@nortfox/server..." \\');
    expect(serverImageProblems(withScripts, packageJson)).toEqual([problem]);
  });

  it("fails an image without the migrations of its own commit", () => {
    expect(serverImageProblems(changed(serverImage, "COPY db/migrations db/migrations\n", ""), packageJson)).toEqual([
      'deploy/server/Dockerfile must hold the line "COPY db/migrations db/migrations": the migrate step applies the migrations of the same commit.',
    ]);
  });
});

describe("the images' build context", () => {
  it("passes as it is, also with Windows line ends", () => {
    expect(dockerignoreProblems(dockerignore)).toEqual([]);
    expect(dockerignoreProblems(dockerignore.replaceAll("\n", "\r\n"))).toEqual([]);
  });

  it.each([
    [".env at the root only", "**/.env\n", ".env\n", "**/.env", "an env file in any folder, such as deploy/.env, which the install's compose file reads."],
    [".env.* at the root only", "**/.env.*\n", ".env.*\n", "**/.env.*", "an env file in any folder, such as deploy/.env.local."],
    ["no deploy/secrets", "deploy/secrets\n", "", "deploy/secrets", "the install's secret files."],
  ])("fails %s", (_case, from, to, line, why) => {
    expect(dockerignoreProblems(changed(dockerignore, from, to))).toEqual([`.dockerignore must hold the line "${line}": ${why}`]);
  });

  it("fails a line that takes a file back in", () => {
    const text = `${dockerignore}!deploy/.env\n`;
    expect(dockerignoreProblems(text)).toEqual([
      `.dockerignore:${String(text.split("\n").indexOf("!deploy/.env") + 1)} takes files back into the build context with "!". The file only leaves files out.`,
    ]);
  });

  it("reports a .dockerignore that is missing", () => {
    expect(deployProblems((path) => (path === DOCKERIGNORE ? undefined : read(path)))).toEqual([".dockerignore is missing."]);
  });
});

describe("the first start's script for the backups", () => {
  const MARK = 'touch -- "$PGDATA/nortfox-first-start-done"';
  const UNMARK = 'rm -f -- "$PGDATA/nortfox-first-start-done"';
  const PENDING = "touch -- /var/lib/postgresql/nortfox-first-backups-pending";
  const DONE = "rm -f -- /var/lib/postgresql/nortfox-first-backups-pending";
  const MOUNTED = 'if ! mountpoint -q -- "${PGBACKREST_REPO2_PATH:-}"; then';
  const STANZA = "pgbackrest --stanza=nortfox stanza-create";
  const noPending =
    `${STANZA_SCRIPT} must write the mark that the first backups are still to come, once, before the mark of a finished first start: ${PENDING}. ` +
    "It is outside the data folder, so no backup holds it, and a first start killed during its first backups never becomes healthy.";
  const keepsPending = `${STANZA_SCRIPT} must remove the mark that the first backups are still to come, once, only after both backups: ${DONE}.`;
  const noMountCheck =
    `${STANZA_SCRIPT} must refuse an off-site repository of type posix or cifs whose path is no mount of its own, before it makes the stanza: ` +
    `posix | cifs) and ${MOUNTED} Its backups would otherwise stay in the container, on the same disk as the data.`;
  const backupOf = (repo: number): string => `pgbackrest --stanza=nortfox --repo=${String(repo)} --type=full backup`;
  const noBackup = (repo: number): string =>
    `${STANZA_SCRIPT} must take a full backup to repo${String(repo)} after it writes the mark of a finished first start: ${backupOf(repo)}. ` +
    "The WAL archive is of use only with a full backup to replay it onto, and the backup then holds the mark.";
  const noMark = `${STANZA_SCRIPT} must write the mark of a finished first start, once, before the first full backups: ${MARK}.`;
  const keepsMark = `${STANZA_SCRIPT} must remove the mark again, after the backups, when one of them fails: ${UNMARK}. A failed first start never becomes healthy.`;

  it("passes as it is, also with Windows line ends", () => {
    expect(stanzaScriptProblems(stanzaScript)).toEqual([]);
    expect(stanzaScriptProblems(stanzaScript.replaceAll("\n", "\r\n"))).toEqual([]);
  });

  it.each([1, 2])("fails a script that takes no full backup to repo%i", (repo) => {
    expect(stanzaScriptProblems(changed(stanzaScript, backupOf(repo), "true"))).toEqual([noBackup(repo)]);
    // A backup named only in a comment is none.
    const line = stanzaScript.split("\n").find((found) => found.includes(backupOf(repo))) ?? "";
    expect(stanzaScriptProblems(changed(stanzaScript, line, `# ${line}`))).toContain(noBackup(repo));
  });

  it("fails a script that takes the backups before it writes the mark, so that a restore would not bring the mark back", () => {
    expect(stanzaScriptProblems(`${changed(stanzaScript, `${MARK}\n`, "")}${MARK}\n`)).toEqual([noBackup(1), noBackup(2), keepsMark, keepsPending]);
  });

  it("fails a script that writes no mark, or keeps it when a backup fails", () => {
    expect(stanzaScriptProblems(changed(stanzaScript, `${MARK}\n`, ""))).toContain(noMark);
    expect(stanzaScriptProblems(changed(stanzaScript, UNMARK, "true"))).toEqual([keepsMark]);
  });

  it("fails a script that does not mark the first backups as still to come before the mark of a finished first start", () => {
    expect(stanzaScriptProblems(changed(stanzaScript, `${PENDING}\n`, ""))).toEqual([noPending]);
    expect(stanzaScriptProblems(changed(changed(stanzaScript, `${PENDING}\n`, ""), `${MARK}\n`, `${MARK}\n${PENDING}\n`))).toEqual([noPending]);
  });

  it("fails a script that removes the mark of the first backups before both are taken, or never", () => {
    expect(stanzaScriptProblems(changed(stanzaScript, DONE, "true"))).toEqual([keepsPending]);
    // Removed before the backups, as if they had been taken.
    const moved = changed(changed(stanzaScript, `${DONE}\n`, ""), `${MARK}\n`, `${MARK}\n${DONE}\n`);
    expect(stanzaScriptProblems(moved)).toEqual([keepsPending]);
  });

  it("fails a script that makes the stanza in an off-site folder that is no mount", () => {
    expect(stanzaScriptProblems(changed(stanzaScript, MOUNTED, "if false; then"))).toEqual([noMountCheck]);
    expect(stanzaScriptProblems(changed(stanzaScript, "  posix | cifs)", "  s3)"))).toEqual([noMountCheck]);
    // The check after the stanza is made: the stanza is then in the container already.
    const late = changed(changed(stanzaScript, `${STANZA}\n`, ""), "case ", `${STANZA}\ncase `);
    expect(stanzaScriptProblems(late)).toEqual([noMountCheck]);
  });

  it("reports a script that is missing", () => {
    expect(deployProblems((path) => (path === STANZA_SCRIPT ? undefined : read(path)))).toEqual([`${STANZA_SCRIPT} is missing.`]);
  });
});

// The checks above take the white space off a line with JavaScript's trim and \s, which take these signs off too. The program that reads the file may keep one.
describe.each([
  ["the first start's script for the backups", STANZA_SCRIPT, stanzaScript, "touch -- /var/lib/postgresql/nortfox-first-backups-pending", stanzaScriptProblems],
  ["pgbackrest.conf", PGBACKREST_CONF, conf, "repo1-path=/var/lib/pgbackrest", pgbackrestProblems],
  [".dockerignore", DOCKERIGNORE, dockerignore, "deploy/secrets", dockerignoreProblems],
  ["the PostgreSQL image", POSTGRES_IMAGE, postgresImage, "COPY --chmod=0755 deploy/postgres/initdb/ /docker-entrypoint-initdb.d/", postgresImageProblems],
  ["the server image", SERVER_IMAGE, serverImage, "COPY db/migrations db/migrations", (text: string) => serverImageProblems(text, packageJson)],
  [
    "Caddy's image",
    CADDY_IMAGE_FILE,
    file(CADDY_IMAGE_FILE),
    "COPY --from=web /nortfox/apps/web/dist /srv",
    (text: string) => caddyImageProblems(text, packageJson, serverImage),
  ],
] as const)("a white space in %s that is neither a space, a tab nor a line's end", (_file, path, text, line, problemsOf) => {
  const FOUND = (number: number, sign: string): string =>
    `${path}:${String(number)} holds ${sign}, a white space that is neither a space, a tab nor a line's end. ` +
    "The program that reads the file may keep it as a part of a word, where the guard would take it off and find the line that it wants.";

  it.each([
    ["a no-break space", "\u00a0", "U+00A0"],
    ["a byte order mark", "\ufeff", "U+FEFF"],
    ["a wide space", "\u3000", "U+3000"],
  ])("fails with its line: %s", (_name, white, sign) => {
    const after = changed(text, `\n${line}\n`, `\n${line}${white}\n`);
    expect(problemsOf(after)).toEqual([FOUND(lineOf(text, line), sign)]);
    expect(problemsOf(after.replaceAll("\n", "\r\n"))).toEqual([FOUND(lineOf(text, line), sign)]);
    // Also where no check looks: before the first line, and in a comment.
    expect(problemsOf(`${white}${text}`)).toEqual([FOUND(1, sign)]);
    expect(problemsOf(`# A${white}note.\n${text}`)).toEqual([FOUND(1, sign)]);
  });
});
