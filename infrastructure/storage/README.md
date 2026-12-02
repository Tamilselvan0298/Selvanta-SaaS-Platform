# Google Cloud Storage — Private Media Bucket Configuration

> **Note:** No real GCS buckets are provisioned automatically. Local development and tests retain `./uploads` or injected mock adapters.

## 1. Security Baseline

- **Private Bucket by Default:** Enable **Public Access Prevention (`enforced`)** and **Uniform Bucket-Level Access (`uniform`)**. Never grant `allUsers` or `allAuthenticatedUsers` read access.
- **No Static Service Account JSON Keys:** Cloud Run authenticates to GCS via its attached **Service Identity (Application Default Credentials)**.
- **IAM Roles for Cloud Run API Service Account (`selvanta-api@<PROJECT>.iam.gserviceaccount.com`):**
  - `roles/storage.objectAdmin` scoped strictly to the media bucket (`gs://selvanta-<env>-media`).
  - `roles/iam.serviceAccountTokenCreator` on itself (required by `@google-cloud/storage` to call IAM `signBlob` for V4 signed URLs without private key files).
- **Object Naming Convention:** `stores/<storeUuid>/<purpose>-<randomUuid>.<ext>` (validated against strict allowlist + magic bytes; SVG/HTML/scripts blocked).

## 2. Delivery Model (Non-Expiring Storefront URLs + Private Bucket)

1. `POST /api/v1/stores/:id/uploads` validates magic bytes, claimed MIME type, optional file extension, and 5 MB max size, uploads privately to GCS, and returns:
   `https://api.selvanta.in/api/v1/media/<storeId>/<filename>`
2. `GET /api/v1/media/:storeId/:filename` validates path parameters against traversal and delivers the asset safely:
   - On GCS: generates a short-lived V4 signed URL (`GCS_SIGNED_URL_TTL_SECONDS`, default `3600s`) and responds with `302 Found` (`Cache-Control: private, max-age=300`), or falls back to authenticated streaming if signed URL generation is disabled/unavailable.
   - Locally: streams from `./uploads/<storeId>/<filename>` with `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: cross-origin` (existing `/uploads/:storeId/:filename` URLs remain supported in local dev).
3. `DELETE /api/v1/stores/:id/uploads/:filename` (authenticated `OWNER`/`ADMIN`/`MANAGER`) deletes tenant-owned media cleanly.

## 3. Recommended Bucket Setup Commands (Run When Approved)

```bash
gcloud storage buckets create "gs://selvanta-staging-media" \
  --project="<STAGING_PROJECT_ID>" \
  --location="asia-south1" \
  --uniform-bucket-level-access \
  --public-access-prevention

gcloud storage buckets add-iam-policy-binding "gs://selvanta-staging-media" \
  --member="serviceAccount:selvanta-api@<STAGING_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"
```
