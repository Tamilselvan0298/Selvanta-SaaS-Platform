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
  listAdminStores,
  updateAdminStoreStatus,
} from "./admin.service.js";

const updateAdminStoreStatusSchema = z.object({
  status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED"]),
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

    const email = req.auth?.email?.trim().toLowerCase();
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
    async (req, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_STORE_ID", "Store ID must be a valid UUID.");
        }
        const body = req.body as z.infer<typeof updateAdminStoreStatusSchema>;
        const updated = await updateAdminStoreStatus(db, parsedId.data, body.status);
        res.status(200).json({ success: true, data: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
