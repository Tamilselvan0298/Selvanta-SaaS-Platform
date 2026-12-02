# SELVANTA — Staging Database & Migration Runbook (Cloud SQL PostgreSQL 16)

**Status:** **RUNBOOK ONLY — NO COMMANDS HAVE BEEN EXECUTED AGAINST ANY CLOUD DATABASE.**  
**Target Engine:** PostgreSQL `16` (matches CI `postgres:16-alpine` and local development).  
**Migration Set:** `001` through `014` (`14` strictly additive migrations; immutable).

---

## 1. Security & Connection Requirements

1. **Separated Roles (Zero Superuser in Runtime):**
   - `selvanta_migrator`: Owns schema objects in `selvanta_staging`, runs `prisma migrate deploy` via a dedicated one-off Cloud Run Job (or authenticated Cloud SQL Auth Proxy session). Never used by `selvanta-api` runtime.
   - `selvanta_app`: Runtime role used by Cloud Run `selvanta-api`. Has `USAGE` on `public` and minimal DML (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) with explicit `REVOKE` on `TRUNCATE`, `DDL`, `_prisma_migrations`, `UPDATE`/`DELETE` on `admin_audit_logs`, `payment_reconciliation_evidence_files`, `payment_reconciliation_logs`, and `DELETE` on `orders`, `payments`, `payment_refunds`, `payment_webhooks`, `payment_reconciliation_attestations`, and `outbox_events`.
2. **SSL / TLS Transport Encryption:**
   - **Cloud Run -> Cloud SQL:** Connects over the built-in **Cloud SQL Auth Proxy Unix socket** (`?host=/cloudsql/<STAGING_PROJECT_ID>:asia-south1:<INSTANCE_NAME>`), which automatically wraps traffic in an IAM-authenticated TLS 1.3 encrypted tunnel.
   - **Operator / Direct TCP (if ever used):** Must connect via Cloud SQL Auth Proxy (`127.0.0.1:5432`) or enforce `sslmode=require` with server CA verification. Never open `0.0.0.0/0` public authorized networks.
3. **Cloud Run Connection Pooling:**
   - Prisma reads pool parameters from `DATABASE_URL` query parameters.
   - Staging (`db-f1-micro` / `db-g1-small`, `max_connections` ~25–100):
     `?host=/cloudsql/<PROJECT>:asia-south1:<INSTANCE>&connection_limit=5&pool_timeout=20`
   - Formula: `(Cloud Run max-instances × connection_limit) + 10 reserve < Cloud SQL max_connections`.
4. **Role Timeouts:**
   - `selvanta_migrator`: `lock_timeout = '5s'`, `statement_timeout = '60s'`, `idle_in_transaction_session_timeout = '30s'`.
   - `selvanta_app`: `lock_timeout = '5s'`, `statement_timeout = '15s'`, `idle_in_transaction_session_timeout = '15s'`.
5. **Backup & Recovery:**
   - Enable automated daily backups (`7` retained in staging; `30` + `7` days PITR in production) and take a labeled on-demand backup before every schema migration (full DR runbook in `infrastructure/cloud-sql/BACKUP_AND_DR.md`).

---

## 2. Verified Migration Deployment Order (`001`–`014`)

Prisma executes migrations in exact lexicographical timestamp order:

|  #  | Migration Directory                                      | Key Objects / Guards                                                                                                                    |
| :-: | :------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| 001 | `20261201000001_init_users_stores_members`               | `users`, `stores`, `store_members`                                                                                                      |
| 002 | `20261201000002_add_store_settings`                      | `store_settings`                                                                                                                        |
| 003 | `20261202000003_add_themes_and_domains`                  | `themes`, `store_themes`, `store_domains`                                                                                               |
| 004 | `20261202000004_add_catalog_and_inventory`               | `categories`, `products`, `product_images`, `product_variants`, `inventories`                                                           |
| 005 | `20261202000005_add_customers_carts_orders`              | `customers`, `carts`, `cart_items`, `orders`, `order_items`                                                                             |
| 006 | `20261202000006_add_payments`                            | `payment_accounts`, `payments`, `payment_webhooks`                                                                                      |
| 007 | `20261202000007_add_subscriptions`                       | `plans`, `subscriptions`, `subscription_checkouts`                                                                                      |
| 008 | `20261202000008_add_plan_max_stores`                     | `plans.max_stores`                                                                                                                      |
| 009 | `20261202000009_add_admin_audit_logs`                    | `admin_audit_logs` + immutability trigger                                                                                               |
| 010 | `20261202000010_sprint_8b1_inventory_checkout_integrity` | `inventory_reservations`, `checkout_idempotency_keys`, composite FKs, accounting triggers                                               |
| 011 | `20261202000011_sprint_8b1_reconciliation_enforcement`   | `payment_reconciliation_evidence_files`, `payment_reconciliation_attestations`, `payment_reconciliation_logs`, four-eyes & JSONB CHECKs |
| 012 | `20261202000012_phase1_payment_order_lifecycle`          | `orders.stock_restored_at` immutability trigger, `payment_refunds` + trigger, retryable `payment_webhooks` columns                      |
| 013 | `20261202000013_phase1_critical_fixes`                   | `validate_payment_refund_integrity()` `FOR UPDATE` serialization + `subscription_checkouts` welcome-email tracking                      |
| 014 | `20261202000014_phase2_transactional_outbox`             | `OutboxEventStatus` enum + `outbox_events` table & indexes                                                                              |

---

## 3. Exact Controlled Staging Execution Procedure (Run Only After Approval)

> Start an authenticated local **Cloud SQL Auth Proxy** tunnel (`cloud-sql-proxy <STAGING_PROJECT_ID>:asia-south1:<INSTANCE_NAME> --port 5433`) or execute via an audited Cloud Run Job. Never expose PostgreSQL publicly.

### Step 1 — Verify Database Connectivity & Target Name

```bash
# Connect via Cloud SQL Auth Proxy as admin (`postgres`) and confirm exact database & version
psql "postgresql://postgres@127.0.0.1:5433/selvanta_staging?sslmode=disable" \
  -c "SELECT current_database(), current_user, version();"
```

**Expected output:** `current_database = selvanta_staging`, PostgreSQL `16.x`.

### Step 2 — Create Separated Roles & Baseline Schema Ownership

> **Important:** Use `infrastructure/cloud-sql/roles-and-privileges.sql` as the reference, replacing `selvanta_prod` with `selvanta_staging` and inserting high-entropy Secret Manager passwords (never commit real SQL passwords).

Run Steps 1–5 of `roles-and-privileges.sql` (role creation, role timeouts, `REVOKE CREATE ON SCHEMA public FROM PUBLIC`, `GRANT USAGE, CREATE ON SCHEMA public TO selvanta_migrator`, `GRANT CONNECT ON DATABASE selvanta_staging`, and `ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator`):

```bash
psql "postgresql://postgres@127.0.0.1:5433/selvanta_staging" -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE selvanta_migrator LOGIN PASSWORD '<SECRET_MIGRATOR_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE selvanta_app LOGIN PASSWORD '<SECRET_APP_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

ALTER ROLE selvanta_migrator SET lock_timeout = '5s';
ALTER ROLE selvanta_migrator SET statement_timeout = '60s';
ALTER ROLE selvanta_migrator SET idle_in_transaction_session_timeout = '30s';

ALTER ROLE selvanta_app SET lock_timeout = '5s';
ALTER ROLE selvanta_app SET statement_timeout = '15s';
ALTER ROLE selvanta_app SET idle_in_transaction_session_timeout = '15s';

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO selvanta_migrator;
GRANT USAGE ON SCHEMA public TO selvanta_app;
GRANT CONNECT ON DATABASE selvanta_staging TO selvanta_migrator;
GRANT CONNECT ON DATABASE selvanta_staging TO selvanta_app;

ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO selvanta_app;
ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO selvanta_app;
SQL
```

### Step 3 — Apply Migrations `001`–`014` as `selvanta_migrator`

Before any future re-migration on an existing database, take an on-demand Cloud SQL backup:

```bash
gcloud sql backups create \
  --instance="<STAGING_CLOUDSQL_INSTANCE>" \
  --description="pre-migration-staging-$(date -u +%Y%m%dT%H%M%SZ)"
```

Then deploy migrations strictly as `selvanta_migrator`:

```bash
export DATABASE_URL="postgresql://selvanta_migrator:<URL_ENCODED_MIGRATOR_PASSWORD>@127.0.0.1:5433/selvanta_staging?schema=public"
PGOPTIONS="-c lock_timeout=5000 -c statement_timeout=60000" \
  pnpm --filter @selvanta/api db:migrate:deploy
```

Then apply the explicit least-privilege revokes from Steps 6–7 of `infrastructure/cloud-sql/roles-and-privileges.sql` as `selvanta_migrator`:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM selvanta_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO selvanta_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO selvanta_app;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM selvanta_app;
REVOKE ALL ON TABLE "_prisma_migrations" FROM selvanta_app;
REVOKE UPDATE, DELETE ON TABLE "admin_audit_logs" FROM selvanta_app;
REVOKE UPDATE, DELETE ON TABLE "payment_reconciliation_evidence_files" FROM selvanta_app;
REVOKE UPDATE, DELETE ON TABLE "payment_reconciliation_logs" FROM selvanta_app;
REVOKE DELETE ON TABLE "payment_reconciliation_attestations" FROM selvanta_app;
REVOKE DELETE ON TABLE "payment_refunds" FROM selvanta_app;
REVOKE DELETE ON TABLE "payment_webhooks" FROM selvanta_app;
REVOKE DELETE ON TABLE "orders" FROM selvanta_app;
REVOKE DELETE ON TABLE "payments" FROM selvanta_app;
REVOKE DELETE ON TABLE "outbox_events" FROM selvanta_app;
SQL
```

### Step 4 — Verify Migration History

```bash
pnpm --filter @selvanta/api db:migrate:status
psql "$DATABASE_URL" -c "SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY migration_name;"
```

**Expected output:** `14 migrations found in prisma/migrations — Database schema is up to date!`, all 14 rows with non-null `finished_at` and null `rolled_back_at`.

### Step 5 — Check Schema, Triggers & Seeded Baseline Data

```bash
psql "$DATABASE_URL" -c "SELECT tgname, tgrelid::regclass FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgrelid::regclass::text, tgname;"
psql "$DATABASE_URL" -c "SELECT code, name, monthly_price_paise, max_stores FROM plans ORDER BY sort_order;"
```

Confirm all expected immutability, reservation accounting, refund `FOR UPDATE` integrity, and audit triggers exist, and seed baseline `plans` & `themes` if not yet seeded (`pnpm --filter @selvanta/api exec tsx prisma/seed.ts` — verify seed script idempotency before running).

### Step 6 — Test Least-Privilege Application Connectivity (`selvanta_app`)

```bash
export APP_TEST_URL="postgresql://selvanta_app:<URL_ENCODED_APP_PASSWORD>@127.0.0.1:5433/selvanta_staging?schema=public"

# Must SUCCEED:
psql "$APP_TEST_URL" -c "SELECT current_user, COUNT(*) FROM plans;"

# Must FAIL with permission denied (proving least privilege!):
psql "$APP_TEST_URL" -c "SELECT * FROM _prisma_migrations LIMIT 1;"
psql "$APP_TEST_URL" -c "CREATE TABLE public.should_fail (id int);"
psql "$APP_TEST_URL" -c "TRUNCATE TABLE orders;"
psql "$APP_TEST_URL" -c "DELETE FROM admin_audit_logs;"
```

**Expected output:** `SELECT COUNT(*) FROM plans` succeeds; all 4 privileged/destructive statements fail with `ERROR: permission denied`.
