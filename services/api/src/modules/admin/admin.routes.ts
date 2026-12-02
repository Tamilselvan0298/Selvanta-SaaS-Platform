import type { PrismaClient } from "@prisma/client";
import { uuidSchema } from "@selvanta/validation";
import express, { Router, type NextFunction, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { getPlatformAdminEmails } from "../../config/env.js";
import type { RazorpayReconciliationDeps } from "../../integrations/razorpay/index.js";
import type { AuthenticatedRequest } from "../../middleware/authenticate.js";
import { AppError } from "../../middleware/error-handler.js";
import { validateBody } from "../../middleware/validate.js";
import {
  getAdminPlatformOverview,
  listAdminAuditLogs,
  listAdminStores,
  updateAdminStoreStatus,
} from "./admin.service.js";
import {
  approveReconciliationAttestation,
  getAttestationEvidenceForReview,
  getPaymentReconciliationSummary,
  MAX_RECONCILIATION_EVIDENCE_BYTES,
  rejectReconciliationAttestation,
  submitReconciliationAttestation,
  type ReviewerVerificationChecklistInput,
} from "./payment-reconciliation.service.js";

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

const submitAttestationBaseSchema = z.object({
  evidenceSource: z.enum(["RAZORPAY_DASHBOARD_EXPORT", "RAZORPAY_SUPPORT_CONFIRMATION"]),
  externalReferenceId: z.string().trim().min(3).max(200),
  proposedOutcome: z.enum(["CAPTURED_AND_REFUND_CONFIRMED", "DUPLICATE_ORDERS_ALL_RESOLVED"]),
  attestedProviderOrderIds: z.array(z.string().trim().min(1).max(64)).min(1).max(50),
  attestedNoOtherOrdersExist: z.boolean(),
  submissionNote: z.string().trim().min(20).max(2000),
  evidenceSubmittedMetadata: z.record(z.string(), z.unknown()),
});

const submitAttestationJsonSchema = submitAttestationBaseSchema.extend({
  evidenceFile: z.object({
    originalFilename: z.string().trim().min(1).max(180),
    mimeType: z.string().trim().min(3).max(120),
    contentBase64: z.string().min(1),
  }),
});

const approveAttestationSchema = z.object({
  confirmedSourceAuthentic: z.boolean(),
  confirmedEvidenceComplete: z.boolean(),
  verifiedRazorpayAccount: z.string().trim().min(1).max(160),
  verifiedReceiptExact: z.string().trim().min(1).max(120),
  verifiedSearchCriteria: z.string().trim().min(1).max(500),
  verifiedCoveredDateRangeStart: z.string().trim().min(1).max(64),
  verifiedCoveredDateRangeEnd: z.string().trim().min(1).max(64),
  verifiedPaginationAndCounts: z.object({
    totalReportedRecords: z.number().int().min(0),
    exportedRecordsCount: z.number().int().min(0),
    allPagesIncluded: z.boolean(),
  }),
  verifiedOriginalSupportDocument: z.boolean().optional(),
  verifiedSupportTicketId: z.string().trim().max(200).optional(),
  verifiedSupportSenderHeader: z.string().trim().max(300).optional(),
  verifiedSupportResponseTimestamp: z.string().trim().max(64).optional(),
  reviewNote: z.string().trim().min(1).max(2000),
});

const rejectAttestationSchema = z.object({
  confirmedSourceAuthentic: z.boolean(),
  confirmedEvidenceComplete: z.boolean(),
  reviewNote: z.string().trim().min(10).max(2000),
});

/**
 * Minimal zero-dependency RFC 7578 multipart/form-data parser for original evidence file uploads.
 */
function parseMultipartEvidenceUpload(
  contentType: string,
  body: Buffer,
): {
  fields: Record<string, string>;
  file?: { originalFilename: string; mimeType: string; contentBytes: Buffer };
} {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) {
    throw new AppError(400, "INVALID_MULTIPART", "Missing multipart boundary.");
  }

  const delimiter = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from("\r\n\r\n");
  const fields: Record<string, string> = {};
  let file: { originalFilename: string; mimeType: string; contentBytes: Buffer } | undefined;

  let cursor = body.indexOf(delimiter);
  while (cursor !== -1) {
    const partStart = cursor + delimiter.length;
    if (body.subarray(partStart, partStart + 2).toString("ascii") === "--") {
      break;
    }
    const contentStartAfterBoundary =
      body[partStart] === 0x0d && body[partStart + 1] === 0x0a ? partStart + 2 : partStart;
    const nextDelimiter = body.indexOf(delimiter, contentStartAfterBoundary);
    if (nextDelimiter === -1) break;

    const partBuf = body.subarray(contentStartAfterBoundary, nextDelimiter);
    const sepIndex = partBuf.indexOf(headerSep);
    if (sepIndex !== -1) {
      const headerText = partBuf.subarray(0, sepIndex).toString("utf8");
      let partData = partBuf.subarray(sepIndex + 4);
      if (
        partData.length >= 2 &&
        partData[partData.length - 2] === 0x0d &&
        partData[partData.length - 1] === 0x0a
      ) {
        partData = partData.subarray(0, partData.length - 2);
      }

      const nameMatch = /name="([^"]+)"/i.exec(headerText);
      const filenameMatch = /filename="([^"]*)"/i.exec(headerText);
      const partMimeMatch = /^content-type:\s*([^\r\n]+)/im.exec(headerText);
      const fieldName = nameMatch?.[1];

      if (fieldName && filenameMatch) {
        file = {
          originalFilename: filenameMatch[1] || "evidence.bin",
          mimeType: partMimeMatch?.[1]?.trim() || "application/octet-stream",
          contentBytes: Buffer.from(partData),
        };
      } else if (fieldName) {
        fields[fieldName] = partData.toString("utf8");
      }
    }

    cursor = nextDelimiter;
  }

  return { fields, file };
}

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
  reconciliationDeps?: RazorpayReconciliationDeps,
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

  // Payment Reconciliation — Read summary, attestations, and immutable logs
  router.get(
    "/stores/:storeId/payments/:paymentId/reconciliation",
    authenticate,
    requirePlatformAdmin,
    async (req, res, next) => {
      try {
        const parsedStoreId = uuidSchema.safeParse(req.params.storeId);
        const parsedPaymentId = uuidSchema.safeParse(req.params.paymentId);
        if (!parsedStoreId.success || !parsedPaymentId.success) {
          throw new AppError(400, "INVALID_ID", "Store ID and Payment ID must be valid UUIDs.");
        }
        const summary = await getPaymentReconciliationSummary(
          db,
          parsedStoreId.data,
          parsedPaymentId.data,
        );
        res.status(200).json({ success: true, data: summary });
      } catch (error) {
        next(error);
      }
    },
  );

  // Payment Reconciliation Step 1 — Submit attestation + original retained evidence (multipart/form-data OR JSON base64)
  router.post(
    "/stores/:storeId/payments/:paymentId/reconciliation/attestations",
    authenticate,
    requirePlatformAdmin,
    express.raw({
      type: "multipart/form-data",
      limit: MAX_RECONCILIATION_EVIDENCE_BYTES + 1024 * 1024,
    }),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsedStoreId = uuidSchema.safeParse(req.params.storeId);
        const parsedPaymentId = uuidSchema.safeParse(req.params.paymentId);
        if (!parsedStoreId.success || !parsedPaymentId.success) {
          throw new AppError(400, "INVALID_ID", "Store ID and Payment ID must be valid UUIDs.");
        }

        const contentType = req.header("content-type") ?? "";
        let parsedInput: Parameters<typeof submitReconciliationAttestation>[3];

        if (contentType.toLowerCase().startsWith("multipart/form-data")) {
          if (!Buffer.isBuffer(req.body)) {
            throw new AppError(400, "EVIDENCE_FILE_REQUIRED", "Multipart body is required.");
          }
          const multipart = parseMultipartEvidenceUpload(contentType, req.body);
          if (!multipart.file || multipart.file.contentBytes.length === 0) {
            throw new AppError(
              400,
              "EVIDENCE_FILE_REQUIRED",
              "An original retained evidence document file is required.",
            );
          }
          let rawPayload: unknown;
          if (multipart.fields.payload) {
            try {
              rawPayload = JSON.parse(multipart.fields.payload);
            } catch {
              throw new AppError(
                400,
                "INVALID_PAYLOAD_JSON",
                "Multipart payload field must be valid JSON.",
              );
            }
          } else {
            let parsedOrderIds: unknown = [];
            let parsedMetadata: unknown = {};
            try {
              parsedOrderIds = multipart.fields.attestedProviderOrderIds
                ? JSON.parse(multipart.fields.attestedProviderOrderIds)
                : [];
              parsedMetadata = multipart.fields.evidenceSubmittedMetadata
                ? JSON.parse(multipart.fields.evidenceSubmittedMetadata)
                : {};
            } catch {
              throw new AppError(
                400,
                "INVALID_PAYLOAD_JSON",
                "attestedProviderOrderIds and evidenceSubmittedMetadata must be valid JSON.",
              );
            }
            rawPayload = {
              evidenceSource: multipart.fields.evidenceSource,
              externalReferenceId: multipart.fields.externalReferenceId,
              proposedOutcome: multipart.fields.proposedOutcome,
              attestedProviderOrderIds: parsedOrderIds,
              attestedNoOtherOrdersExist: multipart.fields.attestedNoOtherOrdersExist === "true",
              submissionNote: multipart.fields.submissionNote,
              evidenceSubmittedMetadata: parsedMetadata,
            };
          }
          const validated = submitAttestationBaseSchema.safeParse(rawPayload);
          if (!validated.success) {
            throw new AppError(
              400,
              "VALIDATION_ERROR",
              validated.error.issues[0]?.message ?? "Invalid reconciliation attestation payload.",
            );
          }
          parsedInput = {
            ...validated.data,
            evidenceFile: multipart.file,
          };
        } else {
          const validated = submitAttestationJsonSchema.safeParse(req.body);
          if (!validated.success) {
            throw new AppError(
              400,
              "VALIDATION_ERROR",
              validated.error.issues[0]?.message ?? "Invalid reconciliation attestation payload.",
            );
          }
          const contentBytes = Buffer.from(validated.data.evidenceFile.contentBase64, "base64");
          parsedInput = {
            evidenceSource: validated.data.evidenceSource,
            externalReferenceId: validated.data.externalReferenceId,
            proposedOutcome: validated.data.proposedOutcome,
            attestedProviderOrderIds: validated.data.attestedProviderOrderIds,
            attestedNoOtherOrdersExist: validated.data.attestedNoOtherOrdersExist,
            submissionNote: validated.data.submissionNote,
            evidenceSubmittedMetadata: validated.data.evidenceSubmittedMetadata,
            evidenceFile: {
              originalFilename: validated.data.evidenceFile.originalFilename,
              mimeType: validated.data.evidenceFile.mimeType,
              contentBytes,
            },
          };
        }

        const created = await submitReconciliationAttestation(
          db,
          parsedStoreId.data,
          parsedPaymentId.data,
          parsedInput,
          {
            firebaseUid: req.auth!.firebaseUid,
            email: req.auth!.email!.trim().toLowerCase(),
            requestIp: req.ip ?? null,
          },
        );
        res.status(201).json({ success: true, data: created });
      } catch (error) {
        next(error);
      }
    },
  );

  // Payment Reconciliation Step 2 — Independent Reviewer downloads exact original retained evidence
  router.get(
    "/stores/:storeId/payments/:paymentId/reconciliation/attestations/:attestationId/evidence",
    authenticate,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsedStoreId = uuidSchema.safeParse(req.params.storeId);
        const parsedPaymentId = uuidSchema.safeParse(req.params.paymentId);
        const parsedAttestationId = uuidSchema.safeParse(req.params.attestationId);
        if (!parsedStoreId.success || !parsedPaymentId.success || !parsedAttestationId.success) {
          throw new AppError(
            400,
            "INVALID_ID",
            "Store, Payment, and Attestation IDs must be UUIDs.",
          );
        }

        const evidence = await getAttestationEvidenceForReview(
          db,
          parsedStoreId.data,
          parsedPaymentId.data,
          parsedAttestationId.data,
          {
            firebaseUid: req.auth!.firebaseUid,
            email: req.auth!.email!.trim().toLowerCase(),
            requestIp: req.ip ?? null,
          },
        );

        res.setHeader("Content-Type", evidence.mimeType);
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${evidence.originalFilename.replace(/"/g, "_")}"`,
        );
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Evidence-SHA256", evidence.sha256Hex);
        res.setHeader("X-Evidence-Inspected-At", evidence.inspectedAt);
        res.status(200).send(evidence.contentBytes);
      } catch (error) {
        next(error);
      }
    },
  );

  // Payment Reconciliation Step 3A — Independent Reviewer approves after inspecting evidence & live Razorpay verification
  router.post(
    "/stores/:storeId/payments/:paymentId/reconciliation/attestations/:attestationId/approve",
    authenticate,
    requirePlatformAdmin,
    validateBody(approveAttestationSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsedStoreId = uuidSchema.safeParse(req.params.storeId);
        const parsedPaymentId = uuidSchema.safeParse(req.params.paymentId);
        const parsedAttestationId = uuidSchema.safeParse(req.params.attestationId);
        if (!parsedStoreId.success || !parsedPaymentId.success || !parsedAttestationId.success) {
          throw new AppError(
            400,
            "INVALID_ID",
            "Store, Payment, and Attestation IDs must be UUIDs.",
          );
        }

        const approved = await approveReconciliationAttestation(
          db,
          parsedStoreId.data,
          parsedPaymentId.data,
          parsedAttestationId.data,
          req.body as ReviewerVerificationChecklistInput,
          {
            firebaseUid: req.auth!.firebaseUid,
            email: req.auth!.email!.trim().toLowerCase(),
            requestIp: req.ip ?? null,
          },
          reconciliationDeps,
        );
        res.status(200).json({ success: true, data: approved });
      } catch (error) {
        next(error);
      }
    },
  );

  // Payment Reconciliation Step 3B — Independent Reviewer rejects attestation (hold remains active)
  router.post(
    "/stores/:storeId/payments/:paymentId/reconciliation/attestations/:attestationId/reject",
    authenticate,
    requirePlatformAdmin,
    validateBody(rejectAttestationSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsedStoreId = uuidSchema.safeParse(req.params.storeId);
        const parsedPaymentId = uuidSchema.safeParse(req.params.paymentId);
        const parsedAttestationId = uuidSchema.safeParse(req.params.attestationId);
        if (!parsedStoreId.success || !parsedPaymentId.success || !parsedAttestationId.success) {
          throw new AppError(
            400,
            "INVALID_ID",
            "Store, Payment, and Attestation IDs must be UUIDs.",
          );
        }

        const rejected = await rejectReconciliationAttestation(
          db,
          parsedStoreId.data,
          parsedPaymentId.data,
          parsedAttestationId.data,
          req.body as z.infer<typeof rejectAttestationSchema>,
          {
            firebaseUid: req.auth!.firebaseUid,
            email: req.auth!.email!.trim().toLowerCase(),
            requestIp: req.ip ?? null,
          },
        );
        res.status(200).json({ success: true, data: rejected });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
