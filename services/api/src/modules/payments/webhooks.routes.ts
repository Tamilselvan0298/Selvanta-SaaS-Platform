import type { PrismaClient } from "@prisma/client";
import { Router, type Request } from "express";
import { processRazorpayWebhook } from "./payments.service.js";

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export function createWebhooksRouter(
  db: PrismaClient,
  razorpayWebhookSecretOverride?: string,
): Router {
  const router = Router();

  router.post("/razorpay", async (req: RawBodyRequest, res, next) => {
    try {
      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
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
        rawBody,
        signature,
        eventId,
        (req.body ?? {}) as Record<string, unknown>,
        razorpayWebhookSecretOverride,
      );

      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
