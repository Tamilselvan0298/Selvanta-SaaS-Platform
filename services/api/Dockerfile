# Multi-stage production Dockerfile for SELVANTA API (Google Cloud Run)
# - Production-only dependencies via `pnpm deploy --prod`
# - Non-root runtime user (`node`, UID 1000)
# - Zero TypeScript sources, tests, or dev dependencies in final image

FROM node:22-alpine AS base
RUN apk add --no-cache openssl
RUN corepack enable && corepack prepare pnpm@10.12.4 --activate
WORKDIR /app

FROM base AS builder
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY services/api/package.json ./services/api/package.json
COPY services/api/tsconfig.json ./services/api/tsconfig.json
COPY services/api/prisma ./services/api/prisma
COPY services/api/src ./services/api/src

RUN pnpm install --frozen-lockfile
RUN pnpm --filter "./packages/*" build
RUN pnpm --filter @selvanta/api build
RUN pnpm --filter @selvanta/api --prod deploy --legacy /prod/api
# Ensure generated Prisma runtime client matches the exact deployed schema
RUN cd /prod/api && /app/services/api/node_modules/.bin/prisma generate --schema=./prisma/schema.prisma

FROM node:22-alpine AS runner
RUN apk add --no-cache openssl
ENV NODE_ENV=production
ENV PORT=8080
WORKDIR /app

COPY --from=builder --chown=node:node /prod/api/package.json ./package.json
COPY --from=builder --chown=node:node /prod/api/node_modules ./node_modules
COPY --from=builder --chown=node:node /prod/api/dist ./dist
COPY --from=builder --chown=node:node /prod/api/prisma ./prisma

USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
