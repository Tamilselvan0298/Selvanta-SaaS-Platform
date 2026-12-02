# Multi-stage standalone SSR Dockerfile for SELVANTA Multi-Tenant Storefront (Google Cloud Run)
# Serves *.selvanta.in and verified custom merchant domains with same-origin /api/storefront/* proxy.
# Runs as a non-root user (`nextjs`, UID 1001).

FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.12.4 --activate
WORKDIR /app

FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_STANDALONE=true
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/storefront ./apps/storefront

RUN pnpm install --frozen-lockfile
RUN pnpm --filter "./packages/*" build
RUN pnpm --filter @selvanta/storefront build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=8080
WORKDIR /app

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/apps/storefront/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/storefront/.next/static ./apps/storefront/.next/static

USER nextjs
EXPOSE 8080
CMD ["node", "apps/storefront/server.js"]
