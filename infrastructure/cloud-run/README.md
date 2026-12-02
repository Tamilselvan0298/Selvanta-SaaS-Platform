# Google Cloud Run — Service Sizing, Probes & Proxy Configuration

> **Note:** No real Cloud Run services are deployed or provisioned automatically. Use this specification when staging/production deployment is approved.

## 1. Service Topology & Recommended Sizing

| Service                                | Dockerfile                   | Region        |         CPU          |        Memory        | Concurrency |     Min / Max Instances     | Timeout |
| :------------------------------------- | :--------------------------- | :------------ | :------------------: | :------------------: | :---------: | :-------------------------: | :-----: |
| **API (`selvanta-api`)**               | `services/api/Dockerfile`    | `asia-south1` | 1 vCPU (2 vCPU prod) | 512 MiB (1 GiB prod) |     40      | Staging `0/4` · Prod `1/10` |   60s   |
| **Storefront (`selvanta-storefront`)** | `apps/storefront/Dockerfile` | `asia-south1` |        1 vCPU        |       512 MiB        |     80      | Staging `0/4` · Prod `1/10` |   30s   |
| **Marketing (`selvanta-marketing`)**   | `apps/marketing/Dockerfile`  | `asia-south1` |        1 vCPU        |       512 MiB        |     80      | Staging `0/2` · Prod `0/5`  |   30s   |

> Setting `min-instances=1` on `selvanta-api` and `selvanta-storefront` in production eliminates cold starts during Razorpay checkout/webhook callbacks and keeps Prisma connection pools warm.

## 2. Health & Readiness Probes (`selvanta-api`)

- **Liveness Probe:** `GET /health` (fast process-alive check, zero DB dependency; `periodSeconds=30`, `timeoutSeconds=5`).
- **Startup & Readiness Probe:** `GET /ready` (verifies `SELECT 1` against Cloud SQL PostgreSQL AND `PING` against Redis/Cloud Memorystore; returns `503` during graceful `SIGTERM` drain or dependency outage; `periodSeconds=10`, `timeoutSeconds=5`, `failureThreshold=3`).

## 3. Graceful Shutdown (`SIGTERM`)

Cloud Run sends `SIGTERM` and allows up to 10 seconds (configurable) before `SIGKILL`:

1. `server.ts` immediately flips readiness state to `draining` so `/ready` returns `503`.
2. Stops accepting new TCP connections (`server.close()`) while allowing in-flight requests to finish.
3. Stops local sweeper timer (if enabled in dev), closes Redis rate-limit client (`quit()`), and calls `prisma.$disconnect()`.
4. Exits with code `0` cleanly (bounded hard exit timeout at 25s).

## 4. Proxy Safety (`TRUST_PROXY_HOPS`)

- Cloud Run places **1** Google Front End (GFE) reverse proxy hop in front of each container (`X-Forwarded-For: <client-ip>, <lb-ip>`).
- Set **`TRUST_PROXY_HOPS=1`** in staging and production (never `trust proxy = true`, and never `0` in production).
- Express resolves `req.ip` strictly from the rightmost trusted hop; raw `X-Forwarded-For` headers are never parsed manually.
- If you add Cloud Armor / External HTTPS Load Balancer in front of Cloud Run, verify the exact hop count before updating `TRUST_PROXY_HOPS` (typically `1` or `2`).

## 5. Secrets & Workload Identity

- Attach a dedicated least-privilege service account `selvanta-api@<PROJECT_ID>.iam.gserviceaccount.com` with:
  - `roles/cloudsql.client`
  - `roles/secretmanager.secretAccessor` (scoped per secret)
  - `roles/storage.objectAdmin` (scoped to `gs://selvanta-<env>-media`)
  - `roles/iam.serviceAccountTokenCreator` (on itself for V4 signed URLs)
- Mount all secrets via `--set-secrets` from Google Secret Manager (never plain `--set-env-vars` and never static JSON key files).
- Attach Direct VPC Egress (or Serverless VPC Access Connector) for private IP Cloud SQL and Cloud Memorystore Redis.
