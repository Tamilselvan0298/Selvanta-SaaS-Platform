# Google Cloud SQL (PostgreSQL 16) — Security, Pooling & Safe Migration Guide

> **Note:** No real Cloud SQL instances are provisioned automatically. All commands below are production/staging operator runbooks for when cloud deployment is explicitly approved.

## 1. Separated Database Roles

SELVANTA enforces strict separation between schema migration privileges and runtime API privileges using [roles-and-privileges.sql](./roles-and-privileges.sql):

| Role                | Purpose                                             | Privileges                                                                                                                                                                                                                                                                                                                                                                           | Secret Manager Secret                  |
| :------------------ | :-------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------- |
| `selvanta_migrator` | Runs `prisma migrate deploy` via manual release job | Owns schema tables, DDL, `CREATE` on `public`                                                                                                                                                                                                                                                                                                                                        | `selvanta-<env>-migrator-database-url` |
| `selvanta_app`      | Cloud Run API runtime (`services/api`)              | `USAGE` on `public`, minimal DML only. **No** table ownership, **no** DDL, **no** `TRUNCATE`, **no** `_prisma_migrations` access, **no** `UPDATE`/`DELETE` on `admin_audit_logs`, `payment_reconciliation_evidence_files`, `payment_reconciliation_logs`, and **no** `DELETE` on `orders`, `payments`, `payment_refunds`, `payment_webhooks`, `payment_reconciliation_attestations`. | `selvanta-<env>-database-url`          |

Defense-in-depth: PostgreSQL immutability triggers (`009`, `011`, `012`, `013`) remain active even for privileged sessions, while role-level `REVOKE` prevents the runtime role from executing `TRUNCATE`, `DROP`, `ALTER`, or destructive deletes.

## 2. Cloud SQL Connection Configuration (Cloud Run)

Connect Cloud Run to Cloud SQL over the built-in **Cloud SQL Auth Proxy Unix socket** (private IP + encrypted IAM tunnel, zero public `0.0.0.0/0` IP allowlisting):

```text
DATABASE_URL="postgresql://selvanta_app:<URL_ENCODED_PASSWORD>@localhost/selvanta_prod?host=/cloudsql/<PROJECT_ID>:<REGION>:<INSTANCE_NAME>&connection_limit=10&pool_timeout=20"
```

- Cloud Run service account requires `roles/cloudsql.client`.
- Private IP VPC networking is preferred; disable public IP on the Cloud SQL instance once Private Service Access is configured.

## 3. Connection Pooling & Limits

Calculate PostgreSQL `max_connections` headroom carefully:

```text
Total API connections = (Cloud Run max_instances) × (Prisma connection_limit) + admin/migrator reserve (20)
```

| Environment          | Cloud SQL Tier                                   | PostgreSQL `max_connections` | Cloud Run `max-instances` | Prisma `connection_limit` | Reserve |
| :------------------- | :----------------------------------------------- | :--------------------------: | :-----------------------: | :-----------------------: | :-----: |
| Staging              | `db-f1-micro` / `db-g1-small`                    |             100              |             4             |            `5`            |   20    |
| Production (initial) | `db-custom-2-7680` (2 vCPU, 7.5 GB, HA Regional) |             200              |            10             |           `10`            |   30+   |
| Production (scaled)  | `db-custom-4-15360` + PgBouncer                  |             400+             |            25+            |     `8` via PgBouncer     |   50+   |

Set role-level safety timeouts (included in `roles-and-privileges.sql`):

- Runtime (`selvanta_app`): `lock_timeout = '5s'`, `statement_timeout = '15s'`, `idle_in_transaction_session_timeout = '15s'`.
- Migrator (`selvanta_migrator`): `lock_timeout = '5s'`, `statement_timeout = '60s'`, `idle_in_transaction_session_timeout = '30s'`.

## 4. Safe Production Migration Runbook

**Never run `prisma migrate deploy` automatically inside the API container startup or on Git push.** Execute migrations as a dedicated, audited Cloud Run Job running as `selvanta_migrator`:

1. **Pre-migration on-demand backup:** Take a labeled Cloud SQL backup (see [BACKUP_AND_DR.md](./BACKUP_AND_DR.md)).
2. **Verify target database & pending migrations:**
   ```bash
   # Confirm DATABASE_URL resolves to the exact intended environment database
   pnpm --filter @selvanta/api exec prisma migrate status
   ```
3. **Inspect SQL & lock risk:** Verify new migrations are strictly additive, use `lock_timeout = '5s'`, and avoid full-table rewrites or `ACCESS EXCLUSIVE` locks held across long operations (use `CREATE INDEX CONCURRENTLY` where needed for large existing tables).
4. **Apply migrations via dedicated job:**
   ```bash
   PGOPTIONS="-c lock_timeout=5000 -c statement_timeout=60000" \
     pnpm --filter @selvanta/api db:migrate:deploy
   ```
5. **Re-apply least-privilege revokes if new immutable tables were introduced:** Run the targeted `REVOKE`/`GRANT` statements from `roles-and-privileges.sql` as `selvanta_migrator`.
6. **Verify post-migration health:** Check `prisma migrate status`, `/ready`, and smoke-test reads/writes before shifting Cloud Run traffic to the new revision.
7. **Failure recovery:** If a migration fails mid-apply due to `lock_timeout`, retry during low traffic after inspecting `pg_stat_activity`. If a migration leaves an unrecoverable state, halt the release and execute the Cloud SQL restore procedure in [BACKUP_AND_DR.md](./BACKUP_AND_DR.md) — **never** run `prisma migrate reset` or `DROP SCHEMA`.
