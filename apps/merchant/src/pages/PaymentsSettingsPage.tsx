import { StatusBadge } from "@selvanta/ui";
import { updateStorePaymentMethodsSchema } from "@selvanta/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";

export function PaymentsSettingsPage() {
  const { activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();

  const [codEnabled, setCodEnabled] = useState(true);
  const [razorpayEnabled, setRazorpayEnabled] = useState(false);
  const [razorpayKeyId, setRazorpayKeyId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canEdit = activeStore?.role === "OWNER" || activeStore?.role === "ADMIN";

  const paymentQuery = useQuery({
    queryKey: ["merchant", "payment-methods", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.getStorePaymentMethods(activeStore.id)).data : null,
    enabled: Boolean(activeStore?.id),
  });

  useEffect(() => {
    const data = paymentQuery.data;
    if (!data) return;
    setCodEnabled(data.codEnabled);
    setRazorpayEnabled(data.razorpayEnabled);
    setRazorpayKeyId(data.razorpayKeyId ?? "");
    setMessage(null);
    setError(null);
  }, [paymentQuery.data, activeStore?.id]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeStore) throw new Error("No active store selected.");
      const payload = {
        codEnabled,
        razorpayEnabled,
        razorpayMode: "test" as const,
        razorpayKeyId: razorpayKeyId.trim() || null,
      };
      const parsed = updateStorePaymentMethodsSchema.safeParse(payload);
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid payment settings.");
      }
      return (await merchantApiClient.updateStorePaymentMethods(activeStore.id, parsed.data)).data;
    },
    onSuccess: (updated) => {
      setError(null);
      setMessage("Payment methods saved to PostgreSQL.");
      if (activeStore) {
        queryClient.setQueryData(["merchant", "payment-methods", activeStore.id], updated);
      }
    },
    onError: (err) => {
      setMessage(null);
      setError(err instanceof Error ? err.message : "Failed to save payment settings.");
    },
  });

  if (storesLoading || paymentQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading payment settings...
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

  const serverConfigured = paymentQuery.data?.serverRazorpayConfigured ?? false;

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <StatusBadge tone="violet">Payment Gateways</StatusBadge>
          <StatusBadge tone={serverConfigured ? "emerald" : "amber"}>
            {serverConfigured ? "Razorpay Server Keys Ready" : "Razorpay Test Keys Not Set"}
          </StatusBadge>
        </div>
        <h1 className="mt-3 text-2xl font-bold text-white">Payments &amp; Checkout</h1>
        <p className="mt-1 text-sm text-slate-400">
          Choose which payment options shoppers see on your {activeStore.name} storefront checkout.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {message}
        </div>
      )}

      {/* COD Card */}
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">Cash on Delivery (COD)</h2>
            <p className="mt-1 text-xs text-slate-400">
              Shoppers pay cash or UPI on delivery. Orders confirm immediately and reserve stock.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-white">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={codEnabled}
              onChange={(e) => setCodEnabled(e.target.checked)}
              className="h-4 w-4 accent-violet-500"
            />
            {codEnabled ? "Enabled" : "Disabled"}
          </label>
        </div>
      </div>

      {/* Razorpay Card */}
      <div className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-white">
                Razorpay Online Checkout (UPI · GPay · PhonePe · Cards)
              </h2>
              <StatusBadge tone="amber">Test Mode</StatusBadge>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Accept Google Pay (GPay), PhonePe, Paytm, BHIM UPI, Debit/Credit Cards, and NetBanking
              in one verified checkout modal. Orders confirm only after HMAC-SHA256 verification.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-white">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={razorpayEnabled}
              onChange={(e) => setRazorpayEnabled(e.target.checked)}
              className="h-4 w-4 accent-violet-500"
            />
            {razorpayEnabled ? "Enabled" : "Disabled"}
          </label>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="rzp-key-id" className="block text-xs font-medium text-slate-300">
            Razorpay Publishable Key ID{" "}
            <span className="text-slate-500">(optional override, rzp_test_...)</span>
          </label>
          <input
            id="rzp-key-id"
            type="text"
            disabled={!canEdit}
            value={razorpayKeyId}
            onChange={(e) => setRazorpayKeyId(e.target.value)}
            placeholder="rzp_test_xxxxxxxxxxxxxx"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
          />
          <p className="text-[11px] text-slate-400">
            Private secrets (<code className="text-violet-300">RAZORPAY_KEY_SECRET</code> &amp;{" "}
            <code className="text-violet-300">RAZORPAY_WEBHOOK_SECRET</code>) are stored strictly in
            server environment variables — never in frontend code.
          </p>
        </div>
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-6 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:opacity-50"
          >
            {saveMutation.isPending ? "Saving..." : "Save Payment Settings"}
          </button>
        </div>
      )}
    </section>
  );
}
