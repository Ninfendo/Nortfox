# Running NortFox yourself

One Docker Compose file runs an install ([decision 7](../docs/decisions/0007-self-hosting-and-backups.md)): PostgreSQL with pgBackRest, the one-shot migrate step, the server, and Caddy in front of it.

| Service | What it does |
| --- | --- |
| `postgres` | PostgreSQL 18 with pgBackRest, built from `postgres/Dockerfile`. It archives every WAL segment to two backup repositories: a local one and an off-site one. |
| `migrate` | Built from `server/Dockerfile`. It applies `db/migrations` as the owner role, `nortfox_owner`, once PostgreSQL is healthy, and then stops. It never restarts. |
| `server` | Built from `server/Dockerfile`. The API under `/v1`, the OAuth endpoints under `/v1/oauth` and MCP at `/mcp`, as the app role, `nortfox_app`, once the migrate step has finished. It publishes no port: only Caddy reaches it, on the stack's own network. |
| `caddy` | Built from `caddy/Dockerfile`: the official Caddy image, pinned by its digest, with the web app's build. HTTPS for the install's host name, with a certificate it gets itself. It passes the server's paths to the server, serves the web app's files for every other path, and sets the browser headers on every answer over HTTPS (Caddy, below). It is the only service that publishes a port. |

You need Docker with Compose v2, and this repository. Run every command below from the `deploy` folder. Compose then reads `compose.yaml`, your `.env` and, if you add one, your `compose.override.yaml`. Git ignores both of your files.

## Before the first start

### The secrets

Make the folder `deploy/secrets` with five files. Git ignores the folder.

| File | What it holds |
| --- | --- |
| `postgres-password` | The password of the superuser `postgres`. Only the first start and the operator use it. |
| `owner-password` | The password of `nortfox_owner`: the migrations, the rekey command after a change of install secret, the command that loads a chart template, and later the restore tool. |
| `app-password` | The password of `nortfox_app`: the server. |
| `install-key` | The server's install secret: its key id and the secret (The install secret, below). |
| `repo2.conf` | The off-site repository's options, in pgBackRest's own form (below). |

For example:

```sh
mkdir -m 0700 secrets
for name in postgres-password owner-password app-password; do
  openssl rand -hex 32 > "secrets/$name"
done
{ echo 1; openssl rand -hex 32; } > secrets/install-key
chmod 0644 secrets/*
```

Each password is the whole file, without one line break at its end. The files must be readable inside the containers, which run as other users than you, so give them mode 0644. The folder's mode 0700 keeps the other users of the host out.

The first start sets the passwords. Changing a file later changes no password. The server's first start stores the check value of the install secret, and each later start refuses another secret (The install secret, below).

### The off-site repository

pgBackRest writes every backup and every WAL segment to two repositories. `repo1` is the local one, on the volume `backups`. `repo2` is the off-site one, and you choose where it is. The stack does not start until you set it.

Set its type and its path in `deploy/.env`:

```sh
NORTFOX_REPO2_TYPE=s3
NORTFOX_REPO2_PATH=/nortfox
```

The type is one of pgBackRest's repository types: `s3`, `gcs`, `azure`, `sftp`, `cifs` or `posix`. Put the type's other options in `secrets/repo2.conf`, with their `repo2-` names. For storage that speaks S3:

```ini
[global]
repo2-s3-bucket=example-bucket
repo2-s3-endpoint=s3.example.com
repo2-s3-region=eu-north-1
repo2-s3-key=<access key id>
repo2-s3-key-secret=<secret access key>
```

[pgBackRest's configuration reference](https://pgbackrest.org/configuration.html) lists the options of each type. It can also encrypt a repository (`repo2-cipher-type` and `repo2-cipher-pass`). NortFox sets no encryption by default. An option like that goes in before the first start, because the first start makes the stanza in both repositories.

An off-site repository that is a mounted folder has the type `posix` and the path `/var/lib/pgbackrest-offsite`. Mount the folder there in `deploy/compose.override.yaml`, and make it writable for the user `postgres` in the container (uid 999). The first start refuses an off-site repository of type `posix` or `cifs` whose path is no mount of its own: the folder in the image is only the place to mount it, and without a mount its backups would stay in the container, on the same disk as the data, and go when the container is made again.

```yaml
services:
  postgres:
    volumes:
      - /mnt/offsite/nortfox:/var/lib/pgbackrest-offsite
```

`secrets/repo2.conf` must be there even when the type needs no other option. It may then hold only the line `[global]`.

### The site

Set the install's host name and its origin in `deploy/.env` too:

```sh
NORTFOX_SITE_ADDRESS=nortfox.example
NORTFOX_PUBLIC_ORIGIN=https://nortfox.example
```

| Variable | What it holds |
| --- | --- |
| `NORTFOX_SITE_ADDRESS` | The host name people open NortFox at, which Caddy serves, such as `nortfox.example`. Required. |
| `NORTFOX_PUBLIC_ORIGIN` | The same host as an origin: `https://` and the host, with the port when it is not 443, such as `https://nortfox.example`. It is the server's own setting (The server's settings, below). Required. |
| `NORTFOX_HTTPS_PORT` | The host's port for HTTPS. By default 443. |
| `NORTFOX_HTTP_PORT` | The host's port for HTTP. By default 80. Caddy answers on it with a redirect to HTTPS on port 443, and a certificate authority may check the name on it. With another HTTPS port, that redirect misses it. |

For a public name, Caddy gets the certificate by itself, from a public certificate authority over ACME: the name's DNS record must point at the host, and ports 80 and 443 must reach Caddy from the internet. For `localhost`, Caddy issues the certificate from a certificate authority of its own, which no browser trusts until you add its root certificate, `/data/caddy/pki/authorities/local/root.crt` in the container. The certificates, their keys and that authority are on the volume `caddy-data`.

An install that ran before the compose file held the server and Caddy needs `secrets/install-key`, `NORTFOX_SITE_ADDRESS` and `NORTFOX_PUBLIC_ORIGIN` before its next `docker compose up`: the stack does not start without them. Its next start also starts the server and Caddy, and Caddy takes the host's ports 443 and 80 by default.

## Start

```sh
docker compose up --detach
docker compose ps --all
```

On the first start, PostgreSQL makes the roles from `db/roles.sql`. It closes the cluster's other databases, `postgres` and `template1`, with `db/database.sql` and `db/other-databases.sql`, so that no role of ours connects to them. It sets the passwords, makes the database `nortfox`, owned by `nortfox_owner`, and runs `db/database.sql` in it, so that no role of ours can make a large object, write a message in the WAL or read the locks that other backends hold there: `pg_locks`, and the three functions that show which backend waits for which. Then it checks its archive settings, checks that an off-site folder is a mount, makes the pgBackRest stanza `nortfox` in both repositories, and has pgBackRest prove that a WAL segment reaches both. It writes the file `nortfox-first-backups-pending` on the volume `data`, outside the data folder, and the file `nortfox-first-start-done` in the data folder. Then it takes the first full backup to each repository, while the database is still empty, so the WAL archive has a backup to replay onto from the first start on. If a backup fails, it removes `nortfox-first-start-done` again. Once both backups are taken, it removes `nortfox-first-backups-pending`. The service is healthy only when `nortfox-first-start-done` is there, `nortfox-first-backups-pending` is not, and PostgreSQL answers over TCP. Only then does the migrate step run. `nortfox-first-start-done` is part of the data, so a full backup holds it and a restore brings it back. No backup holds `nortfox-first-backups-pending`.

Once the migrate step has finished, the server starts. It checks the install secret (The install secret, below), then answers, and is healthy once it answers `/v1/health`. Then Caddy starts and gets its certificate. `docker compose up --detach` returns once Caddy has started. `docker compose ps --all` shows the migrate step as exited with code 0, the server as healthy, and Caddy as running. Then make the first identity (The first identity, below).

If the first start fails, `docker compose logs postgres` says why. A wrong off-site repository is the most likely cause. Docker then starts PostgreSQL again, and the image skips its setup, because the data folder is no longer empty. But `nortfox-first-start-done` is missing, so the service never becomes healthy, the migrate step never runs, and `docker compose up` waits and then stops with an error. A first start that stops during its first full backups, for example when the host loses power or Docker kills the container, does not finish either: `nortfox-first-backups-pending` is still there, and the service never becomes healthy. Fix the cause, then remove the half-made data and start again:

```sh
docker compose down --volumes
docker compose up --detach
```

Do this only after a failed first start. `--volumes` removes the data and the local repository. It does not touch the off-site repository. So look in the log for the line `20-stanza: made the stanza nortfox in both repositories.`:

- If the log holds it, the failed start left its stanza in the off-site repository too, and the next first start would stop with pgBackRest's error `[028]`, because its new cluster does not match that stanza. Then, after `down --volumes` and before `up --detach`, empty the off-site repository's path, `NORTFOX_REPO2_PATH`: the folder, or that prefix in the bucket. It holds only the archive of the half-made cluster.
- If the log does not hold it, the failed start made no stanza there. Leave the off-site repository as it is.

Never empty a path that holds another install's backups.

## The server's settings

The compose file gives the server these settings: the database's as `nortfox_app`, the install secret from `secrets/install-key`, `NORTFOX_PUBLIC_ORIGIN`, the mail settings, BankID's settings, the test-install mark and the addresses of your privacy notice and your terms from `deploy/.env`, and `NORTFOX_TRUST_PROXY` 1, since Caddy stands in front of it. Whoever runs the server image another way, or `pnpm --filter @nortfox/server dev`, gives it the settings below. The server does not start without each of them, and says which one is missing or wrong.

| Setting | What it holds |
| --- | --- |
| `NORTFOX_DATABASE_URL` | The database's address as `nortfox_app`, with no password, such as `postgres://nortfox_app@postgres:5432/nortfox`. |
| `NORTFOX_DATABASE_PASSWORD_FILE` | The file that holds `nortfox_app`'s password, such as `secrets/app-password`. |
| `NORTFOX_PUBLIC_ORIGIN` | The origin people open NortFox at, such as `https://nortfox.example`, with no path. It is the one browser origin that `/v1` and `/mcp` allow, and the issuer of the MCP clients' login ([docs/api.md](../docs/api.md)). NortFox's cookies are `Secure`, which a browser keeps only over https, so the origin is https, or http on `localhost`, `127.0.0.1` or `[::1]` while you develop. |
| `NORTFOX_SECRET_KEY_FILE` | The file of the install secret (below). |
| `NORTFOX_OLD_SECRET_KEY_FILES` | After a change of install secret, the files of the old keys, with a comma between two, such as `/run/secrets/old-install-key-1` (Changing the install secret, below). Unset, there is none. |
| `NORTFOX_TRUST_PROXY` | `1` when a proxy that adds `X-Forwarded-For`, such as Caddy, stands in front of the server, and `0` or unset when none does. With `1`, the server reads each request's address from the proxy's hop of that header, the last one, for the limit of each address and for a sign-in's entries ([docs/api.md](../docs/api.md)). Set it only when every request comes through the proxy: a client that reaches the server itself could write the header as it likes. Any other value stops the server at start. |
| `NORTFOX_BANKID_ENVIRONMENT` | `test` or `production`: the BankID environment that the install's BankID certificate belongs to (BankID, below). Set it with the two files below, or leave all three unset: the install then has no BankID, each BankID operation answers 422 `bankid-not-configured` ([docs/api.md](../docs/api.md)), and the other sign-ins work. `test` works only with `NORTFOX_TEST_INSTALL` 1. |
| `NORTFOX_BANKID_CERTIFICATE_FILE` | The install's BankID certificate with its key: the PKCS#12 file (`.p12` or `.pfx`) that BankID Keygen exports, such as `/run/secrets/bankid-certificate`. |
| `NORTFOX_BANKID_PASSPHRASE_FILE` | The file that holds the certificate's passphrase on its one line, such as `/run/secrets/bankid-passphrase`. |
| `NORTFOX_TEST_INSTALL` | `1` on a test install, which holds no real person's data, and `0` or unset on any other. Only a test install may use BankID's test environment. Any other value stops the server at start. |
| `NORTFOX_OIDC_PROVIDERS_FILE` | The file of the install's OIDC providers (The OIDC providers, below). Unset, the install has none. |
| `NORTFOX_BRAND_LOGOS_DIR` | The folder of the install's brand logo files (Brand logos, below). Unset, the install has none. A path that is no folder, or a file that the server cannot read or that fails the check, stops the server at start. |
| `NORTFOX_PRIVACY_NOTICE_URL` | The address of your privacy notice (The privacy notice and the terms, below), such as `https://example.org/privacy`. It is whole: `https://`, a host, and at most 2000 characters in all, with no space, control character, invisible character, backslash, user name or password in it, and no colon after the host without a port. So an address that starts with `https://https://` is refused. Unset or empty, no link to a notice shows. Any other value stops the server at start, with a message that does not repeat it. |
| `NORTFOX_TERMS_URL` | The address of your terms, such as `https://example.org/terms`, of the same form. Unset or empty, no link to terms shows. |
| `PORT` | The port the server listens on. By default 4100. |

The server connects to the database at start, for the key check below. `NORTFOX_OLD_SECRET_KEY_FILES`, `NORTFOX_TRUST_PROXY`, `NORTFOX_TEST_INSTALL`, `NORTFOX_OIDC_PROVIDERS_FILE`, `NORTFOX_BRAND_LOGOS_DIR`, `NORTFOX_PRIVACY_NOTICE_URL`, `NORTFOX_TERMS_URL` and `PORT` may be left out, each alone, and so may the mail settings and BankID's three settings (below), each as a group. `NORTFOX_BANKID_PROVIDER` is gone: any value stops the server at start, with a message that names BankID's settings.

### The install secret

The install secret protects what the database keeps but must never hold in clear: it seals each person's TOTP secret and a BankID or OIDC sign-in's secrets, and keys the HMAC of each request's fingerprint, of an identifier's count of failed attempts, and of the codes a person types: a recovery code and the code of a new e-mail address. Its file has two lines: the key id, a whole number from 1 to 255, and the secret, at least 32 random bytes in hexadecimal. Make it once, before the server's first start:

```sh
{ echo 1; openssl rand -hex 32; } > secrets/install-key
chmod 0644 secrets/install-key
```

**The key check.** The first start stores, in `access.install_keys`, a fixed text sealed under the key, with its key id. Each later start opens it with its own key, and refuses to start when it cannot: "The install secret does not open the check value that this install stored for key id 1." A start with another key id and no old key file refuses too: "The install secret has key id 2, and no key is given for key id 1, whose check value this install stored." So a key that was made again by mistake, with the same key id or another, stops the server before it writes anything that the old key cannot read. Start the server with the first key again.

**Changing the install secret.** Change it when you fear that someone has seen it. Make a new key with a new key id, such as 2, and keep the old file as an old key file:

```sh
cp secrets/install-key secrets/old-install-key-1
{ echo 2; openssl rand -hex 32; } > secrets/install-key
chmod 0644 secrets/old-install-key-1 secrets/install-key
```

The old key file must be readable inside the server's container, as the other secret files are, so give it mode 0644 too: `cp` gives a new file the mode that your umask allows, and the server stops at start on a file it cannot read.

Give the server the old key file in `deploy/compose.override.yaml`, and set `NORTFOX_OLD_SECRET_KEY_FILES` there:

```yaml
services:
  server:
    environment:
      NORTFOX_OLD_SECRET_KEY_FILES: /run/secrets/old-install-key-1
    secrets:
      - app-password
      - install-key
      - old-install-key-1

secrets:
  old-install-key-1:
    file: ./secrets/old-install-key-1
```

Then start the stack again. The start checks that each old key opens its own check value, and only then stores the new key's: a wrong old key file stops it, and it stores nothing ("The old key file of key id 1 does not open the check value that this install stored for key id 1."). A start needs a key for every key id whose check value is stored and not retired, as the install secret or as an old key file. From then on the server seals every new secret, and takes every new code's HMAC, under the new key, and opens what an old key sealed with that key's file. Run only one server: one that still runs with the old key as its install secret seals under the old key.

Then run the rekey command. It lists and moves every person's sealed secrets, which only the owner role, `nortfox_owner`, may do, so it runs as the owner, with the migrate step's settings and password. Run it in a container of its own of the migrate step, here in `deploy/`, and give that container the install secret and each old key file for this run alone:

```sh
docker compose run --rm --no-deps \
  --volume "$PWD/secrets/install-key:/run/secrets/install-key:ro" \
  --volume "$PWD/secrets/old-install-key-1:/run/secrets/old-install-key-1:ro" \
  --env NORTFOX_SECRET_KEY_FILE=/run/secrets/install-key \
  --env NORTFOX_OLD_SECRET_KEY_FILES=/run/secrets/old-install-key-1 \
  migrate node apps/server/dist/rekey-main.js
```

Give one `--volume` for each old key file, and name each in `NORTFOX_OLD_SECRET_KEY_FILES`, as for the server. `--rm` removes the container when the command ends, so the migrate step holds the keys only during the run, and the server never gets the owner's password. Connected as any other role, the command stops before it reads or writes anything: "The rekey command runs as nortfox_owner, the role that the migrate step connects as, not as nortfox_app. Give it the migrate step's NORTFOX_DATABASE_URL and NORTFOX_DATABASE_PASSWORD_FILE (deploy/README.md)."

Or, while you develop, `pnpm --filter @nortfox/server rekey`, with the owner's `NORTFOX_DATABASE_URL` and `NORTFOX_DATABASE_PASSWORD_FILE`. It moves every sealed secret to the new key: the TOTP secrets, the BankID orders' QR start secrets, the addresses that the BankID orders for this device started from, and the OIDC requests' code verifiers and sealed authorization request ids. A recovery code and the code of a new e-mail address are kept only as an HMAC, which the command cannot make again without the code, so they keep the old key id, and still work while the old key file is given, until they are used, replaced or have ended. A recovery code of a person who has added a personnummer since can no longer be used, so it needs no key. The command prints, for each old key id, how many rows still need it. Once none does, it retires that key id's check value, and says that a start no longer needs its file, but a restore to an older backup does: "Key id 1: no row needs it any more, so its check value is retired. Take its file out of NORTFOX_OLD_SECRET_KEY_FILES, and keep a copy off the host as long as a backup from before this retirement is kept: a restore to such a backup needs it." Such a restore brings back key id 1's check value, not retired, and the rows sealed under key id 1, so the server refuses to start without that file (below). Run it again later while a key id is still needed; a run changes nothing that it changed before. A retired key id is never the install secret again. The command exits with 1 when a sealed value does not open with the keys given.

After a change, each identifier's count of failed sign-ins starts again, under the identity's own cap of 100 an hour, and each count of failed recovery codes starts again. A retry of a write made before the change, with the same idempotency key, is refused as another request (`idempotency-key-reused`).

**Keep a copy of the file off the host**, apart from the database and its backups, for example in a password manager: a backup of the database holds the sealed TOTP secrets, and the key must not be beside them. So never put it in a pgBackRest repository, the off-site one, repo2, included, nor in their bucket or their folder. Without the key, the sealed secrets cannot be opened, the server refuses to start on a restored database, and every person needs a new TOTP device. A restore brings the check value back with the data, so the restored install needs the same key, and the old key files of every key id whose check value was not retired yet at the time it restores to. Keep each old key file as long as a backup needs it.

### The first identity

An empty install has no identity, so nobody can sign in. The setup command makes the link that makes the first one. In the stack, run it in the server's container, which has the server's settings:

```sh
docker compose exec server node apps/server/dist/setup-main.js
```

Elsewhere, run it with the server's database settings and `NORTFOX_PUBLIC_ORIGIN`, from the server image or, while you develop, from the repository:

```sh
node apps/server/dist/setup-main.js
pnpm --filter @nortfox/server setup-link
```

It prints a link to the install's own origin, such as `https://nortfox.example/v1/setup/nfu_...`. The link works once, for 28 days, and a newer link stops the older one. On an install that has an identity, the command makes no link and says so: every other person is invited. There is one exception, below: a first answer that was lost. Keep the link to yourself, as you would a password: whoever uses it first becomes the install's first person. The database keeps only its hash.

Send the link a `POST` with a JSON body that holds the person's `firstName`, `lastName`, `email` and `password`, of 12 to 1024 characters. The answer holds the person's TOTP secret as an `otpauth` URI: add it to an authenticator app. The answer sets no session. Then sign in with the e-mail address, the password and the app's code ([docs/api.md](../docs/api.md), Signing in).

**When the first answer was lost.** The answer is the only copy of the TOTP secret. When it is lost before the secret is in an authenticator app, for example because the connection dropped, the first identity cannot pass the TOTP step, and the link works no more. Run the setup command again. While the install's only identity is the one the setup link made, and nobody has signed in with it, the command makes a new link and says that using it replaces that identity. Use the new link as the first, with the same e-mail address or another, and a password. The old identity is deleted, with its password and its TOTP secret, and the new answer holds a new secret. Keep that answer until the secret is in the app. You can do this as often as you need. Once someone has signed in with the identity, which confirms its secret, the command makes no new link, and a link made before refuses.

The server keeps each used setup link, so it can tell the identity a setup link made from every other. Before migration 0008 the purge deleted a used link at its end, 28 days after the command made it. An install set up before 0008 keeps its used link when it still has it, and then the way out works for it too. Without that link, the command makes no new link.

The server purges the login rows that have passed every 10 minutes ([db/README.md](../db/README.md)).

### The chart templates

NortFox comes with no chart of accounts, and [reference-data/bas-chart.md](../reference-data/bas-chart.md) says why. An install loads one from a file, as a chart template, and a new fiscal year gets its accounts from a template. The command takes the BAS chart as its publisher's spreadsheet (`.xlsx`), or a file in NortFox's own template format. [reference-data/README.md](../reference-data/README.md#the-command-that-loads-a-template) says how it reads each, and what every argument is.

**First, look.** Only the owner role, `nortfox_owner`, may write a template. So the command runs in a container of its own of the migrate step, with that step's settings and password. Keep the file outside this repository, here as `chart.xlsx` in your home folder, with mode 0644 so that the container can read it. Give it to the container for this run alone:

```sh
docker compose run --rm --no-deps \
  --volume "$HOME/chart.xlsx:/run/chart:ro" \
  migrate node apps/server/dist/load-account-chart-main.js /run/chart \
  --name "BAS 2026" \
  --version-label "<the version, as the file prints it>" \
  --publisher "<who publishes the chart>" \
  --source-address "<where you fetched the file>" \
  --fetched-on 2026-01-02 \
  --terms "<the terms that you may use it under>" \
  --numbering bas
```

It stores nothing. It prints what the template would be: where it comes from, how many accounts it has, and the number of every row that it changed or left out. It prints no account's name, so look the rows up in the file. When it says that rows above the first account group hold accounts, look at the group's row there: a number written wrong, such as `1O` for `10`, leaves out the accounts under it. When the number looks right, type it again: it may hold a character that does not show. The command reads what each cell holds, and not the number format that the cell is shown with. So hold the count of accounts marked as not for K2 against the `#` that you see in the file.

**When the file gives one number two names,** the command stops and names both rows. Look at both, and at the numbers around them. What the row that you do not choose says of that number is left out, and a stored template never gets it later. Another account in the same row is loaded as usual. So when both are accounts, and you can tell which number one of them should have, correct it in a copy of the file (below). Otherwise give the row that counts, such as `--use-row 1930=12`. When the command says that the names look the same, type the name anew in both rows of a copy.

**When the publisher states no terms,** say so in `--terms`, and where you looked: `--terms "The publisher's page states no terms for the file."` The argument may not be left out or be empty. Do not give the terms of another of the publisher's files, since the text stays with the chart for good. The BAS chart's page states no terms for its free spreadsheet, and the terms that it has are for another file ([reference-data/bas-chart.md](../reference-data/bas-chart.md)).

**Which accounts start active.** The publisher's spreadsheet does not say it, so every account starts active. To start only some of them active, write their numbers in a file, one on each line, and give it to the container with a second `--volume`, such as `--volume "$HOME/active.txt:/run/active:ro"`, and `--active-numbers /run/active`. The rest of the accounts then start inactive.

**When the file has to be changed,** such as to show a hidden column or to correct a number or a name, make the change in a copy. Keep the publisher's own file, and a note of what you changed. The template keeps the SHA-256 of the file that it is loaded from, which is then the copy's, so it is not the one of the file at `--source-address`. Nothing in the template says why.

**Then, store.** Run the same command again with `--store` at its end. It stores the template whole, or not at all, and says "The template is stored." A stored template can never be changed or removed, since a company's year may name it, so read the first run's lines with care. A wrong template stays unused, and the right one gets another name. So does a new version of the chart.

A second run with the same name and the same result changes nothing, and says that the template is loaded already. Any other result is refused, with what differs. When the connection broke while the command stored, run it again: it says that the template is loaded already, or stores it.

A file in the template format says itself where it comes from, so it goes with no argument but `--store` and `--active-numbers`:

```sh
docker compose run --rm --no-deps \
  --volume "$HOME/chart.json:/run/chart:ro" \
  migrate node apps/server/dist/load-account-chart-main.js /run/chart
```

The command exits with 1 when it refuses or fails, and with 0 otherwise. "The chart's file cannot be read (EISDIR)." means that the file was not where `--volume` says: Docker then makes an empty folder of that name on the host. Remove the folder, and give the right path. Connected as any other role, the command stops before it reads or writes a template. While you develop, `pnpm --filter @nortfox/server load-account-chart` runs it with the same arguments, and with the owner's `NORTFOX_DATABASE_URL` and `NORTFOX_DATABASE_PASSWORD_FILE`. It starts in `apps/server`, so give it the file's whole path.

### The mail

The server sends the invitations, the codes of a new personal e-mail address and the password reset links by mail, through the install's SMTP server. Set `NORTFOX_SMTP_URL` and `NORTFOX_MAIL_FROM` together, with a user name in the URL and `NORTFOX_SMTP_PASSWORD_FILE` when the mail server asks for a sign-in, or set none of them. A user name goes with a password's file, and a password's file with a user name. Any other mix stops the server at start, and it says which setting is wrong:

| Setting | What it holds |
| --- | --- |
| `NORTFOX_SMTP_URL` | The mail server, as `smtp://host:port`, or `smtps://host:port` for TLS from the start, with the user name before the host when the server asks for a sign-in, such as `smtp://nortfox@mail.example:587`. Port 587 is the default of `smtp` and 465 of `smtps`. It holds no password, a path or a query, or the server does not start. |
| `NORTFOX_SMTP_PASSWORD_FILE` | The file that holds the user's password, on one line, such as `secrets/smtp-password`. It is set when the URL names a user, and only then. With a password, `smtp` needs STARTTLS, so the password never goes over a connection in clear. |
| `NORTFOX_MAIL_FROM` | The sender of every mail, as `nortfox@mail.example` or as `NortFox <nortfox@mail.example>`: one mailbox, whose address the API would take, with a name on one line. Put a name with a comma, a colon or a semicolon in double quotes, as `"NortFox, Testbolaget AB" <nortfox@mail.example>`. A value that a mail program reads as two addresses, as a group, or with a quote that is not closed, stops the server at start. |

With none of them set, the install has no mail: `inviteUser`, `resendInvitation` and `disconnectUserIdentity` then refuse with 422 `mail-not-configured`, and change nothing ([docs/api.md](../docs/api.md), The invitations), and so do `updateMe` and `useRecoveryCode` with a new personal e-mail address. `requestPasswordReset` answers as always, makes no link, and the server logs that no mail went out. The server sends a mail inside the request, but a password reset link, and the invitation of `resendInvitation` and `disconnectUserIdentity`, after the answer, and waits at most 10 seconds to connect and for the mail server's greeting, and 30 seconds for each answer. A mail inside the request that the mail server refuses makes the request fail, and it changes nothing. A mail after the answer that the mail server refuses is logged, without the address: a reset link's token went nowhere, and the link ends unused; a resent or a disconnect's invitation stays, its link reaches no one, and an administrator sends a new one. A mail after the answer goes beside the server's other work after answers, so a slow mail server holds none of it back. No reset link goes to an address whose local part is outside ASCII; the server logs it, without the address. A mail's link starts with `NORTFOX_PUBLIC_ORIGIN`: the invitation's page, `/invitations/<token>`, and the page that sets a new password, `/password-reset/<token>`, which the web app serves. Keep the password's file as you keep the other secrets.

In the stack, set `NORTFOX_SMTP_URL` and `NORTFOX_MAIL_FROM` in `deploy/.env`. The password's file must be inside the server's container: put it in `secrets/smtp-password`, give it to the server in `deploy/compose.override.yaml`, and set `NORTFOX_SMTP_PASSWORD_FILE=/run/secrets/smtp-password` in `deploy/.env`:

```yaml
services:
  server:
    secrets:
      - app-password
      - install-key
      - smtp-password

secrets:
  smtp-password:
    file: ./secrets/smtp-password
```

### The privacy notice and the terms

NortFox has no privacy notice and no terms of its own: you write both, and publish each on a page of yours. NortFox holds only their addresses, and shows each as a link that opens in a new tab.

**The duty is the controller's.** Whoever decides why and how personal data is handled, the controller, must tell people how their data is handled (GDPR art. 13 and 14). For the NortFox IDs of an install that is normally whoever runs it: you.

| | Your privacy notice | Your terms |
| --- | --- | --- |
| Hantera NortFox ID, the profile page | Under Data och integritet | Under Avtal och villkor |
| The invitation's mail, also when it is sent again | Its last lines | No |
| The invitation page | Its last line | No |
| The login page | Its last line | No |
| The pages of a password reset, of the recovery code and of an AI client's consent, and the other mails | No | No |

Nobody accepts either of them in NortFox, and NortFox keeps no record of who has opened one.

1. Set `NORTFOX_PRIVACY_NOTICE_URL`, `NORTFOX_TERMS_URL` or both in `deploy/.env`. Put an address that holds a dollar sign in single quotes, such as `NORTFOX_PRIVACY_NOTICE_URL='https://example.org/about?$page=privacy'`. Without them, Compose takes `$page` for a variable that is not set and leaves it out, and the link leads somewhere else.
2. Run `docker compose up --detach` in `deploy/`. It makes the server's container again, with the new values. `docker compose restart` keeps the old ones.
3. Open both links under Hantera NortFox ID. The server never opens an address, so it does not know whether your page is there.

- **Set the notice before you invite anyone.** The invitation's mail is the first message that a person gets, and it holds the address that is set when it goes out. A mail that has been sent does not change. So when the notice moves, let the old address lead to the new one.
- **With no notice set, NortFox shows nothing about it.** See to it then that the people you invite are informed in another way.
- **An address on the install itself**, such as `https://nortfox.example/privacy`, shows NortFox and not your text, unless Caddy serves files of your own there. Put the pages on another site, such as your company's own.

### The OIDC providers

A person may sign in with an account of an OIDC provider that they linked to their NortFox ID first, with their password ([docs/api.md](../docs/api.md), OIDC). Generic OIDC is NortFox's own. `NORTFOX_OIDC_PROVIDERS_FILE` names a JSON file that lists the install's providers. Only the providers in it are set up, so the sign-in page offers only those. Without the file the install has none, and looks like the established system. Each entry is one of these:

| Entry | Fields |
| --- | --- |
| Google | `{"id": "google", "clientId": "...", "clientSecretFile": "..."}` |
| Microsoft | `{"id": "microsoft", "clientId": "...", "clientSecretFile": "...", "tenants": ["<tenant id>", ...]}`: the tenants, each a uuid, whose accounts may sign in, at least one. |
| Apple | `{"id": "apple", "clientId": "<Services ID>", "keyFile": "...", "keyId": "...", "teamId": "..."}`: the `.p8` file of the key that Apple gives, an EC key on P-256 in PEM, with its key id and the team id, ten capital letters and digits each. |
| Another provider | `{"id": "...", "name": "...", "issuer": "https://...", "clientId": "...", "clientSecretFile": "..."}`: its own id, lower-case letters and digits in words joined by hyphens, at most 64 characters; the name the sign-in page shows, 1 to 100 characters; and its issuer, over https, with no query and no fragment. |

`google`, `microsoft` and `apple` are presets: NortFox knows their names and issuers, so an entry of one takes no `name` and no `issuer`. Microsoft's is its multi-tenant endpoint `common`, and NortFox takes only an account of a tenant on the list. A secret file holds the client secret on its one line. Apple takes no fixed secret: the server signs one with the key, which lives one day, and keeps it only in memory. An id comes once in the file. A wrong entry stops the server at start, and the message names the entry and the field, never a secret.

Register NortFox as a client at each provider, with the scopes `openid`, `email` and, at Microsoft and another provider, `profile`, and these redirect URIs, each under `NORTFOX_PUBLIC_ORIGIN`: `/v1/auth/oidc/<id>/callback` for a sign-in, and `/me/oidc/<id>/callback` for a link, or for Apple `/v1/me/oidc/apple/callback`, since Apple answers by form POST. At another provider, register the client's authentication at the token endpoint as `client_secret_basic`, the default of a client that names none: the server sends the secret that way, or in the form (`client_secret_post`) only when the provider's discovery document lists that method and not `client_secret_basic`. Google and Microsoft take the secret in the form, as the server sends it to them. The server reaches each provider over https from its own container: its discovery document, its token endpoint and, at a link whose ID token holds no e-mail address or username, its UserInfo endpoint, for the link's label. In the stack, put the providers file and the secret and key files in `secrets/`, give them to the server in `deploy/compose.override.yaml`, and set `NORTFOX_OIDC_PROVIDERS_FILE` there:

```yaml
services:
  server:
    environment:
      NORTFOX_OIDC_PROVIDERS_FILE: /run/secrets/oidc-providers
    secrets:
      - app-password
      - install-key
      - oidc-providers
      - google-client-secret

secrets:
  oidc-providers:
    file: ./secrets/oidc-providers.json
  google-client-secret:
    file: ./secrets/google-client-secret
```

with `"clientSecretFile": "/run/secrets/google-client-secret"` in the file's Google entry. Keep these files as you keep the other secrets.

### BankID

A person signs in with BankID, and verifies a change of login data with it, through BankID's relying party API ([docs/api.md](../docs/api.md), BankID). NortFox speaks to BankID itself, over mutual TLS, with the install's own certificate. It trusts only BankID's root of the environment that `NORTFOX_BANKID_ENVIRONMENT` names, never the system's store, and no setting changes BankID's address or its root. Without BankID's settings the install has no BankID: the login page shows no BankID button, and each BankID operation answers 422 `bankid-not-configured`.

**On another device or on the same one.** On a computer, `Logga in med BankID` shows a QR code, which the person scans with the BankID app on another device. On a phone or a tablet it opens the BankID app there. A link in the view switches between the two. When the person is done, the app opens the install's own address again, under `NORTFOX_PUBLIC_ORIGIN`, in the same tab or in a new one.

**The agreement and the certificate.** Each install needs its own BankID agreement, with a bank or a reseller that sells BankID to relying parties. NortFox is tied to none of them. With the agreement you make the install's relying party certificate with BankID Keygen, BankID's own tool, and export it as a PKCS#12 file (`.p12` or `.pfx`) with its key and a passphrase. The name that the BankID app shows, the install's display name, is set when the certificate is ordered.

**Production for real people.** An install with real people uses `production`. BankID's test environment issues a test BankID for any personnummer, so the server starts with `test` only on an install marked as a test install, `NORTFOX_TEST_INSTALL=1`. A test install holds no real person's data: only made-up people, such as the personnummer of `scripts/fixtures/test-values.txt`. The test environment takes BankID's public test certificate, from BankID's Test information page (developers.bankid.com), with its published passphrase.

**In the stack.** Set the three settings and, on a test install, the mark in `deploy/.env`. The certificate and its passphrase's file must be inside the server's container: put the certificate in `secrets/bankid-certificate.p12` and the passphrase on its one line in `secrets/bankid-passphrase`, each with mode 0644, as the other secrets (The secrets, above). Give them to the server in `deploy/compose.override.yaml`:

```yaml
services:
  server:
    secrets:
      - app-password
      - install-key
      - bankid-certificate
      - bankid-passphrase

secrets:
  bankid-certificate:
    file: ./secrets/bankid-certificate.p12
  bankid-passphrase:
    file: ./secrets/bankid-passphrase
```

and in `deploy/.env`:

```sh
NORTFOX_BANKID_ENVIRONMENT=production
NORTFOX_BANKID_CERTIFICATE_FILE=/run/secrets/bankid-certificate
NORTFOX_BANKID_PASSPHRASE_FILE=/run/secrets/bankid-passphrase
```

Keep the certificate and its passphrase as you keep the other secrets, and off every backup that is not as safe. The server reads both once, at start, and keeps the passphrase only in the TLS context.

**The start-up refusals.** The server does not start, and its message names the setting, and a file's path, never the passphrase or what a file holds, when: `NORTFOX_BANKID_PROVIDER` is set; `NORTFOX_TEST_INSTALL` is other than `1`, `0` or unset; one or two of BankID's three settings are set without the rest; `NORTFOX_BANKID_ENVIRONMENT` is neither `test` nor `production`; it is `test` on an install not marked as a test install; the passphrase's file cannot be read, is empty or holds more than one line; or the certificate's file cannot be read, is not PKCS#12, does not open with the passphrase, holds no key, or holds no certificate. An expired certificate does not stop the start, so the password sign-ins go on; each BankID call then fails, with a report.

**A certificate of old algorithms.** Node's OpenSSL 3 does not open a PKCS#12 of the legacy algorithms (RC2 and 3DES), which older tools wrote, and the server says so at start. Export it again with modern ones, AES-256 and SHA-256, on a machine you trust, with OpenSSL 3: it asks for the old passphrase and a new one, and the key goes only through the pipe, never to a file in clear:

```sh
openssl pkcs12 -legacy -in old-certificate.p12 -nodes | openssl pkcs12 -export -out bankid-certificate.p12
```

**Replace the certificate before it ends.** A BankID certificate lasts a limited time. Within the 30 days before its end, the server logs a warning at start and once a day: "The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ends on <date>. Replace it before then (deploy/README.md)." After its end, it logs at start and once a day: "The BankID certificate in NORTFOX_BANKID_CERTIFICATE_FILE ended on <date>. Every BankID call fails until it is replaced." Make a new certificate with BankID Keygen in time, put it and its passphrase in place of the old files, and restart the server.

**When the key leaks.** Tell your bank or reseller at once, and have the certificate revoked. Make a new one with BankID Keygen, put it in place, and restart the server. Judge the leak as a personal data breach under GDPR art. 33: whoever holds the key could start orders in the install's name.

**The device's address.** For an order on the same device, BankID tells the address it saw on the device, and the server compares it with the address the order started from, when that start address is public and of the same family, IPv4 whole and IPv6 by its first 64 bits. A private start address, or one of the other family, is not compared: the order's nonce and the browser decide alone. Each such skip is reported without an address, as "A BankID order for this device skipped its device address check: private." or "...: family.". So phones on IPv6, and an install that sees private addresses, still finish. Behind Caddy the server sees each person's own address (Caddy, below). Behind a proxy other than Caddy that does not pass the person's address, the server sees the proxy's private address, and every such order skips the check.

**The logo.** BankID lets only parties with a BankID agreement show its logo. Add `bankid.svg` to the install's logo folder under BankID's brand rules, or leave it out for NortFox's own button with `Logga in med BankID` (Brand logos, below).

**A hand test with a test BankID.** No automated test reaches a person's phone, so test BankID by hand on a test install, with BankID's test environment and a personnummer of `scripts/fixtures/test-values.txt`. The owner runs it in follow-up #156, when BankID matters:

1. Set the BankID app to test, as BankID's Test information page says, and issue a test BankID for the personnummer on BankID's test portal.
2. On a computer, sign in with `Logga in med BankID` and the QR code. At the first login, give the password once.
3. On an iPhone and on an Android phone, sign in with BankID on the same device, each in the default browser and in another one. Note whether the app opens at the press or only by `Starta BankID-appen`, and whether it returns to the same tab.
4. Once slice 2f's part 7 is in: change the name with `Verifiera med BankID`.
5. Start an order, and cancel it once in the BankID app.

## The browsers

The web app supports Chrome and Edge 111 and later, Safari 16.4 and later, and Firefox 128 and later. It is the list that Tailwind 4, which draws the app's styles, states, so the styles and the code have the same floor. The build writes the app for these browsers, and a guard keeps its code to the built-ins of JavaScript and the URL API that each of them has, and refuses a regular expression's v flag. The guard does not check the DOM's late APIs, such as `showPopover`, or other late parts of a regular expression. In an older browser the app may not load. Firefox before 133 cannot send a call on after its page has gone, so there a choice in Utseende may be lost when the person closes the tab right after it. Tell the people who use your install.

## Caddy

Caddy serves one site, the host name in `NORTFOX_SITE_ADDRESS`, over HTTPS (`caddy/Caddyfile`). It passes exactly these paths to the server, on its port 4100 in the stack, as the request names them: in these letters, with any query, and with no dot segment (`.` or `..`, also escaped as `%2e`):

| Paths | What the server serves there |
| --- | --- |
| `/v1`, `/v1/*` | The API, with the OAuth endpoints of the MCP login under `/v1/oauth` ([docs/api.md](../docs/api.md)). |
| `/mcp` | MCP. |
| `/openapi.json` | The API's description. |
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/*` | The metadata of `/mcp` as a protected resource (RFC 9728), where an MCP client's discovery starts ([decision 8](../docs/decisions/0008-authentication.md)). |
| `/.well-known/oauth-authorization-server`, `/.well-known/oauth-authorization-server/*` | The metadata of the install's authorization server (RFC 8414). |
| `/.well-known/openid-configuration` | The same metadata, for the clients that ask there first. |
| `/3`, `/3/*` | The compatible API: the established API's paths over the same operations ([docs/api.md](../docs/api.md#the-compatible-api)). It answers each path there itself, in any letter case: one that it does not know gets its own routing error, never the page. |
| `/oauth-v1/auth` | The authorization step of the compatible API's login, where a program sends a person's browser ([docs/api.md](../docs/api.md#the-compatible-api)). |
| `/oauth-v1/token` | The token step of that login, where a program trades its code, and later each refresh token, for its tokens. |
| `/oauth-v1/revoke` | Where a program gives a refresh token back. |

Every other path gets the web app's files, and a path outside `/assets/` and `/brand-logos/` that is no file gets its page, `index.html`, as a single-page app is served: `/MCP`, `/V1/health`, `//v1/health`, `/v1%2fhealth`, `/v1/../mcp`, `/3x`, `/3/../v1/health` and `/OAUTH-V1/auth` too. So a client that asks for one of the server's paths never gets the page in its place, and no other path reaches the server. Caddy matches the request's URI as it passes it on, with an expression, since its path matcher ignores letter case and cleans the path before it compares, while the server gets the path as it came.

The web app's files are in Caddy's image, which `caddy/Dockerfile` builds: a Node stage builds the web app, with each font's licence beside it under `licenses/fonts/`, and writes a br, a zstd and a gzip copy of each text file, at the highest levels. Caddy serves those copies to a browser that takes them, and compresses nothing itself: no CPU per request, and never the server's answers, which hold secrets and echo input. A hashed file under `/assets/` that exists is cached for a year, as immutable. One that does not exist gets 404 with `Cache-Control: no-cache`, never the page, so a tab left open over an upgrade reloads once. Every other file, the page among them, is `no-cache`, so an upgrade shows at once. `docker compose up --build` builds the image again after an upgrade.

Every answer over HTTPS carries these headers: the server's, the page's, and an error that Caddy writes itself, such as a 502 while the server restarts or a 405 for a method that a page does not take. Under `/brand-logos/`, the logo path's own CSP takes the place of the one below ([Brand logos](#brand-logos)). Caddy sets them before it hands a request on. The server sets none of them:

| Header | Value | Why |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=31536000` | A browser uses HTTPS alone for the host for a year. |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` | The page loads scripts, styles, fonts and images, and connects, only to its own origin: no request to another site, no inline script or style, no plugin, no base address, and forms only to its origin. No site may show a page in a frame, so the consent page of the MCP login cannot be framed (RFC 9700, 4.16). |
| `X-Frame-Options` | `DENY` | The same, for browsers that do not read the policy. |
| `Referrer-Policy` | `no-referrer` | No link sends a `Referer`, which would take a token in a path, such as a setup link, an invitation or an authorization request, to another site. One link of the page has its own rule: the one that opens the BankID app on a phone or a tablet sends BankID the install's origin alone, and no path. |
| `X-Content-Type-Options` | `nosniff` | A browser takes each answer as the type it names. |

The HTTP port, `NORTFOX_HTTP_PORT`, answers only with Caddy's own redirect to HTTPS, 308, which carries none of them: `Strict-Transport-Security` must never go over plain HTTP (RFC 6797, 7.2), and a redirect has no page to frame or sniff. The browser gets them with the HTTPS answer it goes to.

Caddy writes `X-Forwarded-For` itself, with the address of the client it serves, so a client cannot choose the address that the server reads for its limits and its entries. Its log, JSON on the container's output, replaces every NortFox token in a request's URI with `REDACTED`, an access token of the compatible API, a JWT, among them, and the value of every `code` and every `state` parameter too: a setup link, an invitation and an authorization request travel in a path, an OIDC provider brings the browser back with its authorization code in the query, a program or an MCP client sends the browser to log in with its own `state` in the query, and Caddy logs the URI of a request that it cannot pass to the server. It keeps no address of the client either: it drops the connection's address, the client's and any `X-Forwarded-For` that the client or a proxy before Caddy sent. A client's address is personal data, which NortFox keeps only in a sign-in's entries. It redacts the `Cookie` and `Authorization` headers by itself, and the log drops the headers `Access-Token` and `Client-Secret`: a program written for the established system's older login may still send its token and its secret there, and NortFox reads neither. It serves HTTP/1.1 and HTTP/2 over TCP: the compose file publishes no UDP port for HTTP/3. It never touches a trust store of the host. `scripts/guards/deploy.ts` pins the global options, the site, the server's paths, the five headers, the web app's handles and the logo path, and Caddy's image.

### Brand logos

The login page shows a Google, Microsoft, Apple or BankID button under its brand's rules, with the brand's logo. NortFox ships no brand's logo: each brand decides who may show it. So you add the logo files that each brand lets you use, if you want them, in one folder, with these names, each optional: `bankid.svg`, `google.svg`, `microsoft.svg` and `apple.svg`. You accept each brand's terms yourself. A brand whose file is missing gets NortFox's own button with the brand's title, such as `Logga in med Google`. The buttons show only for the providers that the install has (The OIDC providers), and BankID only with a BankID provider.

| File | Where the brand offers it | What the button wants |
| --- | --- | --- |
| `google.svg` | Google's sign-in branding guidelines and their downloads | The standard full-colour G alone. Google's files hold it only inside whole buttons, so cut it out, which Google allows, unchanged. |
| `microsoft.svg` | Microsoft's branding guidelines for Sign in with Microsoft | The symbol of four squares, unaltered: a file of 21 by 21, whose four squares are 19 px across together. Microsoft gives it for use in your app. |
| `apple.svg` | Apple Design Resources, for Sign in with Apple | The logo artwork for custom buttons, black and uncropped. Apple licenses it only to members of its developer program. |
| `bankid.svg` | BankID's brand pages | The original blue logo with its clear zone. BankID lets only parties with a BankID agreement show it. |

Give the folder to the server and to Caddy in `deploy/compose.override.yaml`. The server checks each file at its start, and does not start at a file that fails: an SVG document of at most 64 KB, in UTF-8, whose XML declaration, if it has one, names no other encoding (a browser that gets the file without Caddy's UTF-8 charset decodes it with the one it names), with no control character that XML does not allow, no script, no event attribute, no DOCTYPE or entity, and no reference outside the file. It holds only the elements of a still picture: SVG's shapes, text, gradients, patterns, masks, filters and a `<style>`, and `div` and `span` in a `foreignObject`. So no animation, which can write an address into an attribute, and no link, image, frame or refresh. It also refuses a backslash, a character reference outside a `data-*` attribute, a prefixed element name, in any alphabet, a comment or a CDATA section that does not end, and a comment, a CDATA section or an element inside a `<style>` element, since a reader decodes those into the rest. The server runs as another user than you, so the files and the folder must be readable by any user: give each file mode 0644 and the folder mode 0755. A file that the server cannot read stops its start too:

```sh
chmod 0755 brand-logos
chmod 0644 brand-logos/*.svg
```

`getLoginMethods` gives the brands whose file passed. Caddy serves the four names under `/brand-logos/`, `no-cache`, with UTF-8 as their charset, which wins over the encoding that a file's XML declaration names, with a CSP of their own that loads nothing and runs nothing. A missing file and any other path get a plain 404, with no SVG type:

```yaml
services:
  server:
    environment:
      NORTFOX_BRAND_LOGOS_DIR: /run/brand-logos
    volumes:
      - ./brand-logos:/run/brand-logos:ro
  caddy:
    volumes:
      - ./brand-logos:/srv/brand-logos:ro
```

The server reads the folder only at its start, and Caddy serves the files as they are on disk. So change the folder only while the stack is stopped, and start it again after.

The stack's network has IPv6 as well as IPv4 (`networks` in `compose.yaml`), so Docker hands a client that comes over IPv6 to Caddy with its own address. On a network of IPv4 alone, Docker's userland proxy carries such a client, and Caddy sees the network's gateway in its place: every IPv6 client would share one limit, and each of their sign-ins would record the gateway's address. Docker gives the network a subnet of its own, so the host needs Docker 27 or later, with `ip6tables` on, which is its default. The guard pins it.

## The backup settings

| Setting | Value | Where | What it does |
| --- | --- | --- | --- |
| `wal_level` | `replica` | `compose.yaml` | The WAL holds what a restore needs. |
| `archive_mode` | `on` | `compose.yaml` | PostgreSQL archives every finished WAL segment. |
| `archive_command` | `pgbackrest --stanza=nortfox archive-push %p` | `compose.yaml` | pgBackRest pushes each segment to both repositories. A segment counts as archived only when both have it. |
| `archive_timeout` | `60` (seconds) | `compose.yaml` | PostgreSQL archives the WAL in whole segments. So it closes the current segment after at most 60 seconds of writes, and the archive stays about a minute behind the last commit. |
| `repo1-path` | `/var/lib/pgbackrest` | `postgres/pgbackrest.conf` | The local repository, on the volume `backups`, on the same host as the data. |
| `repo2-type`, `repo2-path` | `NORTFOX_REPO2_TYPE`, `NORTFOX_REPO2_PATH` | `.env` | The off-site repository. The compose file requires both. |
| the other `repo2-` options | yours | `secrets/repo2.conf` | How pgBackRest reaches the off-site repository. |
| `repo1-retention-full`, `repo2-retention-full` | `9999999` | `postgres/pgbackrest.conf` | Each repository keeps every full backup, with the WAL it needs. Removing an old backup is your step, never pgBackRest's. |
| `pg1-path` | `/var/lib/postgresql/18/docker` | `postgres/pgbackrest.conf` | The data folder of the PostgreSQL 18 image, on the volume `data`. |

`scripts/guards/deploy.ts` pins these settings in the files, and `pnpm backup:test` checks them on a running stack.

### The log settings

| Setting | Value | Where | What it does |
| --- | --- | --- | --- |
| `log_error_verbosity` | `terse` | `compose.yaml` | PostgreSQL's log of a failed statement holds no `DETAIL`, `HINT`, `QUERY` or `CONTEXT`. A `DETAIL` can hold the failing row, or the key that was taken, such as a personnummer. |
| `log_parameter_max_length_on_error` | `0` | `compose.yaml` | The log of a failed statement holds none of its parameters, which can hold a secret of the request. |

The server's own log holds the same and no more: an error's class, its code, the constraint, schema, table and column it names, its message and its stack, with every token, personnummer and e-mail address taken out ([docs/api.md](../docs/api.md)). The guard and the restore test check these two settings as they check the backup settings.

### Where räkenskapsinformation may be kept

Bokföringslagen (1999:1078) 7 kap. 2 §, 3 a § and 4 § say where räkenskapsinformation may be kept:

- In Sweden.
- Electronic räkenskapsinformation also in another EU country, or in a country with equal rules on mutual assistance, when the company reports the place, and every change of it, to Skatteverket, or to Finansinspektionen if Finansinspektionen supervises the company; gives Skatteverket or Tullverket, when either asks, immediate electronic access to the information; and can print it in Sweden at once.
- Anywhere else, only with Skatteverket's permission, or Finansinspektionen's for a company that Finansinspektionen supervises.

This section states the law, and nothing more. It does not settle how the law applies to a backup copy, or where a company keeps its repositories.

## Take a backup

The WAL archive is of use only together with a full backup to replay it onto. The first start takes the first full backup to each repository (Start, above). Take later full backups on a schedule of your own, for example with cron on the host: a restore replays the WAL from the newest full backup before its target, so a newer backup makes a restore shorter. NortFox does not schedule backups yet.

```sh
docker compose exec --user postgres postgres pgbackrest --stanza=nortfox --repo=1 --type=full backup
docker compose exec --user postgres postgres pgbackrest --stanza=nortfox --repo=2 --type=full backup
docker compose exec --user postgres postgres pgbackrest --stanza=nortfox info
```

`info` shows `status: ok`, each backup with the repository that holds it, and the oldest and the newest archived WAL segment.

## Restore to a point in time

A restore to an earlier point is for disaster recovery only. A mistake is fixed in the books, as [decision 2](../docs/decisions/0002-ledger-law-in-postgresql.md) allows, never with a restore.

A restore by hand, as below, records no void range. So after it, a voucher series can give out a number again that it gave out after the restore point. The restore tool of plan step 4b finds the highest number given out and records the skipped numbers as a void range ([decision 7](../docs/decisions/0007-self-hosting-and-backups.md)).

Stop PostgreSQL, restore, and start it again. The time is the moment to restore to, with its time zone. `--repo=1` restores from the local repository, `--repo=2` from the off-site one.

```sh
docker compose stop postgres
docker compose run --rm --no-deps --user postgres --entrypoint pgbackrest postgres \
  --stanza=nortfox --repo=1 --delta --type=time "--target=2026-11-02 10:15:00+01" --target-action=promote restore
docker compose start postgres
```

PostgreSQL replays the archived WAL up to that moment, then opens the database for writes. `docker compose logs postgres` shows where the replay stopped.

## The restore test

```sh
pnpm backup:test
```

It runs `backup-test/pitr.sh`. The test builds and starts PostgreSQL and the migrate step of this compose file, never the server or Caddy, under a project of its own, `nortfox-backup-test`, or the name in `NORTFOX_BACKUP_PROJECT`, such as `nortfox_probe_<something>` to run it beside another stack, with made-up secrets and a second local volume in place of the off-site repository. The name must be a compose project name, lower-case letters, digits, `-` and `_`, starting with a letter or a digit, or the test stops before it starts anything. Give a run beside another stack a name that no other stack uses: the test takes down the project's containers and volumes. It first checks that a first start that does not finish never becomes healthy: one whose off-site repository cannot be written, one whose off-site folder is no mount, and one killed during its first full backups. Then it checks the archive settings, the log settings, the migrate step, that each of `ledger`, `audit`, `meta` and `access` holds tables, the owner of each of those schemas and of every table, index and sequence in them, that our roles, a reader among them, connect to the database `nortfox` only, that none of them can make a large object, write a message in the WAL, read `pg_locks` or run the three functions that show which backend waits for which in any database, that the first start took a full backup to each repository, and both repositories on the running stack. As the owner, it writes a made-up check value of the install secret in `access.install_keys` before the full backups. Then it writes, notes the time, and writes again, each time a company with its owner, and restores to that time from `repo1` and again from `repo2`, each from its own repository alone. Each restore must give the first write, with its owner, and not the second, and the check value byte for byte. The stack publishes no port. The test removes its containers and volumes when it ends. It needs bash and Docker. CI runs it in the job `backup`.

## The compose test

```sh
pnpm compose:test
```

It runs `compose-test/run.sh`. The test builds and starts this whole compose file under a project of its own, `nortfox_probe_<random>`, or the name in `NORTFOX_COMPOSE_PROJECT`, with made-up secrets, a second local volume in place of the off-site repository, the site address `localhost`, and two free ports of the machine for Caddy's HTTPS and HTTP. The name must be a compose project name, as for the restore test. It also gives Caddy a logo folder with a made-up logo, as an install's `compose.override.yaml` gives its own, and runs a mail sink, Mailpit, pinned by its digest, beside the stack. The server sends its mail there (`NORTFOX_SMTP_URL` is `smtp://mailpit:1025`), and the sink's web API answers on `127.0.0.1` alone, at a third free port, so the browser suite reads the links of the mails. An install runs no mail sink. The compose test adds it in a file of its own, and `scripts/guards/deploy.ts` lets that file add nothing more, with the sink's image and its one port. The same guard lets the install's compose file run `postgres`, `migrate`, `server` and `caddy` alone, and take in no other compose file, neither by `include` nor by a service's `extends`, so an extra service fails there even when it only builds an image and publishes no port. It reads the file line by line, so it also refuses a second YAML document, a line whose key is in quotes, a value that goes on over the next line and every other form that it cannot read. `scripts/guards/deploy.test.ts` checks that the repository holds no override file, which Compose would read by itself in every install. It looks for the four names in any letter case, since Windows and macOS find a file by its name so. The test sets both addresses of The privacy notice and the terms to a made-up site, `https://operator.example`, and the browser suite answers for that site itself, so no request leaves the machine. The install's compose file pulls no image at all, which `scripts/guards/images.test.ts` checks. It checks that the migrate step finished, that the server is healthy and publishes no port, that the command that loads a chart template stores the made-up chart of `reference-data/` only with `--store`, and changes nothing the next time, and that the setup command in the stack prints a link to the install's origin.

Then `compose-test/compatible-login.ts` runs against Caddy, trusting Caddy's own root certificate, for the paths alone. `/3/companyinformation` with no token gets the server's 403 with 2000311 as JSON, never the web app's page, and with a made-up bearer token the server's 401. `/3/CompanyInformation` reaches the server, which answers 2000764. `/oauth-v1/auth` with no client id gets the server's 400 with its fixed text. `/3x`, `/3/../v1/health`, `/OAUTH-V1/auth`, `/OAUTH-V1/token`, `/oauth-v1/Revoke` and `/oauth-v1x` get the page. Each of the server's answers carries `Cache-Control: no-store`, and every answer the five headers.

Next `compose-test/mcp-login.ts` runs against Caddy in the same way:

- Each of the OAuth discovery paths answers the server's JSON, with the install's origin as its issuer or resource, never the web app's page. So do `/v1`, `/openapi.json` and `/mcp`, and every other path answers the page, the server's paths in other letters and with escaped parts too. Every answer carries the five headers, Caddy's own 405 too.
- A person completes the setup link, logs in with the password and a TOTP code, and makes a company.
- The MCP SDK's client finds the login from `/mcp`, registers itself, and sends the person's browser to the authorization endpoint with PKCE. The script plays the browser: it approves the request for the company and hands the code to the client. The client's tool call `getCompany` gives the company, and its access token gets 401 on `/v1`.
- With a made-up `X-Forwarded-For` on each request, the server's limit still counts the client's own address.

Right after, a client at another address, inside Caddy's container, still gets the 20 requests of its own address: the server reads each client's address from the hop that Caddy adds, with `NORTFOX_TRUST_PROXY` 1. A path with a dot segment, sent as it is, gets the page. Caddy's HTTP port answers a redirect to the same path over HTTPS, 308, without `Strict-Transport-Security`. The server must refuse to start with another, made-up install key, for the key check. While the server is stopped, Caddy's 502 must carry the five headers, and Caddy's log of requests with made-up tokens, a program's access token among them, a provider's code and a program's `state` in their URIs, with a token in `Authorization`, a made-up token and secret in `Access-Token` and `Client-Secret`, and a made-up `X-Forwarded-For`, must hold none of them and no address of the client. The server then starts again with its own key. Next, `compose-test/web.ts` checks the web app's files through Caddy: the CSP, a hashed file's caching and its br copy, 404 with `no-cache` and no page for a missing hashed file, `no-cache` on the page, the page at the token pages' paths and at the link page's, 404 with no page for a missing logo and the made-up logo with the logo path's own CSP, and a POST form to an OIDC sign-in's callback and one to Apple's link callback, as Apple sends them, which get the server's 303, to the GET callback and to the link page, not Caddy's 405 or the page. After that, `compose-test/compatible-login.ts` runs again, for a whole login of a program written for the established system: the person that `mcp-login.ts` made signs in and registers the program as a client, the program sends the browser to the authorization step, and the person approves it. The code gives the program its tokens, whose access token names the company's number and reads the company and the person on `/3`. A refresh gives new ones, a wrong secret is refused with no challenge, and after the revoke the refresh token is refused. Then the person activates the client's service account in the company, whose tokens read the account on `/3` as its user, and the program gets one more token with its own credentials and the company's number, and no refresh token with it. The number of no company gets the fixed 403. The script checks the status, the content type, the body and the headers of each answer of the login's endpoints. Then the browser suite, `apps/web/e2e`, runs with Playwright against the same stack. Its setup signs in the person that `mcp-login.ts` made, makes thirteen more companies, and invites a member and an auditor, who accept their invitations from the links in the mail sink, a speaker, a member of two companies, whose language one spec changes, and a stylist, whose appearance the specs of the theme switcher change. The specs check a sign-in with the password and a TOTP code through the login page, a logout after which the old cookie gets 401, axe on the login page, every request only to the install's origin, the company picker: its search, Senaste, a refused choice, leaving a company and an auditor's sign-in, and the frame: a switch of company with no page load, which keeps the route and leaves nothing of the old company in the page, its storage, IndexedDB or the Cache API, a switch and a logout in one tab, which reach a second tab, a sign-in, a choice and a logout from the user menu after which nothing of the company stays, Språk, which holds in a second company and after a new sign-in, no sideways scroll at 360 px, of the page or of a part of it that scrolls on its own, and the sheet under 768 px, the skip link and one focus ring in its full colour on every control that Tab reaches, the switcher's keys, the offline bar, a page whose file comes only once the browser is online again and a 500 of one call, the blank page before the first script, in the browser's own light or dark, and axe on the picker and the frame in light and in dark mode, as on the login page. In the side panel Utseende and on the page Mitt utseende, a change of the look and of Talformat applies with no page load and is back after a new sign-in, Återställ brings the default look back, each font and each style loads from the install, amounts have the form of the browser's language until the person picks one, a copied amount is its digits in both flavours of the clipboard, and axe finds nothing in light or in dark mode. They check the pages that the server's links open too. On the consent page, an MCP client's login goes through the page: a sign-in on the page, after a wrong password, which Kontoaktivitet names as the client's, a click at once after the page shows, while the spec holds the page's clock still, which approves nothing, the company chosen and approved, and the one request to another origin, the client's loopback redirect, which the spec answers itself; a sign-in on the login page in another tab names the web app and leaves the request working. On the invitation page, people of the spec's own, whose links come from the mail sink, make a new NortFox ID, with its secret's QR code, and join a second company with "Koppla ihop med befintligt NortFox ID". A reset link from the mail sink sets a new password that then signs in, and the reset request, the reset page and the recovery screen give their one text to an address, a token and a code that do not work. Each of these pages carries the CSP and makes every request to the install's origin, but for the consent page's one way back to the client. None keeps its token, its password, its recovery code or the TOTP secret in its storage or history state, and none has an IndexedDB database or a cache of the Cache API. Axe finds no violation on any of them in light and in dark mode. The test also checks that the stack's network has IPv6. The test removes its containers, volumes and built images when it ends. It needs bash, Docker, Node, the workspace installed, and Playwright's Chromium (`pnpm exec playwright install --only-shell chromium`). CI runs it in the job `compose`.

## Moving a pin

**Caddy** is pinned by its digest in the last stage of `caddy/Dockerfile`, with its exact version in the tag. `scripts/guards/images.ts` fails without the digest, and `scripts/guards/deploy.ts` without an exact version. To move it, read the release notes, take the new digest of `caddy:<version>-alpine`, and run `pnpm compose:test`.

**Node** in `server/Dockerfile` is pinned by its digest, with its exact version in the tag. `caddy/Dockerfile` builds the web app in a first stage on the same image. `scripts/guards/deploy.ts` fails when the engines range in `package.json` does not allow that version, when the server's two stages use two images, or when Caddy's first stage uses another. So move Node in both files together, and run `pnpm compose:test`.

**pgBackRest** comes from the PostgreSQL apt source at the version in `postgres/Dockerfile`. That source keeps a few versions, so an old pin can disappear from it, and the build then fails. To move the pin, list the versions:

```sh
docker run --rm postgres:18-bookworm@sha256:<the digest in postgres/Dockerfile> \
  bash -c 'apt-get update -qq && apt-cache madison pgbackrest'
```

Read the release notes of the new version, set it in `postgres/Dockerfile`, and run `pnpm backup:test`.

**PostgreSQL** is pinned by its digest in three places: `postgres/Dockerfile`, `test-database/compose.yaml` and the `build` job in `.github/workflows/ci.yml`. `scripts/guards/images.ts` fails when they differ. A new major version also changes `pg1-path` and the data folder.

**Mailpit**, the compose test's mail sink, is pinned by its digest, with its exact version in the tag, in two places: `compose-test/compose.yaml` and `MAIL_SINK_IMAGE` in `scripts/guards/deploy.ts`. `scripts/guards/deploy.ts` fails when they differ, and `scripts/guards/images.ts` without the digest. To move it, read the release notes, take the new digest of `axllent/mailpit:<version>`, set it in both files, and run `pnpm compose:test`.

**pnpm** in `server/Dockerfile` and in `caddy/Dockerfile` is the version that `package.json` names. `scripts/guards/deploy.ts` fails when either differs. So move it in the three files together.
