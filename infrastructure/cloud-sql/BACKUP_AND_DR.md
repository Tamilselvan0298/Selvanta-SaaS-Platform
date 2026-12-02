# SELVANTA Cloud SQL — Backup & Disaster Recovery Plan

> **Note:** This document defines the backup, PITR, and disaster-recovery architecture required prior to production launch. No paid cloud backup resources are enabled by this file.

## 1. Recovery Objectives

| Metric                             | Production Target | Staging Target | Mechanism                                                   |
| :--------------------------------- | :---------------: | :------------: | :---------------------------------------------------------- |
| **RPO (Recovery Point Objective)** |  **≤ 5 minutes**  |   ≤ 24 hours   | Cloud SQL Point-in-Time Recovery (continuous WAL archiving) |
| **RTO (Recovery Time Objective)**  | **≤ 60 minutes**  |   ≤ 4 hours    | Cloud SQL PITR clone/restore + Cloud Run traffic cutover    |

## 2. Backup & Retention Policy

### Production (`selvanta_prod`)

- **High Availability:** Regional HA (`REGIONAL`) with automatic standby failover across zones in `asia-south1`.
- **Automated Daily Backups:** Enabled daily during low-traffic IST window (`21:00 UTC` / `02:30 IST`), stored in multi-regional Asia location (`asia`).
- **Automated Backup Retention:** **30 daily backups** retained (plus monthly logical archive exports to a locked GCS bucket for financial compliance if required).
- **Point-in-Time Recovery (PITR):** Enabled with **7 days** of WAL transaction log retention.
- **Deletion Protection:** Enabled (`--deletion-protection`) on the Cloud SQL instance to prevent accidental destruction.

### Staging (`selvanta_staging`)

- **Availability:** Zonal (`ZONAL`).
- **Automated Daily Backups:** Enabled, **7 daily backups** retained.
- **PITR:** Optional (enabled during staging restore drills).

## 3. Mandatory Pre-Migration Backup Checklist

Before executing any schema migration against staging or production:

1. Create a labeled on-demand Cloud SQL backup:
   ```bash
   gcloud sql backups create \
     --instance="<CLOUDSQL_INSTANCE>" \
     --description="pre-migration-014-$(date -u +%Y%m%dT%H%M%SZ)"
   ```
2. Wait until `gcloud sql backups list --instance="<CLOUDSQL_INSTANCE>" --limit=1` reports `STATUS=SUCCESSFUL`.
3. Record the backup ID and UTC timestamp in the release ticket before launching the migration job.

## 4. Production Restore Procedure (PITR or Snapshot)

**Never overwrite a live corrupted instance blindly.** Always restore into a **new parallel Cloud SQL instance**, validate data integrity first, then cut over Cloud Run traffic:

1. **Freeze mutating traffic:** Scale Cloud Scheduler jobs to paused and optionally put storefront/merchant in maintenance mode to prevent split-brain writes.
2. **Clone to target recovery timestamp (PITR):**
   ```bash
   gcloud sql instances clone "<SOURCE_INSTANCE>" "<RECOVERY_INSTANCE>" \
     --point-in-time="2026-12-02T14:30:00.000Z"
   ```
   _(Or restore a specific pre-migration snapshot with `gcloud sql backups restore <BACKUP_ID> --restore-instance=<RECOVERY_INSTANCE> --backup-instance=<SOURCE_INSTANCE>`.)_
3. **Verify restored database integrity (read-only checks):**
   - Verify `prisma migrate status` matches expected migration head.
   - Verify `admin_audit_logs`, `payment_reconciliation_evidence_files`, `payments`, `payment_refunds`, `orders`, and `subscriptions` row counts & latest timestamps.
   - Verify inventory accounting invariant: `inventories.reserved = SUM(ACTIVE inventory_reservations.quantity)` and `0 <= reserved <= quantity`.
   - Verify `selvanta_app` least-privilege grants match `roles-and-privileges.sql`.
4. **Cut over cleanly:**
   - Update Secret Manager `selvanta-prod-database-url` to point to `<RECOVERY_INSTANCE>`'s Unix socket.
   - Deploy a new Cloud Run API revision picking up the new secret version and verify `/ready` returns `200`.
   - Re-enable Cloud Scheduler jobs (`/api/v1/internal/jobs/expire-reservations`, `/api/v1/internal/jobs/process-outbox`).
5. **Post-incident reconciliation:** Keep the old instance stopped (not deleted) for 7 days for forensic audit and Razorpay webhook replay reconciliation.

## 5. Mandatory Staging Restore Drill (Quarterly & Pre-Launch)

Perform and document a full restore drill in staging **before production go-live** and quarterly thereafter:

1. Trigger an on-demand backup of `selvanta_staging`.
2. Insert a synthetic marker order/audit record and note the exact UTC timestamp.
3. Clone `selvanta_staging` to `selvanta_staging_drill` using PITR just before/after the marker timestamp.
4. Measure elapsed wall-clock time against the **60-minute RTO** and verify data loss is within the **5-minute RPO**.
5. Point a temporary staging Cloud Run revision to `selvanta_staging_drill`, verify `/ready` + read/write smoke tests + reconciliation audit logs, then tear down `selvanta_staging_drill`.
6. Record drill date, elapsed RTO, observed RPO, and operator sign-off in ops logs.
