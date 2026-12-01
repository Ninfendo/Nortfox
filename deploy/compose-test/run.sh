#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# The compose test (issue 12, F5 and T9; docs/decisions/0008-authentication.md).
# It runs the install's own compose file, with compose-test/compose.yaml on
# top: a project of its own, made-up test secrets in a temporary folder, a
# second local volume as the off-site repository, the site address
# localhost, for which Caddy issues the certificate from its own certificate
# authority, and two free ports of this machine for Caddy's HTTPS and HTTP.
# Then it checks:
#
# - the stack starts: PostgreSQL, the migrate step, the server, healthy and
#   with no port of its own, and Caddy in front of it;
# - the setup command prints the first identity's link in the running stack;
# - mcp-login.ts, with Caddy's root certificate: the OAuth discovery paths
#   answer the server's JSON through Caddy, never the web app's page, every
#   answer carries the five browser headers, and an MCP client finds the
#   login, logs in for a person who logged in with password and TOTP, and
#   calls a tool; its token gets 401 on /v1, and the limit counts the
#   client's own address, whatever X-Forwarded-For it sends;
# - right after, a client at another address, inside Caddy's container, gets
#   a limit of its own: the server reads each client's address from the hop
#   that Caddy adds (NORTFOX_TRUST_PROXY);
# - the server refuses to start with another, made-up install key, and says
#   that the key does not open the check value that the install stored at
#   its first start; with its own key it starts again.
#
# The containers, the volumes, the images it built and the secrets go when
# the test ends, also when it fails. Run it with `pnpm compose:test`. It needs
# bash, Docker with Compose v2, Node and the workspace installed
# (pnpm install), and nothing that runs as its project:
# nortfox_probe_<random>, or the name in NORTFOX_COMPOSE_PROJECT.
set -euo pipefail

# Git Bash on Windows: pass every argument to docker as written. Paths go to
# docker and node through native() below.
export MSYS_NO_PATHCONV=1
# The test sets every variable that the compose file reads itself.
unset NORTFOX_REPO2_TYPE NORTFOX_REPO2_PATH NORTFOX_TEST_SECRETS NORTFOX_PUBLIC_ORIGIN NORTFOX_SITE_ADDRESS \
  NORTFOX_HTTPS_PORT NORTFOX_HTTP_PORT NORTFOX_SMTP_URL NORTFOX_SMTP_PASSWORD_FILE NORTFOX_MAIL_FROM

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(cd -- "$here/../.." && pwd)
project=${NORTFOX_COMPOSE_PROJECT:-nortfox_probe_$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')}
if [[ ! "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
  echo "compose-test: NORTFOX_COMPOSE_PROJECT must be a compose project name: lower-case letters, digits, - and _, not '$project'." >&2
  exit 1
fi

# A path in the form docker and node take: on Windows, a Windows path.
native() {
  if command -v cygpath > /dev/null 2>&1; then
    cygpath --mixed -- "$1"
  else
    printf '%s\n' "$1"
  fi
}

work=$(mktemp -d)
mkdir "$work/secrets"

compose_args=(--project-name "$project" --env-file "$(native "$work/test.env")"
  --file "$(native "$root/deploy/compose.yaml")" --file "$(native "$here/compose.yaml")")
compose() {
  docker compose "${compose_args[@]}" "$@"
}

cleanup() {
  local status=$?
  if ((status != 0)); then
    echo "compose-test: FAILED. The last lines of the stack's logs:" >&2
    compose logs --no-color --tail 100 >&2 || true
  fi
  compose down --volumes --remove-orphans --rmi local > /dev/null 2>&1 || true
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "compose-test: $*" >&2
  exit 1
}
step() { echo "compose-test: $*"; }

# Fails unless $2, what was found, is $3; $1 says what it is.
expect() {
  if [[ "$2" != "$3" ]]; then
    fail "$1 is '$2', not '$3'."
  fi
  echo "compose-test: ok, $1 is '$3'."
}

# A port of this machine that nothing listens on.
free_port() {
  node --input-type=module --eval 'import { createServer } from "node:net"; const server = createServer().listen(0, () => { console.log(server.address().port); server.close(); });'
}

# A made-up install secret: the key id 1, and 32 random bytes in hexadecimal.
install_key() {
  printf '1\n%s\n' "$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
}

# The test secrets: made-up passwords, the install secret, and the off-site
# repository's options, which a local volume does not need.
for name in postgres-password owner-password app-password; do
  od -An -N16 -tx1 /dev/urandom | tr -d ' \n' > "$work/secrets/$name"
done
install_key > "$work/secrets/install-key"
printf '[global]\n' > "$work/secrets/repo2.conf"
# Readable inside the containers, whatever user runs them. The folder itself
# stays the test's own.
chmod 0644 "$work/secrets"/*

https_port=$(free_port)
http_port=$(free_port)
while [[ "$http_port" == "$https_port" ]]; do
  http_port=$(free_port)
done
origin="https://localhost:$https_port"
cat > "$work/test.env" << EOF
NORTFOX_TEST_SECRETS=$(native "$work/secrets")
NORTFOX_REPO2_TYPE=posix
NORTFOX_REPO2_PATH=/var/lib/pgbackrest-offsite
NORTFOX_PUBLIC_ORIGIN=$origin
NORTFOX_SITE_ADDRESS=localhost
NORTFOX_HTTPS_PORT=$https_port
NORTFOX_HTTP_PORT=$http_port
EOF

step "building and starting the stack as the project $project, with Caddy on $origin."
compose up --detach --build

server=$(compose ps --quiet server)
expect "the migrate step's exit code" "$(docker inspect --format '{{.State.ExitCode}}' "$(compose ps --all --quiet migrate)")" 0
expect "the server's health" "$(docker inspect --format '{{.State.Health.Status}}' "$server")" healthy
expect "the ports the server publishes" "$(docker port "$server")" ""
expect "the ports PostgreSQL publishes" "$(docker port "$(compose ps --quiet postgres)")" ""
caddy=$(compose ps --quiet caddy)
expect "Caddy's state" "$(docker inspect --format '{{.State.Status}}' "$caddy")" running

step "the setup command in the stack."
link=$(compose exec -T server node apps/server/dist/setup-main.js | grep --only-matching --extended-regexp "$origin/v1/setup/nfu_[A-Za-z0-9_-]{43}" || true)
[[ -n "$link" ]] || fail "the setup command printed no setup link to $origin."
step "ok, the setup command printed a link to $origin."

step "Caddy's root certificate."
for _ in $(seq 60); do
  if docker exec "$caddy" test -f /data/caddy/pki/authorities/local/root.crt; then
    break
  fi
  sleep 1
done
docker cp "$caddy:/data/caddy/pki/authorities/local/root.crt" "$(native "$work/root.crt")" > /dev/null
export NODE_EXTRA_CA_CERTS
NODE_EXTRA_CA_CERTS=$(native "$work/root.crt")
answers=no
for _ in $(seq 60); do
  if node --input-type=module --eval "const answer = await fetch('$origin/v1/health'); process.exit(answer.ok ? 0 : 1);" 2> /dev/null; then
    answers=yes
    break
  fi
  sleep 1
done
expect "the server's answer through Caddy over HTTPS" "$answers" yes

step "discovery, login and a tool call through Caddy."
NORTFOX_COMPOSE_ORIGIN=$origin NORTFOX_SETUP_LINK=$link node --conditions=@nortfox/source "$(native "$here/mcp-login.ts")"

# mcp-login.ts ends when the limit of this machine's address answers 429.
# Right after it, a client at another address, inside Caddy's container,
# gets the 20 requests of its own address. The server tells the two apart
# only by the hop that Caddy adds to X-Forwarded-For: without
# NORTFOX_TRUST_PROXY it would count every request as Caddy's, and this
# client would share the spent limit.
step "a client at another address has a limit of its own."
own=$(docker exec "$caddy" sh -c 'n=0; for _ in $(seq 20); do
  if wget -q -O /dev/null --no-check-certificate https://localhost/.well-known/oauth-authorization-server; then n=$((n + 1)); fi
done; echo "$n"')
expect "the requests that another address got answered, of 20, right after this machine's were limited" "$own" 20

step "the server with another install key."
install_key > "$work/wrong-key"
chmod 0644 "$work/wrong-key"
if refused=$(timeout 300 docker compose "${compose_args[@]}" run --rm --no-deps -T \
  --volume "$(native "$work/wrong-key"):/run/wrong-key:ro" --env NORTFOX_SECRET_KEY_FILE=/run/wrong-key server 2>&1); then
  fail "the server started with another install key."
fi
grep --quiet "The install secret does not open the check value that this install stored for key id 1 at its first start." <<< "$refused" ||
  fail "the server did not refuse another install key for the key check: $refused"
step "ok, the server refuses to start with another install key, for the key check."

step "the server with its own key again."
compose restart server > /dev/null
health=starting
for _ in $(seq 90); do
  health=$(docker inspect --format '{{.State.Health.Status}}' "$server")
  if [[ "$health" == healthy ]]; then
    break
  fi
  sleep 1
done
expect "the server's health after a start with its own key" "$health" healthy

step "passed: discovery, login and a tool call work through Caddy, and the server refuses another install key."
