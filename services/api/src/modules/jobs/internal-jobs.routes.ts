import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { Router, type NextFunction, type Request, type Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { EmailSender } from "../../integrations/email/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { sweepExpiredInventoryReservations } from "../inventory/reservations.service.js";
import { processPendingOutboxEvents } from "../outbox/outbox.service.js";

export interface InternalJobOidcVerifier {
  verifyIdToken(
    token: string,
    audience: string,
  ): Promise<{ email?: string; emailVerified?: boolean }>;
}

export interface InternalJobsRouterOptions {
  authToken?: string;
  oidcAudience?: string;
  oidcServiceAccountEmail?: string;
  oidcVerifier?: InternalJobOidcVerifier;
  emailSender?: EmailSender;
}

const defaultOAuthClient = new OAuth2Client();

const defaultOidcVerifier: InternalJobOidcVerifier = {
  async verifyIdToken(token: string, audience: string) {
    const ticket = await defaultOAuthClient.verifyIdToken({
      idToken: token,
      audience,
    });
    const payload = ticket.getPayload();
    return {
      email: payload?.email,
      emailVerified: payload?.email_verified,
    };
  },
};

function timingSafeTokenMatch(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Authenticates Cloud Scheduler / Cloud Tasks / internal ops invocations via EITHER:
 * 1. Google Cloud OIDC ID token (`Authorization: Bearer <jwt>`) verified for exact audience & service account email; OR
 * 2. Secret Manager shared bearer token (`x-internal-job-token`) verified in constant time.
 * Always fails closed when unconfigured or invalid.
 */
export function createInternalJobAuthMiddleware(options: InternalJobsRouterOptions = {}) {
  const verifier = options.oidcVerifier ?? defaultOidcVerifier;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const configuredToken = (options.authToken ?? env.INTERNAL_JOBS_AUTH_TOKEN)?.trim() ?? "";
      const oidcAudience = (options.oidcAudience ?? env.INTERNAL_JOBS_OIDC_AUDIENCE)?.trim() ?? "";
      const oidcSaEmail =
        (options.oidcServiceAccountEmail ?? env.INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL)
          ?.trim()
          .toLowerCase() ?? "";

      const hasTokenAuth = configuredToken.length >= 16;
      const hasOidcAuth = oidcAudience.length > 0 && oidcSaEmail.length > 0;

      if (!hasTokenAuth && !hasOidcAuth) {
        throw new AppError(
          503,
          "INTERNAL_JOBS_NOT_CONFIGURED",
          "Internal scheduled job authentication is not configured on this server.",
        );
      }

      // Path 1: Timing-safe shared token (x-internal-job-token)
      const providedToken = req.header("x-internal-job-token")?.trim() ?? "";
      if (hasTokenAuth && providedToken.length > 0) {
        if (timingSafeTokenMatch(configuredToken, providedToken)) {
          next();
          return;
        }
        throw new AppError(401, "UNAUTHORIZED_INTERNAL_JOB", "Invalid internal job token.");
      }

      // Path 2: Google Cloud Scheduler / Cloud Tasks OIDC Bearer JWT
      const authHeader = req.header("authorization")?.trim() ?? "";
      if (hasOidcAuth && authHeader.toLowerCase().startsWith("bearer ")) {
        const jwt = authHeader.slice(7).trim();
        if (!jwt) {
          throw new AppError(401, "UNAUTHORIZED_INTERNAL_JOB", "Missing OIDC bearer token.");
        }
        let verified: { email?: string; emailVerified?: boolean };
        try {
          verified = await verifier.verifyIdToken(jwt, oidcAudience);
        } catch {
          throw new AppError(401, "UNAUTHORIZED_INTERNAL_JOB", "Invalid OIDC ID token.");
        }
        if (
          verified.emailVerified !== true ||
          (verified.email ?? "").trim().toLowerCase() !== oidcSaEmail
        ) {
          throw new AppError(
            403,
            "FORBIDDEN_INTERNAL_JOB",
            "OIDC token identity is not authorized to invoke internal jobs.",
          );
        }
        next();
        return;
      }

      throw new AppError(
        401,
        "UNAUTHORIZED_INTERNAL_JOB",
        "Missing internal job authentication credentials.",
      );
    } catch (error) {
      next(error);
    }
  };
}

export function createInternalJobsRouter(
  db: PrismaClient,
  options: InternalJobsRouterOptions = {},
): Router {
  const router = Router();
  const requireInternalJobAuth = createInternalJobAuthMiddleware(options);

  router.use(requireInternalJobAuth);

  /**
   * POST /api/v1/internal/jobs/expire-reservations
   * Designed for Google Cloud Scheduler invocation (every 1 minute).
   * Preserves canonical lock hierarchy (Level 3 -> 4 -> 5 -> 6) and is safe under concurrent calls & retries.
   */
  router.post("/expire-reservations", async (req, res, next) => {
    const startedAt = Date.now();
    try {
      const rawLimit = Number(req.body?.limit ?? req.query.limit ?? 50);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(200, Math.floor(rawLimit)))
        : 50;
      const result = await sweepExpiredInventoryReservations(db, limit);
      const durationMs = Date.now() - startedAt;

      logger.info(
        { job: "expire-reservations", limit, durationMs, ...result },
        "Internal scheduled reservation expiry job completed",
      );

      res.status(200).json({
        success: true,
        data: {
          ...result,
          durationMs,
        },
      });
    } catch (error) {
      logger.error(
        { job: "expire-reservations", durationMs: Date.now() - startedAt, err: error },
        "Internal scheduled reservation expiry job failed",
      );
      next(error);
    }
  });

  /**
   * POST /api/v1/internal/jobs/process-outbox
   * Designed for Google Cloud Scheduler / Cloud Tasks worker invocation.
   * Claims eligible outbox_events via FOR UPDATE SKIP LOCKED + claim_token fencing.
   */
  router.post("/process-outbox", async (req, res, next) => {
    const startedAt = Date.now();
    try {
      const rawLimit = Number(req.body?.limit ?? req.query.limit ?? 20);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(100, Math.floor(rawLimit)))
        : 20;
      const result = await processPendingOutboxEvents(db, {
        limit,
        emailSender: options.emailSender,
      });
      const durationMs = Date.now() - startedAt;

      logger.info(
        { job: "process-outbox", limit, durationMs, ...result },
        "Internal scheduled outbox processor job completed",
      );

      res.status(200).json({
        success: true,
        data: {
          ...result,
          durationMs,
        },
      });
    } catch (error) {
      logger.error(
        { job: "process-outbox", durationMs: Date.now() - startedAt, err: error },
        "Internal scheduled outbox processor job failed",
      );
      next(error);
    }
  });

  return router;
}
