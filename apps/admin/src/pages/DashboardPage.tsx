import { StatusBadge } from "@selvanta/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { useEffect, useState, type FormEvent } from "react";
import { buildStorefrontUrl, formatStorefrontDisplay } from "../lib/storefront-url";
import { adminApiClient } from "../services/api";
import { getAdminAuth } from "../services/firebase";

function formatPaiseInr(paiseString: string): string {
  try {
    const rupees = BigInt(paiseString) / 100n;
    return `₹${rupees.toLocaleString("en-IN")}`;
  } catch {
    return "₹0";
  }
}

export function DashboardPage() {
  const queryClient = useQueryClient();
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const auth = getAdminAuth();

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    return onAuthStateChanged(auth, (user) => {
      setAdminUser(user);
      setAuthReady(true);
    });
  }, [auth]);

  const overviewQuery = useQuery({
    queryKey: ["admin", "overview", adminUser?.uid],
    queryFn: async () => (await adminApiClient.getAdminOverview()).data,
    enabled: Boolean(adminUser),
    retry: false,
  });

  const storesQuery = useQuery({
    queryKey: ["admin", "stores", adminUser?.uid],
    queryFn: async () => (await adminApiClient.listAdminStores()).data,
    enabled: Boolean(adminUser) && overviewQuery.isSuccess,
    retry: false,
  });

  const statusMutation = useMutation({
    mutationFn: async ({
      storeId,
      status,
    }: {
      storeId: string;
      status: "DRAFT" | "ACTIVE" | "SUSPENDED";
    }) => (await adminApiClient.updateAdminStoreStatus(storeId, status)).data,
    onSuccess: async (updated) => {
      setActionMessage(`Updated "${updated.name}" status to ${updated.status}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "overview"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "stores"] }),
      ]);
    },
  });

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!auth) return;
    setLoginError(null);
    setSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Failed to sign in.");
    } finally {
      setSigningIn(false);
    }
  };

  if (!authReady) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#14082e] p-8 text-sm text-slate-300">
        Checking super-admin session...
      </div>
    );
  }

  if (!auth) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-amber-400/30 bg-amber-500/10 p-6 text-sm text-amber-100">
        Firebase client config is missing in <code>apps/admin/.env.local</code>.
      </div>
    );
  }

  if (!adminUser) {
    return (
      <section className="mx-auto max-w-md rounded-3xl border border-violet-500/25 bg-[#13082c] p-6 shadow-2xl sm:p-8">
        <StatusBadge tone="amber">Super-Admin Sign In</StatusBadge>
        <h1 className="mt-4 text-2xl font-bold text-white">SELVANTA Platform Console</h1>
        <p className="mt-1 text-xs text-slate-400">
          Sign in with an email listed in server-side <code>PLATFORM_ADMIN_EMAILS</code>.
        </p>

        {loginError && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {loginError}
          </div>
        )}

        <form onSubmit={(e) => void handleLogin(e)} className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-email" className="block text-xs font-medium text-slate-300">
              Admin Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="founder@selvanta.in"
              className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="admin-password" className="block text-xs font-medium text-slate-300">
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={signingIn}
            className="w-full rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:opacity-50"
          >
            {signingIn ? "Verifying..." : "Sign In to Platform Console"}
          </button>
        </form>
      </section>
    );
  }

  if (overviewQuery.isError) {
    return (
      <section className="mx-auto max-w-xl space-y-4 rounded-2xl border border-rose-400/35 bg-rose-500/10 p-6">
        <StatusBadge tone="amber">Access Denied</StatusBadge>
        <h1 className="text-xl font-bold text-white">Super-Admin Authorization Failed</h1>
        <p className="text-xs leading-relaxed text-rose-200">
          {overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : "Your account is not authorized as a SELVANTA Platform Super-Admin."}
        </p>
        <button
          type="button"
          onClick={() => void signOut(auth)}
          className="rounded-xl border border-white/20 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
        >
          Sign Out ({adminUser.email})
        </button>
      </section>
    );
  }

  const overview = overviewQuery.data;
  const stores = storesQuery.data ?? [];

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white sm:text-3xl">
            Platform Administration &amp; Tenant Governance
          </h1>
          <p className="mt-1 text-xs text-slate-400 sm:text-sm">
            Signed in as <span className="font-mono text-violet-300">{adminUser.email}</span> · Live
            multi-tenant PostgreSQL metrics
          </p>
        </div>

        <button
          type="button"
          onClick={() => void signOut(auth)}
          className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
        >
          Sign Out
        </button>
      </div>

      {actionMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {actionMessage}
        </div>
      )}

      {/* Responsive SaaS KPI Cards */}
      {overview && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            {
              label: "Total Tenant Stores",
              value: String(overview.totalStores),
              sub: `${overview.activeStores} Active · ${overview.draftStores} Draft`,
            },
            {
              label: "Registered Merchants",
              value: String(overview.totalUsers),
              sub: `${overview.activeSubscriptions} Active Subscriptions`,
            },
            {
              label: "Estimated MRR",
              value: formatPaiseInr(overview.mrrPaise),
              sub: "Recurring subscription revenue",
            },
            {
              label: "Platform GMV",
              value: formatPaiseInr(overview.gmvPaise),
              sub: `${overview.totalOrders} Confirmed Store Orders`,
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-violet-500/20 bg-[#13082c] p-5"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {kpi.label}
              </p>
              <p className="mt-2 text-2xl font-bold text-white sm:text-3xl">{kpi.value}</p>
              <p className="mt-1 text-[11px] text-slate-400">{kpi.sub}</p>
            </div>
          ))}
        </div>
      )}

      {/* All Tenant Stores Table */}
      <div className="overflow-hidden rounded-2xl border border-violet-500/20 bg-[#13082c]">
        <div className="border-b border-white/10 px-5 py-4">
          <h2 className="text-sm font-semibold text-white">All Client Stores ({stores.length})</h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-white/10 bg-[#0d0521] text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-5 py-3">Store &amp; Subdomain</th>
                <th className="px-5 py-3">Owner</th>
                <th className="px-5 py-3">Plan</th>
                <th className="px-5 py-3">Catalog / Orders</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {stores.map((store) => (
                <tr key={store.id} className="hover:bg-white/[0.02]">
                  <td className="px-5 py-4">
                    <p className="font-semibold text-white">{store.name}</p>
                    <a
                      href={buildStorefrontUrl(store.slug)}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-violet-300 hover:underline"
                    >
                      {formatStorefrontDisplay(store.slug)} ↗
                    </a>
                  </td>
                  <td className="px-5 py-4 text-slate-300">
                    <p>{store.ownerName || "—"}</p>
                    <p className="text-[11px] text-slate-400">{store.ownerEmail || "—"}</p>
                  </td>
                  <td className="px-5 py-4">
                    <span className="font-semibold text-amber-300">
                      {store.planName || "Unassigned"}
                    </span>
                    {store.subscriptionStatus && (
                      <p className="text-[10px] text-slate-400">{store.subscriptionStatus}</p>
                    )}
                  </td>
                  <td className="px-5 py-4 font-mono text-slate-300">
                    {store.productsCount} products · {store.ordersCount} orders
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge
                      tone={
                        store.status === "ACTIVE"
                          ? "emerald"
                          : store.status === "DRAFT"
                            ? "amber"
                            : "slate"
                      }
                    >
                      {store.status}
                    </StatusBadge>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      {store.status !== "ACTIVE" && (
                        <button
                          type="button"
                          disabled={statusMutation.isPending}
                          onClick={() =>
                            statusMutation.mutate({ storeId: store.id, status: "ACTIVE" })
                          }
                          className="rounded-lg border border-emerald-400/35 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/15"
                        >
                          Activate
                        </button>
                      )}
                      {store.status !== "SUSPENDED" && (
                        <button
                          type="button"
                          disabled={statusMutation.isPending}
                          onClick={() =>
                            statusMutation.mutate({ storeId: store.id, status: "SUSPENDED" })
                          }
                          className="rounded-lg border border-rose-400/35 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/15"
                        >
                          Suspend
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
