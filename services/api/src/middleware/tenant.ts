import type { MemberRole } from "@selvanta/shared-types";
import type { NextFunction, Response } from "express";
import type { AuthenticatedRequest } from "./authenticate.js";

export interface TenantRequest extends AuthenticatedRequest {
  tenant?: {
    storeId: string;
    role: MemberRole;
  };
}

/**
 * Tenant isolation guard placeholder for Sprint 1.
 * Will resolve store membership and role directly from PostgreSQL (`store_members`)
 * and reject unauthorized cross-store access with 403.
 */
export function requireStoreRole(_allowedRoles: MemberRole[]) {
  return (_req: TenantRequest, res: Response, _next: NextFunction): void => {
    res.status(501).json({
      success: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Tenant membership verification will be implemented in Sprint 1.",
      },
    });
  };
}
