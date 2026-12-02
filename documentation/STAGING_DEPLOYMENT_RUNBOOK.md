# SELVANTA — Staging Deployment Runbook (15-Step Controlled Sequence)

**Status:** **PENDING APPROVAL — DO NOT EXECUTE UNTIL EXPLICITLY APPROVED.**  
**Region:** `asia-south1` (Mumbai) · **Branch:** `main` (`de0d265` or newer CI-green commit)

Replace all `<PLACEHOLDER>` values only at execution time; never commit real project IDs, URLs, or secrets into Git.

---

## Placeholder Variables (Export Locally Before Running Approved Steps)

```bash
export STAGING_PROJECT_ID="<STAGING_PROJECT_ID>"
export STAGING_PROJECT_NUMBER="<STAGING_PROJECT_NUMBER>"
export REGION="asia-south1"
export GAR_REPO="selvanta"
export CLOUDSQL_INSTANCE="selvanta-staging-pg"
export CLOUDSQL_CONNECTION="${STAGING_PROJECT_ID}:${REGION}:${CLOUDSQL_INSTANCE}"
export MEDIA_BUCKET="selvanta-staging-media-<UNIQUE_SUFFIX>"
export IMAGE_TAG="<12_CHAR_GIT_SHA>"
```

---

## Step 1 — Provision & Configure Staging Infrastructure _(Pending Approval)_

- **Required Variables:** `STAGING_PROJECT_ID`, `REGION`, `GAR_REPO`, `MEDIA_BUCKET`, billing account ID.
- **Commands:**

  ```bash
  gcloud config set project "$STAGING_PROJECT_ID"
  gcloud services enable \
    run.googleapis.com sqladmin.googleapis.com artifactregistry.googleapis.com \
    secretmanager.googleapis.com storage.googleapis.com cloudscheduler.googleapis.com \
    iamcredentials.googleapis.com sts.googleapis.com logging.googleapis.com \
    monitoring.googleapis.com firebase.googleapis.com firebasehosting.googleapis.com \
    identitytoolkit.googleapis.com

  # Create dedicated least-privilege service accounts
  for sa in selvanta-api selvanta-migrator selvanta-scheduler selvanta-frontend selvanta-deployer; do
    gcloud iam service-accounts create "$sa" --display-name="SELVANTA Staging $sa"
  done

  # Artifact Registry + Private GCS bucket
  gcloud artifacts repositories create "$GAR_REPO" \
    --repository-format=docker --location="$REGION"

  gcloud storage buckets create "gs://${MEDIA_BUCKET}" \
    --location="$REGION" --uniform-bucket-level-access --public-access-prevention

  gcloud storage buckets add-iam-policy-binding "gs://${MEDIA_BUCKET}" \
    --member="serviceAccount:selvanta-api@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/storage.objectAdmin"

  gcloud iam service-accounts add-iam-policy-binding \
    "selvanta-api@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --member="serviceAccount:selvanta-api@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/iam.serviceAccountTokenCreator"
  ```

  Also configure GCP Billing Budget Alerts (₹500 / ₹1,000 / ₹2,000) in Cloud Console -> Billing -> Budgets & Alerts, and set up GitHub Workload Identity Pool/Provider (`github-pool` / `github-oidc`) bound to `Tamilselvan0298/Selvanta-SaaS-Platform` -> `selvanta-deployer`.

- **Expected Output:** All APIs enabled, 5 service accounts created, Artifact Registry repo `selvanta` ready, private GCS bucket created with public access prevention enforced.
- **Rollback:** Delete newly created empty resources or delete the staging project if bootstrap is aborted.

---

## Step 2 — Configure Secret Manager _(Pending Approval)_

- **Required Variables:** Strong generated passwords for `selvanta_app` & `selvanta_migrator`, Razorpay **TEST** keys (`rzp_test_*`), Razorpay staging webhook secret, optional staging email provider key.
- **Commands:**

  ```bash
  for name in \
    selvanta-staging-database-url \
    selvanta-staging-migrator-database-url \
    selvanta-staging-razorpay-key-id \
    selvanta-staging-razorpay-key-secret \
    selvanta-staging-razorpay-webhook-secret \
    selvanta-staging-resend-api-key; do
    gcloud secrets create "$name" --replication-policy="automatic"
  done

  # Add secret versions via stdin (never echo secrets in shell history or CI logs)
  # Example: printf '%s' "$VALUE" | gcloud secrets versions add selvanta-staging-razorpay-key-id --data-file=-

  # Bind per-secret access strictly (selvanta-api NEVER receives migrator DB URL!)
  for name in \
    selvanta-staging-database-url \
    selvanta-staging-razorpay-key-id \
    selvanta-staging-razorpay-key-secret \
    selvanta-staging-razorpay-webhook-secret \
    selvanta-staging-resend-api-key; do
    gcloud secrets add-iam-policy-binding "$name" \
      --member="serviceAccount:selvanta-api@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
      --role="roles/secretmanager.secretAccessor"
  done

  gcloud secrets add-iam-policy-binding selvanta-staging-migrator-database-url \
    --member="serviceAccount:selvanta-migrator@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --role="roles/secretmanager.secretAccessor"
  ```

- **Expected Output:** `gcloud secrets list` shows all staging secrets; IAM bindings confirm `selvanta-api` has zero access to `selvanta-staging-migrator-database-url`.
- **Rollback:** Disable or destroy misconfigured secret versions via `gcloud secrets versions disable <VERSION> --secret=<NAME>`.

---

## Step 3 — Configure Firebase Authentication _(Pending Approval)_

- **Required Variables:** `STAGING_PROJECT_ID`, staging Super-Admin email address.
- **Console / CLI Steps:**
  1. In Firebase Console, add Firebase to `<STAGING_PROJECT_ID>` (Blaze plan for Cloud Run Hosting rewrite).
  2. Go to **Authentication -> Sign-in method** -> enable **Email/Password**. Do **NOT** enable Firestore.
  3. Register a Web App in Project Settings and note public client values (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`).
  4. Grant Firebase Auth Admin role to `selvanta-api` SA:
     ```bash
     gcloud projects add-iam-policy-binding "$STAGING_PROJECT_ID" \
       --member="serviceAccount:selvanta-api@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
       --role="roles/firebaseauth.admin"
     ```
  5. Create the staging Super-Admin user in Firebase Auth and verify their email (`emailVerified = true`).
- **Expected Output:** Firebase Auth Email/Password enabled; staging Super-Admin account created; Web App config recorded for Vite builds.
- **Rollback:** Disable sign-in provider or delete test Firebase Auth user.

---

## Step 4 — Configure Cloud SQL & Database Roles _(Pending Approval)_

- **Required Variables:** `CLOUDSQL_INSTANCE`, `REGION`, `STAGING_PROJECT_ID`.
- **Commands:**

  ```bash
  gcloud sql instances create "$CLOUDSQL_INSTANCE" \
    --database-version=POSTGRES_16 \
    --tier=db-f1-micro \
    --region="$REGION" \
    --storage-size=10GB \
    --storage-type=SSD \
    --backup-start-time=21:00 \
    --retained-backups-count=7 \
    --availability-type=zonal

  gcloud sql databases create selvanta_staging --instance="$CLOUDSQL_INSTANCE"

  for sa in selvanta-api selvanta-migrator; do
    gcloud projects add-iam-policy-binding "$STAGING_PROJECT_ID" \
      --member="serviceAccount:${sa}@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
      --role="roles/cloudsql.client"
  done
  ```

  Then follow **Steps 1–2** of `documentation/STAGING_DATABASE_RUNBOOK.md` to create `selvanta_migrator` and `selvanta_app`, and store their Cloud SQL Unix socket URIs (with `&connection_limit=5&pool_timeout=20`) in Secret Manager.

- **Expected Output:** `selvanta-staging-pg` status `RUNNABLE`; `selvanta_staging` database and both least-privilege roles created.
- **Rollback:** Stop (`--activation-policy=NEVER`) or delete the empty staging Cloud SQL instance if aborted before testing.

---

## Step 5 — Run Prisma Migrations (`001`–`014`) via Dedicated Migration Identity

- **Required Variables:** `selvanta-staging-migrator-database-url` (used strictly by `selvanta-migrator`).
- **Commands:** Execute **Steps 3–6** of `documentation/STAGING_DATABASE_RUNBOOK.md` (either via a one-off Cloud Run Job running with `--service-account=selvanta-migrator@...` or an audited Cloud SQL Auth Proxy tunnel):
  ```bash
  PGOPTIONS="-c lock_timeout=5000 -c statement_timeout=60000" \
    pnpm --filter @selvanta/api db:migrate:deploy
  pnpm --filter @selvanta/api db:migrate:status
  ```
  Re-apply least-privilege revokes from `roles-and-privileges.sql` and verify `selvanta_app` least-privilege connectivity.
- **Expected Output:** `14 migrations found in prisma/migrations — Database schema is up to date!`; `selvanta_app` can `SELECT` from `plans` and gets `permission denied` on `_prisma_migrations`, `CREATE TABLE`, `TRUNCATE`, and `DELETE FROM admin_audit_logs`.
- **Rollback:** Restore pre-migration Cloud SQL backup into a new instance per `infrastructure/cloud-sql/BACKUP_AND_DR.md` (never run `prisma migrate reset`).

---

## Step 6 — Build & Publish Container Images (API, Storefront, Marketing)

- **Required Variables:** GitHub protected environment `staging` variables (`GCP_WIF_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT`, `GCP_PROJECT_ID`, `GCP_REGION`, `GAR_REPOSITORY`).
- **Execution:** In GitHub Actions -> **Deploy Staging (Manual Approval Only)** (`.github/workflows/deploy-staging.yml`) -> click **Run workflow**, enter `deploy-staging`, approve the `staging` environment gate.
- **Expected Output:** Workflow succeeds via OIDC/WIF (zero JSON keys) and pushes:
  - `${REGION}-docker.pkg.dev/${STAGING_PROJECT_ID}/${GAR_REPO}/selvanta-api:${IMAGE_TAG}`
  - `${REGION}-docker.pkg.dev/${STAGING_PROJECT_ID}/${GAR_REPO}/selvanta-storefront:${IMAGE_TAG}`
  - `${REGION}-docker.pkg.dev/${STAGING_PROJECT_ID}/${GAR_REPO}/selvanta-marketing:${IMAGE_TAG}`
- **Rollback:** Previous immutable SHA-tagged images remain untouched in Artifact Registry.

---

## Step 7 — Deploy API to Cloud Run (`selvanta-api`)

- **Required Variables:** `STAGING_API_URL`, `STAGING_MARKETING_URL`, `STAGING_MERCHANT_URL`, `STAGING_ADMIN_URL`, `STAGING_STOREFRONT_URL`, `PLATFORM_ADMIN_EMAILS`.
- **Commands (Tier 1 Lean Staging — `max-instances=1`, `RATE_LIMIT_STORE=memory`; switch to `redis` + `max-instances=4` in Tier 2):**
  ```bash
  gcloud run deploy selvanta-api \
    --image="${REGION}-docker.pkg.dev/${STAGING_PROJECT_ID}/${GAR_REPO}/selvanta-api:${IMAGE_TAG}" \
    --region="$REGION" \
    --platform=managed \
    --allow-unauthenticated \
    --service-account="selvanta-api@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --add-cloudsql-instances="$CLOUDSQL_CONNECTION" \
    --cpu=1 --memory=512Mi --concurrency=40 --timeout=60 \
    --min-instances=0 --max-instances=1 \
    --set-env-vars="NODE_ENV=staging,TRUST_PROXY_HOPS=1,FIREBASE_PROJECT_ID=${STAGING_PROJECT_ID},GOOGLE_CLOUD_PROJECT=${STAGING_PROJECT_ID},MEDIA_STORAGE_DRIVER=gcs,GOOGLE_CLOUD_STORAGE_BUCKET=${MEDIA_BUCKET},GCS_SIGNED_URL_TTL_SECONDS=3600,RATE_LIMIT_STORE=memory,ENABLE_IN_PROCESS_SWEEPER=false,APP_URL=${STAGING_MARKETING_URL},MERCHANT_APP_URL=${STAGING_MERCHANT_URL},ADMIN_APP_URL=${STAGING_ADMIN_URL},STOREFRONT_URL=${STAGING_STOREFRONT_URL},PLATFORM_ADMIN_EMAILS=${STAGING_ADMIN_EMAILS},INTERNAL_JOBS_OIDC_AUDIENCE=${STAGING_API_URL},INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL=selvanta-scheduler@${STAGING_PROJECT_ID}.iam.gserviceaccount.com,EMAIL_FROM=SELVANTA Staging <no-reply@staging.selvanta.in>,LOG_LEVEL=info" \
    --set-secrets="DATABASE_URL=selvanta-staging-database-url:latest,RAZORPAY_KEY_ID=selvanta-staging-razorpay-key-id:latest,RAZORPAY_KEY_SECRET=selvanta-staging-razorpay-key-secret:latest,RAZORPAY_WEBHOOK_SECRET=selvanta-staging-razorpay-webhook-secret:latest,RESEND_API_KEY=selvanta-staging-resend-api-key:latest"
  ```
  _(On the very first deploy before `STAGING_API_URL` is assigned, deploy once, copy the assigned `https://selvanta-api-_.run.app`URL, then update`MEDIA_PUBLIC_BASE_URL`and`INTERNAL_JOBS_OIDC_AUDIENCE`.)\*
- **Expected Output:** Cloud Run deploys revision `selvanta-api-00001-*`, serves 100% traffic, and startup validation (`assertProductionEnvironmentValid`) passes with zero error logs.
- **Rollback:**
  ```bash
  gcloud run services update-traffic selvanta-api --region="$REGION" --to-revisions="<PREVIOUS_HEALTHY_REVISION>=100"
  ```

---

## Step 8 — Verify API Health & Readiness

- **Commands:**
  ```bash
  curl -sf "${STAGING_API_URL}/health"
  curl -sf "${STAGING_API_URL}/ready"
  curl -sf "${STAGING_API_URL}/api/v1/public/plans"
  ```
- **Expected Output:**
  - `/health` -> `200` with `"status":"ok","environment":"staging","database":"configured","firebaseAuth":"configured"`.
  - `/ready` -> `200` with `"status":"ready","checks":{"database":"ok","rateLimitStore":"ok"}`.
  - `/api/v1/public/plans` -> `200` returning seeded INR plans.
- **Rollback:** Inspect Cloud Logging (`resource.labels.service_name="selvanta-api"`) for startup validation or DB errors; shift traffic back to previous revision if upgrading.

---

## Step 9 — Deploy Marketing Next.js Service (`selvanta-marketing`)

- **Required Variables:** `API_BASE_URL`, `NEXT_PUBLIC_MERCHANT_URL`, `NEXT_PUBLIC_DEMO_STOREFRONT_URL`.
- **Commands:**
  ```bash
  gcloud run deploy selvanta-marketing \
    --image="${REGION}-docker.pkg.dev/${STAGING_PROJECT_ID}/${GAR_REPO}/selvanta-marketing:${IMAGE_TAG}" \
    --region="$REGION" \
    --platform=managed \
    --allow-unauthenticated \
    --service-account="selvanta-frontend@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --cpu=1 --memory=512Mi --concurrency=80 --timeout=30 \
    --min-instances=0 --max-instances=2 \
    --set-env-vars="NODE_ENV=production,API_BASE_URL=${STAGING_API_URL},NEXT_PUBLIC_MERCHANT_URL=${STAGING_MERCHANT_URL},NEXT_PUBLIC_DEMO_STOREFRONT_URL=${STAGING_STOREFRONT_URL}"
  ```
- **Expected Output:** `GET ${STAGING_MARKETING_URL}/` returns `200` with live INR plans; `GET ${STAGING_MARKETING_URL}/api/marketing/plans` proxies `200` JSON from `selvanta-api`.
- **Rollback:** `gcloud run services update-traffic selvanta-marketing --region="$REGION" --to-revisions="<PREV_REV>=100"`.

---

## Step 10 — Deploy Storefront Next.js Service (`selvanta-storefront`)

- **Required Variables:** `API_BASE_URL`.
- **Commands:**
  ```bash
  gcloud run deploy selvanta-storefront \
    --image="${REGION}-docker.pkg.dev/${STAGING_PROJECT_ID}/${GAR_REPO}/selvanta-storefront:${IMAGE_TAG}" \
    --region="$REGION" \
    --platform=managed \
    --allow-unauthenticated \
    --service-account="selvanta-frontend@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --cpu=1 --memory=512Mi --concurrency=80 --timeout=30 \
    --min-instances=0 --max-instances=2 \
    --set-env-vars="NODE_ENV=production,API_BASE_URL=${STAGING_API_URL}"
  ```
- **Expected Output:** `selvanta-storefront` deploys cleanly and responds on HTTPS (`StoreNotFoundView` for unmapped hosts; live storefront for verified `store_domains` hostname).
- **Rollback:** `gcloud run services update-traffic selvanta-storefront --region="$REGION" --to-revisions="<PREV_REV_REV>=100"`.

---

## Step 11 — Deploy Merchant Dashboard to Firebase Hosting

- **Required Variables:** `VITE_API_BASE_URL`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, gitignored `infrastructure/firebase/.firebaserc` mapped to staging `merchant` site.
- **Commands:**

  ```bash
  # Build with staging Vite env vars (never commit .env.staging with real keys)
  VITE_API_BASE_URL="${STAGING_API_URL}" \
  VITE_FIREBASE_API_KEY="<STAGING_FIREBASE_WEB_API_KEY>" \
  VITE_FIREBASE_AUTH_DOMAIN="<STAGING_FIREBASE_AUTH_DOMAIN>" \
  VITE_FIREBASE_PROJECT_ID="${STAGING_PROJECT_ID}" \
  VITE_FIREBASE_APP_ID="<STAGING_FIREBASE_APP_ID>" \
    pnpm --filter @selvanta/merchant build

  firebase deploy --only hosting:merchant --config infrastructure/firebase/firebase.json --project staging
  ```

- **Expected Output:** Firebase Hosting publishes `apps/merchant/dist` to `https://<staging-merchant-site>.web.app` with SPA rewrite and security headers.
- **Rollback:** `firebase hosting:rollback --site <staging-merchant-site> --project staging` (or re-release previous version in Firebase Console).

---

## Step 12 — Deploy Super Admin Dashboard to Firebase Hosting

- **Required Variables:** Same staging `VITE_API_BASE_URL` and `VITE_FIREBASE_*` values; staging `admin` Hosting target in `.firebaserc`.
- **Commands:**

  ```bash
  VITE_API_BASE_URL="${STAGING_API_URL}" \
  VITE_FIREBASE_API_KEY="<STAGING_FIREBASE_WEB_API_KEY>" \
  VITE_FIREBASE_AUTH_DOMAIN="<STAGING_FIREBASE_AUTH_DOMAIN>" \
  VITE_FIREBASE_PROJECT_ID="${STAGING_PROJECT_ID}" \
  VITE_FIREBASE_APP_ID="<STAGING_FIREBASE_APP_ID>" \
    pnpm --filter @selvanta/admin build

  firebase deploy --only hosting:admin --config infrastructure/firebase/firebase.json --project staging
  ```

  _(Optional: also deploy `hosting:marketing` rewrite to `selvanta-marketing` once verified.)_

- **Expected Output:** Super-Admin SPA loads at `https://<staging-admin-site>.web.app` and authenticates staging Super-Admin email.
- **Rollback:** `firebase hosting:rollback --site <staging-admin-site> --project staging`.

---

## Step 13 — Configure Cloud Scheduler Jobs

- **Required Variables:** `STAGING_API_URL`, `STAGING_PROJECT_ID`, `REGION`.
- **Commands:**

  ```bash
  gcloud scheduler jobs create http selvanta-staging-expire-reservations \
    --location="$REGION" --schedule="* * * * *" \
    --uri="${STAGING_API_URL}/api/v1/internal/jobs/expire-reservations" \
    --http-method="POST" --headers="Content-Type=application/json" \
    --message-body='{"limit":50}' \
    --oidc-service-account-email="selvanta-scheduler@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --oidc-token-audience="${STAGING_API_URL}" \
    --attempt-deadline="30s" --max-retry-attempts=3

  gcloud scheduler jobs create http selvanta-staging-process-outbox \
    --location="$REGION" --schedule="* * * * *" \
    --uri="${STAGING_API_URL}/api/v1/internal/jobs/process-outbox" \
    --http-method="POST" --headers="Content-Type=application/json" \
    --message-body='{"limit":25}' \
    --oidc-service-account-email="selvanta-scheduler@${STAGING_PROJECT_ID}.iam.gserviceaccount.com" \
    --oidc-token-audience="${STAGING_API_URL}" \
    --attempt-deadline="60s" --max-retry-attempts=3
  ```

- **Expected Output:** Manual `gcloud scheduler jobs run` returns HTTP `200` in Cloud Scheduler history and logs structured completion in Cloud Logging; unauthenticated `POST` returns `401`.
- **Rollback:** `gcloud scheduler jobs pause <JOB_NAME> --location="$REGION"`.

---

## Step 14 — Configure CORS, Firebase Authorized Domains, Razorpay Test Webhook & Tenant Mapping

- **Actions:**
  1. Update `selvanta-api` env vars (`APP_URL`, `MERCHANT_APP_URL`, `ADMIN_APP_URL`, `STOREFRONT_URL`, `MEDIA_PUBLIC_BASE_URL`, `INTERNAL_JOBS_OIDC_AUDIENCE`) to exact final HTTPS staging URLs.
  2. In Firebase Console -> Authentication -> Settings -> **Authorized domains**, add the staging `merchant` and `admin` Firebase Hosting hostnames.
  3. In **Razorpay Dashboard (Test Mode ONLY)** -> Webhooks -> add `https://<STAGING_API_URL>/api/v1/webhooks/razorpay` with the staging webhook secret (`selvanta-staging-razorpay-webhook-secret`) subscribing to `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.
  4. For staging storefront E2E testing, map one verified test `store_domains` row matching the staging storefront hostname (or a staging subdomain if configured; **do NOT touch production DNS**).
- **Expected Output:** Browser `OPTIONS` preflight from Merchant & Admin origins returns `Access-Control-Allow-Origin`; arbitrary origins are omitted; Razorpay test webhook pings return `200`.
- **Rollback:** Revert Cloud Run env revision or disable Razorpay test webhook.

---

## Step 15 — Final Route & Endpoint Smoke Verification

- **Commands & Checks:**
  1. `GET ${STAGING_API_URL}/health` -> `200`, `GET ${STAGING_API_URL}/ready` -> `200`.
  2. `POST ${STAGING_API_URL}/api/v1/internal/jobs/expire-reservations` (without credentials) -> `401`.
  3. Open `STAGING_MARKETING_URL`, `STAGING_MERCHANT_URL`, `STAGING_ADMIN_URL`, `STAGING_STOREFRONT_URL` in browser -> zero console/CORS errors.
  4. Proceed to execute the full `documentation/STAGING_E2E_TEST_PLAN.md` checklist.
- **Rollback:** If any critical smoke check fails, pause Cloud Scheduler jobs and roll back the affected Cloud Run revision or Firebase Hosting site immediately.
