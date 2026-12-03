#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# The point-in-time restore test (docs/decisions/0007-self-hosting-and-backups.md).
# It runs the install's own compose file, with backup-test/compose.yaml on
# top: a project of its own, made-up test secrets in a temporary folder, and
# a second local volume as the off-site repository. Then it checks:
#
# - a first start that does not finish never makes PostgreSQL healthy, also
#   after Docker starts it again and the image skips its setup, so the migrate
#   step never runs: one whose off-site repository is a mount that cannot be
#   written, one whose off-site repository of type posix is a folder of the
#   container's own and no mount, and one that is killed during its first
#   full backups;
# - on the running stack: PostgreSQL archives WAL through pgBackRest, with
#   archive_timeout 1min, and its log of a failed statement holds no DETAIL
#   and no parameter; the migrate step exited 0, and the owner role
#   applied every migration and owns every table, in ledger, audit, meta and
#   access; our roles, a reader among
#   them, connect to the database nortfox only, and in no database may any of
#   them make a large object, write a WAL message, read pg_locks or run the
#   functions that show which backend waits for which; the
#   first start took a full backup to each repository; pgBackRest holds a
#   full backup and the WAL archive in both repositories;
# - a made-up check value of the install secret in access.install_keys,
#   written as the owner before the full backups, comes back byte for byte
#   with each restore;
# - write 1, then the time T, then write 2, each a company with its owner: a
#   restore to T from repo1 gives write 1, with its owner, and not write 2,
#   and so does a restore to T from repo2. Each
#   restore reads its backup and its WAL from its own repository only. T
#   falls in a later whole second than either backup's stop, as a restore to
#   a time needs.
#
# The containers, the volumes and the secrets go when the test ends, also when
# it fails. Run it with `pnpm backup:test`. It needs Docker with Compose v2,
# and nothing that runs as its project: nortfox-backup-test, as in CI, or the
# name in NORTFOX_BACKUP_PROJECT, such as nortfox_probe_<something> for a run
# beside another one. It starts PostgreSQL and the migrate step alone, never
# the server or Caddy, so the stack publishes no port.
set -euo pipefail

# Git Bash on Windows: pass every argument to docker as written. Paths go to
# docker through native() below.
export MSYS_NO_PATHCONV=1
# The test sets every variable that the compose file reads itself.
unset NORTFOX_REPO2_TYPE NORTFOX_REPO2_PATH NORTFOX_TEST_SECRETS NORTFOX_PUBLIC_ORIGIN NORTFOX_SITE_ADDRESS \
  NORTFOX_HTTPS_PORT NORTFOX_HTTP_PORT NORTFOX_SMTP_URL NORTFOX_SMTP_PASSWORD_FILE NORTFOX_MAIL_FROM

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(cd -- "$here/../.." && pwd)
project=${NORTFOX_BACKUP_PROJECT:-nortfox-backup-test}
if [[ ! "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
  echo "pitr: NORTFOX_BACKUP_PROJECT must be a compose project name: lower-case letters, digits, - and _, not '$project'." >&2
  exit 1
fi

# A path in the form docker takes: on Windows, a Windows path.
native() {
  if command -v cygpath > /dev/null 2>&1; then
    cygpath --mixed -- "$1"
  else
    printf '%s\n' "$1"
  fi
}

work=$(mktemp -d)
mkdir "$work/secrets"

# The variables of the stack: test.env, or broken.env for the failed first start.
env_file=$work/test.env

compose() {
  docker compose --project-name "$project" --env-file "$(native "$env_file")" \
    --file "$(native "$root/deploy/compose.yaml")" --file "$(native "$here/compose.yaml")" "$@"
}

cleanup() {
  local status=$?
  if ((status != 0)); then
    echo "pitr: FAILED. The last lines of the stack's logs:" >&2
    compose logs --no-color --tail 100 postgres migrate >&2 || true
  fi
  compose down --volumes --remove-orphans > /dev/null 2>&1 || true
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "pitr: $*" >&2
  exit 1
}
step() { echo "pitr: $*"; }

# Fails unless $2, what was found, is $3; $1 says what it is.
expect() {
  if [[ "$2" != "$3" ]]; then
    fail "$1 is '$2', not '$3'."
  fi
  echo "pitr: ok, $1 is '$3'."
}

# SQL from stdin, as the role $1, in the database $2, over the socket.
sql_in() {
  compose exec -T --user postgres postgres \
    psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --tuples-only --no-align --username "$1" --dbname "$2"
}

# SQL from stdin, as the role $1, in the database nortfox, over the socket.
sql() {
  sql_in "$1" nortfox
}

backrest() {
  compose exec -T --user postgres postgres pgbackrest --stanza=nortfox "$@"
}

# The test secrets: made-up passwords, a made-up install secret, which no
# service of the test reads, and the off-site repository's options, which a
# local volume does not need.
for name in postgres-password owner-password app-password; do
  od -An -N16 -tx1 /dev/urandom | tr -d ' \n' > "$work/secrets/$name"
done
printf '1\n%s\n' "$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')" > "$work/secrets/install-key"
cat > "$work/secrets/repo2.conf" << 'EOF'
# The restore test's off-site repository is a local volume: its type and path
# are all it needs.
[global]
EOF
# Readable inside the containers, whatever user runs them. The folder itself
# stays the test's own.
chmod 0644 "$work/secrets"/*
# The server's origin and Caddy's host name, which the compose file requires.
# The test starts neither, so they are made up.
stack_names="NORTFOX_PUBLIC_ORIGIN=https://nortfox.example
NORTFOX_SITE_ADDRESS=nortfox.example"
cat > "$work/test.env" << EOF
NORTFOX_TEST_SECRETS=$(native "$work/secrets")
NORTFOX_REPO2_TYPE=posix
NORTFOX_REPO2_PATH=/var/lib/pgbackrest-offsite
$stack_names
EOF

# The same, with an off-site repository that is a mount the user postgres
# cannot write: /dev, which Docker mounts in every container, owned by root.
cat > "$work/broken.env" << EOF
NORTFOX_TEST_SECRETS=$(native "$work/secrets")
NORTFOX_REPO2_TYPE=posix
NORTFOX_REPO2_PATH=/dev
$stack_names
EOF

# The same, with an off-site repository of type posix in a folder that the
# user postgres can write, but that is the container's own and no mount, as
# when compose.override.yaml is forgotten.
cat > "$work/unmounted.env" << EOF
NORTFOX_TEST_SECRETS=$(native "$work/secrets")
NORTFOX_REPO2_TYPE=posix
NORTFOX_REPO2_PATH=/tmp/nortfox-offsite
$stack_names
EOF

# The line that 20-stanza.sh writes once the stanza is in both repositories.
made_stanza="20-stanza: made the stanza nortfox in both repositories."

# Fails unless the PostgreSQL of a first start that did not finish, in the
# container $1, never becomes healthy; $2 says what the first start was. Once
# the container runs again, the image skips its setup and PostgreSQL answers
# over TCP. Some health checks later, it is still not healthy, so nothing
# that waits for it, such as the migrate step, starts.
expect_never_healthy() {
  local container=$1 what=$2 answers=no health
  for _ in $(seq 180); do
    if [[ "$(docker inspect --format '{{.State.Running}}' "$container")" == true ]] &&
      compose exec -T postgres pg_isready --quiet --host 127.0.0.1 --username postgres --dbname nortfox 2> /dev/null; then
      answers=yes
      break
    fi
    sleep 1
  done
  expect "PostgreSQL answering over TCP after $what" "$answers" yes
  sleep 15
  health=$(docker inspect --format '{{.State.Health.Status}}' "$container")
  if [[ "$health" == healthy ]]; then
    fail "PostgreSQL is healthy after $what."
  fi
  grep --quiet "Skipping initialization" <<< "$(compose logs --no-color postgres)" || fail "the start after $what did not skip the setup."
  step "ok, after $what PostgreSQL is $health, not healthy."
}

step "a first start that fails: the off-site repository is a mount that cannot be written."
env_file=$work/broken.env
compose down --volumes --remove-orphans > /dev/null 2>&1 || true
compose up --detach --build postgres
# 20-stanza.sh fails, the container stops, and Docker starts it again.
expect_never_healthy "$(compose ps --all --quiet postgres)" "a failed first start"
# The off-site repository could not be written, so no stanza is there, and
# the log must not say there is: deploy/README.md tells the operator to empty
# that repository only when it does.
if grep --quiet "$made_stanza" <<< "$(compose logs --no-color postgres)"; then
  fail "the failed first start says it made the stanza in both repositories."
fi
compose down --volumes --remove-orphans > /dev/null 2>&1

step "a first start that fails: the off-site repository of type posix is no mount."
env_file=$work/unmounted.env
compose up --detach postgres
expect_never_healthy "$(compose ps --all --quiet postgres)" "a first start with an off-site folder that is no mount"
logs=$(compose logs --no-color postgres)
grep --quiet "nothing is mounted at its path, /tmp/nortfox-offsite" <<< "$logs" ||
  fail "the first start does not say that nothing is mounted at the off-site path."
if grep --quiet "$made_stanza" <<< "$logs"; then
  fail "the first start with an off-site folder that is no mount made the stanza."
fi
compose down --volumes --remove-orphans > /dev/null 2>&1

step "a first start killed during its first full backups."
env_file=$work/test.env
compose up --detach postgres
killed=$(compose ps --all --quiet postgres)
# 20-stanza.sh writes the mark of a finished first start just before the
# first full backups. The kill comes as soon as the mark is there, as a power
# loss or the OOM killer would.
marked=no
for _ in $(seq 1200); do
  if docker exec "$killed" test -f /var/lib/postgresql/18/docker/nortfox-first-start-done 2> /dev/null; then
    marked=yes
    break
  fi
  sleep 0.1
done
expect "the mark of a finished first start, before the first full backups" "$marked" yes
docker kill "$killed" > /dev/null
if grep --quiet "each holds a full backup" <<< "$(compose logs --no-color postgres)"; then
  fail "the first full backups were done before the kill, so the test did not stop the first start during them."
fi
# Docker does not start a killed container again by itself. The host does,
# after a power loss.
docker start "$killed" > /dev/null
expect_never_healthy "$killed" "a first start killed during its first full backups"
compose down --volumes --remove-orphans > /dev/null 2>&1
env_file=$work/test.env

step "building and starting PostgreSQL and the migrate step."
compose down --volumes --remove-orphans > /dev/null 2>&1 || true
compose up --detach --build postgres migrate

migrate=$(compose ps --all --quiet migrate)
for _ in $(seq 300); do
  if [[ "$(docker inspect --format '{{.State.Status}}' "$migrate")" == exited ]]; then
    break
  fi
  sleep 1
done
expect "the migrate step's state" "$(docker inspect --format '{{.State.Status}}' "$migrate")" exited
expect "the migrate step's exit code" "$(docker inspect --format '{{.State.ExitCode}}' "$migrate")" 0
grep --quiet "20-stanza: made the stanza nortfox in both repositories." <<< "$(compose logs --no-color postgres)" ||
  fail "the first start's log does not say that it made the stanza in both repositories."

step "checking the running stack."
expect "wal_level" "$(sql postgres <<< 'SHOW wal_level')" replica
expect "archive_mode" "$(sql postgres <<< 'SHOW archive_mode')" on
expect "archive_timeout" "$(sql postgres <<< 'SHOW archive_timeout')" 1min
expect "archive_command" "$(sql postgres <<< 'SHOW archive_command')" "pgbackrest --stanza=nortfox archive-push %p"
expect "log_error_verbosity" "$(sql postgres <<< 'SHOW log_error_verbosity')" terse
expect "log_parameter_max_length_on_error" "$(sql postgres <<< 'SHOW log_parameter_max_length_on_error')" 0

migrations=("$root"/db/migrations/*.sql)
expect "the migrations applied, and who applied them" \
  "$(sql postgres <<< "SELECT count(*) || ' by ' || string_agg(DISTINCT applied_by, ', ') FROM meta.schema_migrations")" \
  "${#migrations[@]} by nortfox_owner"
expect "the owner of the database nortfox" \
  "$(sql postgres <<< "SELECT pg_catalog.pg_get_userbyid(datdba) FROM pg_catalog.pg_database WHERE datname = 'nortfox'")" \
  nortfox_owner
tables=$(sql postgres << 'SQL'
SELECT count(*) FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname IN ('ledger', 'audit', 'meta', 'access') AND c.relkind IN ('r', 'p')
SQL
)
if ((tables < 10)); then
  fail "the database holds $tables tables in ledger, audit, meta and access."
fi
expect "the schemas that hold our tables" "$(sql postgres << 'SQL'
SELECT string_agg(DISTINCT n.nspname, ', ' ORDER BY n.nspname) FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname IN ('ledger', 'audit', 'meta', 'access') AND c.relkind IN ('r', 'p')
SQL
)" "access, audit, ledger, meta"
expect "what in ledger, audit, meta and access is not owned by nortfox_owner" "$(sql postgres << 'SQL'
SELECT coalesce(string_agg(what, ', ' ORDER BY what), 'nothing') FROM (
  SELECT 'schema ' || n.nspname || ' (' || pg_catalog.pg_get_userbyid(n.nspowner) || ')' AS what
  FROM pg_catalog.pg_namespace AS n
  WHERE n.nspname IN ('ledger', 'audit', 'meta', 'access') AND pg_catalog.pg_get_userbyid(n.nspowner) <> 'nortfox_owner'
  UNION ALL
  SELECT c.oid::pg_catalog.regclass::text || ' (' || pg_catalog.pg_get_userbyid(c.relowner) || ')'
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('ledger', 'audit', 'meta', 'access') AND pg_catalog.pg_get_userbyid(c.relowner) <> 'nortfox_owner'
) AS found
SQL
)" nothing
step "$tables tables, all owned by nortfox_owner."
expect "what our roles may do in the cluster's databases" "$(sql postgres << 'SQL'
SELECT coalesce(string_agg(r.who || ' ' || r.what || ' ' || r.db, ', ' ORDER BY r.who, r.db, r.what), 'nothing') FROM (
  SELECT who, what, d.datname::text AS db
  FROM pg_catalog.unnest(ARRAY['nortfox_owner', 'nortfox_app', 'nortfox_reader']) AS who,
    pg_catalog.unnest(ARRAY['CONNECT', 'TEMPORARY', 'CREATE']) AS what,
    pg_catalog.pg_database AS d
  WHERE d.datallowconn AND pg_catalog.has_database_privilege(who, d.oid, what)
) AS r
SQL
)" "nortfox_app CONNECT nortfox, nortfox_owner CONNECT nortfox, nortfox_owner CREATE nortfox, nortfox_owner TEMPORARY nortfox, nortfox_reader CONNECT nortfox"
for database in nortfox postgres template1; do
  expect "what our roles may run in the database $database of the functions that keep bytes outside the ledger" "$(sql_in postgres "$database" << 'SQL'
SELECT coalesce(string_agg(r.who || ' ' || r.fn, ', ' ORDER BY r.who, r.fn), 'nothing') FROM (
  SELECT who, fn
  FROM pg_catalog.unnest(ARRAY['nortfox_owner', 'nortfox_app', 'nortfox_reader']) AS who,
    pg_catalog.unnest(ARRAY['pg_catalog.lo_creat(integer)', 'pg_catalog.lo_create(oid)', 'pg_catalog.lo_from_bytea(oid, bytea)',
      'pg_catalog.pg_logical_emit_message(boolean, text, text, boolean)',
      'pg_catalog.pg_logical_emit_message(boolean, text, bytea, boolean)']) AS fn
  WHERE pg_catalog.has_function_privilege(who, fn, 'EXECUTE')
) AS r
SQL
)" nothing
  expect "what our roles may read in the database $database of the locks that show each company's turn, and of who waits for whom" "$(sql_in postgres "$database" << 'SQL'
SELECT coalesce(string_agg(r.who || ' ' || r.what, ', ' ORDER BY r.who, r.what), 'nothing') FROM (
  SELECT who, 'pg_catalog.pg_locks' AS what
  FROM pg_catalog.unnest(ARRAY['nortfox_owner', 'nortfox_app', 'nortfox_reader']) AS who
  WHERE pg_catalog.has_table_privilege(who, 'pg_catalog.pg_locks', 'SELECT')
  UNION ALL
  SELECT who, fn
  FROM pg_catalog.unnest(ARRAY['nortfox_owner', 'nortfox_app', 'nortfox_reader']) AS who,
    pg_catalog.unnest(ARRAY['pg_catalog.pg_lock_status()', 'pg_catalog.pg_blocking_pids(integer)',
      'pg_catalog.pg_safe_snapshot_blocking_pids(integer)',
      'pg_catalog.pg_isolation_test_session_is_blocked(integer, integer[])']) AS fn
  WHERE pg_catalog.has_function_privilege(who, fn, 'EXECUTE')
) AS r
SQL
)" nothing
done
# A reader role, made as db/README.md says. Each of our roles connects to the
# database nortfox, and is refused postgres and template1.
sql postgres <<< "CREATE ROLE backup_test_reader LOGIN; GRANT nortfox_reader TO backup_test_reader WITH INHERIT TRUE, SET FALSE;"
for role in nortfox_owner nortfox_app backup_test_reader; do
  expect "what $role gets in the database nortfox" "$(sql_in "$role" nortfox <<< 'SELECT 1')" 1
  for database in postgres template1; do
    if refused=$(sql_in "$role" "$database" <<< 'SELECT 1' 2>&1); then
      fail "$role connects to the database $database."
    fi
    grep --quiet "permission denied for database" <<< "$refused" || fail "$role was refused the database $database for another reason: $refused"
  done
done
step "ok, our roles connect to the database nortfox only, may run none of the functions that keep bytes outside the ledger, and read no locks."

step "the first start's full backup in each repository."
info=$(backrest --log-level-console=warn info)
for repo in 1 2; do
  grep --quiet "repo$repo: backup" <<< "$info" || fail "pgbackrest info shows no backup in repo$repo after the first start."
done
step "ok, the first start took a full backup to repo1 and to repo2."

# The check value of the install secret, which the server stores at its
# first start (deploy/README.md), must come back with a restore, or the
# server refuses to start after it. The test starts no server, so the owner
# writes a made-up value, as the server's lookup function would, before the
# full backups.
check_value=$(od -An -N48 -tx1 /dev/urandom | tr -d ' \n')
step "a made-up check value of the install secret, before the full backups."
sql nortfox_owner <<< "INSERT INTO access.install_keys (key_id, check_value) VALUES (1, decode('$check_value', 'hex'));"
install_keys() {
  sql nortfox_owner <<< "SELECT coalesce(string_agg(key_id || ' ' || encode(check_value, 'hex') || ' ' || created_at, ', ' ORDER BY key_id), 'nothing') FROM access.install_keys"
}
stored_keys=$(install_keys)
# One row: the key id 1, the value in hexadecimal and the time it was stored.
grep --quiet --line-regexp "1 $check_value [^,]*" <<< "$stored_keys" || fail "access.install_keys holds '$stored_keys', not the made-up check value alone."
step "ok, access.install_keys holds the made-up check value."

step "a full backup to each repository."
backrest --repo=1 --type=full backup
backrest --repo=2 --type=full backup
info=$(backrest --log-level-console=warn info)
echo "$info"
grep --quiet --line-regexp '    status: ok' <<< "$info" || fail "pgbackrest info does not say status: ok."
for repo in 1 2; do
  grep --quiet "repo$repo: backup" <<< "$info" || fail "pgbackrest info shows no backup in repo$repo."
done
step "ok, pgbackrest info shows the stanza ok, with a full backup in repo1 and in repo2."

# pgBackRest keeps a backup's stop time in whole seconds, and a restore to a
# time takes only a backup that stopped in an earlier whole second than the
# target. So T must fall in a later second than the newest backup's stop:
# wait until PostgreSQL's clock, which gives T, is past that second.
newest_stop=$(backrest --log-level-console=warn --output=json info | grep --only-matching --extended-regexp '"stop":[0-9]+' | cut -d: -f2 | sort -n | tail -n 1 || true)
[[ "$newest_stop" =~ ^[0-9]+$ ]] || fail "pgbackrest info gave no stop time for a backup."
past_stop=no
for _ in $(seq 30); do
  if (($(sql postgres <<< 'SELECT floor(extract(epoch FROM pg_catalog.clock_timestamp()))::bigint') > newest_stop)); then
    past_stop=yes
    break
  fi
  sleep 1
done
expect "PostgreSQL's clock past the second in which the newest backup stopped" "$past_stop" yes

# Made-up companies and person. The organisation numbers are on the fixture
# guard's list of test values.
company_1=6f1d2a40-3b5c-4e7d-8a9b-0c1d2e3f4a51
company_2=6f1d2a40-3b5c-4e7d-8a9b-0c1d2e3f4a52
company_3=6f1d2a40-3b5c-4e7d-8a9b-0c1d2e3f4a53
actor=6f1d2a40-3b5c-4e7d-8a9b-0c1d2e3f4a5f

# Makes the person who makes the companies, as the owner role, as the
# database's own functions make a login identity.
write_identity() {
  sql nortfox_owner << SQL
INSERT INTO access.identities (id, name, email) VALUES ('$actor', 'Vera Nilsson', 'vera.nilsson@example.com');
SQL
}

# Books a company as the app role, as createCompany does: in one transaction
# the company and its owner, the person, who acts as a user. A company needs
# an active system administrator by its commit. $1 its id, $2 its name, $3
# its organisation number.
write_company() {
  sql nortfox_app << SQL
BEGIN;
SET LOCAL nortfox.company_id = '$1';
SET LOCAL nortfox.actor_id = '$actor';
SET LOCAL nortfox.actor_kind = 'user';
INSERT INTO ledger.companies (company_id, name, organization_number) VALUES ('$1', '$2', '$3');
INSERT INTO access.memberships (company_id, user_id, status, admin_level) VALUES ('$1', '$actor', 'active', 'owner');
COMMIT;
SQL
}

# The person who owns the company $1, as the app role sees its memberships.
owner_of() {
  sql nortfox_app << SQL
BEGIN;
SET LOCAL nortfox.company_id = '$1';
SELECT coalesce(string_agg(user_id::text, ', '), 'nobody') FROM access.memberships WHERE status = 'active' AND admin_level = 'owner';
COMMIT;
SQL
}

# How many rows of ledger.companies the app role sees with the company $1 set.
seen() {
  sql nortfox_app << SQL
BEGIN;
SET LOCAL nortfox.company_id = '$1';
SELECT count(*) FROM ledger.companies;
COMMIT;
SQL
}

# Closes the current WAL segment and waits until PostgreSQL has archived it,
# which means pgBackRest has it in both repositories.
archive_now() {
  local segment
  segment=$(sql postgres <<< 'SELECT pg_catalog.pg_walfile_name(pg_catalog.pg_switch_wal())')
  for _ in $(seq 120); do
    if [[ "$(sql postgres <<< "SELECT coalesce(last_archived_wal >= '$segment' COLLATE \"C\", false) FROM pg_catalog.pg_stat_archiver")" == t ]]; then
      step "the WAL segment $segment is archived."
      return 0
    fi
    sleep 1
  done
  fail "the WAL segment $segment was not archived within two minutes."
}

# Waits until PostgreSQL has replayed the WAL and takes writes again. A
# replay that cannot reach T stops PostgreSQL, and the container restarts.
wait_until_promoted() {
  local container restarts
  container=$(compose ps --all --quiet postgres)
  restarts=$(docker inspect --format '{{.RestartCount}}' "$container")
  for _ in $(seq 300); do
    if [[ "$(sql postgres <<< 'SELECT pg_catalog.pg_is_in_recovery()' 2> /dev/null || true)" == f ]]; then
      return 0
    fi
    if [[ "$(docker inspect --format '{{.RestartCount}}' "$container")" != "$restarts" ]]; then
      fail "PostgreSQL stopped during the restore."
    fi
    sleep 1
  done
  fail "PostgreSQL did not finish the restore within five minutes."
}

step "write 1, the time T, write 2."
write_identity
write_company "$company_1" "Testbolaget Alfa AB" 556000-0167
target=$(sql postgres <<< 'SELECT pg_catalog.clock_timestamp()')
step "T is $target."
sleep 2
write_company "$company_2" "Testbolaget Beta AB" 599999-0129
archive_now
expect "write 1 before a restore" "$(seen "$company_1")" 1
expect "write 2 before a restore" "$(seen "$company_2")" 1

# Restores repository $1's full backup and replays its WAL up to T, on the
# backup's own timeline, then promotes.
restore_to_target() {
  local repo=$1
  step "restoring from repo$repo to T."
  compose stop postgres
  compose run --rm --no-deps --user postgres --entrypoint pgbackrest postgres \
    --stanza=nortfox "--repo=$repo" --delta --type=time "--target=$target" --target-action=promote \
    --target-timeline=current "--recovery-option=restore_command=pgbackrest --stanza=nortfox --repo=$repo archive-get %f \"%p\"" \
    restore
  compose start postgres
  wait_until_promoted
  expect "write 1 after the restore from repo$repo" "$(seen "$company_1")" 1
  expect "the owner of write 1 after the restore from repo$repo" "$(owner_of "$company_1")" "$actor"
  expect "write 2 after the restore from repo$repo" "$(seen "$company_2")" 0
  expect "access.install_keys after the restore from repo$repo, byte for byte" "$(install_keys)" "$stored_keys"
}

restore_to_target 1

# A write after the first restore, so that the second restore has something
# to take back.
write_company "$company_3" "Testbolaget Gamma AB" 556000-0167
archive_now
expect "write 3, after the first restore" "$(seen "$company_3")" 1

restore_to_target 2
expect "write 3 after the restore from repo2" "$(seen "$company_3")" 0

step "passed: a restore to T from either repository gives the state at T."
