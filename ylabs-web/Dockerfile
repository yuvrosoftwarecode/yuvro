# syntax=docker/dockerfile:1.7
# Multi-stage build for YLabs React frontend
# BuildKit is required: DOCKER_BUILDKIT=1
# Optimized for faster builds with aggressive caching and minimal production image

# ── base: install dependencies (cached layer) ─────────────────────────────────
FROM node:20-alpine AS base
WORKDIR /app
RUN apk add --no-cache curl
COPY package.json package-lock.json ./
# npm install with cache mount for faster rebuilds
RUN --mount=type=cache,target=/root/.npm \
    npm install

# ── development: Vite dev server with HMR ────────────────────────────────────
FROM base AS development
ARG CACHEBUST=1
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# ── build: compile static bundle ─────────────────────────────────────────────
FROM base AS build
ARG CACHEBUST=1
ARG DEPLOY_ENV=local
ENV DEPLOY_ENV=$DEPLOY_ENV
# Copy source code including .env files (Vite reads them automatically)
COPY . .
# Vite reads from .env.${DEPLOY_ENV}-secrets during build (see vite.config.ts)
RUN NODE_OPTIONS="--max-old-space-size=4096" npx vite build

# ── serve: minimal nginx image with pre-built static files ───────────────────
FROM nginx:alpine AS serve
RUN apk add --no-cache curl
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/nginx.conf
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
