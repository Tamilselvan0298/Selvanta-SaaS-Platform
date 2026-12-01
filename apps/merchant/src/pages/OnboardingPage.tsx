import { DEFAULT_CURRENCY, DEFAULT_TIMEZONE } from "@selvanta/configuration";
import type { StoreWithRole } from "@selvanta/shared-types";
import { StatusBadge } from "@selvanta/ui";
import { createStoreSchema } from "@selvanta/validation";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useActiveStore } from "../hooks/useActiveStore";
import { MERCHANT_STORES_QUERY_KEY } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";
import { toStoreSlug } from "../utils/slug";

const BUSINESS_CATEGORIES = [
  "Apparel & Textiles",
  "Jewellery & Accessories",
  "Home & Kitchen",
  "Beauty & Personal Care",
  "Food & Organics",
  "Electronics & Gadgets",
  "Handicrafts & Artisanal",
  "Other",
] as const;

interface OnboardingFormValues {
  businessName: string;
  name: string;
  slug: string;
  businessCategory: string;
  contactEmail: string;
  contactPhone: string;
  currency: string;
}

export function OnboardingPage() {
  const { profile, refreshProfile } = useAuth();
  const { setSelectedStoreId } = useActiveStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [slugTouched, setSlugTouched] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdStore, setCreatedStore] = useState<StoreWithRole | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<OnboardingFormValues>({
    defaultValues: {
      businessName: "",
      name: "",
      slug: "",
      businessCategory: BUSINESS_CATEGORIES[0],
      contactEmail: profile?.email ?? "",
      contactPhone: profile?.phone ?? "",
      currency: DEFAULT_CURRENCY,
    },
  });

  const slugPreview = watch("slug") || "your-store";

  const onSubmit = async (values: OnboardingFormValues) => {
    setSubmitError(null);

    const payload = {
      businessName: values.businessName.trim() || undefined,
      name: values.name.trim(),
      slug: values.slug.trim().toLowerCase(),
      businessCategory: values.businessCategory.trim() || undefined,
      contactEmail: values.contactEmail.trim() || undefined,
      contactPhone: values.contactPhone.trim() || undefined,
      currency: values.currency.trim().toUpperCase() || DEFAULT_CURRENCY,
      timezone: DEFAULT_TIMEZONE,
    };

    const parsed = createStoreSchema.safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (typeof field === "string" && field in values) {
          setError(field as keyof OnboardingFormValues, { message: issue.message });
        }
      }
      setSubmitError("Please fix the highlighted fields before creating your store.");
      return;
    }

    try {
      const response = await merchantApiClient.createStore(parsed.data);
      const store = response.data;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: MERCHANT_STORES_QUERY_KEY }),
        refreshProfile(),
      ]);
      setSelectedStoreId(store.id);
      setCreatedStore(store);
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "Could not create store. Please try again.",
      );
    }
  };

  if (createdStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-emerald-400/25 bg-[#150933] p-8 shadow-xl shadow-black/40">
        <StatusBadge tone="emerald">Store Created</StatusBadge>
        <h1 className="mt-4 text-2xl font-bold text-white">{createdStore.name} is ready</h1>
        <p className="mt-2 text-sm text-slate-300">
          Your isolated multi-tenant store has been created in PostgreSQL and your{" "}
          <strong className="text-white">{createdStore.role}</strong> membership is active.
        </p>

        <dl className="mt-6 grid gap-3 rounded-xl border border-violet-500/20 bg-[#0b051d] p-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-slate-400">Store slug</dt>
            <dd className="mt-0.5 font-mono text-violet-200">{createdStore.slug}</dd>
          </div>
          <div>
            <dt className="text-slate-400">Status</dt>
            <dd className="mt-0.5 font-medium text-white">{createdStore.status}</dd>
          </div>
          <div>
            <dt className="text-slate-400">Currency &amp; Timezone</dt>
            <dd className="mt-0.5 font-medium text-white">
              {createdStore.currency} · {createdStore.timezone}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400">Assigned Role</dt>
            <dd className="mt-0.5 font-medium text-emerald-300">{createdStore.role}</dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => navigate("/", { replace: true })}
            className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400"
          >
            Go to Dashboard Overview
          </button>
          <button
            type="button"
            onClick={() => setCreatedStore(null)}
            className="rounded-xl border border-violet-500/30 px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-white/5"
          >
            Create Another Store
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <div className="space-y-2">
        <StatusBadge tone="violet">Store Onboarding</StatusBadge>
        <h1 className="text-2xl font-bold text-white">Create your online store</h1>
        <p className="text-sm text-slate-400">
          Set up your store details below. You will automatically be assigned as the store{" "}
          <span className="text-slate-200">OWNER</span>.
        </p>
      </div>

      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 shadow-xl shadow-black/40">
        {submitError && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200"
          >
            {submitError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="business-name" className="block text-xs font-medium text-slate-300">
                Legal / Business name
              </label>
              <input
                id="business-name"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Ananya Handloom Pvt Ltd"
                {...register("businessName")}
              />
              {errors.businessName && (
                <p className="text-xs text-rose-300">{errors.businessName.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="store-name" className="block text-xs font-medium text-slate-300">
                Store name <span className="text-rose-400">*</span>
              </label>
              <input
                id="store-name"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Ananya Silks"
                {...register("name", {
                  required: "Store name is required",
                  onChange: (event) => {
                    if (!slugTouched) {
                      setValue("slug", toStoreSlug(String(event.target.value)), {
                        shouldValidate: false,
                      });
                    }
                  },
                })}
              />
              {errors.name && <p className="text-xs text-rose-300">{errors.name.message}</p>}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="store-slug" className="block text-xs font-medium text-slate-300">
              Store URL slug <span className="text-rose-400">*</span>
            </label>
            <input
              id="store-slug"
              type="text"
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              placeholder="ananya-silks"
              {...register("slug", {
                required: "Store slug is required",
                onChange: () => setSlugTouched(true),
              })}
            />
            <p className="text-xs text-slate-400">
              Storefront subdomain preview:{" "}
              <span className="font-mono text-violet-300">{slugPreview}.selvanta.in</span>
            </p>
            {errors.slug && <p className="text-xs text-rose-300">{errors.slug.message}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="business-category"
                className="block text-xs font-medium text-slate-300"
              >
                Business category
              </label>
              <select
                id="business-category"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                {...register("businessCategory")}
              >
                {BUSINESS_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="store-currency" className="block text-xs font-medium text-slate-300">
                Default currency
              </label>
              <input
                id="store-currency"
                type="text"
                readOnly
                className="w-full cursor-not-allowed rounded-xl border border-violet-500/15 bg-[#0b051d]/70 px-3.5 py-2.5 text-sm text-slate-300"
                {...register("currency")}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="contact-email" className="block text-xs font-medium text-slate-300">
                Support email
              </label>
              <input
                id="contact-email"
                type="email"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="support@ananyasilks.in"
                {...register("contactEmail")}
              />
              {errors.contactEmail && (
                <p className="text-xs text-rose-300">{errors.contactEmail.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="contact-phone" className="block text-xs font-medium text-slate-300">
                Support phone (India)
              </label>
              <input
                id="contact-phone"
                type="tel"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="+919876543210"
                {...register("contactPhone")}
              />
              {errors.contactPhone && (
                <p className="text-xs text-rose-300">{errors.contactPhone.message}</p>
              )}
            </div>
          </div>

          {/* Logo upload placeholder per Sprint 1 Day 7 blueprint */}
          <div className="rounded-xl border border-dashed border-violet-500/30 bg-[#0b051d]/60 p-4">
            <p className="text-xs font-medium text-slate-300">Store logo upload</p>
            <p className="mt-1 text-xs text-slate-400">
              Placeholder ready — Google Cloud Storage signed media uploads will be enabled in
              Sprint 2/3 after storage bucket approval.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="rounded-xl border border-violet-500/25 px-4 py-2.5 text-sm font-medium text-slate-300 hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? "Creating store..." : "Create store"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
