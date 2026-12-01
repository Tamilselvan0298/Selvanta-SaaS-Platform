# SELVANTA — Security Baseline

## Tenant Isolation

- Every merchant-owned query must include an authenticated, membership-verified `storeId`.
- Public storefront requests resolve `storeId` strictly from the validated `Host` / `X-Forwarded-Host` domain record.
- Cross-store access attempts must return `403 Forbidden` and be covered by automated tests in Sprint 1.

## Secrets & Credentials

- Never commit `.env` files, Firebase service-account keys, or payment gateway secrets.
- Never expose private keys in `apps/*` client bundles (`NEXT_PUBLIC_*` / `VITE_*`).
- Production deployments must use Google Cloud Secret Manager and IAM workload identity.

## Payments & Webhooks

- All Razorpay/Cashfree webhook handlers must verify provider cryptographic signatures and enforce idempotency.
- No paid third-party service or live gateway credentials may be added without explicit approval.
