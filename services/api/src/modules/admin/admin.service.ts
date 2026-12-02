import type { PrismaClient, StoreStatus } from "@prisma/client";
import type { AdminPlatformOverview, AdminStoreRow } from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";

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

export async function updateAdminStoreStatus(
  db: PrismaClient,
  storeId: string,
  status: StoreStatus,
): Promise<AdminStoreRow> {
  const existing = await db.store.findUnique({ where: { id: storeId }, select: { id: true } });
  if (!existing) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store was not found.");
  }

  const updated = await db.store.update({
    where: { id: storeId },
    data: { status },
    include: {
      owner: { select: { name: true, email: true } },
      subscription: { include: { plan: true } },
      _count: { select: { products: true, orders: true } },
    },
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
