# SPDX-License-Identifier: AGPL-3.0-only
#
# The Caddy image of an install (plan 2.16, D22): the official Caddy image
# with the web app's build at /srv. A Node stage builds the web app, with
# each font's licence beside it (packages/ui's fontLicences), and writes a
# br, a zstd and a gzip copy of each text file of the build, at the highest
# levels (scripts/web/precompress.ts), which Caddy serves with precompressed
# (deploy/caddy/Caddyfile). The Caddyfile stays a mount of the compose file.
# Build it from the repository root:
#
#   docker build --file deploy/caddy/Dockerfile .
#
# Both base images are pinned by their digests (scripts/guards/images.ts):
# Node as the server's image has it, and Caddy as the compose file had it.
# pnpm is the version that package.json names. The install keeps to
# pnpm-lock.yaml and runs no install script. "@nortfox/web..." selects the
# web app and the workspace packages it is built from; Vite reads them from
# their source, so none of them is built first. scripts/guards/deploy.ts
# checks the stages.

FROM node:24.22.2-bookworm-slim@sha256:c86ecead9e55a5210ac1727de38a4ca840bf03dcaf34dc9749addbf383b1920c AS web
RUN npm install --global --no-fund --no-audit pnpm@12.16.1
WORKDIR /nortfox
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@nortfox/web..." \
  && pnpm --filter @nortfox/web run build \
  && node scripts/web/precompress.ts apps/web/dist

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY --from=web /nortfox/apps/web/dist /srv
