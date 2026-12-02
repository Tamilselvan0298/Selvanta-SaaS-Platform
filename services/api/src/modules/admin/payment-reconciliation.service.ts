import crypto from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  ReconciliationEvidenceSource,
  ReconciliationResolutionOutcome,
} from "@prisma/client";
import {
  fetchRazorpayOrderById,
  fetchRazorpayOrderPayments,
  fetchRazorpayOrdersByReceipt,
  fetchRazorpayPaymentRefunds,
  parseRazorpayOrderResult,
  parseRazorpayPaymentDetail,
  parseRazorpayRefundDetail,
  type RazorpayPaymentDetail,
  type RazorpayReconciliationDeps,
  type RazorpayRefundDetail,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { withSerializableRetry } from "../inventory/reservations.service.js";
import { getCartCheckoutBlockStatus } from "../payments/cart-checkout-block.service.js";

export const MAX_RECONCILIATION_EVIDENCE_BYTES = 5 * 1024 * 1024; // 5 MiB

const RAZORPAY_ORDER_ID_PATTERN = /^order_[A-Za-z0-9]+$/;

const ALLOWED_MIME_BY_SOURCE: Record<ReconciliationEvidenceSource, ReadonlySet<string>> = {
  RAZORPAY_DASHBOARD_EXPORT: new Set(["text/csv", "application/json", "application/pdf"]),
  // Support confirmations MUST be authentic retained original email (.eml) or official Support portal PDF
  RAZORPAY_SUPPORT_CONFIRMATION: new Set(["message/rfc822", "application/pdf"]),
};

export interface SuperAdminActor {
  firebaseUid: string;
  email: string;
  requestIp: string | null;
}

export interface SubmitAttestationEvidenceFile {
  originalFilename: string;
  mimeType: string;
  contentBytes: Buffer;
}

export interface SubmitReconciliationAttestationInput {
  evidenceSource: ReconciliationEvidenceSource;
  externalReferenceId: string;
  proposedOutcome: ReconciliationResolutionOutcome;
  attestedProviderOrderIds: string[];
  attestedNoOtherOrdersExist: boolean;
  submissionNote: string;
  evidenceSubmittedMetadata: Record<string, unknown>;
  evidenceFile: SubmitAttestationEvidenceFile;
}

export interface ReviewerVerificationChecklistInput {
  confirmedSourceAuthentic: boolean;
  confirmedEvidenceComplete: boolean;
  verifiedRazorpayAccount: string;
  verifiedReceiptExact: string;
  verifiedSearchCriteria: string;
  verifiedCoveredDateRangeStart: string;
  verifiedCoveredDateRangeEnd: string;
  verifiedPaginationAndCounts: {
    totalReportedRecords: number;
    exportedRecordsCount: number;
    allPagesIncluded: boolean;
  };
  verifiedOriginalSupportDocument?: boolean;
  verifiedSupportTicketId?: string;
  verifiedSupportSenderHeader?: string;
  verifiedSupportResponseTimestamp?: string;
  reviewNote: string;
}

export interface RejectAttestationInput {
  confirmedSourceAuthentic: boolean;
  confirmedEvidenceComplete: boolean;
  reviewNote: string;
}

function sha256Hex(bytes: Buffer): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function normalizeMimeType(raw: string): string {
  return raw.split(";")[0]?.trim().toLowerCase() ?? "";
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[/\\]+/g, "_")
    .replace(/[^\w.\- ()]/g, "_");
  return cleaned.length > 0 ? cleaned.slice(0, 180) : "reconciliation-evidence.bin";
}

function validateEvidenceDocumentContent(params: {
  source: ReconciliationEvidenceSource;
  mimeType: string;
  contentBytes: Buffer;
  expectedReceipt: string;
  attestedOrderIds: string[];
  externalReferenceId: string;
}): void {
  const { source, mimeType, contentBytes, expectedReceipt, attestedOrderIds, externalReferenceId } =
    params;

  if (contentBytes.length === 0 || contentBytes.length > MAX_RECONCILIATION_EVIDENCE_BYTES) {
    throw new AppError(
      400,
      "INVALID_EVIDENCE_FILE_SIZE",
      `Evidence file must be between 1 byte and ${MAX_RECONCILIATION_EVIDENCE_BYTES} bytes.`,
    );
  }

  const allowedMimes = ALLOWED_MIME_BY_SOURCE[source];
  if (!allowedMimes.has(mimeType)) {
    throw new AppError(
      400,
      source === "RAZORPAY_SUPPORT_CONFIRMATION"
        ? "UNSUPPORTED_SUPPORT_EVIDENCE_FORMAT"
        : "UNSUPPORTED_EVIDENCE_FORMAT",
      source === "RAZORPAY_SUPPORT_CONFIRMATION"
        ? "RAZORPAY_SUPPORT_CONFIRMATION requires an original retained email (.eml / message/rfc822) or official Razorpay Support PDF document (application/pdf)."
        : "RAZORPAY_DASHBOARD_EXPORT requires text/csv, application/json, or application/pdf.",
    );
  }

  if (mimeType === "application/pdf") {
    const header = contentBytes.subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      throw new AppError(
        400,
        "INVALID_EVIDENCE_PDF",
        "Uploaded PDF evidence does not have a valid %PDF- file header.",
      );
    }
    return;
  }

  const text = contentBytes.toString("utf8");

  if (mimeType === "text/csv" || mimeType === "application/json") {
    if (!text.includes(expectedReceipt)) {
      throw new AppError(
        400,
        "EVIDENCE_MISSING_RECEIPT",
        `Uploaded ${mimeType} evidence does not reference the expected receipt (${expectedReceipt}).`,
      );
    }
    for (const orderId of attestedOrderIds) {
      if (!text.includes(orderId)) {
        throw new AppError(
          400,
          "EVIDENCE_MISSING_ORDER_ID",
          `Uploaded ${mimeType} evidence does not contain attested Razorpay order ID "${orderId}".`,
        );
      }
    }
    if (mimeType === "application/json") {
      try {
        JSON.parse(text);
      } catch {
        throw new AppError(
          400,
          "INVALID_EVIDENCE_JSON",
          "Uploaded application/json evidence is not valid JSON.",
        );
      }
    }
    return;
  }

  if (mimeType === "message/rfc822") {
    const hasFrom = /^from:\s*.+$/im.test(text);
    const hasDate = /^date:\s*.+$/im.test(text);
    const hasSubject = /^subject:\s*.+$/im.test(text);
    if (!hasFrom || (!hasDate && !hasSubject)) {
      throw new AppError(
        400,
        "INVALID_SUPPORT_EML_HEADERS",
        "Uploaded .eml support evidence must retain original RFC 5322 headers (From and Date/Subject).",
      );
    }
    if (!text.includes(externalReferenceId) && !text.includes(expectedReceipt)) {
      throw new AppError(
        400,
        "EVIDENCE_MISSING_SUPPORT_REFERENCE",
        "Uploaded .eml support response must reference the support ticket ID or checkout receipt.",
      );
    }
  }
}

async function appendVerificationFailedLog(
  db: PrismaClient,
  params: {
    storeId: string;
    orderId: string;
    paymentId: string;
    attestationId: string;
    actor: SuperAdminActor;
    evidenceSha256: string;
    errorCode: string;
    details: Record<string, unknown>;
  },
): Promise<void> {
  await db.paymentReconciliationLog.create({
    data: {
      storeId: params.storeId,
      orderId: params.orderId,
      paymentId: params.paymentId,
      attestationId: params.attestationId,
      eventType: "VERIFICATION_FAILED",
      actorFirebaseUid: params.actor.firebaseUid,
      actorEmail: params.actor.email.trim().toLowerCase(),
      evidenceSha256: params.evidenceSha256,
      errorCode: params.errorCode,
      details: params.details as Prisma.InputJsonValue,
    },
  });
}

export async function getPaymentReconciliationSummary(
  db: PrismaClient,
  storeId: string,
  paymentId: string,
) {
  const payment = await db.payment.findFirst({
    where: { id: paymentId, storeId },
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          status: true,
          cartId: true,
          total: true,
          currency: true,
        },
      },
      reconciliationAttestations: {
        orderBy: { submittedAt: "desc" },
        include: {
          evidenceFile: {
            select: {
              id: true,
              originalFilename: true,
              mimeType: true,
              byteSize: true,
              sha256Hex: true,
              createdAt: true,
            },
          },
        },
      },
      reconciliationLogs: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!payment) {
    throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found for this store.");
  }

  const cartBlock = payment.order.cartId
    ? await getCartCheckoutBlockStatus(db, storeId, payment.order.cartId)
    : null;

  return {
    payment: {
      id: payment.id,
      storeId: payment.storeId,
      orderId: payment.orderId,
      orderNumber: payment.order.orderNumber,
      orderStatus: payment.order.status,
      cartId: payment.order.cartId,
      provider: payment.provider,
      providerOrderId: payment.providerOrderId,
      providerOrderReceipt: payment.providerOrderReceipt,
      providerOrderState: payment.providerOrderState,
      providerPaymentId: payment.providerPaymentId,
      amountPaise: payment.amount.toString(),
      currency: payment.currency,
      status: payment.status,
      reconciliationResolvedAt: payment.reconciliationResolvedAt?.toISOString() ?? null,
      reconciliationOutcome: payment.reconciliationOutcome,
      reconciliationResolvedByFirebaseUid: payment.reconciliationResolvedByFirebaseUid,
      reconciliationResolvedByEmail: payment.reconciliationResolvedByEmail,
      reconciliationAttestationId: payment.reconciliationAttestationId,
      lateCaptureDetectedAt: payment.lateCaptureDetectedAt?.toISOString() ?? null,
    },
    cartHoldStatus: cartBlock,
    attestations: payment.reconciliationAttestations.map((att) => ({
      id: att.id,
      evidenceFileId: att.evidenceFileId,
      evidenceSource: att.evidenceSource,
      externalReferenceId: att.externalReferenceId,
      evidenceSha256: att.evidenceSha256,
      evidenceFile: {
        id: att.evidenceFile.id,
        originalFilename: att.evidenceFile.originalFilename,
        mimeType: att.evidenceFile.mimeType,
        byteSize: att.evidenceFile.byteSize,
        sha256Hex: att.evidenceFile.sha256Hex,
        createdAt: att.evidenceFile.createdAt.toISOString(),
      },
      proposedOutcome: att.proposedOutcome,
      attestedProviderOrderIds: att.attestedProviderOrderIds,
      attestedNoOtherOrdersExist: att.attestedNoOtherOrdersExist,
      submissionNote: att.submissionNote,
      submittedByFirebaseUid: att.submittedByFirebaseUid,
      submittedByEmail: att.submittedByEmail,
      submittedAt: att.submittedAt.toISOString(),
      status: att.status,
      reviewedByFirebaseUid: att.reviewedByFirebaseUid,
      reviewedByEmail: att.reviewedByEmail,
      reviewedAt: att.reviewedAt?.toISOString() ?? null,
      reviewerInspectedEvidenceAt: att.reviewerInspectedEvidenceAt?.toISOString() ?? null,
      reviewerConfirmedAuthentic: att.reviewerConfirmedAuthentic,
      reviewerConfirmedComplete: att.reviewerConfirmedComplete,
      reviewerVerificationChecklist: att.reviewerVerificationChecklist,
      reviewNote: att.reviewNote,
      apiVerificationSnapshot: att.apiVerificationSnapshot,
    })),
    logs: payment.reconciliationLogs.map((log) => ({
      id: log.id,
      attestationId: log.attestationId,
      eventType: log.eventType,
      actorFirebaseUid: log.actorFirebaseUid,
      actorEmail: log.actorEmail,
      evidenceSha256: log.evidenceSha256,
      outcome: log.outcome,
      errorCode: log.errorCode,
      details: log.details,
      createdAt: log.createdAt.toISOString(),
    })),
  };
}

/**
 * Step 1 of Four-Eyes Workflow:
 * Super Admin #1 uploads the original retained evidence document + structured completeness attestation.
 * Does NOT release the cart hold; transitions only to PENDING_REVIEW.
 */
export async function submitReconciliationAttestation(
  db: PrismaClient,
  storeId: string,
  paymentId: string,
  input: SubmitReconciliationAttestationInput,
  actor: SuperAdminActor,
) {
  const actorEmail = actor.email.trim().toLowerCase();
  const payment = await db.payment.findFirst({
    where: { id: paymentId, storeId },
    include: {
      order: { select: { id: true, status: true, cartId: true, total: true, currency: true } },
    },
  });

  if (!payment) {
    throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found for this store.");
  }

  if (payment.provider !== "RAZORPAY" || !payment.providerOrderReceipt) {
    throw new AppError(
      409,
      "PAYMENT_NOT_RECONCILABLE",
      "Only Razorpay payments with a deterministic receipt can be reconciled.",
    );
  }

  if (payment.lateCaptureDetectedAt !== null) {
    throw new AppError(
      409,
      "LATE_PAYMENT_CAPTURE_DETECTED",
      "Cannot submit standard reconciliation attestation when late_capture_detected_at is set.",
    );
  }

  if (payment.providerOrderState !== "RECONCILIATION_REQUIRED") {
    throw new AppError(
      409,
      "PAYMENT_NOT_IN_RECONCILIATION",
      `Payment is in state ${payment.providerOrderState} and is not eligible for RECONCILIATION_REQUIRED release. Zero-order REQUESTED_UNKNOWN payments remain permanently held under Migration 011.`,
    );
  }

  if (payment.reconciliationResolvedAt !== null) {
    throw new AppError(
      409,
      "RECONCILIATION_ALREADY_RESOLVED",
      "This payment reconciliation has already been resolved.",
    );
  }

  if (input.attestedNoOtherOrdersExist !== true) {
    throw new AppError(
      400,
      "COMPLETENESS_ATTESTATION_REQUIRED",
      "attestedNoOtherOrdersExist must be true.",
    );
  }

  const uniqueOrderIds = Array.from(
    new Set(input.attestedProviderOrderIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (
    uniqueOrderIds.length === 0 ||
    uniqueOrderIds.length !== input.attestedProviderOrderIds.length ||
    uniqueOrderIds.some((id) => !RAZORPAY_ORDER_ID_PATTERN.test(id))
  ) {
    throw new AppError(
      400,
      "INVALID_ATTESTED_ORDER_IDS",
      "attestedProviderOrderIds must be a non-empty list of unique Razorpay order IDs (order_*).",
    );
  }

  if (input.proposedOutcome === "CAPTURED_AND_REFUND_CONFIRMED" && uniqueOrderIds.length !== 1) {
    throw new AppError(
      400,
      "OUTCOME_ORDER_COUNT_MISMATCH",
      "CAPTURED_AND_REFUND_CONFIRMED requires exactly 1 attested provider order ID.",
    );
  }
  if (input.proposedOutcome === "DUPLICATE_ORDERS_ALL_RESOLVED" && uniqueOrderIds.length < 2) {
    throw new AppError(
      400,
      "OUTCOME_ORDER_COUNT_MISMATCH",
      "DUPLICATE_ORDERS_ALL_RESOLVED requires at least 2 attested provider order IDs.",
    );
  }

  const externalRef = input.externalReferenceId.trim();
  const note = input.submissionNote.trim();
  if (externalRef.length < 3 || note.length < 20) {
    throw new AppError(
      400,
      "INVALID_ATTESTATION_METADATA",
      "externalReferenceId (>= 3 chars) and submissionNote (>= 20 chars) are required.",
    );
  }

  const normalizedMime = normalizeMimeType(input.evidenceFile.mimeType);
  const safeFilename = sanitizeFilename(input.evidenceFile.originalFilename);
  validateEvidenceDocumentContent({
    source: input.evidenceSource,
    mimeType: normalizedMime,
    contentBytes: input.evidenceFile.contentBytes,
    expectedReceipt: payment.providerOrderReceipt,
    attestedOrderIds: uniqueOrderIds,
    externalReferenceId: externalRef,
  });

  const digest = sha256Hex(input.evidenceFile.contentBytes);

  const created = await db.$transaction(async (tx) => {
    const evidenceFile = await tx.paymentReconciliationEvidenceFile.create({
      data: {
        storeId,
        originalFilename: safeFilename,
        mimeType: normalizedMime,
        byteSize: input.evidenceFile.contentBytes.length,
        sha256Hex: digest,
        contentBytes: new Uint8Array(input.evidenceFile.contentBytes),
        uploadedByFirebaseUid: actor.firebaseUid,
        uploadedByEmail: actorEmail,
      },
    });

    const attestation = await tx.paymentReconciliationAttestation.create({
      data: {
        storeId,
        orderId: payment.orderId,
        paymentId: payment.id,
        evidenceFileId: evidenceFile.id,
        evidenceSource: input.evidenceSource,
        externalReferenceId: externalRef,
        evidenceSha256: digest,
        evidenceSubmittedMetadata: input.evidenceSubmittedMetadata as Prisma.InputJsonValue,
        proposedOutcome: input.proposedOutcome,
        attestedProviderOrderIds: uniqueOrderIds,
        attestedNoOtherOrdersExist: true,
        submissionNote: note,
        submittedByFirebaseUid: actor.firebaseUid,
        submittedByEmail: actorEmail,
        status: "PENDING_REVIEW",
      },
    });

    await tx.paymentReconciliationLog.create({
      data: {
        storeId,
        orderId: payment.orderId,
        paymentId: payment.id,
        attestationId: attestation.id,
        eventType: "ATTESTATION_SUBMITTED",
        actorFirebaseUid: actor.firebaseUid,
        actorEmail,
        evidenceSha256: digest,
        outcome: input.proposedOutcome,
        details: {
          evidenceFileId: evidenceFile.id,
          evidenceSource: input.evidenceSource,
          externalReferenceId: externalRef,
          originalFilename: safeFilename,
          mimeType: normalizedMime,
          byteSize: evidenceFile.byteSize,
          attestedProviderOrderIds: uniqueOrderIds,
          integrityNote:
            "SHA-256 verifies post-upload file integrity only; independent human verification of source authenticity and completeness is required before approval.",
        },
      },
    });

    await tx.adminAuditLog.create({
      data: {
        actorFirebaseUid: actor.firebaseUid,
        actorEmail,
        action: "PAYMENT_RECONCILIATION_ATTESTATION_SUBMITTED",
        targetStoreId: storeId,
        previousState: {
          paymentId: payment.id,
          providerOrderState: payment.providerOrderState,
          reconciliationResolvedAt: null,
        },
        newState: {
          attestationId: attestation.id,
          evidenceFileId: evidenceFile.id,
          evidenceSha256: digest,
          proposedOutcome: input.proposedOutcome,
          attestedProviderOrderIds: uniqueOrderIds,
          status: "PENDING_REVIEW",
        },
        requestIp: actor.requestIp,
      },
    });

    return { attestation, evidenceFile };
  });

  return {
    id: created.attestation.id,
    paymentId: created.attestation.paymentId,
    orderId: created.attestation.orderId,
    storeId: created.attestation.storeId,
    status: created.attestation.status,
    evidenceFileId: created.evidenceFile.id,
    evidenceSha256: created.attestation.evidenceSha256,
    evidenceSource: created.attestation.evidenceSource,
    externalReferenceId: created.attestation.externalReferenceId,
    proposedOutcome: created.attestation.proposedOutcome,
    attestedProviderOrderIds: uniqueOrderIds,
    submittedByFirebaseUid: created.attestation.submittedByFirebaseUid,
    submittedByEmail: created.attestation.submittedByEmail,
    submittedAt: created.attestation.submittedAt.toISOString(),
  };
}

/**
 * Step 2 of Four-Eyes Workflow:
 * Streams the exact original retained evidence document to an authenticated Super Admin reviewer,
 * re-verifies SHA-256 file integrity on read, and appends an immutable EVIDENCE_INSPECTED log row.
 */
export async function getAttestationEvidenceForReview(
  db: PrismaClient,
  storeId: string,
  paymentId: string,
  attestationId: string,
  actor: SuperAdminActor,
): Promise<{
  contentBytes: Buffer;
  mimeType: string;
  originalFilename: string;
  byteSize: number;
  sha256Hex: string;
  inspectedAt: string;
}> {
  const actorEmail = actor.email.trim().toLowerCase();
  const attestation = await db.paymentReconciliationAttestation.findFirst({
    where: { id: attestationId, paymentId, storeId },
    include: { evidenceFile: true },
  });

  if (!attestation) {
    throw new AppError(404, "ATTESTATION_NOT_FOUND", "Reconciliation attestation not found.");
  }

  const rawBytes = Buffer.from(attestation.evidenceFile.contentBytes);
  const recomputed = sha256Hex(rawBytes);

  if (
    recomputed !== attestation.evidenceFile.sha256Hex ||
    recomputed !== attestation.evidenceSha256
  ) {
    throw new AppError(
      500,
      "EVIDENCE_INTEGRITY_MISMATCH",
      "Retained evidence file bytes failed SHA-256 integrity verification.",
    );
  }

  const log = await db.paymentReconciliationLog.create({
    data: {
      storeId,
      orderId: attestation.orderId,
      paymentId: attestation.paymentId,
      attestationId: attestation.id,
      eventType: "EVIDENCE_INSPECTED",
      actorFirebaseUid: actor.firebaseUid,
      actorEmail,
      evidenceSha256: recomputed,
      details: {
        evidenceFileId: attestation.evidenceFile.id,
        originalFilename: attestation.evidenceFile.originalFilename,
        mimeType: attestation.evidenceFile.mimeType,
        byteSize: attestation.evidenceFile.byteSize,
      },
    },
  });

  return {
    contentBytes: rawBytes,
    mimeType: attestation.evidenceFile.mimeType,
    originalFilename: attestation.evidenceFile.originalFilename,
    byteSize: attestation.evidenceFile.byteSize,
    sha256Hex: recomputed,
    inspectedAt: log.createdAt.toISOString(),
  };
}

function validateReviewerChecklist(params: {
  checklist: ReviewerVerificationChecklistInput;
  evidenceSource: ReconciliationEvidenceSource;
  externalReferenceId: string;
  expectedReceipt: string;
  storePublicKeyId: string | null;
  paymentCreatedAt: Date;
  attestedOrderCount: number;
}): { ok: true } | { ok: false; reason: string } {
  const {
    checklist,
    evidenceSource,
    externalReferenceId,
    expectedReceipt,
    storePublicKeyId,
    paymentCreatedAt,
    attestedOrderCount,
  } = params;

  if (checklist.confirmedSourceAuthentic !== true) {
    return {
      ok: false,
      reason:
        "Reviewer must explicitly confirm source authenticity (confirmedSourceAuthentic=true) to approve; use reject otherwise.",
    };
  }
  if (checklist.confirmedEvidenceComplete !== true) {
    return {
      ok: false,
      reason:
        "Reviewer must explicitly confirm evidence completeness (confirmedEvidenceComplete=true) to approve.",
    };
  }
  if (checklist.verifiedReceiptExact.trim() !== expectedReceipt) {
    return {
      ok: false,
      reason: `Reviewer-verified receipt ("${checklist.verifiedReceiptExact.trim()}") does not match payment receipt ("${expectedReceipt}").`,
    };
  }
  const verifiedAccount = checklist.verifiedRazorpayAccount.trim();
  if (verifiedAccount.length < 3) {
    return {
      ok: false,
      reason: "Reviewer must record the verified Razorpay account/key identifier.",
    };
  }
  if (storePublicKeyId && verifiedAccount !== storePublicKeyId.trim()) {
    return {
      ok: false,
      reason: `Reviewer-verified Razorpay account ("${verifiedAccount}") does not match store payment account ("${storePublicKeyId.trim()}").`,
    };
  }
  if (checklist.verifiedSearchCriteria.trim().length < 3) {
    return {
      ok: false,
      reason:
        "Reviewer must record the verified search criteria / filter observed in the evidence.",
    };
  }

  const rangeStart = new Date(checklist.verifiedCoveredDateRangeStart);
  const rangeEnd = new Date(checklist.verifiedCoveredDateRangeEnd);
  if (Number.isNaN(rangeStart.getTime()) || Number.isNaN(rangeEnd.getTime())) {
    return {
      ok: false,
      reason:
        "verifiedCoveredDateRangeStart and verifiedCoveredDateRangeEnd must be valid ISO timestamps.",
    };
  }
  if (rangeStart.getTime() > rangeEnd.getTime()) {
    return {
      ok: false,
      reason: "Covered date range start must be on or before covered date range end.",
    };
  }
  if (
    rangeStart.getTime() > paymentCreatedAt.getTime() ||
    rangeEnd.getTime() < paymentCreatedAt.getTime()
  ) {
    return {
      ok: false,
      reason: "Covered evidence date range must include the original checkout payment timestamp.",
    };
  }

  const counts = checklist.verifiedPaginationAndCounts;
  if (
    !counts ||
    !Number.isInteger(counts.totalReportedRecords) ||
    !Number.isInteger(counts.exportedRecordsCount) ||
    counts.totalReportedRecords < attestedOrderCount ||
    counts.exportedRecordsCount !== counts.totalReportedRecords ||
    counts.allPagesIncluded !== true
  ) {
    return {
      ok: false,
      reason:
        "Evidence pagination and record counts must confirm allPagesIncluded=true and exportedRecordsCount === totalReportedRecords >= attested order count.",
    };
  }

  if (evidenceSource === "RAZORPAY_SUPPORT_CONFIRMATION") {
    if (checklist.verifiedOriginalSupportDocument !== true) {
      return {
        ok: false,
        reason:
          "Support confirmation approval requires verifiedOriginalSupportDocument=true after inspecting the retained .eml/PDF.",
      };
    }
    if ((checklist.verifiedSupportTicketId ?? "").trim() !== externalReferenceId.trim()) {
      return {
        ok: false,
        reason: "verifiedSupportTicketId must match the attestation externalReferenceId.",
      };
    }
    if ((checklist.verifiedSupportSenderHeader ?? "").trim().length < 3) {
      return {
        ok: false,
        reason:
          "verifiedSupportSenderHeader must record the observed Razorpay Support sender/domain.",
      };
    }
    const respTs = new Date(checklist.verifiedSupportResponseTimestamp ?? "");
    if (Number.isNaN(respTs.getTime())) {
      return {
        ok: false,
        reason: "verifiedSupportResponseTimestamp must be a valid ISO timestamp.",
      };
    }
  }

  if (checklist.reviewNote.trim().length < 20) {
    return {
      ok: false,
      reason:
        "reviewNote must be at least 20 characters explaining authenticity and completeness findings.",
    };
  }

  return { ok: true };
}

interface VerifiedOrderSnapshot {
  providerOrderId: string;
  receipt: string;
  status: string;
  amount: number;
  amountPaid: number;
  amountDue: number;
  currency: string;
  capturedPayments: Array<{
    providerPaymentId: string;
    amount: number;
    currency: string;
    status: string;
    processedRefundIds: string[];
    processedRefundTotal: string;
  }>;
}

/**
 * Direct primary-key Razorpay API verification with complete payment amount, currency,
 * non-payability, capture, and deduplicated refund reconciliation.
 */
async function verifyRazorpayOrdersForReconciliation(params: {
  localPaymentAmount: bigint;
  localPaymentCurrency: string;
  localOrderTotal: bigint;
  localOrderCurrency: string;
  expectedReceipt: string;
  storedProviderOrderId: string | null;
  attestedOrderIds: string[];
  deps: RazorpayReconciliationDeps;
}): Promise<{
  verifiedAt: string;
  localAmountPaise: string;
  localCurrency: string;
  liveReceiptLookupOrderIds: string[];
  verifiedOrders: VerifiedOrderSnapshot[];
}> {
  const localAmount = params.localPaymentAmount;
  const localCurrency = params.localPaymentCurrency.trim().toUpperCase();

  if (localAmount <= 0n || localAmount !== params.localOrderTotal) {
    throw new AppError(
      409,
      "RECONCILIATION_LOCAL_AMOUNT_MISMATCH",
      `Local payment amount (${localAmount.toString()}) does not match local order total (${params.localOrderTotal.toString()}).`,
    );
  }
  if (localCurrency !== params.localOrderCurrency.trim().toUpperCase()) {
    throw new AppError(
      409,
      "RECONCILIATION_CURRENCY_MISMATCH",
      `Local payment currency (${localCurrency}) does not match local order currency (${params.localOrderCurrency}).`,
    );
  }

  const fetchByReceipt = params.deps.fetchOrdersByReceipt ?? fetchRazorpayOrdersByReceipt;
  const fetchOrderById = params.deps.fetchOrderById ?? fetchRazorpayOrderById;
  const fetchOrderPayments = params.deps.fetchOrderPayments ?? fetchRazorpayOrderPayments;
  const fetchPaymentRefunds = params.deps.fetchPaymentRefunds ?? fetchRazorpayPaymentRefunds;

  const attestedSet = new Set(params.attestedOrderIds);
  if (params.storedProviderOrderId && !attestedSet.has(params.storedProviderOrderId)) {
    throw new AppError(
      409,
      "RECONCILIATION_UNATTESTED_ORDER_FOUND",
      `Locally recorded provider order ${params.storedProviderOrderId} is missing from attestedProviderOrderIds.`,
    );
  }

  // Live receipt search cross-check: if Razorpay reports ANY matching order not in attestedProviderOrderIds, fail closed!
  const liveReceiptOrdersRaw = await fetchByReceipt(params.expectedReceipt);
  const liveReceiptOrders = liveReceiptOrdersRaw
    .map((o) => parseRazorpayOrderResult(o))
    .filter((o) => o.receipt === params.expectedReceipt);
  for (const liveOrder of liveReceiptOrders) {
    if (!attestedSet.has(liveOrder.id)) {
      throw new AppError(
        409,
        "RECONCILIATION_UNATTESTED_ORDER_FOUND",
        `Live Razorpay receipt lookup returned unattested provider order ${liveOrder.id}; attestation is incomplete.`,
      );
    }
  }

  const verifiedOrders: VerifiedOrderSnapshot[] = [];

  for (const orderId of params.attestedOrderIds) {
    const providerOrder = parseRazorpayOrderResult(await fetchOrderById(orderId));

    if (providerOrder.id !== orderId || providerOrder.receipt !== params.expectedReceipt) {
      throw new AppError(
        409,
        "RECONCILIATION_RECEIPT_MISMATCH",
        `Provider order ${orderId} receipt ("${providerOrder.receipt}") does not match expected receipt ("${params.expectedReceipt}").`,
      );
    }

    if (providerOrder.currency.trim().toUpperCase() !== localCurrency) {
      throw new AppError(
        409,
        "RECONCILIATION_CURRENCY_MISMATCH",
        `Provider order ${orderId} currency ("${providerOrder.currency}") does not match expected local currency ("${localCurrency}").`,
      );
    }

    if (BigInt(providerOrder.amount) !== localAmount) {
      throw new AppError(
        409,
        "RECONCILIATION_ORDER_AMOUNT_MISMATCH",
        `Provider order ${orderId} amount (${providerOrder.amount}) does not match expected local amount (${localAmount.toString()}).`,
      );
    }

    const orderStatus = providerOrder.status?.trim().toLowerCase() ?? "";
    if (orderStatus !== "paid" || providerOrder.amountDue !== 0) {
      throw new AppError(
        409,
        "RECONCILIATION_ORDER_STILL_PAYABLE",
        `Provider order ${orderId} is not permanently non-payable (status=${orderStatus || "missing"}, amount_due=${String(providerOrder.amountDue ?? "missing")}). Razorpay orders in created/attempted state remain payable indefinitely.`,
      );
    }

    if (
      providerOrder.amountPaid === undefined ||
      BigInt(providerOrder.amountPaid) !== localAmount
    ) {
      throw new AppError(
        409,
        "RECONCILIATION_ORDER_AMOUNT_MISMATCH",
        `Provider order ${orderId} amount_paid (${String(providerOrder.amountPaid ?? "missing")}) does not match expected local amount (${localAmount.toString()}).`,
      );
    }

    // Fetch & deduplicate all payments for this provider order
    const rawOrderPayments = await fetchOrderPayments(orderId);
    const paymentById = new Map<string, RazorpayPaymentDetail>();
    for (const rawPay of rawOrderPayments) {
      const parsed = parseRazorpayPaymentDetail(rawPay);
      if (parsed.orderId !== orderId) {
        throw new AppError(
          503,
          "RAZORPAY_INCONSISTENT_PAYMENT_DATA",
          `Payment ${parsed.id} returned for order ${orderId} references mismatched order_id ${parsed.orderId}.`,
        );
      }
      const existing = paymentById.get(parsed.id);
      if (existing) {
        if (
          existing.amount !== parsed.amount ||
          existing.currency.toUpperCase() !== parsed.currency.toUpperCase() ||
          existing.status !== parsed.status
        ) {
          throw new AppError(
            503,
            "RAZORPAY_INCONSISTENT_PAYMENT_DATA",
            `Conflicting duplicate payment record observed for ${parsed.id}.`,
          );
        }
        continue;
      }
      paymentById.set(parsed.id, parsed);
    }

    const capturedPayments: RazorpayPaymentDetail[] = [];
    for (const p of paymentById.values()) {
      if (p.status === "failed") {
        continue;
      }
      if (p.status === "captured" || p.status === "refunded") {
        capturedPayments.push(p);
        continue;
      }
      throw new AppError(
        409,
        "RECONCILIATION_PAYMENT_NOT_TERMINAL",
        `Provider order ${orderId} has non-terminal payment ${p.id} in status "${p.status}".`,
      );
    }

    if (capturedPayments.length === 0) {
      throw new AppError(
        409,
        "RECONCILIATION_PAYMENT_AMOUNT_MISMATCH",
        `Paid provider order ${orderId} has no captured/refunded payment records.`,
      );
    }

    let orderCapturedSum = 0n;
    const verifiedPaymentSnapshots: VerifiedOrderSnapshot["capturedPayments"] = [];

    for (const capturedPay of capturedPayments) {
      if (capturedPay.currency.trim().toUpperCase() !== localCurrency) {
        throw new AppError(
          409,
          "RECONCILIATION_CURRENCY_MISMATCH",
          `Captured payment ${capturedPay.id} currency ("${capturedPay.currency}") does not match expected local currency ("${localCurrency}").`,
        );
      }
      if (BigInt(capturedPay.amount) !== localAmount) {
        throw new AppError(
          409,
          "RECONCILIATION_PAYMENT_AMOUNT_MISMATCH",
          `Captured payment ${capturedPay.id} amount (${capturedPay.amount}) does not match expected local amount (${localAmount.toString()}).`,
        );
      }
      orderCapturedSum += BigInt(capturedPay.amount);

      // Fetch & strictly deduplicate refunds by unique refund.id (no double counting!)
      const rawRefunds = await fetchPaymentRefunds(capturedPay.id);
      const refundById = new Map<string, RazorpayRefundDetail>();
      for (const rawRefund of rawRefunds) {
        const parsedRefund = parseRazorpayRefundDetail(rawRefund);
        if (parsedRefund.paymentId !== capturedPay.id || parsedRefund.amount <= 0) {
          throw new AppError(
            503,
            "RAZORPAY_INCONSISTENT_REFUND_DATA",
            `Refund ${parsedRefund.id} has mismatched payment_id or non-positive amount.`,
          );
        }
        if (parsedRefund.currency && parsedRefund.currency.trim().toUpperCase() !== localCurrency) {
          throw new AppError(
            409,
            "RECONCILIATION_CURRENCY_MISMATCH",
            `Refund ${parsedRefund.id} currency ("${parsedRefund.currency}") does not match expected local currency ("${localCurrency}").`,
          );
        }

        const existingRefund = refundById.get(parsedRefund.id);
        if (existingRefund) {
          if (
            existingRefund.amount !== parsedRefund.amount ||
            existingRefund.status !== parsedRefund.status ||
            (existingRefund.currency?.toUpperCase() ?? "") !==
              (parsedRefund.currency?.toUpperCase() ?? "")
          ) {
            throw new AppError(
              503,
              "RAZORPAY_INCONSISTENT_REFUND_DATA",
              `Conflicting duplicate refund record observed for ${parsedRefund.id}.`,
            );
          }
          continue; // Deduplicated: NEVER count same refund.id twice
        }
        refundById.set(parsedRefund.id, parsedRefund);
      }

      let processedRefundTotal = 0n;
      let hasPendingRefund = false;
      const processedRefundIds: string[] = [];

      for (const uniqueRefund of refundById.values()) {
        if (uniqueRefund.status === "processed") {
          processedRefundTotal += BigInt(uniqueRefund.amount);
          processedRefundIds.push(uniqueRefund.id);
        } else if (uniqueRefund.status === "pending") {
          hasPendingRefund = true;
        }
      }

      const capturedAmount = BigInt(capturedPay.amount);
      if (processedRefundTotal < capturedAmount) {
        if (hasPendingRefund) {
          throw new AppError(
            409,
            "RECONCILIATION_REFUND_PENDING",
            `Captured payment ${capturedPay.id} still has pending refund(s); processed total (${processedRefundTotal.toString()}) < captured amount (${capturedAmount.toString()}).`,
          );
        }
        throw new AppError(
          409,
          "RECONCILIATION_REFUND_INCOMPLETE",
          `Captured payment ${capturedPay.id} processed refund total (${processedRefundTotal.toString()}) is less than captured amount (${capturedAmount.toString()}).`,
        );
      }

      if (processedRefundTotal > capturedAmount) {
        throw new AppError(
          409,
          "RECONCILIATION_REFUND_AMOUNT_MISMATCH",
          `Captured payment ${capturedPay.id} processed refund total (${processedRefundTotal.toString()}) exceeds captured amount (${capturedAmount.toString()}).`,
        );
      }

      if (
        capturedPay.amountRefunded !== undefined &&
        BigInt(capturedPay.amountRefunded) !== processedRefundTotal
      ) {
        throw new AppError(
          409,
          "RECONCILIATION_REFUND_AMOUNT_MISMATCH",
          `Captured payment ${capturedPay.id} amount_refunded (${capturedPay.amountRefunded}) disagrees with deduplicated processed refund sum (${processedRefundTotal.toString()}).`,
        );
      }

      verifiedPaymentSnapshots.push({
        providerPaymentId: capturedPay.id,
        amount: capturedPay.amount,
        currency: capturedPay.currency,
        status: capturedPay.status,
        processedRefundIds,
        processedRefundTotal: processedRefundTotal.toString(),
      });
    }

    if (orderCapturedSum !== localAmount) {
      throw new AppError(
        409,
        "RECONCILIATION_PAYMENT_AMOUNT_MISMATCH",
        `Aggregate captured payment amount (${orderCapturedSum.toString()}) on order ${orderId} does not equal expected local amount (${localAmount.toString()}).`,
      );
    }

    verifiedOrders.push({
      providerOrderId: providerOrder.id,
      receipt: providerOrder.receipt,
      status: orderStatus,
      amount: providerOrder.amount,
      amountPaid: providerOrder.amountPaid,
      amountDue: providerOrder.amountDue,
      currency: providerOrder.currency,
      capturedPayments: verifiedPaymentSnapshots,
    });
  }

  return {
    verifiedAt: new Date().toISOString(),
    localAmountPaise: localAmount.toString(),
    localCurrency,
    liveReceiptLookupOrderIds: liveReceiptOrders.map((o) => o.id),
    verifiedOrders,
  };
}

/**
 * Step 3A of Four-Eyes Workflow:
 * Independent Super Admin #2 approves the attestation after inspecting the original retained evidence,
 * completing the structured authenticity & completeness checklist, and passing full live direct
 * Razorpay API verification (status=paid, amount_due=0, amount/currency match, deduplicated 100% refunds).
 *
 * Canonical lock order on commit:
 *   Level 2 (carts FOR NO KEY UPDATE, if present)
 *   -> Level 3 (orders FOR UPDATE)
 *   -> Level 4 (payments FOR UPDATE)
 *   -> Level 7 (payment_reconciliation_attestations FOR UPDATE)
 */
export async function approveReconciliationAttestation(
  db: PrismaClient,
  storeId: string,
  paymentId: string,
  attestationId: string,
  checklist: ReviewerVerificationChecklistInput,
  actor: SuperAdminActor,
  deps: RazorpayReconciliationDeps = {},
) {
  const actorEmail = actor.email.trim().toLowerCase();

  const attestation = await db.paymentReconciliationAttestation.findFirst({
    where: { id: attestationId, paymentId, storeId },
    include: {
      evidenceFile: true,
      payment: {
        include: {
          order: { select: { id: true, cartId: true, total: true, currency: true } },
        },
      },
    },
  });

  if (!attestation) {
    throw new AppError(404, "ATTESTATION_NOT_FOUND", "Reconciliation attestation not found.");
  }

  const payment = attestation.payment;

  if (attestation.status !== "PENDING_REVIEW") {
    throw new AppError(
      409,
      "ATTESTATION_ALREADY_DECIDED",
      `Attestation is already in terminal status ${attestation.status}.`,
    );
  }

  // Gate 1: Strict four-eyes separation
  if (
    actor.firebaseUid === attestation.submittedByFirebaseUid ||
    actorEmail === attestation.submittedByEmail.trim().toLowerCase()
  ) {
    throw new AppError(
      403,
      "FOUR_EYES_VIOLATION",
      "The reviewing Super Admin must be a different person (distinct Firebase UID and email) from the submitter.",
    );
  }

  if (payment.lateCaptureDetectedAt !== null) {
    throw new AppError(
      409,
      "LATE_PAYMENT_CAPTURE_DETECTED",
      "Cannot release reconciliation hold because a late payment capture was detected.",
    );
  }

  if (payment.reconciliationResolvedAt !== null) {
    throw new AppError(
      409,
      "RECONCILIATION_ALREADY_RESOLVED",
      "This payment reconciliation is already resolved.",
    );
  }

  if (payment.providerOrderState !== "RECONCILIATION_REQUIRED" || !payment.providerOrderReceipt) {
    throw new AppError(
      409,
      "PAYMENT_NOT_IN_RECONCILIATION",
      "Payment is not eligible for reconciliation release.",
    );
  }

  // Gate 2: Re-verify SHA-256 integrity of retained original evidence bytes
  const rawBytes = Buffer.from(attestation.evidenceFile.contentBytes);
  const recomputedHash = sha256Hex(rawBytes);
  if (
    recomputedHash !== attestation.evidenceFile.sha256Hex ||
    recomputedHash !== attestation.evidenceSha256
  ) {
    throw new AppError(
      500,
      "EVIDENCE_INTEGRITY_MISMATCH",
      "Retained evidence bytes failed SHA-256 integrity check.",
    );
  }

  // Gate 3: Verify this exact reviewer actually retrieved the original evidence bytes before approving
  const inspectionLog = await db.paymentReconciliationLog.findFirst({
    where: {
      storeId,
      paymentId,
      attestationId,
      eventType: "EVIDENCE_INSPECTED",
      actorFirebaseUid: actor.firebaseUid,
      evidenceSha256: attestation.evidenceSha256,
    },
    orderBy: { createdAt: "desc" },
  });

  if (!inspectionLog) {
    await appendVerificationFailedLog(db, {
      storeId,
      orderId: payment.orderId,
      paymentId: payment.id,
      attestationId: attestation.id,
      actor,
      evidenceSha256: attestation.evidenceSha256,
      errorCode: "EVIDENCE_NOT_INSPECTED_BY_REVIEWER",
      details: {
        message: "Reviewer attempted approval without retrieving original retained evidence file.",
      },
    });
    throw new AppError(
      409,
      "EVIDENCE_NOT_INSPECTED_BY_REVIEWER",
      "The independent reviewer must retrieve and inspect the original retained evidence document (GET .../evidence) before approving.",
    );
  }

  // Gate 4: Validate structured human-verification checklist
  const attestedOrderIds = Array.isArray(attestation.attestedProviderOrderIds)
    ? (attestation.attestedProviderOrderIds as unknown[]).filter(
        (v): v is string => typeof v === "string",
      )
    : [];

  const rzpAccount = await db.paymentAccount.findUnique({
    where: { storeId_provider: { storeId, provider: "RAZORPAY" } },
    select: { publicKeyId: true },
  });

  const checklistResult = validateReviewerChecklist({
    checklist,
    evidenceSource: attestation.evidenceSource,
    externalReferenceId: attestation.externalReferenceId,
    expectedReceipt: payment.providerOrderReceipt,
    storePublicKeyId: rzpAccount?.publicKeyId ?? null,
    paymentCreatedAt: payment.createdAt,
    attestedOrderCount: attestedOrderIds.length,
  });

  if (!checklistResult.ok) {
    await appendVerificationFailedLog(db, {
      storeId,
      orderId: payment.orderId,
      paymentId: payment.id,
      attestationId: attestation.id,
      actor,
      evidenceSha256: attestation.evidenceSha256,
      errorCode: "EVIDENCE_REVIEW_VERIFICATION_FAILED",
      details: {
        reason: checklistResult.reason,
      },
    });
    throw new AppError(409, "EVIDENCE_REVIEW_VERIFICATION_FAILED", checklistResult.reason);
  }

  // Gate 5: Live direct primary-key Razorpay API verification (OUTSIDE DB locks!)
  let verificationSnapshot: Awaited<ReturnType<typeof verifyRazorpayOrdersForReconciliation>>;
  try {
    verificationSnapshot = await verifyRazorpayOrdersForReconciliation({
      localPaymentAmount: payment.amount,
      localPaymentCurrency: payment.currency,
      localOrderTotal: payment.order.total,
      localOrderCurrency: payment.order.currency,
      expectedReceipt: payment.providerOrderReceipt,
      storedProviderOrderId: payment.providerOrderId,
      attestedOrderIds,
      deps,
    });
  } catch (err) {
    const errorCode = err instanceof AppError ? err.code : "RAZORPAY_VERIFICATION_ERROR";
    await appendVerificationFailedLog(db, {
      storeId,
      orderId: payment.orderId,
      paymentId: payment.id,
      attestationId: attestation.id,
      actor,
      evidenceSha256: attestation.evidenceSha256,
      errorCode,
      details: {
        message: err instanceof Error ? err.message : "Razorpay verification failed.",
      },
    });
    throw err;
  }

  // Optional local User ID lookup if this Super Admin also has a row in `users`
  const resolverUser = await db.user.findUnique({
    where: { firebaseUid: actor.firebaseUid },
    select: { id: true },
  });

  // Ensure reviewedAt >= reviewerInspectedEvidenceAt (strictly monotonic even within same millisecond)
  const inspectedAt = inspectionLog.createdAt;
  const now = new Date(Math.max(Date.now(), inspectedAt.getTime()));

  // Gate 6: Atomic commit in strict canonical lock order:
  // Level 2 (carts) -> Level 3 (orders) -> Level 4 (payments) -> Level 7 (attestations)
  const approvedResult = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      if (payment.order.cartId) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "carts"
          WHERE "id" = ${payment.order.cartId}::uuid
          FOR NO KEY UPDATE
        `;
      }

      await tx.$queryRaw`
        SELECT "id"
        FROM "orders"
        WHERE "id" = ${payment.orderId}::uuid
        FOR UPDATE
      `;

      const lockedPayRows = await tx.$queryRaw<
        Array<{
          id: string;
          provider_order_state: string;
          reconciliation_resolved_at: Date | null;
          late_capture_detected_at: Date | null;
        }>
      >`
        SELECT
          "id",
          "provider_order_state"::text AS "provider_order_state",
          "reconciliation_resolved_at",
          "late_capture_detected_at"
        FROM "payments"
        WHERE "id" = ${payment.id}::uuid
        FOR UPDATE
      `;
      const lockedPay = lockedPayRows[0];
      if (!lockedPay) {
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found.");
      }
      if (lockedPay.late_capture_detected_at !== null) {
        throw new AppError(
          409,
          "LATE_PAYMENT_CAPTURE_DETECTED",
          "Late payment capture was detected while approval was in progress; hold remains active.",
        );
      }
      if (lockedPay.reconciliation_resolved_at !== null) {
        throw new AppError(
          409,
          "RECONCILIATION_ALREADY_RESOLVED",
          "Payment reconciliation was already resolved.",
        );
      }
      if (lockedPay.provider_order_state !== "RECONCILIATION_REQUIRED") {
        throw new AppError(
          409,
          "PAYMENT_NOT_IN_RECONCILIATION",
          "Payment is no longer in RECONCILIATION_REQUIRED state.",
        );
      }

      // Level 7: lock attestation
      const lockedAttRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "payment_reconciliation_attestations"
        WHERE "id" = ${attestation.id}::uuid
        FOR UPDATE
      `;
      if (!lockedAttRows[0] || lockedAttRows[0].status !== "PENDING_REVIEW") {
        throw new AppError(
          409,
          "ATTESTATION_ALREADY_DECIDED",
          "Attestation is no longer in PENDING_REVIEW state.",
        );
      }

      const updatedAtt = await tx.paymentReconciliationAttestation.update({
        where: { id: attestation.id },
        data: {
          status: "APPROVED",
          reviewedByFirebaseUid: actor.firebaseUid,
          reviewedByEmail: actorEmail,
          reviewedAt: now,
          reviewerInspectedEvidenceAt: inspectedAt,
          reviewerConfirmedAuthentic: true,
          reviewerConfirmedComplete: true,
          reviewerVerificationChecklist: checklist as unknown as Prisma.InputJsonValue,
          reviewNote: checklist.reviewNote.trim(),
          apiVerificationSnapshot: verificationSnapshot as unknown as Prisma.InputJsonValue,
        },
      });

      const updatedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          reconciliationResolvedAt: now,
          reconciliationOutcome: attestation.proposedOutcome,
          reconciliationResolvedByUserId: resolverUser?.id ?? null,
          reconciliationResolvedByFirebaseUid: actor.firebaseUid,
          reconciliationResolvedByEmail: actorEmail,
          reconciliationAttestationId: attestation.id,
        },
      });

      await tx.paymentReconciliationLog.create({
        data: {
          storeId,
          orderId: payment.orderId,
          paymentId: payment.id,
          attestationId: attestation.id,
          eventType: "ATTESTATION_APPROVED",
          actorFirebaseUid: actor.firebaseUid,
          actorEmail,
          evidenceSha256: attestation.evidenceSha256,
          outcome: attestation.proposedOutcome,
          details: {
            evidenceFileId: attestation.evidenceFileId,
            submittedByFirebaseUid: attestation.submittedByFirebaseUid,
            submittedByEmail: attestation.submittedByEmail,
            submittedAt: attestation.submittedAt.toISOString(),
            reviewerInspectedEvidenceAt: inspectedAt.toISOString(),
            reviewedAt: now.toISOString(),
            reviewerConfirmedAuthentic: true,
            reviewerConfirmedComplete: true,
            verifiedOrdersCount: verificationSnapshot.verifiedOrders.length,
            localAmountPaise: verificationSnapshot.localAmountPaise,
            localCurrency: verificationSnapshot.localCurrency,
          },
        },
      });

      await tx.adminAuditLog.create({
        data: {
          actorFirebaseUid: actor.firebaseUid,
          actorEmail,
          action: "PAYMENT_RECONCILIATION_APPROVED",
          targetStoreId: storeId,
          previousState: {
            paymentId: payment.id,
            providerOrderState: payment.providerOrderState,
            reconciliationResolvedAt: null,
            attestationStatus: "PENDING_REVIEW",
          },
          newState: {
            paymentId: payment.id,
            attestationId: attestation.id,
            evidenceFileId: attestation.evidenceFileId,
            evidenceSha256: attestation.evidenceSha256,
            outcome: attestation.proposedOutcome,
            reconciliationResolvedAt: now.toISOString(),
            submittedByEmail: attestation.submittedByEmail,
            reviewedByEmail: actorEmail,
            reviewerInspectedEvidenceAt: inspectedAt.toISOString(),
            reviewerConfirmedAuthentic: true,
            reviewerConfirmedComplete: true,
          },
          requestIp: actor.requestIp,
        },
      });

      return { updatedAtt, updatedPayment };
    }),
  );

  const cartBlockAfter = payment.order.cartId
    ? await getCartCheckoutBlockStatus(db, storeId, payment.order.cartId)
    : null;

  return {
    attestationId: approvedResult.updatedAtt.id,
    status: approvedResult.updatedAtt.status,
    paymentId: approvedResult.updatedPayment.id,
    reconciliationOutcome: approvedResult.updatedPayment.reconciliationOutcome,
    reconciliationResolvedAt: approvedResult.updatedPayment.reconciliationResolvedAt?.toISOString(),
    evidenceFileId: approvedResult.updatedAtt.evidenceFileId,
    evidenceSha256: approvedResult.updatedAtt.evidenceSha256,
    reviewerInspectedEvidenceAt: inspectedAt.toISOString(),
    apiVerificationSnapshot: verificationSnapshot,
    cartHoldStatus: cartBlockAfter,
  };
}

/**
 * Step 3B of Four-Eyes Workflow:
 * Independent Super Admin #2 rejects the attestation. Keeps the cart hold active.
 */
export async function rejectReconciliationAttestation(
  db: PrismaClient,
  storeId: string,
  paymentId: string,
  attestationId: string,
  input: RejectAttestationInput,
  actor: SuperAdminActor,
) {
  const actorEmail = actor.email.trim().toLowerCase();
  const note = input.reviewNote.trim();
  if (note.length < 10) {
    throw new AppError(
      400,
      "INVALID_REVIEW_NOTE",
      "Rejection reviewNote must be at least 10 characters.",
    );
  }

  const attestation = await db.paymentReconciliationAttestation.findFirst({
    where: { id: attestationId, paymentId, storeId },
  });

  if (!attestation) {
    throw new AppError(404, "ATTESTATION_NOT_FOUND", "Reconciliation attestation not found.");
  }
  if (attestation.status !== "PENDING_REVIEW") {
    throw new AppError(
      409,
      "ATTESTATION_ALREADY_DECIDED",
      `Attestation is already in terminal status ${attestation.status}.`,
    );
  }
  if (
    actor.firebaseUid === attestation.submittedByFirebaseUid ||
    actorEmail === attestation.submittedByEmail.trim().toLowerCase()
  ) {
    throw new AppError(
      403,
      "FOUR_EYES_VIOLATION",
      "The reviewing Super Admin must be distinct from the submitter.",
    );
  }

  const now = new Date();
  const rejected = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Canonical lock order: Level 3 (orders) -> Level 4 (payments) -> Level 7 (attestations)
      await tx.$queryRaw`
        SELECT "id" FROM "orders" WHERE "id" = ${attestation.orderId}::uuid FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT "id" FROM "payments" WHERE "id" = ${attestation.paymentId}::uuid FOR UPDATE
      `;
      const lockedAtt = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "payment_reconciliation_attestations"
        WHERE "id" = ${attestation.id}::uuid
        FOR UPDATE
      `;
      if (!lockedAtt[0] || lockedAtt[0].status !== "PENDING_REVIEW") {
        throw new AppError(
          409,
          "ATTESTATION_ALREADY_DECIDED",
          "Attestation is no longer in PENDING_REVIEW state.",
        );
      }

      const updated = await tx.paymentReconciliationAttestation.update({
        where: { id: attestation.id },
        data: {
          status: "REJECTED",
          reviewedByFirebaseUid: actor.firebaseUid,
          reviewedByEmail: actorEmail,
          reviewedAt: now,
          reviewerConfirmedAuthentic: input.confirmedSourceAuthentic,
          reviewerConfirmedComplete: input.confirmedEvidenceComplete,
          reviewNote: note,
        },
      });

      await tx.paymentReconciliationLog.create({
        data: {
          storeId,
          orderId: attestation.orderId,
          paymentId: attestation.paymentId,
          attestationId: attestation.id,
          eventType: "ATTESTATION_REJECTED",
          actorFirebaseUid: actor.firebaseUid,
          actorEmail,
          evidenceSha256: attestation.evidenceSha256,
          details: {
            evidenceFileId: attestation.evidenceFileId,
            confirmedSourceAuthentic: input.confirmedSourceAuthentic,
            confirmedEvidenceComplete: input.confirmedEvidenceComplete,
            reviewNote: note,
          },
        },
      });

      await tx.adminAuditLog.create({
        data: {
          actorFirebaseUid: actor.firebaseUid,
          actorEmail,
          action: "PAYMENT_RECONCILIATION_REJECTED",
          targetStoreId: storeId,
          previousState: { attestationId: attestation.id, status: "PENDING_REVIEW" },
          newState: {
            attestationId: attestation.id,
            status: "REJECTED",
            confirmedSourceAuthentic: input.confirmedSourceAuthentic,
            confirmedEvidenceComplete: input.confirmedEvidenceComplete,
            reviewNote: note,
          },
          requestIp: actor.requestIp,
        },
      });

      return updated;
    }),
  );

  return {
    attestationId: rejected.id,
    status: rejected.status,
    reviewedByFirebaseUid: rejected.reviewedByFirebaseUid,
    reviewedByEmail: rejected.reviewedByEmail,
    reviewedAt: rejected.reviewedAt?.toISOString() ?? null,
    reviewerConfirmedAuthentic: rejected.reviewerConfirmedAuthentic,
    reviewerConfirmedComplete: rejected.reviewerConfirmedComplete,
    reviewNote: rejected.reviewNote,
  };
}
