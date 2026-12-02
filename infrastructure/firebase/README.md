# SELVANTA Frontend Hosting & SSR Deployment Architecture

> **Note:** No real Firebase projects or Cloud Run services are provisioned automatically. Copy `.firebaserc.example` to `.firebaserc` (gitignored) with real project/site IDs only when deployment is approved.

## 1. Architecture Decisions (Why Each App Uses Its Target)

| Application           | Framework             | Runtime / Hosting                                                                         | Reason                                                                                                                                                                                                                                                      |
| :-------------------- | :-------------------- | :---------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`apps/merchant`**   | Vite + React SPA      | **Firebase Hosting (Static)** (`apps/merchant/dist`)                                      | Client-side authenticated dashboard talking directly to `VITE_API_BASE_URL` with Firebase ID tokens; SPA `** -> /index.html` rewrite.                                                                                                                       |
| **`apps/admin`**      | Vite + React SPA      | **Firebase Hosting (Static)** (`apps/admin/dist`)                                         | Client-side verified Super-Admin console talking directly to `VITE_API_BASE_URL`; SPA `** -> /index.html` rewrite.                                                                                                                                          |
| **`apps/marketing`**  | Next.js 15 App Router | **Cloud Run SSR** (`apps/marketing/Dockerfile`) fronted by Firebase Hosting `run` rewrite | Uses `export const dynamic = "force-dynamic"` to fetch live INR plans from PostgreSQL via API AND serves dynamic Route Handler `/api/marketing/[...path]` for self-serve subscription checkout/verify. Static export (`output: "export"`) would break both. |
| **`apps/storefront`** | Next.js 15 App Router | **Cloud Run SSR** (`apps/storefront/Dockerfile`) behind Global Cloud Load Balancer        | Multi-tenant hostname resolution (`*.selvanta.in` + verified custom domains), per-tenant SSR catalog/SEO metadata, and same-origin `/api/storefront/[...path]` host-forwarding proxy.                                                                       |
| **`services/api`**    | Express + Prisma      | **Cloud Run** (`services/api/Dockerfile`)                                                 | Stateful PostgreSQL/Cloud SQL, Razorpay webhooks, private GCS media, Redis rate limiting, and authenticated internal scheduler jobs.                                                                                                                        |

## 2. Firebase Multi-Target Setup (Run When Approved)

```bash
cp infrastructure/firebase/.firebaserc.example infrastructure/firebase/.firebaserc
# Edit infrastructure/firebase/.firebaserc with real staging/production project & site IDs

# Build static SPAs with environment-specific VITE_* build variables
pnpm --filter @selvanta/merchant build
pnpm --filter @selvanta/admin build

# Deploy static SPA targets + marketing Cloud Run rewrite (from infrastructure/firebase)
firebase deploy --only hosting:merchant,hosting:admin,hosting:marketing --project staging
```

## 3. Environment Variables for Cloud Run SSR Apps

- **`selvanta-marketing`:** `API_BASE_URL=https://api.<env>.selvanta.in`, `NEXT_PUBLIC_MERCHANT_URL=https://merchant.<env>.selvanta.in`
- **`selvanta-storefront`:** `API_BASE_URL=https://api.<env>.selvanta.in`
