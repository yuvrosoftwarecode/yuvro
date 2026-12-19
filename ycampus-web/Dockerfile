# syntax=docker/dockerfile:1.7
# Multi-stage build for YCampus React frontend
# BuildKit is required: DOCKER_BUILDKIT=1

# ── base: install dependencies (cached layer) ─────────────────────────────────
FROM node:20-alpine AS base
WORKDIR /app
RUN apk add --no-cache curl
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm install

# ── development ───────────────────────────────────────────────────────────────
FROM base AS development
ARG CACHEBUST=1
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# ── build ─────────────────────────────────────────────────────────────────────
FROM base AS build
ARG CACHEBUST=1
ARG DEPLOY_ENV=local
ENV DEPLOY_ENV=$DEPLOY_ENV
# Copy source code including .env files (Vite reads them automatically)
COPY . .
# Vite reads from .env.${DEPLOY_ENV}-secrets during build (see vite.config.ts)
RUN npx vite build

# ── serve ─────────────────────────────────────────────────────────────────────
FROM nginx:alpine AS serve
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/nginx.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
