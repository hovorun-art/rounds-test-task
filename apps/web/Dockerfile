# syntax=docker/dockerfile:1
# Built from the repository root (see compose.yaml). nginx serves the built page and proxies /api to the server.
FROM node:26-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json .npmrc tsconfig.json ./
COPY tooling ./tooling
COPY packages ./packages
COPY apps/web ./apps/web
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace @competitor-pulse/web --include-workspace-root --no-audit --no-fund \
 && npm run build --workspace @competitor-pulse/web

FROM nginx:alpine
RUN apk upgrade --no-cache
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
