-- Migration 014 (Phase 2F): Durable Transactional Outbox for Email & Async Notifications
-- Strictly additive migration. Migrations 001 through 013 are preserved completely untouched.

CREATE TYPE "OutboxEventStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'PROCESSED',
  'DEAD_LETTER'
);

CREATE TABLE "outbox_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID,
  "event_type" TEXT NOT NULL,
  "dedupe_key" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "claim_token" UUID,
  "locked_until" TIMESTAMP(3),
  "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMP(3),
  "dead_lettered_at" TIMESTAMP(3),
  "last_error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "outbox_events_attempts_chk" CHECK ("attempts" >= 0),
  CONSTRAINT "outbox_events_max_attempts_chk" CHECK ("max_attempts" >= 1),
  CONSTRAINT "outbox_events_processed_at_chk" CHECK (
    ("status" = 'PROCESSED' AND "processed_at" IS NOT NULL)
    OR ("status" <> 'PROCESSED' AND "processed_at" IS NULL)
  ),
  CONSTRAINT "outbox_events_dead_lettered_at_chk" CHECK (
    ("status" = 'DEAD_LETTER' AND "dead_lettered_at" IS NOT NULL)
    OR ("status" <> 'DEAD_LETTER' AND "dead_lettered_at" IS NULL)
  ),
  CONSTRAINT "outbox_events_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "outbox_events_dedupe_key_key" ON "outbox_events"("dedupe_key");
CREATE INDEX "outbox_events_status_next_attempt_at_idx" ON "outbox_events"("status", "next_attempt_at");
CREATE INDEX "outbox_events_status_locked_until_idx" ON "outbox_events"("status", "locked_until");
CREATE INDEX "outbox_events_store_id_created_at_idx" ON "outbox_events"("store_id", "created_at");
