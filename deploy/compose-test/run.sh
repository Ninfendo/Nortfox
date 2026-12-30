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
#   with no port of its own, and Caddy in front of it, on a network with
#   IPv6, so Docker hands an IPv6 client to Caddy with its own address;
# - the command that loads a chart template, as deploy/README.md runs it, reads
#   the made-up chart of reference-data/, stores it only when it is told to,
#   and changes nothing the next time (slice 3a, part 3);
# - the setup command prints the first identity's link in the running stack;
# - compatible-login.ts paths, with Caddy's root certificate: the compatible
#   API under /3 answers the server's JSON through Caddy, its 2000311 with no
#   token and its 2000764 for a path in other letters, and its authorization
#   step answers the server's text, while /3x, a path under /3 with a dot
#   segment and the login's paths in other letters get the web app's page,
#   each answer with the five browser headers;
# - mcp-login.ts, with Caddy's root certificate: the OAuth discovery paths
#   answer the server's JSON through Caddy, never the web app's page, every
#   answer over HTTPS carries the five browser headers, and an MCP client
#   finds the login, logs in for a person who logged in with password and
#   TOTP, and calls a tool; its token gets 401 on /v1, and the limit counts
#   the client's own address, whatever X-Forwarded-For it sends;
# - right after, a client at another address, inside Caddy's container, gets
#   a limit of its own: the server reads each client's address from the hop
#   that Caddy adds (NORTFOX_TRUST_PROXY);
# - a path with a dot segment, written or escaped, gets the web app's page,
#   never the server;
# - Caddy's HTTP port redirects each path to HTTPS, and never sends HTTPS
#   only (Strict-Transport-Security) over plain HTTP (RFC 6797, 7.2);
# - the server refuses to start with another, made-up install key, and says
#   that the key does not open the check value that the install stored for
#   the key's id;
# - while the server is stopped, Caddy's own 502 carries the five browser
#   headers, and Caddy's log of such a request holds no token of its path or
#   its query, a program's access token among them, no OIDC provider's code
#   and no program's state, no token and no secret of a header that a program
#   sends, and no address of the client, neither its own nor an
#   X-Forwarded-For it sent; with its own key the server starts again;
# - web.ts: the web app's files through Caddy, with their CSP, caching and
#   compressed copies, the token pages' paths and the link page's, the brand
#   logos, from the made-up logo folder that this script makes, and a POST
#   form to an OIDC callback, of a sign-in and of a link, as Apple sends it
#   (slice 2d, part 3b; slice 2g, part 4);
# - compatible-login.ts login: a program written for the established system,
#   which the person of mcp-login.ts registers, logs in through Caddy, from
#   the authorization step over the code and its tokens to the reads on /3, a
#   refresh and the revoke, and then for its service account, which the person
#   activates, by its code and by the program's own credentials (slice 2e,
#   parts 4b and 5);
# - the browser suite, apps/web/e2e, with Playwright's Chromium against the
#   same stack: it signs in on the login page as the person that
#   mcp-login.ts set up, with a TOTP code, and logs out; it makes companies,
#   invites other made-up people, whose links it reads from the mail sink,
#   and drives the company picker, the frame, a switch, a second tab and the
#   theme switcher.
#
# The server sends its mail to a mail sink, Mailpit, in the stack
# (compose.yaml, plan D40), whose web API this machine reads on 127.0.0.1.
# The stack has the made-up addresses of an operator's privacy notice and
# terms (issue 245), which the browser suite's links lead to. Nothing asks
# for them: the suite answers each of its visits there itself.
#
# The containers, the volumes, the images it built and the secrets go when
# the test ends, also when it fails. Run it with `pnpm compose:test`. It needs
# bash, Docker with Compose v2, Node and the workspace installed
# (pnpm install), Playwright's Chromium (pnpm exec playwright install
# --only-shell chromium), and nothing that runs as its project:
# nortfox_probe_<random>, or the name in NORTFOX_COMPOSE_PROJECT.
set -euo pipefail

# Git Bash on Windows: pass every argument to docker as written. Paths go to
# docker and node through native() below.
export MSYS_NO_PATHCONV=1
# The test sets every variable that the compose files read itself, so it unsets
# each first: Compose takes a variable of the shell before one of --env-file.
unset NORTFOX_REPO2_TYPE NORTFOX_REPO2_PATH NORTFOX_TEST_SECRETS NORTFOX_PUBLIC_ORIGIN NORTFOX_SITE_ADDRESS \
  NORTFOX_HTTPS_PORT NORTFOX_HTTP_PORT NORTFOX_SMTP_URL NORTFOX_SMTP_PASSWORD_FILE NORTFOX_MAIL_FROM NORTFOX_TEST_LOGOS \
  NORTFOX_TEST_MAIL_PORT NORTFOX_BANKID_ENVIRONMENT NORTFOX_BANKID_CERTIFICATE_FILE NORTFOX_BANKID_PASSPHRASE_FILE NORTFOX_TEST_INSTALL \
  NORTFOX_PRIVACY_NOTICE_URL NORTFOX_TERMS_URL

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

# Fails unless $2, the head of an answer as raw_get prints it, holds each of
# the five browser headers with its value (deploy/caddy/Caddyfile); $1 says
# which answer it is.
expect_browser_headers() {
  local header
  for header in "strict-transport-security: max-age=31536000" \
    "content-security-policy: default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" \
    "x-frame-options: DENY" "referrer-policy: no-referrer" "x-content-type-options: nosniff"; do
    grep --quiet --ignore-case --fixed-strings --line-regexp -- "$header" <<< "$2" || fail "$1 lacks the header $header."
  done
  echo "compose-test: ok, $1 carries the five browser headers."
}

# Sends a GET of the path $1, as it is, to Caddy at $origin, with each
# argument after it as a header, "name: value", and prints the answer's
# status, then each header as "name: value", one to a line. fetch resolves a
# dot segment before it sends a request, so this goes through node:https,
# which sends the path as it is.
raw_get() {
  node --input-type=module --eval '
import { request } from "node:https";
const [origin, path, ...lines] = process.argv.slice(1);
const { hostname, port } = new URL(origin);
const headers = Object.fromEntries(lines.map((line) => line.split(": ", 2)));
const sent = request({ hostname, port, path, method: "GET", headers }, (answer) => {
  answer.resume();
  answer.on("end", () => {
    console.log(answer.statusCode);
    for (const [name, value] of Object.entries(answer.headers)) {
      console.log(name + ": " + String(value));
    }
  });
});
sent.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
sent.end();' "$origin" "$@"
}

# Sends a GET of the path $1 to Caddy's HTTP port, and prints the answer as
# raw_get does.
http_get() {
  node --input-type=module --eval '
import { request } from "node:http";
const [port, path] = process.argv.slice(1);
const sent = request({ hostname: "localhost", port, path, method: "GET" }, (answer) => {
  answer.resume();
  answer.on("end", () => {
    console.log(answer.statusCode);
    for (const [name, value] of Object.entries(answer.headers)) {
      console.log(name + ": " + String(value));
    }
  });
});
sent.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
sent.end();' "$http_port" "$@"
}

# A made-up token of the kind $1: nf, the kind's letter, an underscore and 43
# characters.
made_up_token() {
  printf 'nf%s_%s\n' "$1" "$(od -An -N22 -tx1 /dev/urandom | tr -d ' \n' | cut -c1-43)"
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

# The logo folder, as an install adds one (deploy/README.md, Brand logos),
# with one made-up logo: the repository holds no brand's file.
mkdir "$work/logos"
printf '%s\n' '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" fill="#3a6b5c"/></svg>' > "$work/logos/google.svg"
chmod 0755 "$work/logos"
chmod 0644 "$work/logos/google.svg"

https_port=$(free_port)
http_port=$(free_port)
while [[ "$http_port" == "$https_port" ]]; do
  http_port=$(free_port)
done
mail_port=$(free_port)
while [[ "$mail_port" == "$https_port" || "$mail_port" == "$http_port" ]]; do
  mail_port=$(free_port)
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
NORTFOX_TEST_LOGOS=$(native "$work/logos")
NORTFOX_SMTP_URL=smtp://mailpit:1025
NORTFOX_MAIL_FROM=nortfox@example.org
NORTFOX_TEST_MAIL_PORT=$mail_port
NORTFOX_PRIVACY_NOTICE_URL=https://operator.example/integritet
NORTFOX_TERMS_URL=https://operator.example/villkor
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
expect "IPv6 on the stack's network" "$(docker network inspect --format '{{.EnableIPv6}}' "${project}_default")" true

# As deploy/README.md runs it: in a container of the migrate step, which has
# the owner's settings, with the file for this run alone.
load_chart() {
  timeout 300 docker compose "${compose_args[@]}" run --rm --no-deps -T \
    --volume "$(native "$root/reference-data/account-charts/made-up.json"):/run/chart:ro" \
    migrate node apps/server/dist/load-account-chart-main.js /run/chart "$@"
}
step "the command that loads a chart template, with the made-up chart."
expect "the end of a run without --store" "$(load_chart | tail -n 1)" \
  "Nothing is stored yet. A stored template can never be changed or removed, so look through what stands above first. Then run the command again with --store."
expect "the end of a run with --store" "$(load_chart --store | tail -n 1)" "The template is stored."
expect "the end of the same run again" "$(load_chart --store | tail -n 1)" "This template is loaded already, with the same result. Nothing is stored now."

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

step "the compatible API through Caddy."
NORTFOX_COMPOSE_ORIGIN=$origin node --conditions=@nortfox/source "$(native "$here/compatible-login.ts")" paths

step "discovery, login and a tool call through Caddy."
NORTFOX_COMPOSE_ORIGIN=$origin NORTFOX_SETUP_LINK=$link NORTFOX_E2E_PERSON=$(native "$work/person.json") \
  node --conditions=@nortfox/source "$(native "$here/mcp-login.ts")"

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

# The server's URL parser would resolve each of these to another path, so
# Caddy passes none of them on.
step "a path with a dot segment gets the web app's page."
for path in /v1/../mcp /mcp/. /v1/./health /v1/%2e%2e/mcp /v1/%2E/health /x/../v1/health /x/..%2fv1/health; do
  answer=$(raw_get "$path")
  expect "the status and the type of the answer to $path" "$(head -n 1 <<< "$answer") $(grep --ignore-case '^content-type: ' <<< "$answer" || true)" \
    "200 content-type: text/html; charset=utf-8"
done

# Caddy answers its HTTP port itself, with a redirect to HTTPS. The site's
# five headers are for HTTPS: HTTPS only must never go over plain HTTP.
step "Caddy's HTTP port redirects to HTTPS."
for path in /v1/health "/oauth/authorize?request=x"; do
  answer=$(http_get "$path")
  expect "the status of $path on the HTTP port" "$(head -n 1 <<< "$answer")" 308
  expect "the Location of $path on the HTTP port" "$(grep --ignore-case '^location: ' <<< "$answer" || true)" "location: https://localhost$path"
  if grep --quiet --ignore-case '^strict-transport-security: ' <<< "$answer"; then
    fail "the answer to $path on the HTTP port carries Strict-Transport-Security."
  fi
done
step "ok, the HTTP port sends no Strict-Transport-Security."

step "the server with another install key."
install_key > "$work/wrong-key"
chmod 0644 "$work/wrong-key"
if refused=$(timeout 300 docker compose "${compose_args[@]}" run --rm --no-deps -T \
  --volume "$(native "$work/wrong-key"):/run/wrong-key:ro" --env NORTFOX_SECRET_KEY_FILE=/run/wrong-key server 2>&1); then
  fail "the server started with another install key."
fi
grep --quiet "The install secret does not open the check value that this install stored for key id 1. It is not the key that the install used under that key id." <<< "$refused" ||
  fail "the server did not refuse another install key for the key check: $refused"
step "ok, the server refuses to start with another install key, for the key check."

step "Caddy's own answer and its log while the server is stopped."
compose stop server > /dev/null
answer=$(raw_get /v1/health)
expect "the status of /v1/health while the server is stopped" "$(head -n 1 <<< "$answer")" 502
expect_browser_headers "Caddy's 502" "$answer"
request_id=$(made_up_token q)
setup_token=$(made_up_token u)
oidc_state=$(made_up_token f)
# A made-up authorization code of an OIDC provider, as one brings the
# browser back with it to completeOidcLogin.
provider_code="made-up-provider-code-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
# A made-up state of a program that sends a browser to the authorization step
# of the compatible API: any text, so no token's form tells it apart.
client_id=$(made_up_token g)
program_state="made-up-program-state-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
# A made-up access token of the compatible API, a JWT, which a program puts in
# a query by mistake and in Authorization as it should; and the token and the
# secret that a program written for the established system's older login still
# sends, each in a header of its own.
access_token="eyJ0eXAiOiJKV1QifQ.eyJ1c2VySWQiOjF9.$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
older_token="made-up-older-token-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
older_secret="made-up-older-secret-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
# A made-up address of a documentation range (RFC 5737), as a proxy before
# Caddy would send it.
forwarded="203.0.113.$((RANDOM % 200 + 20))"
for path in "/v1/oauth/requests/$request_id/approve" "/v1/setup/$setup_token" "/v1/oauth/authorize?request=$request_id" \
  "/v1/auth/oidc/google/callback?code=$provider_code&state=$oidc_state" \
  "/oauth-v1/auth?client_id=$client_id&response_type=code&state=$program_state&scope=bookkeeping" \
  "/3/companyinformation?access_token=$access_token&limit=1"; do
  expect "the status of a made-up token's path while the server is stopped" \
    "$(raw_get "$path" "x-forwarded-for: $forwarded" "authorization: Bearer $access_token" "access-token: $older_token" "client-secret: $older_secret" | head -n 1)" 502
done
logs=$(compose logs --no-color caddy)
grep --quiet --fixed-strings '"uri":"/v1/oauth/requests/REDACTED/approve"' <<< "$logs" ||
  fail "Caddy's log holds no line of the request that it could not pass to the server."
grep --quiet --fixed-strings '"uri":"/v1/auth/oidc/google/callback?code=REDACTED&state=REDACTED"' <<< "$logs" ||
  fail "Caddy's log holds no line of the OIDC callback that it could not pass to the server, with its code and state replaced."
grep --quiet --fixed-strings '"uri":"/oauth-v1/auth?client_id=REDACTED&response_type=code&state=REDACTED&scope=bookkeeping"' <<< "$logs" ||
  fail "Caddy's log holds no line of the authorization step that it could not pass to the server, with the program's state replaced."
grep --quiet --fixed-strings '"uri":"/3/companyinformation?access_token=REDACTED&limit=1"' <<< "$logs" ||
  fail "Caddy's log holds no line of the read that it could not pass to the server, with the program's access token replaced."
if grep --quiet --fixed-strings -e "$request_id" -e "$setup_token" -e "$oidc_state" -e "$provider_code" -e "$client_id" -e "$program_state" -e "$access_token" <<< "$logs"; then
  fail "Caddy's log holds a token, a provider's code or a program's state of a request."
fi
step "ok, Caddy's log replaces the tokens, a provider's code and a program's state of a request's URI."
if grep --quiet --ignore-case --fixed-strings -e "$older_token" -e "$older_secret" -e "Access-Token" -e "Client-Secret" <<< "$logs"; then
  fail "Caddy's log holds the token or the secret that a program sent in a header of its own."
fi
step "ok, Caddy's log holds no header with a program's token or secret."
errors=$(grep --fixed-strings '"logger":"http.log.error"' <<< "$logs" || true)
[[ -n "$errors" ]] || fail "Caddy's log holds no error line of the requests that it could not pass to the server."
if grep --quiet --extended-regexp '"(remote_ip|client_ip)"' <<< "$errors"; then
  fail "Caddy's log of a request that it could not pass on holds the client's address."
fi
if grep --quiet --fixed-strings -e "$forwarded" -e "X-Forwarded-For" <<< "$logs"; then
  fail "Caddy's log holds the X-Forwarded-For that a client sent."
fi
step "ok, Caddy's log holds no address of the client."

step "the server with its own key again."
compose start server > /dev/null
health=starting
for _ in $(seq 90); do
  health=$(docker inspect --format '{{.State.Health.Status}}' "$server")
  if [[ "$health" == healthy ]]; then
    break
  fi
  sleep 1
done
expect "the server's health after a start with its own key" "$health" healthy

step "the web app's files, the brand logos and a form callback through Caddy."
NORTFOX_COMPOSE_ORIGIN=$origin NORTFOX_TEST_LOGOS=$(native "$work/logos") node "$(native "$here/web.ts")"

# The server's limits started again with it, so the login has room for its
# sign-in. It then waits until the limit of this machine's address is full
# again, so the browser suite's sign-in has its 20 requests too, and it keeps
# the TOTP step that it used in the person's file.
step "a program's whole login through Caddy."
NORTFOX_COMPOSE_ORIGIN=$origin NORTFOX_E2E_PERSON=$(native "$work/person.json") \
  node --conditions=@nortfox/source "$(native "$here/compatible-login.ts")" login

step "the browser suite against the stack."
(cd "$root/apps/web" && NORTFOX_COMPOSE_ORIGIN=$origin NORTFOX_E2E_PERSON=$(native "$work/person.json") NORTFOX_E2E_MAIL="http://127.0.0.1:$mail_port" \
  NODE_OPTIONS=--conditions=@nortfox/source pnpm exec playwright test --config e2e/playwright.config.ts)

step "passed: a chart template is loaded once, the compatible API and a program's login work through Caddy, discovery, login and a tool call work through Caddy, Caddy's own answers carry the headers and its log no token, no secret and no client's address, the server refuses another install key, Caddy serves the web app and the logos, and the browser suite passes."
