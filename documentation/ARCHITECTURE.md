# SELVANTA — System Architecture

## Applications & Services

1. **`apps/marketing` (Next.js):** Public marketing site, pricing, and registration entry points. Independently deployed to Firebase Hosting.
2. **`apps/merchant` (React + Vite):** Authenticated merchant portal for managing stores, catalog, inventory, orders, customers, and billing. Deployed to Firebase Hosting.
3. **`apps/admin` (React + Vite):** Restricted super-admin SaaS operations portal. Deployed to Firebase Hosting.
4. **`apps/storefront` (Next.js SSR):** Public customer shopping storefronts deployed to Google Cloud Run (`output: "standalone"`). Resolves tenants by validated hostname.
5. **`services/api` (Node.js + Express + Prisma):** Centralized REST API (`/api/v1`) deployed to Google Cloud Run, backed by PostgreSQL (Cloud SQL) and Firebase Authentication.

## Shared Packages

- `@selvanta/shared-types`: Shared TypeScript domain and API contracts.
- `@selvanta/validation`: Shared Zod schemas for server-side and form validation.
- `@selvanta/api-client`: Typed HTTP client with token injection hooks.
- `@selvanta/ui`: Shared React UI primitives.
- `@selvanta/configuration`: Shared platform constants and defaults.

## Storage & Data Decisions

- **PostgreSQL** via Prisma ORM is the single source of truth for all transactional and tenant data.
- **Firestore is explicitly excluded.**
- **Google Cloud Storage** will store product/store media (provisioned only after approval).
- **Google Cloud Tasks** will handle asynchronous background jobs (provisioned only after approval).
