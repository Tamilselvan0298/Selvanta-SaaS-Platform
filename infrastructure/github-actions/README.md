# GitHub Actions CI/CD & Workload Identity Federation (OIDC) Guide

## 1. Workflows

- **`.github/workflows/ci.yml`** (runs on push/PR to `main` & `development`):
  - Installs dependencies with `--frozen-lockfile`.
  - Spins up an ephemeral PostgreSQL 16 service container, validates `schema.prisma`, applies migrations `001`–`014` to CI `selvanta_test`, and runs the complete real-PostgreSQL API test suite.
  - Runs `pnpm build`, `pnpm typecheck`, `pnpm lint`, and `pnpm format:check`.
  - Runs dependency audit & secret-leak scanning (blocks committed private keys or `rzp_live_*` keys).
  - Validates Docker builds for `services/api/Dockerfile`, `apps/storefront/Dockerfile`, and `apps/marketing/Dockerfile` (`push: false`).
- **`.github/workflows/deploy-staging.yml`** (manual `workflow_dispatch` ONLY):
  - Requires typing `deploy-staging` AND GitHub protected environment approval (`staging`).
  - Authenticates via **GitHub OIDC -> Google Workload Identity Federation** (`google-github-actions/auth@v2`). **Zero service account JSON keys** are ever stored in GitHub Secrets.
  - Never deploys to production and never runs database migrations automatically.

## 2. Setting Up Protected Environments & Workload Identity Federation (When Approved)

1. In GitHub Repository Settings -> **Environments**, create `staging` and `production` with **Required Reviewers** enabled and branch deployment restrictions (`main` only for `production`).
2. In Google Cloud IAM, create a Workload Identity Pool & OIDC Provider scoped strictly to this GitHub repository (`attribute.repository == "<ORG>/<REPO>"`).
3. Configure non-secret **GitHub Environment Variables** (no JSON keys!):
   - `GCP_WIF_PROVIDER`: `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-pool/providers/github-oidc`
   - `GCP_DEPLOY_SERVICE_ACCOUNT`: `selvanta-deployer@<PROJECT_ID>.iam.gserviceaccount.com`
   - `GCP_PROJECT_ID`: `<PROJECT_ID>`
   - `GCP_REGION`: `asia-south1`
   - `GAR_REPOSITORY`: `selvanta`
4. Keep production database migrations (`prisma migrate deploy` as `selvanta_migrator`) as a **separate, manually triggered Cloud Run Job** executed only after a verified Cloud SQL pre-migration backup.
