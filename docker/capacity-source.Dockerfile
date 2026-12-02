# syntax=docker/dockerfile:1
# Built from the repository root (see compose.yaml, profile capacity): the fake listing source of
# `npm run capacity:check`, run from its TypeScript with tsx.
FROM node:26-alpine
RUN apk upgrade --no-cache
WORKDIR /repo
COPY package.json package-lock.json .npmrc tsconfig.json ./
COPY tooling ./tooling
COPY packages/kernel ./packages/kernel
COPY tools/capacity ./tools/capacity
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace @competitor-pulse/capacity --include-workspace-root --no-audit --no-fund
WORKDIR /repo/tools/capacity
ENV NODE_ENV=production
EXPOSE 4003
CMD ["npm", "run", "source"]
