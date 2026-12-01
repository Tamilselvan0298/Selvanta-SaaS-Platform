import type { PrismaClient } from "@prisma/client";
import { syncUserProfileSchema, type SyncUserProfileInput } from "@selvanta/validation";
import { Router, type RequestHandler } from "express";
import type { AuthenticatedRequest } from "../../middleware/authenticate.js";
import { validateBody } from "../../middleware/validate.js";
import {
  getCurrentUserWithMemberships,
  getUserPermissions,
  revokeUserSession,
  syncUserProfile,
} from "./auth.service.js";

export function createAuthRouter(db: PrismaClient, authenticate: RequestHandler): Router {
  const router = Router();

  router.post(
    "/profile",
    authenticate,
    validateBody(syncUserProfileSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await syncUserProfile(db, req.auth!, req.body as SyncUserProfileInput);
        res.status(result.created ? 201 : 200).json({
          success: true,
          data: result.user,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/me", authenticate, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = await getCurrentUserWithMemberships(db, req.auth!.firebaseUid);
      res.status(200).json({
        success: true,
        data: user,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/permissions", authenticate, async (req: AuthenticatedRequest, res, next) => {
    try {
      const permissions = await getUserPermissions(db, req.auth!.firebaseUid);
      res.status(200).json({
        success: true,
        data: permissions,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/logout", authenticate, async (req: AuthenticatedRequest, res, next) => {
    try {
      await revokeUserSession(req.auth!.firebaseUid);
      res.status(200).json({
        success: true,
        data: { loggedOut: true },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
