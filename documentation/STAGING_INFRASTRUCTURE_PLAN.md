# SELVANTA — Staging Infrastructure Plan (Google Cloud & Firebase)

**Target Region:** `asia-south1` (Mumbai)  
**Provisioning Status:** **NOT PROVISIONED** — Planning specification only; zero cloud resources have been created.

This plan covers all 16 staging resources required for SELVANTA, distinguishing **Mandatory for First Staging Test (Tier 1)** from **Postponable Until Pre-Production Parity (Tier 2)**.

---

## 1. Resource-by-Resource Architecture Specification

### 1. Google Cloud Project (Staging)

- **Purpose:** Isolated billing, IAM, networking, and data boundary strictly separated from future production (`selvanta-prod`).
- **Required Configuration:** Project ID placeholder `<STAGING_PROJECT_ID>` (e.g., `selvanta-staging-<suffix>`), linked to Billing Account with budget alerts at ₹500 / ₹1,000 / ₹2,000.
- **Dependencies:** GCP organization or personal billing account.
- **Required IAM Permissions:** Project Owner / Editor for initial bootstrap only; day-to-day operations use least-privilege service accounts.
- **Ongoing Costs:** None (₹0/mo).
- **Free / Lower-Cost Alternative:** None required (free).
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 2. Required Google Cloud APIs

- **Purpose:** Enable control planes for compute, database, registry, secrets, storage, scheduling, IAM OIDC, and telemetry.
- **Required Configuration:** Enable `run.googleapis.com`, `sqladmin.googleapis.com`, `artifactregistry.googleapis.com`, `secretmanager.googleapis.com`, `storage.googleapis.com`, `cloudscheduler.googleapis.com`, `iamcredentials.googleapis.com`, `sts.googleapis.com`, `logging.googleapis.com`, `monitoring.googleapis.com`, `firebase.googleapis.com`, `firebasehosting.googleapis.com`, `identitytoolkit.googleapis.com`. _(Enable `redis.googleapis.com` and `vpcaccess.googleapis.com` only in Tier 2 when Memorystore is added.)_
- **Dependencies:** Resource #1 (GCP Project + Billing).
- **Required IAM Permissions:** `roles/serviceusage.serviceUsageAdmin` during bootstrap.
- **Ongoing Costs:** None for API enablement itself (₹0/mo).
- **Free / Lower-Cost Alternative:** N/A.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 3. Artifact Registry Repository

- **Purpose:** Private Docker container registry storing immutable images for `selvanta-api`, `selvanta-storefront`, and `selvanta-marketing`.
- **Required Configuration:** Docker format repository named `selvanta` in `asia-south1`; cleanup policy retaining only the latest 5 versions per package to stay near the `0.5 GB` free tier.
- **Dependencies:** Resource #2 (`artifactregistry.googleapis.com`).
- **Required IAM Permissions:** `roles/artifactregistry.writer` for `selvanta-deployer`; `roles/artifactregistry.reader` for Cloud Run service agent.
- **Ongoing Costs:** Usage-based above `0.5 GB` (~₹0 – ₹80/mo).
- **Free / Lower-Cost Alternative:** Strict 3-version cleanup policy keeps cost near ₹0.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 4. Cloud Run — API Service (`selvanta-api`)

- **Purpose:** Runs `services/api/Dockerfile` (`@selvanta/api`, Express + Prisma + Razorpay webhooks + private GCS media delivery + internal jobs).
- **Required Configuration:** Region `asia-south1`, `1 vCPU`, `512 MiB` RAM, port `8080`, `concurrency=40`, `timeout=60s`, `min-instances=0`, `max-instances=1` (Tier 1 when using `RATE_LIMIT_STORE=memory`) or `max-instances=4` (Tier 2 with Redis). Probes: Liveness `GET /health`, Startup/Readiness `GET /ready`. Cloud SQL Auth Proxy attached (`--add-cloudsql-instances`). `ENABLE_IN_PROCESS_SWEEPER=false`, `TRUST_PROXY_HOPS=1`, `NODE_ENV=staging`.
- **Dependencies:** Resources #3, #7, #9, #10, #11, #14.
- **Required IAM Permissions:** Runtime identity `selvanta-api@<STAGING_PROJECT_ID>.iam.gserviceaccount.com` (see Resource #14). Unauthenticated HTTP ingress (`roles/run.invoker` for `allUsers` — app enforces Firebase Auth, HMAC webhook verification, and OIDC/token internal-job auth).
- **Ongoing Costs:** Usage-based; ~₹0 – ₹150/mo at staging traffic (`min-instances=0`).
- **Free / Lower-Cost Alternative:** Already uses Cloud Run always-free tier.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 5. Cloud Run — Marketing SSR Service (`selvanta-marketing`)

- **Purpose:** Runs `apps/marketing/Dockerfile` (Next.js `15.5.29` standalone SSR preserving `force-dynamic` live INR plans and `/api/marketing/[...path]` checkout proxy).
- **Required Configuration:** Region `asia-south1`, `1 vCPU`, `512 MiB` RAM, port `8080`, `concurrency=80`, `min-instances=0`, `max-instances=2`. Runtime env vars: `API_BASE_URL`, `NEXT_PUBLIC_MERCHANT_URL`, `NEXT_PUBLIC_DEMO_STOREFRONT_URL`.
- **Dependencies:** Resources #3, #4 (`selvanta-api` URL), #14.
- **Required IAM Permissions:** Dedicated minimal service account `selvanta-frontend@<STAGING_PROJECT_ID>.iam.gserviceaccount.com` (zero DB/secret/bucket permissions); public ingress `allUsers` `roles/run.invoker`.
- **Ongoing Costs:** Usage-based; ~₹0 – ₹50/mo.
- **Free / Lower-Cost Alternative:** Already scales to zero within free tier.
- **Mandatory for First Staging Test:** **Yes (Mandatory)** for full onboarding flow testing.

### 6. Cloud Run — Storefront SSR Service (`selvanta-storefront`)

- **Purpose:** Runs `apps/storefront/Dockerfile` (Next.js `15.5.29` multi-tenant SSR + `/api/storefront/[...path]` host-forwarding proxy).
- **Required Configuration:** Region `asia-south1`, `1 vCPU`, `512 MiB` RAM, port `8080`, `concurrency=80`, `min-instances=0`, `max-instances=2`. Runtime env var: `API_BASE_URL`.
- **Dependencies:** Resources #3, #4 (`selvanta-api` URL), #14.
- **Required IAM Permissions:** Minimal `selvanta-frontend` service account; public ingress `allUsers` `roles/run.invoker`.
- **Ongoing Costs:** Usage-based; ~₹0 – ₹100/mo.
- **Free / Lower-Cost Alternative:** Already scales to zero within free tier.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 7. Cloud SQL PostgreSQL 16 (`selvanta-staging-pg`)

- **Purpose:** Managed PostgreSQL 16 system of record for `selvanta_staging` hosting migrations `001`–`014` with separated `selvanta_migrator` and `selvanta_app` roles.
- **Required Configuration:** PostgreSQL `16`, region `asia-south1`, machine tier `db-f1-micro` (shared-core, 0.6 GB RAM — upgrade to `db-g1-small` if concurrent load testing needs more RAM), `10 GB` SSD, Zonal availability (HA reserved for production), automated daily backups enabled (`7` backups retained), SSL enforced (`--require-ssl` or Cloud SQL Auth Proxy Unix socket).
- **Dependencies:** Resource #2 (`sqladmin.googleapis.com`).
- **Required IAM Permissions:** `roles/cloudsql.client` on `selvanta-api` and `selvanta-migrator` service accounts.
- **Ongoing Costs:** **Yes** — ~₹900 – ₹1,400/mo 24/7 (~₹350 – ₹500/mo if instance is stopped when not actively testing).
- **Free / Lower-Cost Alternative:** Stopping the Cloud SQL instance outside active testing hours (`gcloud sql instances patch ... --activation-policy=NEVER`) cuts cost by 50–70% while preserving exact Cloud SQL parity.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 8. Redis / Google Cloud Memorystore

- **Purpose:** Distributed atomic rate-limit backend (`RedisRateLimitStore` in `services/api/src/middleware/redis-rate-limit-store.ts`) across multiple Cloud Run instances.
- **Required Configuration:** Memorystore for Redis Basic tier `1 GB` in `asia-south1` + Direct VPC Egress on `selvanta-api` (`RATE_LIMIT_STORE=redis`, `REDIS_URL=redis://...` or `rediss://...` in Secret Manager).
- **Dependencies:** Resource #2 (`redis.googleapis.com`), VPC network, Resource #4.
- **Required IAM Permissions:** VPC network access from Cloud Run revision; `selvanta-staging-redis-url` secret accessor on `selvanta-api`.
- **Ongoing Costs:** **Yes** — ~₹3,000 – ₹4,000/mo (always-on Memorystore Basic 1 GB).
- **Free / Lower-Cost Alternative:**
  - **Option A (Tier 1 Staging):** Omit Redis initially; set `RATE_LIMIT_STORE=memory` with `selvanta-api --max-instances=1` (explicitly allowed by `env.ts` in `staging`, forbidden in `production`). Cost: **₹0**.
  - **Option B (Free Distributed Redis Test):** Upstash Redis Free Tier (`rediss://`, TLS, `10,000` commands/day) for testing `RedisRateLimitStore` in staging before paying for Memorystore. Cost: **₹0**.
- **Mandatory for First Staging Test:** **No (Postponable to Tier 2 / Pre-Production; Mandatory for Production)**.

### 9. Private Google Cloud Storage Media Bucket

- **Purpose:** Durable private media storage for merchant logos, banners, and product photos via `GcsMediaStorageAdapter` (`/api/v1/media/:storeId/:filename` -> V4 signed URL).
- **Required Configuration:** Bucket name `selvanta-staging-media-<unique-suffix>`, location `asia-south1`, Storage Class `Standard`, **Uniform Bucket-Level Access (`uniform`)**, **Public Access Prevention (`enforced`)**, zero public ACLs.
- **Dependencies:** Resource #2 (`storage.googleapis.com`), Resource #14.
- **Required IAM Permissions:** Grant `roles/storage.objectAdmin` scoped strictly to this bucket to `selvanta-api` SA; grant `roles/iam.serviceAccountTokenCreator` to `selvanta-api` SA on itself (required for ADC V4 signed URLs via IAM `signBlob`, zero JSON keys).
- **Ongoing Costs:** Usage-based (~₹0 – ₹50/mo at < 1 GB).
- **Free / Lower-Cost Alternative:** Already negligible cost; do not use ephemeral local filesystem on Cloud Run.
- **Mandatory for First Staging Test:** **Yes (Mandatory)** — validates real GCS upload, signed-URL delivery, and deletion.

### 10. Google Secret Manager Secrets

- **Purpose:** Encrypted, versioned secret storage injected into Cloud Run revisions via `--set-secrets` (never committed or passed in plain env vars).
- **Required Configuration:** Create staging secrets (automatic replication or `asia-south1`):
  1. `selvanta-staging-database-url` (`selvanta_app` Cloud SQL Unix socket URI with `connection_limit=5&pool_timeout=20`)
  2. `selvanta-staging-migrator-database-url` (`selvanta_migrator` URI — accessible ONLY to `selvanta-migrator` SA, NEVER to `selvanta-api`!)
  3. `selvanta-staging-razorpay-key-id` (**test key `rzp_test_*` ONLY**)
  4. `selvanta-staging-razorpay-key-secret` (test secret ONLY)
  5. `selvanta-staging-razorpay-webhook-secret` (staging webhook HMAC secret)
  6. `selvanta-staging-resend-api-key` _(or `selvanta-staging-smtp-pass`)_ for staging email verification
  7. `selvanta-staging-redis-url` _(Tier 2 only, if Redis enabled)_
- **Dependencies:** Resource #2 (`secretmanager.googleapis.com`), Resource #14.
- **Required IAM Permissions:** Per-secret `roles/secretmanager.secretAccessor` granted strictly to the consuming SA (`selvanta-api` never gets `selvanta-staging-migrator-database-url`).
- **Ongoing Costs:** ~₹0 – ₹50/mo (first 6 secret versions free).
- **Free / Lower-Cost Alternative:** Already pennies/free.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 11. Firebase Staging Project & Firebase Authentication

- **Purpose:** Provides Firebase Authentication (Email/Password) for merchant and Super-Admin login and token verification (Firestore is **NOT** enabled or used).
- **Required Configuration:** Add Firebase to `<STAGING_PROJECT_ID>`, enable **Authentication -> Email/Password**, register Web App to obtain public client config (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`), add staging Hosting domains to Authorized Domains. Do **not** enable Firestore.
- **Dependencies:** Resource #1 (GCP Staging Project).
- **Required IAM Permissions:** `selvanta-api` SA granted `roles/firebaseauth.admin` (needed by `firebase-admin` ADC to verify ID tokens, create merchant onboarding users, and generate password-setup links).
- **Ongoing Costs:** ₹0/mo (50,000 MAUs free).
- **Free / Lower-Cost Alternative:** Already free tier.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 12. Firebase Hosting Sites (`merchant`, `admin`, `marketing`)

- **Purpose:** Serves static Vite SPAs (`apps/merchant/dist`, `apps/admin/dist`) and fronts `selvanta-marketing` Cloud Run SSR via `infrastructure/firebase/firebase.json`.
- **Required Configuration:** Create 3 Hosting sites under the staging Firebase project (`<staging>-merchant`, `<staging>-admin`, `<staging>-marketing`), map targets in local gitignored `infrastructure/firebase/.firebaserc` (copied from `.firebaserc.example`).
- **Dependencies:** Resource #11 (Firebase Project on Blaze plan for Cloud Run rewrite), Resource #5 (`selvanta-marketing` Cloud Run service).
- **Required IAM Permissions:** `roles/firebasehosting.admin` on `selvanta-deployer` SA (or operator running `firebase deploy`).
- **Ongoing Costs:** ₹0/mo within `10 GB` storage / `360 MB/day` free transfer.
- **Free / Lower-Cost Alternative:** Already free tier (Blaze plan required only for the `marketing` Cloud Run rewrite; `merchant` and `admin` are pure static SPAs).
- **Mandatory for First Staging Test:** **Yes (Mandatory)** for `merchant` and `admin`; `marketing` can be tested directly on its `*.run.app` URL first or fronted via Firebase Hosting.

### 13. Cloud Scheduler Jobs (2 Jobs)

- **Purpose:** Reliably invokes `POST /api/v1/internal/jobs/expire-reservations` and `POST /api/v1/internal/jobs/process-outbox` every 1 minute (replacing unreliable in-process `setInterval`).
- **Required Configuration:** Region `asia-south1`, schedule `* * * * *`, HTTP `POST`, OIDC authentication using `selvanta-scheduler@<STAGING_PROJECT_ID>.iam.gserviceaccount.com` with `--oidc-token-audience="https://<STAGING_API_URL>"`, body `{"limit":50}` / `{"limit":25}`.
- **Dependencies:** Resource #4 (`selvanta-api`), Resource #14 (`selvanta-scheduler` SA).
- **Required IAM Permissions:** `selvanta-scheduler` SA needs `roles/run.invoker` (if Cloud Run ingress is restricted) or OIDC identity matched against `INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL` + `INTERNAL_JOBS_OIDC_AUDIENCE`.
- **Ongoing Costs:** ₹0/mo (first 3 Cloud Scheduler jobs per billing account are free).
- **Free / Lower-Cost Alternative:** Already free.
- **Mandatory for First Staging Test:** **Yes (Mandatory)** — validates scheduled reservation expiry and outbox retries.

### 14. Dedicated IAM Service Accounts (Least Privilege)

- **Purpose:** Eliminates static service account JSON keys and isolates blast radius across runtime, migrations, scheduler, frontends, and CI/CD.
- **Required Configuration:** Create 5 dedicated service accounts in `<STAGING_PROJECT_ID>`:
  1. `selvanta-api` — Cloud Run API runtime (`roles/cloudsql.client`, `roles/firebaseauth.admin`, bucket-scoped `roles/storage.objectAdmin`, self `roles/iam.serviceAccountTokenCreator`, per-secret `roles/secretmanager.secretAccessor` excluding migrator URL).
  2. `selvanta-migrator` — Dedicated Cloud Run Migration Job (`roles/cloudsql.client`, `roles/secretmanager.secretAccessor` on `selvanta-staging-migrator-database-url` only).
  3. `selvanta-scheduler` — Cloud Scheduler OIDC invoker (no broad project roles; matched by email in `INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL`).
  4. `selvanta-frontend` — Cloud Run `selvanta-marketing` & `selvanta-storefront` runtime (zero DB, GCS, or Secret Manager roles).
  5. `selvanta-deployer` — GitHub Actions WIF image push / staging deploy (`roles/artifactregistry.writer`, optional `roles/run.developer` + `roles/iam.serviceAccountUser` on runtime SAs when CD is enabled).
- **Dependencies:** Resource #1.
- **Ongoing Costs:** ₹0/mo.
- **Mandatory for First Staging Test:** **Yes (Mandatory)**.

### 15. Workload Identity Federation (GitHub Actions OIDC)

- **Purpose:** Allows `.github/workflows/deploy-staging.yml` to authenticate to GCP without ever storing static service-account JSON keys in GitHub Secrets.
- **Required Configuration:** Workload Identity Pool `github-pool`, OIDC Provider `github-oidc` (`https://token.actions.githubusercontent.com`), attribute condition `assertion.repository == 'Tamilselvan0298/Selvanta-SaaS-Platform'`, bound to `selvanta-deployer` via `roles/iam.workloadIdentityUser`. Create GitHub protected environment `staging` with required reviewers and set the 5 `vars.*`: `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT`, `GCP_PROJECT_ID`, `GCP_REGION`, `GAR_REPOSITORY`.
- **Dependencies:** Resources #2 (`sts.googleapis.com`, `iamcredentials.googleapis.com`), #3, #14.
- **Ongoing Costs:** ₹0/mo.
- **Mandatory for First Staging Test:** **Yes (Mandatory)** for controlled GitHub-based image builds via `deploy-staging.yml`.

### 16. Monitoring, Logging & Backup Policies

- **Purpose:** Detect API 5xx spikes, readiness probe failures, dead-lettered outbox events, billing anomalies, and protect database state before migrations.
- **Required Configuration:**
  - Cloud Monitoring HTTPS Uptime Check on `https://<STAGING_API_URL>/ready` (every 5 min).
  - Log-based alert on `severity >= ERROR` (`selvanta-api` 5xx or `Outbox event exhausted max attempts and moved to DEAD_LETTER`).
  - Cloud SQL automated daily backups (`7` days retention in staging; `30` days + `7` days PITR in production).
  - GCP Billing Budget Alert at ₹500 / ₹1,000 / ₹2,000.
- **Dependencies:** Resources #4, #7.
- **Ongoing Costs:** ₹0/mo within GCP free logging (`50 GiB/mo`) and monitoring quotas.
- **Mandatory for First Staging Test:** **Yes (Mandatory)** for billing alerts, daily Cloud SQL backups, and `/ready` uptime check.

---

## 2. Dependency Order Summary

```text
[1. GCP Project + Billing Alerts]
   └─> [2. Enable GCP APIs]
         ├─> [14. IAM Service Accounts] ──> [15. GitHub WIF/OIDC + Protected Env]
         ├─> [3. Artifact Registry]
         ├─> [7. Cloud SQL PG 16 + Roles] ──> [10. Secret Manager]
         ├─> [9. Private GCS Bucket]
         ├─> [11. Firebase Auth Project] ──> [12. Firebase Hosting Sites]
         └─> [4. Cloud Run API] ──> [5. Marketing SSR] & [6. Storefront SSR]
                                ──> [13. Cloud Scheduler Jobs]
                                ──> [16. Uptime Checks & Alerts]
                                ──> (Tier 2) [8. Memorystore Redis + VPC]
```
