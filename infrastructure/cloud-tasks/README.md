# Google Cloud Scheduler & Cloud Tasks — Background Jobs Architecture

> **Note:** No real Cloud Scheduler jobs or Cloud Tasks queues are provisioned automatically. All commands below are staging/production runbooks for when cloud deployment is approved.

## 1. Why In-Process Timers Are Disabled in Cloud Run

Cloud Run throttles CPU outside active HTTP requests and scales containers dynamically. Relying on `setInterval()` inside the API process can skip reservation expiries or run redundant sweeps. In `staging` and `production`, `ENABLE_IN_PROCESS_SWEEPER=false` is enforced by startup validation; all scheduled work is driven by **Google Cloud Scheduler** (and optionally **Cloud Tasks**) calling authenticated internal endpoints.

## 2. Internal Job Endpoints & Security

| Endpoint                                         | Purpose                                                                                                                                                                                    | Schedule                     |
| :----------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------- |
| `POST /api/v1/internal/jobs/expire-reservations` | Reaps expired `ACTIVE` inventory reservations (`Level 3 -> 4 -> 5 -> 6` lock order, idempotent & concurrency-safe)                                                                         | Every 1 minute (`* * * * *`) |
| `POST /api/v1/internal/jobs/process-outbox`      | Claims `PENDING` / expired-lease `outbox_events` (`FOR UPDATE SKIP LOCKED` + `claim_token` fencing), delivers emails outside DB transactions, applies exponential backoff & dead-lettering | Every 1 minute (`* * * * *`) |

### Authentication (Fail-Closed)

- **Preferred (Zero Static Secrets):** Cloud Scheduler OIDC ID Token (`Authorization: Bearer <jwt>`).
  - Configure `INTERNAL_JOBS_OIDC_AUDIENCE=https://api.<env>.selvanta.in`
  - Configure `INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL=selvanta-scheduler@<PROJECT_ID>.iam.gserviceaccount.com`
  - API verifies the Google-signed OIDC JWT (`google-auth-library`), `aud`, `email_verified === true`, and exact service-account email.
- **Alternative / Fallback:** Secret Manager high-entropy token (`INTERNAL_JOBS_AUTH_TOKEN`, ≥ 32 chars) passed in `x-internal-job-token`, verified via `crypto.timingSafeEqual`.
- Requests without valid credentials receive `401 UNAUTHORIZED_INTERNAL_JOB` or `403 FORBIDDEN_INTERNAL_JOB`.

## 3. Cloud Scheduler Provisioning Commands (Run When Approved)

```bash
# 1. Dedicated least-privilege scheduler service account
gcloud iam service-accounts create selvanta-scheduler \
  --display-name="SELVANTA Cloud Scheduler Invoker"

# 2. Reservation expiry job (every 1 minute)
gcloud scheduler jobs create http selvanta-expire-reservations \
  --location="asia-south1" \
  --schedule="* * * * *" \
  --uri="https://api.staging.selvanta.in/api/v1/internal/jobs/expire-reservations" \
  --http-method="POST" \
  --headers="Content-Type=application/json" \
  --message-body='{"limit":50}' \
  --oidc-service-account-email="selvanta-scheduler@<STAGING_PROJECT_ID>.iam.gserviceaccount.com" \
  --oidc-token-audience="https://api.staging.selvanta.in" \
  --attempt-deadline="30s" \
  --max-retry-attempts=3

# 3. Transactional outbox email worker job (every 1 minute)
gcloud scheduler jobs create http selvanta-process-outbox \
  --location="asia-south1" \
  --schedule="* * * * *" \
  --uri="https://api.staging.selvanta.in/api/v1/internal/jobs/process-outbox" \
  --http-method="POST" \
  --headers="Content-Type=application/json" \
  --message-body='{"limit":25}' \
  --oidc-service-account-email="selvanta-scheduler@<STAGING_PROJECT_ID>.iam.gserviceaccount.com" \
  --oidc-token-audience="https://api.staging.selvanta.in" \
  --attempt-deadline="60s" \
  --max-retry-attempts=3
```

## 4. Scaling to Cloud Tasks or a Dedicated Worker Service

When email volume grows beyond 1-minute scheduler polling:

1. Create a Cloud Tasks queue (`selvanta-outbox-queue`) with rate limits (`max-dispatches-per-second=10`, `max-concurrent-dispatches=5`) targeting `POST /api/v1/internal/jobs/process-outbox` with the same OIDC service account.
2. Enqueuing code already writes to `outbox_events` with `UNIQUE(dedupe_key)` inside PostgreSQL; optional Cloud Tasks dispatch acts purely as a low-latency nudge while PostgreSQL remains the durable source of truth.
3. Monitor `SELECT COUNT(*) FROM outbox_events WHERE status = 'DEAD_LETTER'` in Cloud Monitoring and replay fixed events with `requeueDeadLetterOutboxEvent(db, eventId)`.
