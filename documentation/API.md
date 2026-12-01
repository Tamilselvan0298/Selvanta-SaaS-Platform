# SELVANTA — REST API Contract

- **Base prefix:** `/api/v1`
- **Health endpoint:** `GET /health`
- **Format:** JSON request/response envelopes (`ApiResponse<T>` / `ApiErrorResponse`), except multipart image uploads.
- **Validation:** Every write endpoint validates payloads server-side via Zod (`@selvanta/validation`).

## Planned Route Groups

- `/api/v1/auth/*` — User sync, current profile, permissions (Sprint 1)
- `/api/v1/stores/*` — Store lifecycle, settings, domains, publish (Sprint 1–2)
- `/api/v1/categories/*`, `/api/v1/products/*`, `/api/v1/inventory/*` — Catalog & stock (Sprint 3, 6)
- `/api/v1/public/*` — Hostname-resolved storefront read APIs (Sprint 4)
- `/api/v1/storefront/cart/*`, `/api/v1/storefront/checkout/*` — Cart and checkout (Sprint 5)
- `/api/v1/orders/*`, `/api/v1/customers/*` — Order and customer operations (Sprint 5)
- `/api/v1/payments/*`, `/api/v1/webhooks/*` — Payment initiation, verification, idempotent webhooks (Sprint 6)
- `/api/v1/plans`, `/api/v1/subscriptions/*`, `/api/v1/admin/*` — SaaS billing and super-admin controls (Sprint 7)
