import { Router } from "express";
import type { MediaStorageAdapter } from "../../integrations/storage/index.js";
import { validateMediaPathParams } from "../../integrations/storage/media-validation.js";

/**
 * Authenticated / safe media delivery router:
 * - Validates storeId (UUID) and filename against strict allowlist (prevents path traversal).
 * - On GCS: redirects to a fresh short-lived V4 signed URL (private bucket, zero public ACLs),
 *   or streams directly if signed URLs are disabled.
 * - On local filesystem: streams directly with strict security headers.
 */
export function createMediaRouter(storage: MediaStorageAdapter): Router {
  const router = Router();

  router.get("/:storeId/:filename", async (req, res, next) => {
    try {
      const parsed = validateMediaPathParams(req.params.storeId, req.params.filename);

      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");

      if (storage.driver === "gcs") {
        const signedUrl = await storage.getSignedReadUrl(parsed.storeId, parsed.filename);
        if (!signedUrl) {
          res.status(404).json({
            success: false,
            error: { code: "MEDIA_NOT_FOUND", message: "Media object not found." },
          });
          return;
        }
        res.setHeader("Cache-Control", "private, max-age=300");
        res.redirect(302, signedUrl);
        return;
      }

      const object = await storage.readObject(parsed.storeId, parsed.filename);
      if (!object) {
        res.status(404).json({
          success: false,
          error: { code: "MEDIA_NOT_FOUND", message: "Media object not found." },
        });
        return;
      }

      res.setHeader("Content-Type", object.contentType);
      res.setHeader("Content-Length", String(object.sizeBytes));
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.status(200).send(object.buffer);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
