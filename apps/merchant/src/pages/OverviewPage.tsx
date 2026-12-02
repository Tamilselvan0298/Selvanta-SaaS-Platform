import { StatusBadge } from "@selvanta/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";

export function OverviewPage() {
  const { stores, activeStore, isLoading, isError, error } = useMerchantStores();

  const storeDetailQuery = useQuery({
    queryKey: ["merchant", "store", activeStore?.id],
    queryFn: async () => {
      if (!activeStore) return null;
      const response = await merchantApiClient.getStore(activeStore.id);
      return response.data;
    },
    enabled: Boolean(activeStore?.id),
  });

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading your stores from SELVANTA API...
      </div>
    );
  }

  if (isError) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6 text-sm text-rose-200"
      >
        Unable to load stores: {error instanceof Error ? error.message : "Unknown error"}
      </div>
    );
  }

  if (stores.length === 0 || !activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center shadow-xl shadow-black/40">
        <StatusBadge tone="violet">Welcome to SELVANTA</StatusBadge>
        <h1 className="mt-4 text-2xl font-bold text-white">Launch your first online store</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-300">
          Your merchant account is verified and synced. Complete store onboarding to create your
          isolated store workspace.
        </p>
        <Link
          to="/onboarding"
          className="mt-6 inline-flex items-center rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400"
        >
          Start Store Onboarding
        </Link>
      </section>
    );
  }

  const store = storeDetailQuery.data ?? activeStore;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-white">{store.name}</h1>
            <StatusBadge tone={store.status === "ACTIVE" ? "emerald" : "amber"}>
              {store.status}
            </StatusBadge>
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Authorized Role: <span className="font-medium text-violet-300">{store.role}</span> ·
            Slug: <span className="font-mono text-slate-200">{store.slug}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/settings"
            className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-4 py-2 text-xs font-semibold text-white transition hover:from-violet-500 hover:to-purple-400"
          >
            Store Settings
          </Link>
          <Link
            to="/onboarding"
            className="rounded-xl border border-violet-500/30 bg-[#150933] px-4 py-2 text-xs font-semibold text-violet-200 transition hover:border-violet-400 hover:text-white"
          >
            + New Store
          </Link>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Business Identity
          </p>
          <p className="mt-2 text-base font-semibold text-white">
            {store.businessName || store.name}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Category: {store.businessCategory || "Not set"}
          </p>
        </div>

        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Store Configuration
          </p>
          <p className="mt-2 text-base font-semibold text-white">{store.currency}</p>
          <p className="mt-1 text-xs text-slate-400">Timezone: {store.timezone}</p>
        </div>

        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Support Contact
          </p>
          <p className="mt-2 truncate text-sm font-medium text-white">
            {store.contactEmail || "No support email set"}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {store.contactPhone || "No support phone set"}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-violet-500/15 bg-[#110729] p-5 text-xs text-slate-400">
        All store data shown above is loaded live from PostgreSQL via server-verified tenant
        endpoints (<code className="text-violet-300">GET /api/v1/stores</code> and{" "}
        <code className="text-violet-300">GET /api/v1/stores/:id</code>). Catalog, theme selection,
        and order analytics modules will connect here in Sprints 2–5.
      </div>
    </section>
  );
}
