# SELVANTA — Deployment Strategy

> **Important:** No production, staging, or paid cloud resources are provisioned during the foundation scaffold phase.

## Environments

- **Development:** Local PostgreSQL + Firebase dev project (to be created in Sprint 1 with approval).
- **Staging:** Isolated GCP/Firebase project deployed via GitHub Actions from the `development` branch.
- **Production:** Isolated GCP/Firebase project deployed only after automated tests, migration review, tenant isolation verification, and staging sign-off.

## Hosting Mapping

- `apps/marketing`, `apps/merchant`, `apps/admin` -> Firebase Hosting (multi-site targets)
- `apps/storefront`, `services/api` -> Google Cloud Run
- PostgreSQL -> Google Cloud SQL
- Media -> Google Cloud Storage
- Background jobs -> Google Cloud Tasks
