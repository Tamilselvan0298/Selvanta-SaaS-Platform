import type { OrderStatus } from "@selvanta/shared-types";
import { StatusBadge } from "@selvanta/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";
import { formatPaiseInr } from "../utils/money";

const ORDER_STATUS_OPTIONS: OrderStatus[] = [
  "CONFIRMED",
  "PROCESSING",
  "PACKED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
];

export function OrdersPage() {
  const { activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();

  const canManage =
    activeStore?.role === "OWNER" ||
    activeStore?.role === "ADMIN" ||
    activeStore?.role === "MANAGER";

  const ordersQuery = useQuery({
    queryKey: ["merchant", "orders", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.listOrders(activeStore.id)).data : [],
    enabled: Boolean(activeStore?.id),
  });

  const statusMutation = useMutation({
    mutationFn: async ({
      orderId,
      status,
      expectedStatus,
    }: {
      orderId: string;
      status: OrderStatus;
      expectedStatus: OrderStatus;
    }) => {
      if (!activeStore) throw new Error("No active store selected.");
      return (
        await merchantApiClient.updateOrderStatus(activeStore.id, orderId, status, expectedStatus)
      ).data;
    },
    onSuccess: async () => {
      if (activeStore) {
        await queryClient.invalidateQueries({ queryKey: ["merchant", "orders", activeStore.id] });
      }
    },
    onError: async () => {
      if (activeStore) {
        await queryClient.invalidateQueries({ queryKey: ["merchant", "orders", activeStore.id] });
      }
    },
  });

  if (storesLoading || ordersQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading orders...
      </div>
    );
  }

  if (!activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center">
        <h1 className="text-xl font-bold text-white">No store selected</h1>
        <Link
          to="/onboarding"
          className="mt-5 inline-flex rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Create Store
        </Link>
      </section>
    );
  }

  const orders = ordersQuery.data ?? [];

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <div>
        <StatusBadge tone="violet">Order Fulfillment</StatusBadge>
        <h1 className="mt-3 text-2xl font-bold text-white">Orders ({orders.length})</h1>
        <p className="mt-1 text-sm text-slate-400">
          Customer orders placed on your {activeStore.name} storefront appear here live from
          PostgreSQL.
        </p>
      </div>

      {statusMutation.isError && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          {statusMutation.error instanceof Error
            ? statusMutation.error.message
            : "Order status could not be updated because it changed concurrently. Orders have been refreshed."}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-8 text-center text-sm text-slate-400">
          No customer orders yet. Publish your store, add an active product, and place a test COD
          order from your storefront to see it appear here.
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div
              key={order.id}
              className="rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-white">
                      {order.orderNumber}
                    </span>
                    <StatusBadge
                      tone={
                        order.status === "DELIVERED"
                          ? "emerald"
                          : order.status === "CANCELLED"
                            ? "slate"
                            : "amber"
                      }
                    >
                      {order.status}
                    </StatusBadge>
                    <StatusBadge tone="violet">{order.paymentMethod}</StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    {order.customerName} · {order.customerPhone}
                    {order.customerEmail ? ` · ${order.customerEmail}` : ""}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {order.shippingAddressLine1}
                    {order.shippingAddressLine2 ? `, ${order.shippingAddressLine2}` : ""},{" "}
                    {order.shippingCity}, {order.shippingState} — {order.shippingPostalCode}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <p className="text-lg font-bold text-white">{formatPaiseInr(order.totalPaise)}</p>
                  {canManage && (
                    <select
                      aria-label={`Order ${order.orderNumber} status`}
                      value={order.status}
                      disabled={statusMutation.isPending}
                      onChange={(event) =>
                        statusMutation.mutate({
                          orderId: order.id,
                          status: event.target.value as OrderStatus,
                          expectedStatus: order.status,
                        })
                      }
                      className="rounded-xl border border-violet-500/30 bg-[#0b051d] px-3 py-1.5 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
                    >
                      {!ORDER_STATUS_OPTIONS.includes(order.status) && (
                        <option value={order.status}>{order.status}</option>
                      )}
                      {ORDER_STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <div className="mt-4 border-t border-violet-500/15 pt-3">
                <ul className="space-y-1 text-xs text-slate-300">
                  {order.items.map((item) => (
                    <li key={item.id} className="flex justify-between">
                      <span>
                        {item.productName} × {item.quantity}
                      </span>
                      <span className="font-mono text-white">
                        {formatPaiseInr(item.lineTotalPaise)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
