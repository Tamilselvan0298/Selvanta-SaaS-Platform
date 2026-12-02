# SELVANTA — Domains, Custom Merchant Domains, SSL & CORS Architecture

## 1. Domain Topology

| Surface                           | Staging Domain                 | Production Domain                 | Hosting                                                                                       |
| :-------------------------------- | :----------------------------- | :-------------------------------- | :-------------------------------------------------------------------------------------------- |
| Marketing & Self-Serve Onboarding | `staging.selvanta.in`          | `selvanta.in` / `www.selvanta.in` | Firebase Hosting -> Cloud Run SSR (`selvanta-marketing`)                                      |
| Merchant Dashboard                | `merchant.staging.selvanta.in` | `merchant.selvanta.in`            | Firebase Hosting (Static SPA)                                                                 |
| Platform Super-Admin              | `admin.staging.selvanta.in`    | `admin.selvanta.in`               | Firebase Hosting (Static SPA)                                                                 |
| API Backend                       | `api.staging.selvanta.in`      | `api.selvanta.in`                 | Google Cloud Run (`selvanta-api`)                                                             |
| Merchant Subdomains               | `*.staging.selvanta.in`        | `*.selvanta.in`                   | Google Cloud Load Balancer -> Cloud Run SSR (`selvanta-storefront`)                           |
| Merchant Custom Domains           | Verified custom domain         | e.g. `shop.chennaisilks.in`       | Google Cloud Load Balancer (Certificate Manager SSL) -> Cloud Run SSR (`selvanta-storefront`) |

## 2. Same-Origin Proxy & Tenant Isolation

- **Storefront browser requests** call same-origin `/api/storefront/*` (`apps/storefront/src/app/api/storefront/[...path]/route.ts`), which forwards requests server-to-server to `API_BASE_URL/api/v1/storefront/*` with normalized `x-forwarded-host`.
- **Marketing browser requests** call same-origin `/api/marketing/*` (`apps/marketing/src/app/api/marketing/[...path]/route.ts`), proxying to `API_BASE_URL/api/v1/public/*`.
- **Direct browser CORS (`services/api/src/config/cors.ts`):**
  - Strictly allows only explicit origins (`APP_URL`, `MERCHANT_APP_URL`, `ADMIN_APP_URL`, `STOREFRONT_URL`, `CORS_ALLOWED_ORIGINS`) plus `https://<hostname>` matching an **ACTIVE** store with a **verified** `store_domains` row (`is_verified = true`).
  - Arbitrary origins, unverified domains, `http://` custom domains, and suspended stores are rejected.

## 3. Custom Domain DNS & Managed SSL Setup (Production)

For each merchant connecting a custom domain (Growth / Scale plan):

1. **Ownership verification:** Store creates a `store_domains` record with `is_verified = false` and prompts merchant to add a `TXT` verification record (`_selvanta-verify.<domain>`).
2. **DNS routing:** Merchant configures:
   - Subdomain (`shop.brand.in`): `CNAME` -> `storefronts.selvanta.in` (External HTTPS Load Balancer fronting `selvanta-storefront`).
   - Apex domain (`brand.in`): `A` / `AAAA` -> reserved Global Anycast IP of the Cloud Load Balancer.
3. **Managed TLS Certificate:** Provision a Google-managed SSL certificate via **Certificate Manager** (supports thousands of merchant custom domains cleanly, unlike Cloud Run's per-service domain mapping limit).
4. **Activation:** Once DNS & TLS verification succeed, flip `store_domains.is_verified = true` — tenant resolution and HTTPS CORS automatically recognize the verified domain.
