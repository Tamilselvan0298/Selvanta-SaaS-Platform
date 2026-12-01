# SELVANTA — Authentication & Authorization

## Flow

1. User authenticates via **Firebase Authentication** (email/password in Sprint 1).
2. Client sends Firebase ID Token in `Authorization: Bearer <token>` (or secure session cookie if configured).
3. `services/api` verifies the token with **Firebase Admin Auth** (`services/api/src/integrations/firebase/admin.ts`).
4. Backend resolves the corresponding `User` row and `StoreMember` permissions from **PostgreSQL**.
5. Client-supplied roles or store IDs are never trusted as proof of authorization.

## Roles

- `SUPER_ADMIN` — Platform-wide governance (server-verified).
- `OWNER` — Full access to owned store.
- `ADMIN` — Store operations.
- `MANAGER` — Orders, products, and inventory.
- `STAFF` — Assigned permissions only.
- `CUSTOMER` — Storefront shopping and personal account.
