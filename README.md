# SELVANTA — Multi-Tenant E-Commerce SaaS Platform

SELVANTA is a multi-tenant e-commerce SaaS platform engineered for Indian online sellers (Tamil Nadu first, followed by all India), built on a modular `pnpm` + TypeScript monorepo.

## Architecture Overview

| Workspace                | Package                   | Stack                                    | Deployment Target       |
| ------------------------ | ------------------------- | ---------------------------------------- | ----------------------- |
| `apps/marketing`         | `@selvanta/marketing`     | Next.js + Tailwind CSS                   | Firebase Hosting        |
| `apps/storefront`        | `@selvanta/storefront`    | Next.js (SSR, standalone) + Tailwind CSS | Google Cloud Run        |
| `apps/merchant`          | `@selvanta/merchant`      | React + Vite + Tailwind CSS              | Firebase Hosting        |
| `apps/admin`             | `@selvanta/admin`         | React + Vite + Tailwind CSS              | Firebase Hosting        |
| `services/api`           | `@selvanta/api`           | Node.js + Express + Prisma + PostgreSQL  | Google Cloud Run        |
| `packages/shared-types`  | `@selvanta/shared-types`  | TypeScript                               | Shared internal package |
| `packages/validation`    | `@selvanta/validation`    | Zod + TypeScript                         | Shared internal package |
| `packages/api-client`    | `@selvanta/api-client`    | Typed Fetch API client                   | Shared internal package |
| `packages/ui`            | `@selvanta/ui`            | Shared React UI primitives               | Shared internal package |
| `packages/configuration` | `@selvanta/configuration` | Shared constants & ports                 | Shared internal package |

### Core Engineering Rules

- **PostgreSQL + Prisma** is the sole application database. **Firestore is not used.**
- **Firebase Authentication** is used strictly for identity verification; roles and tenant memberships are always verified server-side from PostgreSQL.
- **Paise integer math**: monetary amounts are stored as `BigInt` paise in PostgreSQL and transmitted as base-10 integer strings over JSON APIs.
- **Brand asset preservation**: the official logo reference path is `assets/brand/selvanta-official-reference.webp` and must never be overwritten or modified by tooling.

## Prerequisites

- **Node.js** `>= 20.0.0` (tested on Node `24.x`)
- **pnpm** `10.12.4` (enabled via `corepack prepare pnpm@10.12.4 --activate`)
- **PostgreSQL** `15+` (local instance for Sprint 1+ database migrations)

> **Windows PowerShell note:** If PowerShell execution policies block `.ps1` shims, invoke `corepack.cmd pnpm <args>` or `pnpm.cmd <args>`.

## Getting Started

1. **Install dependencies**

   ```bash
   pnpm install
   ```

2. **Configure local environment templates** (never commit `.env` files)

   - Copy `services/api/.env.example` to `services/api/.env`
   - Copy `apps/marketing/.env.example` to `apps/marketing/.env.local`
   - Copy `apps/storefront/.env.example` to `apps/storefront/.env.local`
   - Copy `apps/merchant/.env.example` to `apps/merchant/.env.local`
   - Copy `apps/admin/.env.example` to `apps/admin/.env.local`

3. **Generate Prisma client & validate schema**

   ```bash
   pnpm db:validate
   pnpm db:generate
   ```

4. **Build and verify all workspaces**

   ```bash
   pnpm build
   pnpm typecheck
   pnpm lint
   pnpm test
   ```

5. **Run applications locally**
   ```bash
   pnpm dev:api         # http://localhost:8080
   pnpm dev:marketing   # http://localhost:3000
   pnpm dev:storefront  # http://localhost:3001
   pnpm dev:merchant    # http://localhost:5173
   pnpm dev:admin       # http://localhost:5174
   ```

## Documentation

Detailed technical documents live in [`documentation/`](./documentation/):

- [PRD.md](./documentation/PRD.md) — Product scope, MVP definition, and success metrics
- [ARCHITECTURE.md](./documentation/ARCHITECTURE.md) — System architecture and workspace boundaries
- [DATABASE.md](./documentation/DATABASE.md) — PostgreSQL + Prisma migration plan and tenant isolation
- [API.md](./documentation/API.md) — `/api/v1` REST API contract overview
- [AUTHENTICATION.md](./documentation/AUTHENTICATION.md) — Firebase Auth + PostgreSQL RBAC flow
- [SECURITY.md](./documentation/SECURITY.md) — Multi-tenant security, secrets, and webhook rules
- [DEPLOYMENT.md](./documentation/DEPLOYMENT.md) — Dev/staging/prod workflow (no production resources provisioned yet)
- [TESTING.md](./documentation/TESTING.md) — Automated verification strategy

## Current Status

Foundation monorepo scaffold complete. Ready for approval before starting **Sprint 1 (Authentication & Multi-Tenant Foundation)**.
