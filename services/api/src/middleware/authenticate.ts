import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getFirebaseAdminAuth } from "../integrations/firebase/admin.js";

export interface VerifiedAuthIdentity {
  firebaseUid: string;
  email?: string;
  emailVerified?: boolean;
  phone?: string;
  name?: string;
}

export type TokenVerifier = (idToken: string) => Promise<VerifiedAuthIdentity>;

export interface AuthenticatedRequest extends Request {
  auth?: VerifiedAuthIdentity;
}

/**
 * Verifies a Firebase ID token from the Authorization Bearer header.
 * Never trusts client-supplied roles or user/store IDs; authorization is resolved from PostgreSQL.
 */
export function createAuthenticateMiddleware(customVerifier?: TokenVerifier): RequestHandler {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Missing or malformed Authorization header.",
        },
      });
      return;
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Bearer token must not be empty.",
        },
      });
      return;
    }

    if (customVerifier) {
      try {
        req.auth = await customVerifier(token);
        next();
      } catch {
        res.status(401).json({
          success: false,
          error: {
            code: "INVALID_TOKEN",
            message: "Invalid or expired authentication token.",
          },
        });
      }
      return;
    }

    const firebaseAuth = getFirebaseAdminAuth();
    if (!firebaseAuth) {
      res.status(503).json({
        success: false,
        error: {
          code: "AUTH_NOT_CONFIGURED",
          message: "Firebase Authentication is not configured in this environment.",
        },
      });
      return;
    }

    try {
      const decoded = await firebaseAuth.verifyIdToken(token, true);
      req.auth = {
        firebaseUid: decoded.uid,
        email: decoded.email,
        emailVerified: Boolean(decoded.email_verified),
        phone: decoded.phone_number,
        name: typeof decoded.name === "string" ? decoded.name : undefined,
      };
      next();
    } catch {
      res.status(401).json({
        success: false,
        error: {
          code: "INVALID_TOKEN",
          message: "Invalid, expired, or revoked Firebase ID token.",
        },
      });
    }
  };
}

export const authenticate = createAuthenticateMiddleware();
