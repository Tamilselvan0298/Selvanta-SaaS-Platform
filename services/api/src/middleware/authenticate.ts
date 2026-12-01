import type { NextFunction, Request, Response } from "express";
import { getFirebaseAdminAuth } from "../integrations/firebase/admin.js";

export interface AuthenticatedRequest extends Request {
  auth?: {
    firebaseUid: string;
    email?: string;
    phone?: string;
  };
}

/**
 * Verifies a Firebase ID token from the Authorization Bearer header.
 * Never trusts client-supplied roles; authorization is always resolved from PostgreSQL.
 */
export async function authenticate(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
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

  const token = authHeader.slice("Bearer ".length).trim();
  try {
    const decoded = await firebaseAuth.verifyIdToken(token);
    req.auth = {
      firebaseUid: decoded.uid,
      email: decoded.email,
      phone: decoded.phone_number,
    };
    next();
  } catch {
    res.status(401).json({
      success: false,
      error: {
        code: "INVALID_TOKEN",
        message: "Invalid or expired Firebase ID token.",
      },
    });
  }
}
