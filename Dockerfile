# Node 26 runs the TypeScript sources directly (type stripping): no build
# step, no dist folder.
#
# Node version pinned to the minor: patches of this minor come on their
# own; a minor or major upgrade goes through a PR (Renovate).
ARG NODE_IMAGE=node:26.15.1-slim

# --- Production dependencies, from the lockfile ---
# On the build machine's platform: the dependencies are plain JavaScript
# (no native module), so a multi-platform build does not need to emulate
# npm (QEMU) for arm64.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS deps

WORKDIR /app

# Copy only the npm manifests first to benefit from the Docker cache, and
# install ONLY the production dependencies (no typescript): smaller image,
# smaller attack surface. No dependency needs an install script.
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# --- Final image ---
FROM ${NODE_IMAGE} AS runner

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
COPY --from=deps /app/node_modules ./node_modules

# TypeScript sources, run as is by Node.
COPY src ./src

# Persistence folder (pending Fortigate removals, see
# fortigatePersistence.ts): created and given to the "node" user BEFORE
# the USER node below, otherwise the app could not write to it. Mount it
# as a volume so it survives a container restart.
RUN mkdir -p /app/data && chown node:node /app/data

# Security good practice: do not run as root in the container.
USER node

# Deliberately fixed values (documentation only, EXPOSE publishes nothing
# by itself): the Dockerfile is built BEFORE .env exists for the container
# (loaded at runtime), so ${PORT} would never resolve here. The port
# actually used comes from the PORT variable read by the app (see
# config.ts) and from the `ports:` section of docker-compose.yml.
EXPOSE 3000
EXPOSE 31547

# Liveness check on the healthcheck port, never on the application port
# (a /health route there would answer differently from the uniform 404
# everywhere else). That port is served by the same Express app (see
# index.ts): a 200 proves the app itself answers, not only that a socket
# is open. HEALTHCHECK_PORT missing: same default as config.ts (31547).
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.HEALTHCHECK_PORT || 31547) + '/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "src/index.ts"]
