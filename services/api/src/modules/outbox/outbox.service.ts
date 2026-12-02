import type { Prisma, PrismaClient } from "@prisma/client";
import { logger } from "../../config/logger.js";
import {
  sendStoreOrderNotifications,
  sendTransactionalEmail,
  type EmailMessagePayload,
  type EmailSender,
  type OrderEmailContext,
} from "../../integrations/email/index.js";

export type OutboxDbClient = PrismaClient | Prisma.TransactionClient;

export type OutboxEventType =
  | "TRANSACTIONAL_EMAIL"
  | "ORDER_NOTIFICATION_EMAIL"
  | "SUBSCRIPTION_WELCOME_EMAIL"
  | "SUBSCRIPTION_ADMIN_ALERT_EMAIL";

export interface EnqueueOutboxEventInput {
  eventType: OutboxEventType;
  dedupeKey: string;
  payload: Record<string, unknown>;
  storeId?: string | null;
  maxAttempts?: number;
  nextAttemptAt?: Date;
}

export interface ClaimedOutboxEvent {
  id: string;
  store_id: string | null;
  event_type: string;
  dedupe_key: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
  claim_token: string;
}

export interface ProcessOutboxResult {
  claimed: number;
  processed: number;
  retried: number;
  deadLettered: number;
  staleSkipped: number;
}

export type OrderNotificationOutboxPayload = OrderEmailContext;

const DEFAULT_OUTBOX_LEASE_MS = 60_000;
const DEFAULT_BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 60 * 60 * 1000; // 1 hour

/**
 * Enqueues a durable outbox record idempotently using UNIQUE(dedupe_key).
 * Safe to invoke inside an existing PostgreSQL transaction (no network/SMTP I/O performed here).
 * Returns `{ enqueued: true, id }` on first insert, or `{ enqueued: false, id: null }` on duplicate key.
 */
export async function enqueueOutboxEvent(
  db: OutboxDbClient,
  input: EnqueueOutboxEventInput,
): Promise<{ enqueued: boolean; id: string | null }> {
  const now = new Date();
  const nextAttempt = input.nextAttemptAt ?? now;
  const maxAttempts = Math.max(1, Math.min(20, Math.floor(input.maxAttempts ?? 5)));
  const storeId = input.storeId ?? null;

  const inserted = await db.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "outbox_events" (
      "id", "store_id", "event_type", "dedupe_key", "payload",
      "status", "attempts", "max_attempts", "next_attempt_at",
      "created_at", "updated_at"
    )
    VALUES (
      gen_random_uuid(),
      ${storeId}::uuid,
      ${input.eventType},
      ${input.dedupeKey},
      ${JSON.stringify(input.payload)}::jsonb,
      'PENDING'::"OutboxEventStatus",
      0,
      ${maxAttempts},
      (${nextAttempt}::timestamptz AT TIME ZONE 'UTC'),
      (${now}::timestamptz AT TIME ZONE 'UTC'),
      (${now}::timestamptz AT TIME ZONE 'UTC')
    )
    ON CONFLICT ("dedupe_key") DO NOTHING
    RETURNING "id"
  `;

  if (!inserted[0]) {
    return { enqueued: false, id: null };
  }
  return { enqueued: true, id: inserted[0].id };
}

/**
 * Atomically claims eligible PENDING events (next_attempt_at <= now) OR expired PROCESSING leases
 * (locked_until <= now) using FOR UPDATE SKIP LOCKED and assigns a unique fencing `claim_token`.
 */
export async function claimPendingOutboxEvents(
  db: PrismaClient,
  options: { limit?: number; leaseMs?: number; now?: Date; eventId?: string } = {},
): Promise<ClaimedOutboxEvent[]> {
  const now = options.now ?? new Date();
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
  const leaseMs = Math.max(
    5_000,
    Math.min(300_000, Math.floor(options.leaseMs ?? DEFAULT_OUTBOX_LEASE_MS)),
  );
  const lockedUntil = new Date(now.getTime() + leaseMs);

  if (options.eventId) {
    return db.$queryRaw<ClaimedOutboxEvent[]>`
      WITH candidate AS (
        SELECT "id"
        FROM "outbox_events"
        WHERE "id" = ${options.eventId}::uuid
          AND (
            ("status" = 'PENDING'::"OutboxEventStatus" AND "next_attempt_at" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
            OR ("status" = 'PROCESSING'::"OutboxEventStatus" AND "locked_until" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
          )
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "outbox_events" o
      SET "status" = 'PROCESSING'::"OutboxEventStatus",
          "attempts" = o."attempts" + 1,
          "claim_token" = gen_random_uuid(),
          "locked_until" = (${lockedUntil}::timestamptz AT TIME ZONE 'UTC'),
          "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
      FROM candidate
      WHERE o."id" = candidate."id"
      RETURNING
        o."id",
        o."store_id",
        o."event_type",
        o."dedupe_key",
        o."payload",
        o."attempts",
        o."max_attempts",
        o."claim_token"::text AS "claim_token"
    `;
  }

  return db.$queryRaw<ClaimedOutboxEvent[]>`
    WITH candidates AS (
      SELECT "id"
      FROM "outbox_events"
      WHERE (
        ("status" = 'PENDING'::"OutboxEventStatus" AND "next_attempt_at" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
        OR ("status" = 'PROCESSING'::"OutboxEventStatus" AND "locked_until" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
      )
      ORDER BY "next_attempt_at" ASC, "created_at" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    )
    UPDATE "outbox_events" o
    SET "status" = 'PROCESSING'::"OutboxEventStatus",
        "attempts" = o."attempts" + 1,
        "claim_token" = gen_random_uuid(),
        "locked_until" = (${lockedUntil}::timestamptz AT TIME ZONE 'UTC'),
        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
    FROM candidates
    WHERE o."id" = candidates."id"
    RETURNING
      o."id",
      o."store_id",
      o."event_type",
      o."dedupe_key",
      o."payload",
      o."attempts",
      o."max_attempts",
      o."claim_token"::text AS "claim_token"
  `;
}

/**
 * Fenced completion update: succeeds ONLY if the worker still holds exact `claim_token` ownership.
 */
export async function markOutboxEventProcessed(
  db: PrismaClient,
  id: string,
  claimToken: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await db.$executeRaw`
    UPDATE "outbox_events"
    SET "status" = 'PROCESSED'::"OutboxEventStatus",
        "processed_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
        "claim_token" = NULL,
        "locked_until" = NULL,
        "last_error" = NULL,
        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
    WHERE "id" = ${id}::uuid
      AND "status" = 'PROCESSING'::"OutboxEventStatus"
      AND "claim_token" = ${claimToken}::uuid
  `;
  return updated === 1;
}

/**
 * Fenced failure handler: transitions to exponential-backoff PENDING or terminal DEAD_LETTER
 * once attempts >= max_attempts, strictly guarded by `claim_token`.
 */
export async function markOutboxEventFailed(
  db: PrismaClient,
  params: {
    id: string;
    claimToken: string;
    attempts: number;
    maxAttempts: number;
    errorMessage: string;
    baseBackoffMs?: number;
    now?: Date;
  },
): Promise<{ updated: boolean; deadLettered: boolean }> {
  const now = params.now ?? new Date();
  const cleanError = params.errorMessage.slice(0, 500);
  const reachedLimit = params.attempts >= params.maxAttempts;

  if (reachedLimit) {
    const updated = await db.$executeRaw`
      UPDATE "outbox_events"
      SET "status" = 'DEAD_LETTER'::"OutboxEventStatus",
          "dead_lettered_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
          "claim_token" = NULL,
          "locked_until" = NULL,
          "last_error" = ${cleanError},
          "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
      WHERE "id" = ${params.id}::uuid
        AND "status" = 'PROCESSING'::"OutboxEventStatus"
        AND "claim_token" = ${params.claimToken}::uuid
    `;
    return { updated: updated === 1, deadLettered: updated === 1 };
  }

  const baseMs = Math.max(1_000, params.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS);
  const backoffMs = Math.min(
    MAX_BACKOFF_MS,
    baseMs * Math.pow(2, Math.max(0, params.attempts - 1)),
  );
  const nextAttempt = new Date(now.getTime() + backoffMs);

  const updated = await db.$executeRaw`
    UPDATE "outbox_events"
    SET "status" = 'PENDING'::"OutboxEventStatus",
        "next_attempt_at" = (${nextAttempt}::timestamptz AT TIME ZONE 'UTC'),
        "claim_token" = NULL,
        "locked_until" = NULL,
        "last_error" = ${cleanError},
        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
    WHERE "id" = ${params.id}::uuid
      AND "status" = 'PROCESSING'::"OutboxEventStatus"
      AND "claim_token" = ${params.claimToken}::uuid
  `;
  return { updated: updated === 1, deadLettered: false };
}

async function deliverClaimedEvent(
  event: ClaimedOutboxEvent,
  emailSender: EmailSender,
): Promise<void> {
  const payload = (event.payload ?? {}) as Record<string, unknown>;

  if (event.event_type === "ORDER_NOTIFICATION_EMAIL") {
    const orderPayload = payload as unknown as OrderEmailContext;
    const failures: string[] = [];
    const trackingSender: EmailSender = async (msg) => {
      const res = await emailSender(msg);
      if (!res.sent && res.provider !== "unconfigured") {
        failures.push(`${msg.to}: ${res.error ?? `provider ${res.provider} failed`}`);
      }
      return res;
    };
    await sendStoreOrderNotifications(orderPayload, trackingSender);
    if (failures.length > 0) {
      throw new Error(`Order notification delivery failed (${failures.join("; ")})`);
    }
    return;
  }

  if (
    event.event_type === "TRANSACTIONAL_EMAIL" ||
    event.event_type === "SUBSCRIPTION_WELCOME_EMAIL" ||
    event.event_type === "SUBSCRIPTION_ADMIN_ALERT_EMAIL"
  ) {
    const msg = payload as unknown as EmailMessagePayload;
    if (!msg.to || !msg.subject) {
      throw new Error("Invalid transactional email outbox payload (missing to/subject).");
    }
    const res = await emailSender(msg);
    if (!res.sent && res.provider !== "unconfigured") {
      throw new Error(res.error ?? `Email provider ${res.provider} failed to send`);
    }
    return;
  }

  throw new Error(`Unsupported outbox event_type "${event.event_type}".`);
}

/**
 * Processes a batch of pending/expired-lease outbox events safely outside DB transactions.
 * Concurrent workers are isolated by FOR UPDATE SKIP LOCKED + fencing `claim_token`.
 */
export async function processPendingOutboxEvents(
  db: PrismaClient,
  options: {
    limit?: number;
    leaseMs?: number;
    baseBackoffMs?: number;
    emailSender?: EmailSender;
    now?: Date;
    eventId?: string;
  } = {},
): Promise<ProcessOutboxResult> {
  const emailSender = options.emailSender ?? sendTransactionalEmail;
  const claimed = await claimPendingOutboxEvents(db, {
    limit: options.limit,
    leaseMs: options.leaseMs,
    now: options.now,
    eventId: options.eventId,
  });

  const summary: ProcessOutboxResult = {
    claimed: claimed.length,
    processed: 0,
    retried: 0,
    deadLettered: 0,
    staleSkipped: 0,
  };

  for (const event of claimed) {
    try {
      await deliverClaimedEvent(event, emailSender);
      const completed = await markOutboxEventProcessed(db, event.id, event.claim_token);
      if (completed) {
        summary.processed += 1;
      } else {
        summary.staleSkipped += 1;
        logger.warn(
          { eventId: event.id, dedupeKey: event.dedupe_key },
          "Stale outbox worker lost claim_token ownership before marking PROCESSED",
        );
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const failure = await markOutboxEventFailed(db, {
        id: event.id,
        claimToken: event.claim_token,
        attempts: event.attempts,
        maxAttempts: event.max_attempts,
        errorMessage: errMsg,
        baseBackoffMs: options.baseBackoffMs,
      });
      if (!failure.updated) {
        summary.staleSkipped += 1;
        logger.warn(
          { eventId: event.id, dedupeKey: event.dedupe_key },
          "Stale outbox worker lost claim_token ownership before marking FAILED/DEAD_LETTER",
        );
      } else if (failure.deadLettered) {
        summary.deadLettered += 1;
        logger.error(
          { eventId: event.id, dedupeKey: event.dedupe_key, attempts: event.attempts, err: errMsg },
          "Outbox event exhausted max attempts and moved to DEAD_LETTER",
        );
      } else {
        summary.retried += 1;
        logger.warn(
          { eventId: event.id, dedupeKey: event.dedupe_key, attempts: event.attempts, err: errMsg },
          "Outbox event failed and scheduled for backoff retry",
        );
      }
    }
  }

  return summary;
}

/**
 * Re-queues a DEAD_LETTER outbox event for operator-approved replay.
 */
export async function requeueDeadLetterOutboxEvent(
  db: PrismaClient,
  eventId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await db.$executeRaw`
    UPDATE "outbox_events"
    SET "status" = 'PENDING'::"OutboxEventStatus",
        "attempts" = 0,
        "claim_token" = NULL,
        "locked_until" = NULL,
        "dead_lettered_at" = NULL,
        "next_attempt_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
        "last_error" = NULL,
        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
    WHERE "id" = ${eventId}::uuid
      AND "status" = 'DEAD_LETTER'::"OutboxEventStatus"
  `;
  return updated === 1;
}

/**
 * Durable outbox dispatch helper for order notifications (COD & ONLINE payment capture):
 * 1. Persists a deduplicated `ORDER_NOTIFICATION_EMAIL` outbox record (`order-email:<orderId>`).
 * 2. Performs a best-effort immediate out-of-transaction flush so happy-path emails deliver right away,
 *    while any transient SMTP/provider failure stays durably in `outbox_events` for scheduled retry.
 */
export async function dispatchOrderNotificationsViaOutbox(
  db: PrismaClient,
  params: {
    storeId: string;
    orderId: string;
    payload: OrderNotificationOutboxPayload;
  },
  emailSender: EmailSender = sendTransactionalEmail,
): Promise<void> {
  const enqueued = await enqueueOutboxEvent(db, {
    eventType: "ORDER_NOTIFICATION_EMAIL",
    dedupeKey: `order-email:${params.orderId}`,
    storeId: params.storeId,
    payload: params.payload as unknown as Record<string, unknown>,
  });

  if (enqueued.id) {
    await processPendingOutboxEvents(db, {
      eventId: enqueued.id,
      emailSender,
    });
  }
}
