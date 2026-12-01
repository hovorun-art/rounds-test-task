# syntax=docker/dockerfile:1
# Built from the repository root (see compose.yaml). Installs only the server's runtime dependencies
# and runs its TypeScript with tsx; the migrations run before it listens (npm run start).
FROM node:26-alpine
# Security fixes of the base packages that the base image does not have yet.
RUN apk upgrade --no-cache
WORKDIR /repo
COPY package.json package-lock.json .npmrc tsconfig.json ./
COPY tooling ./tooling
COPY packages ./packages
COPY apps/server ./apps/server
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace @competitor-pulse/server --include-workspace-root --no-audit --no-fund \
 && npm run generate --workspace @competitor-pulse/server
WORKDIR /repo/apps/server
ENV NODE_ENV=production TSX_TSCONFIG_PATH=../../tsconfig.json
EXPOSE 3000
CMD ["npm", "run", "start"]
