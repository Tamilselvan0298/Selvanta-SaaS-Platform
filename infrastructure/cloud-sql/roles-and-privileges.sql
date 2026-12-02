-- ============================================================================
-- SELVANTA Cloud SQL PostgreSQL — Least-Privilege Role Separation Template
--
-- DO NOT EXECUTE AGAINST LOCAL DEV/TEST AUTOMATICALLY.
-- Run as Cloud SQL postgres admin during initial staging/production bootstrap
-- after replacing passwords with Secret Manager-generated high-entropy values.
-- ============================================================================

-- 1. Create separated roles (no superuser, no createdb, no createrole)
CREATE ROLE selvanta_migrator LOGIN PASSWORD 'REPLACE_WITH_SECRET_MANAGER_MIGRATOR_PASSWORD'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

CREATE ROLE selvanta_app LOGIN PASSWORD 'REPLACE_WITH_SECRET_MANAGER_APP_PASSWORD'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

-- 2. Safety timeouts per role
--    Migrator: short lock_timeout so migrations fail fast rather than queuing prod traffic.
ALTER ROLE selvanta_migrator SET lock_timeout = '5s';
ALTER ROLE selvanta_migrator SET statement_timeout = '60s';
ALTER ROLE selvanta_migrator SET idle_in_transaction_session_timeout = '30s';

--    Runtime API: bounded statement & idle-in-transaction timeouts prevent runaway locks.
ALTER ROLE selvanta_app SET lock_timeout = '5s';
ALTER ROLE selvanta_app SET statement_timeout = '15s';
ALTER ROLE selvanta_app SET idle_in_transaction_session_timeout = '15s';

-- 3. Lock down public schema creation (prevent arbitrary DDL by PUBLIC or runtime role)
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO selvanta_migrator;
GRANT USAGE ON SCHEMA public TO selvanta_app;

-- 4. Grant selvanta_migrator ownership of database & schema objects for Prisma migrations
--    Run inside target database (e.g., selvanta_staging or selvanta_prod):
GRANT CONNECT ON DATABASE selvanta_prod TO selvanta_migrator;
GRANT CONNECT ON DATABASE selvanta_prod TO selvanta_app;

-- 5. Default privileges for future tables/sequences created by selvanta_migrator:
--    Runtime app receives ONLY SELECT, INSERT, UPDATE, DELETE (NEVER TRUNCATE, TRIGGER, REFERENCES, DDL).
ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO selvanta_app;

ALTER DEFAULT PRIVILEGES FOR ROLE selvanta_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO selvanta_app;

-- 6. Apply baseline DML grants on existing tables (after migrations 001..014 are deployed by selvanta_migrator)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM selvanta_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO selvanta_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO selvanta_app;

-- 7. Explicitly revoke dangerous privileges & preserve append-only / immutable tables at the role level
--    (Defense-in-depth alongside PostgreSQL immutability triggers from Migrations 009, 011, 012, 013)
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM selvanta_app;

-- Prisma migration metadata table: runtime app has zero access
REVOKE ALL ON TABLE "_prisma_migrations" FROM selvanta_app;

-- Immutable audit logs: INSERT + SELECT only (NEVER UPDATE or DELETE)
REVOKE UPDATE, DELETE ON TABLE "admin_audit_logs" FROM selvanta_app;

-- Immutable reconciliation evidence & logs: INSERT + SELECT only
REVOKE UPDATE, DELETE ON TABLE "payment_reconciliation_evidence_files" FROM selvanta_app;
REVOKE UPDATE, DELETE ON TABLE "payment_reconciliation_logs" FROM selvanta_app;

-- Reconciliation attestations & payment refunds: never DELETE
REVOKE DELETE ON TABLE "payment_reconciliation_attestations" FROM selvanta_app;
REVOKE DELETE ON TABLE "payment_refunds" FROM selvanta_app;
REVOKE DELETE ON TABLE "payment_webhooks" FROM selvanta_app;
REVOKE DELETE ON TABLE "orders" FROM selvanta_app;
REVOKE DELETE ON TABLE "payments" FROM selvanta_app;
REVOKE DELETE ON TABLE "outbox_events" FROM selvanta_app;
