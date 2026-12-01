# ==========================================
# BASE STAGE - Common dependencies and setup
# ==========================================
FROM node:26.14.0-alpine3.24@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS base

RUN apk add --no-cache --upgrade 'ca-certificates>=20261020-r0'
RUN ! grep -q MIICTjCCAdOgAwIBAgIKPPYHqWhwDtqLhDAKBggqhkjOPQQDAzBrMQswCQYDVQQG /etc/ssl/certs/ca-certificates.crt

# Set working directory and environment variables
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

# ==========================================
# BUILD STAGE - Compile and prepare the app
# ==========================================
FROM base AS build

ARG VERSION=dev

# Set environment variables
ENV VERSION=${VERSION}

# Install dependencies first (better layer caching). Node 26 ships no
# corepack, so install the pnpm that package.json's packageManager pins; it
# stays in this stage only.
COPY --link package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager.split("+")[0]')" --no-audit --no-fund && \
    pnpm install --frozen-lockfile --prod=false --ignore-scripts

# Copy application code
COPY --link . .

# Build application and clean up. The Sentry auth token (for source map upload)
# arrives as a BuildKit secret, so it never lands in image layers, history or
# provenance.
RUN --mount=type=secret,id=sentry_auth_token,env=SENTRY_AUTH_TOKEN \
    pnpm build && \
    pnpm prune --prod --ignore-scripts && \
    touch .env

# ==========================================
# PRODUCTION STAGE - Final lightweight image
# ==========================================
FROM base

# Accept VERSION as build argument and set as environment variable
ARG VERSION=dev
ENV VERSION=${VERSION}

# Use non-root user for better security
RUN addgroup -g 1001 datum && \
    adduser -u 1001 -G datum -D -H datum && \
    chown datum:datum /app

# Copy only necessary files from build stage
COPY --from=build --chown=datum:datum /app/build /app/build
COPY --from=build --chown=datum:datum /app/public /app/public
COPY --from=build --chown=datum:datum /app/package.json /app/package.json
COPY --from=build --chown=datum:datum /app/node_modules /app/node_modules
COPY --from=build --chown=datum:datum /app/.env /app/.env
COPY --from=build --chown=datum:datum /app/observability /app/observability

# Expose port
EXPOSE ${PORT}

USER datum

# Start the application
CMD ["node", "--env-file-if-exists=.env", "./observability/start.js"]
