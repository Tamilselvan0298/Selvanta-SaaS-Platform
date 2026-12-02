import type { PrismaClient } from "@prisma/client";
import { Router, type Request } from "express";
import { AppError } from "../../middleware/error-handler.js";
import type { SubscriptionServiceDeps } from "../subscriptions/subscriptions.service.js";
import { processRazorpayWebhook } from "./payments.service.js";

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export function createWebhooksRouter(
  db: PrismaClient,
  razorpayWebhookSecretOverride?: string,
  subscriptionDeps?: SubscriptionServiceDeps,
): Router {
  const router = Router();

  router.post("/razorpay", async (req: RawBodyRequest, res, next) => {
    try {
      // Strictly require the exact unparsed raw request body captured before JSON parsing.
      // NEVER fall back to re-serializing req.body with JSON.stringify!
      if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
        throw new AppError(
          400,
          "MISSING_RAW_WEBHOOK_BODY",
          "Webhook signature verification requires the exact raw request body.",
        );
      }

      const signature =
        typeof req.headers["x-razorpay-signature"] === "string"
          ? req.headers["x-razorpay-signature"]
          : undefined;
      const eventId =
        typeof req.headers["x-razorpay-event-id"] === "string"
          ? req.headers["x-razorpay-event-id"]
          : undefined;

      const result = await processRazorpayWebhook(
        db,
        req.rawBody,
        signature,
        eventId,
        (req.body ?? {}) as Record<string, unknown>,
        razorpayWebhookSecretOverride,
        subscriptionDeps,
      );

      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
