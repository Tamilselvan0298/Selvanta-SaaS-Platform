import type { Prisma, PrismaClient, StoreStatus } from "@prisma/client";
import type {
  AdminAuditAction,
  AdminAuditLogEntry,
  AdminAuditLogPage,
  AdminPlatformOverview,
  AdminStoreRow,
} from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";

export interface AdminActorContext {
  firebaseUid: string;
  email: string;
  requestIp: string | null;
}

export interface ListAdminAuditLogsFilters {
  limit: number;
  cursor?: string;
  action?: string;
  actor?: string;
  targetStoreId?: string;
}

function resolveStoreStatusAuditAction(
  previousStatus: StoreStatus,
  nextStatus: StoreStatus,
): AdminAuditAction {
  if (nextStatus === "SUSPENDED") {
    return "STORE_SUSPEND";
  }
  if (previousStatus === "SUSPENDED" && nextStatus === "ACTIVE") {
    return "STORE_REACTIVATE";
  }
  return "STORE_STATUS_CHANGE";
}

export async function getAdminPlatformOverview(db: PrismaClient): Promise<AdminPlatformOverview> {
  const [totalStores, activeStores, draftStores, suspendedStores, totalUsers, activeSubs, orders] =
    await Promise.all([
      db.store.count(),
      db.store.count({ where: { status: "ACTIVE" } }),
      db.store.count({ where: { status: "DRAFT" } }),
      db.store.count({ where: { status: "SUSPENDED" } }),
      db.user.count(),
      db.subscription.findMany({
        where: { status: "ACTIVE" },
        include: { plan: true },
      }),
      db.order.findMany({
        where: { status: { notIn: ["CANCELLED", "REFUNDED", "PENDING_PAYMENT"] } },
        select: { total: true },
      }),
    ]);

  let gmvPaise = 0n;
  for (const order of orders) {
    gmvPaise += order.total;
  }

  let mrrPaise = 0n;
  for (const sub of activeSubs) {
    mrrPaise +=
      sub.billingCycle === "YEARLY" ? sub.plan.yearlyPricePaise / 12n : sub.plan.monthlyPricePaise;
  }

  return {
    totalStores,
    activeStores,
    draftStores,
    suspendedStores,
    totalUsers,
    activeSubscriptions: activeSubs.length,
    totalOrders: orders.length,
    gmvPaise: gmvPaise.toString(),
    mrrPaise: mrrPaise.toString(),
  };
}

export async function listAdminStores(db: PrismaClient): Promise<AdminStoreRow[]> {
  const stores = await db.store.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      owner: { select: { name: true, email: true } },
      subscription: { include: { plan: true } },
      _count: { select: { products: true, orders: true } },
    },
  });

  return stores.map((store) => ({
    id: store.id,
    name: store.name,
    slug: store.slug,
    status: store.status,
    ownerName: store.owner.name,
    ownerEmail: store.owner.email,
    planCode: store.subscription?.plan.code ?? null,
    planName: store.subscription?.plan.name ?? null,
    subscriptionStatus: store.subscription?.status ?? null,
    productsCount: store._count.products,
    ordersCount: store._count.orders,
    createdAt: store.createdAt.toISOString(),
  }));
}

/**
 * Atomically updates a store's status and appends an immutable audit log entry
 * inside a single PostgreSQL transaction.
 */
export async function updateAdminStoreStatus(
  db: PrismaClient,
  storeId: string,
  status: StoreStatus,
  actor: AdminActorContext,
): Promise<AdminStoreRow> {
  const updated = await db.$transaction(async (tx) => {
    const existing = await tx.store.findUnique({
      where: { id: storeId },
      select: { id: true, status: true },
    });
    if (!existing) {
      throw new AppError(404, "STORE_NOT_FOUND", "Store was not found.");
    }

    const store = await tx.store.update({
      where: { id: storeId },
      data: { status },
      include: {
        owner: { select: { name: true, email: true } },
        subscription: { include: { plan: true } },
        _count: { select: { products: true, orders: true } },
      },
    });

    const action = resolveStoreStatusAuditAction(existing.status, status);

    await tx.adminAuditLog.create({
      data: {
        actorFirebaseUid: actor.firebaseUid,
        actorEmail: actor.email,
        action,
        targetStoreId: store.id,
        previousState: { status: existing.status } as Prisma.InputJsonValue,
        newState: { status: store.status } as Prisma.InputJsonValue,
        requestIp: actor.requestIp,
      },
    });

    return store;
  });

  return {
    id: updated.id,
    name: updated.name,
    slug: updated.slug,
    status: updated.status,
    ownerName: updated.owner.name,
    ownerEmail: updated.owner.email,
    planCode: updated.subscription?.plan.code ?? null,
    planName: updated.subscription?.plan.name ?? null,
    subscriptionStatus: updated.subscription?.status ?? null,
    productsCount: updated._count.products,
    ordersCount: updated._count.orders,
    createdAt: updated.createdAt.toISOString(),
  };
}

export async function listAdminAuditLogs(
  db: PrismaClient,
  filters: ListAdminAuditLogsFilters,
): Promise<AdminAuditLogPage> {
  const safeLimit = Math.min(50, Math.max(1, filters.limit));

  const where: Prisma.AdminAuditLogWhereInput = {};
  if (filters.action) {
    where.action = filters.action;
  }
  if (filters.targetStoreId) {
    where.targetStoreId = filters.targetStoreId;
  }
  if (filters.actor) {
    const actorFilter = filters.actor.trim();
    where.OR = [
      { actorEmail: { equals: actorFilter.toLowerCase(), mode: "insensitive" } },
      { actorFirebaseUid: actorFilter },
    ];
  }

  // Validate cursor exists if provided so invalid cursors fail clearly
  if (filters.cursor) {
    const cursorRow = await db.adminAuditLog.findUnique({
      where: { id: filters.cursor },
      select: { id: true },
    });
    if (!cursorRow) {
      throw new AppError(400, "INVALID_CURSOR", "Audit log pagination cursor was not found.");
    }
  }

  const rows = await db.adminAuditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: safeLimit + 1,
    ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

  const items: AdminAuditLogEntry[] = pageRows.map((row) => ({
    id: row.id,
    actorFirebaseUid: row.actorFirebaseUid,
    actorEmail: row.actorEmail,
    action: row.action,
    targetStoreId: row.targetStoreId,
    previousState:
      row.previousState && typeof row.previousState === "object"
        ? (row.previousState as Record<string, unknown>)
        : {},
    newState:
      row.newState && typeof row.newState === "object"
        ? (row.newState as Record<string, unknown>)
        : {},
    requestIp: row.requestIp,
    createdAt: row.createdAt.toISOString(),
  }));

  return {
    items,
    nextCursor,
    hasMore,
  };
}
