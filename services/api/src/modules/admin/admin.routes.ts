import type { PrismaClient } from "@prisma/client";
import { uuidSchema } from "@selvanta/validation";
import { Router, type NextFunction, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { getPlatformAdminEmails } from "../../config/env.js";
import type { AuthenticatedRequest } from "../../middleware/authenticate.js";
import { AppError } from "../../middleware/error-handler.js";
import { validateBody } from "../../middleware/validate.js";
import {
  getAdminPlatformOverview,
  listAdminAuditLogs,
  listAdminStores,
  updateAdminStoreStatus,
} from "./admin.service.js";

const updateAdminStoreStatusSchema = z.object({
  status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED"]),
});

const listAuditLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: uuidSchema.optional(),
  action: z.string().trim().min(1).max(64).optional(),
  actor: z.string().trim().min(1).max(160).optional(),
  targetStoreId: uuidSchema.optional(),
});

function createRequirePlatformAdmin(customAllowlist?: string[]): RequestHandler {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const allowedEmails =
      customAllowlist !== undefined
        ? new Set(customAllowlist.map((e) => e.trim().toLowerCase()).filter(Boolean))
        : getPlatformAdminEmails();

    if (allowedEmails.size === 0) {
      next(
        new AppError(
          503,
          "PLATFORM_ADMIN_NOT_CONFIGURED",
          "Platform super-admin allowlist (PLATFORM_ADMIN_EMAILS) is not configured on the server.",
        ),
      );
      return;
    }

    if (req.auth?.emailVerified !== true) {
      next(
        new AppError(
          403,
          "EMAIL_NOT_VERIFIED",
          "Platform administrator access requires a verified email address.",
        ),
      );
      return;
    }

    const email = req.auth.email?.trim().toLowerCase();
    if (!email || !allowedEmails.has(email)) {
      next(
        new AppError(
          403,
          "PLATFORM_ADMIN_REQUIRED",
          "You do not have platform super-admin privileges to access this resource.",
        ),
      );
      return;
    }

    next();
  };
}

export function createAdminRouter(
  db: PrismaClient,
  authenticate: RequestHandler,
  platformAdminEmails?: string[],
): Router {
  const router = Router();
  const requirePlatformAdmin = createRequirePlatformAdmin(platformAdminEmails);

  router.get("/overview", authenticate, requirePlatformAdmin, async (_req, res, next) => {
    try {
      const overview = await getAdminPlatformOverview(db);
      res.status(200).json({ success: true, data: overview });
    } catch (error) {
      next(error);
    }
  });

  router.get("/stores", authenticate, requirePlatformAdmin, async (_req, res, next) => {
    try {
      const stores = await listAdminStores(db);
      res.status(200).json({ success: true, data: stores });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/stores/:id/status",
    authenticate,
    requirePlatformAdmin,
    validateBody(updateAdminStoreStatusSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_STORE_ID", "Store ID must be a valid UUID.");
        }
        const body = req.body as z.infer<typeof updateAdminStoreStatusSchema>;
        const updated = await updateAdminStoreStatus(db, parsedId.data, body.status, {
          firebaseUid: req.auth!.firebaseUid,
          email: req.auth!.email!.trim().toLowerCase(),
          requestIp: req.ip ?? null,
        });
        res.status(200).json({ success: true, data: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  // Append-only audit trail (read-only; no edit/delete routes exist)
  router.get("/audit-logs", authenticate, requirePlatformAdmin, async (req, res, next) => {
    try {
      const parsedQuery = listAuditLogsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        throw new AppError(
          400,
          "INVALID_QUERY_PARAMS",
          parsedQuery.error.issues[0]?.message ?? "Invalid audit-log query parameters.",
        );
      }
      const page = await listAdminAuditLogs(db, parsedQuery.data);
      res.status(200).json({ success: true, data: page });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
