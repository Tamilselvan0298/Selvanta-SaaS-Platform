import type { PrismaClient, StoreStatus, User } from "@prisma/client";
import type { MemberRole } from "@selvanta/shared-types";
import { uuidSchema } from "@selvanta/validation";
import type { NextFunction, RequestHandler, Response } from "express";
import type { AuthenticatedRequest } from "./authenticate.js";

export interface TenantContext {
  storeId: string;
  role: MemberRole;
  membershipId: string;
  storeStatus: StoreStatus;
}

export interface TenantRequest extends AuthenticatedRequest {
  dbUser?: User;
  tenant?: TenantContext;
}

/**
 * Resolves the authenticated Firebase user to their PostgreSQL `users` record.
 * Never trusts client-supplied user IDs.
 */
export function createRequireDbUser(db: PrismaClient): RequestHandler {
  return async (req: TenantRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth?.firebaseUid) {
      res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication is required.",
        },
      });
      return;
    }

    try {
      const user = await db.user.findUnique({
        where: { firebaseUid: req.auth.firebaseUid },
      });

      if (!user) {
        res.status(403).json({
          success: false,
          error: {
            code: "USER_PROFILE_NOT_SYNCED",
            message: "User profile must be synced via POST /api/v1/auth/profile first.",
          },
        });
        return;
      }

      req.dbUser = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Verifies store membership and role directly against PostgreSQL `store_members`.
 * Never trusts client-supplied roles or store ownership claims.
 */
export function createRequireStoreRole(
  db: PrismaClient,
  allowedRoles: MemberRole[],
  storeIdParam = "id",
): RequestHandler {
  return async (req: TenantRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.dbUser) {
      res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authenticated user context is missing.",
        },
      });
      return;
    }

    const rawStoreId = req.params[storeIdParam];
    const parsedStoreId = uuidSchema.safeParse(rawStoreId);
    if (!parsedStoreId.success) {
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_STORE_ID",
          message: "Store identifier must be a valid UUID.",
        },
      });
      return;
    }

    try {
      const membership = await db.storeMember.findUnique({
        where: {
          storeId_userId: {
            storeId: parsedStoreId.data,
            userId: req.dbUser.id,
          },
        },
        include: {
          store: {
            select: {
              status: true,
            },
          },
        },
      });

      if (!membership) {
        res.status(403).json({
          success: false,
          error: {
            code: "STORE_ACCESS_DENIED",
            message: "You do not have access to this store.",
          },
        });
        return;
      }

      if (!allowedRoles.includes(membership.role)) {
        res.status(403).json({
          success: false,
          error: {
            code: "INSUFFICIENT_STORE_ROLE",
            message: "Your store role does not permit this action.",
          },
        });
        return;
      }

      // Block all merchant mutations on SUSPENDED stores while preserving read-only access
      // to orders, settings, billing, and subscription information.
      const isReadOnlyMethod = req.method === "GET" || req.method === "HEAD";
      if (!isReadOnlyMethod && membership.store.status === "SUSPENDED") {
        res.status(403).json({
          success: false,
          error: {
            code: "STORE_SUSPENDED",
            message:
              "This store is currently suspended. Changes are disabled; read-only access remains available. Contact SELVANTA support.",
          },
        });
        return;
      }

      req.tenant = {
        storeId: membership.storeId,
        role: membership.role,
        membershipId: membership.id,
        storeStatus: membership.store.status,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}
