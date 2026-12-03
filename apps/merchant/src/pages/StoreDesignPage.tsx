import { StatusBadge } from "@selvanta/ui";
import { updateStoreThemeSchema } from "@selvanta/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { ImageUploadField } from "../components/ImageUploadField";
import { MERCHANT_STORES_QUERY_KEY, useMerchantStores } from "../hooks/useMerchantStores";
import { buildStorefrontUrl } from "../lib/storefront-url";
import { merchantApiClient } from "../services/api";

interface StoreDesignFormValues {
  themeCode: string;
  heroTitle: string;
  heroSubtitle: string;
  heroCtaText: string;
  heroBannerUrl: string;
  announcementText: string;
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function StoreDesignPage() {
  const { stores, activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const canEdit = activeStore?.role === "OWNER" || activeStore?.role === "ADMIN";

  const themesQuery = useQuery({
    queryKey: ["merchant", "themes"],
    queryFn: async () => (await merchantApiClient.listThemes()).data,
  });

  const storeThemeQuery = useQuery({
    queryKey: ["merchant", "store-theme", activeStore?.id],
    queryFn: async () => {
      if (!activeStore) return null;
      return (await merchantApiClient.getStoreTheme(activeStore.id)).data;
    },
    enabled: Boolean(activeStore?.id),
  });

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<StoreDesignFormValues>({
    defaultValues: {
      themeCode: "minimal-luxe",
      heroTitle: "",
      heroSubtitle: "",
      heroCtaText: "Shop Collection",
      heroBannerUrl: "",
      announcementText: "",
    },
  });

  useEffect(() => {
    const data = storeThemeQuery.data;
    if (!data) return;
    reset({
      themeCode: data.theme.code,
      heroTitle: data.heroTitle ?? "",
      heroSubtitle: data.heroSubtitle ?? "",
      heroCtaText: data.heroCtaText ?? "",
      heroBannerUrl: data.heroBannerUrl ?? "",
      announcementText: data.announcementText ?? "",
    });
    setStatusMessage(null);
    setErrorMessage(null);
  }, [storeThemeQuery.data, activeStore?.id, reset]);

  const saveThemeMutation = useMutation({
    mutationFn: async (values: StoreDesignFormValues) => {
      if (!activeStore) throw new Error("No active store selected.");
      const payload = {
        themeCode: values.themeCode,
        heroTitle: emptyToNull(values.heroTitle),
        heroSubtitle: emptyToNull(values.heroSubtitle),
        heroCtaText: emptyToNull(values.heroCtaText),
        heroBannerUrl: emptyToNull(values.heroBannerUrl),
        announcementText: emptyToNull(values.announcementText),
      };
      const parsed = updateStoreThemeSchema.safeParse(payload);
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid theme configuration.");
      }
      return (await merchantApiClient.updateStoreTheme(activeStore.id, parsed.data)).data;
    },
    onSuccess: (updated) => {
      setErrorMessage(null);
      setStatusMessage("Store design saved to PostgreSQL.");
      if (activeStore) {
        queryClient.setQueryData(["merchant", "store-theme", activeStore.id], updated);
      }
    },
    onError: (err) => {
      setStatusMessage(null);
      setErrorMessage(err instanceof Error ? err.message : "Failed to save store design.");
    },
  });

  const publishMutation = useMutation({
    mutationFn: async (action: "publish" | "unpublish") => {
      if (!activeStore) throw new Error("No active store selected.");
      return action === "publish"
        ? (await merchantApiClient.publishStore(activeStore.id)).data
        : (await merchantApiClient.unpublishStore(activeStore.id)).data;
    },
    onSuccess: async (updatedStore) => {
      setErrorMessage(null);
      setStatusMessage(
        updatedStore.status === "ACTIVE"
          ? "Store published! Your public storefront is now live."
          : "Store switched back to DRAFT.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: MERCHANT_STORES_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["merchant", "store", updatedStore.id] }),
      ]);
    },
    onError: (err) => {
      setStatusMessage(null);
      setErrorMessage(err instanceof Error ? err.message : "Failed to change store status.");
    },
  });

  if (storesLoading || themesQuery.isLoading || storeThemeQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading store themes...
      </div>
    );
  }

  if (stores.length === 0 || !activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center">
        <StatusBadge tone="violet">Store Design</StatusBadge>
        <h1 className="mt-4 text-xl font-bold text-white">No store selected</h1>
        <Link
          to="/onboarding"
          className="mt-5 inline-flex rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Create Store
        </Link>
      </section>
    );
  }

  const selectedCode = watch("themeCode");
  const heroBannerUrlValue = watch("heroBannerUrl");
  const themes = themesQuery.data ?? [];
  const liveStorefrontUrl = buildStorefrontUrl(activeStore.slug);

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <StatusBadge tone="violet">Store Design &amp; Publishing</StatusBadge>
            <StatusBadge tone={activeStore.status === "ACTIVE" ? "emerald" : "amber"}>
              {activeStore.status}
            </StatusBadge>
          </div>
          <h1 className="mt-3 text-2xl font-bold text-white">{activeStore.name}</h1>
          <p className="mt-1 text-sm text-slate-400">
            Choose a storefront theme, customize your hero banner copy, and publish your online
            store.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeStore.status === "ACTIVE" && (
            <a
              href={liveStorefrontUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              Open Live Storefront ↗
            </a>
          )}
          {canEdit &&
            (activeStore.status === "ACTIVE" ? (
              <button
                type="button"
                disabled={publishMutation.isPending}
                onClick={() => publishMutation.mutate("unpublish")}
                className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
              >
                {publishMutation.isPending ? "Updating..." : "Unpublish (Draft)"}
              </button>
            ) : (
              <button
                type="button"
                disabled={publishMutation.isPending}
                onClick={() => publishMutation.mutate("publish")}
                className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-2 text-xs font-semibold text-white transition hover:from-emerald-500 hover:to-teal-400 disabled:opacity-50"
              >
                {publishMutation.isPending ? "Publishing..." : "Publish Store"}
              </button>
            ))}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {statusMessage}
        </div>
      )}

      <form
        onSubmit={handleSubmit((values) => saveThemeMutation.mutate(values))}
        className="space-y-6"
        noValidate
      >
        <div className="space-y-3 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6">
          <h2 className="text-sm font-semibold text-white">Select Theme</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {themes.map((theme) => {
              const isSelected = selectedCode === theme.code;
              return (
                <button
                  key={theme.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setValue("themeCode", theme.code, { shouldDirty: true })}
                  className={`rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? "border-violet-400 bg-violet-600/20 ring-2 ring-violet-400/40"
                      : "border-violet-500/20 bg-[#0b051d] hover:border-violet-400/40"
                  }`}
                >
                  <div
                    className="mb-3 flex h-16 items-center justify-between rounded-xl border border-white/10 px-3"
                    style={{
                      backgroundColor: theme.defaultConfig.surface,
                      color: theme.defaultConfig.text,
                    }}
                  >
                    <span className="text-xs font-bold">{theme.name}</span>
                    <span className="flex gap-1.5">
                      <span
                        className="h-4 w-4 rounded-full border border-black/20"
                        style={{ backgroundColor: theme.defaultConfig.primary }}
                      />
                      <span
                        className="h-4 w-4 rounded-full border border-black/20"
                        style={{ backgroundColor: theme.defaultConfig.accent }}
                      />
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-white">{theme.name}</p>
                  <p className="mt-1 text-xs text-slate-400">{theme.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        <fieldset
          disabled={!canEdit || saveThemeMutation.isPending}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6"
        >
          <legend className="px-1 text-sm font-semibold text-white">
            Homepage Hero &amp; Banner
          </legend>

          <div className="space-y-1.5">
            <label
              htmlFor="design-announcement"
              className="block text-xs font-medium text-slate-300"
            >
              Top announcement bar <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id="design-announcement"
              type="text"
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              placeholder="Free shipping across Tamil Nadu on orders above ₹999"
              {...register("announcementText")}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="design-hero-title"
                className="block text-xs font-medium text-slate-300"
              >
                Hero headline
              </label>
              <input
                id="design-hero-title"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Handcrafted Collections for Every Occasion"
                {...register("heroTitle")}
              />
              {errors.heroTitle && (
                <p className="text-xs text-rose-300">{errors.heroTitle.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="design-hero-cta" className="block text-xs font-medium text-slate-300">
                Primary button label
              </label>
              <input
                id="design-hero-cta"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Shop Collection"
                {...register("heroCtaText")}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="design-hero-sub" className="block text-xs font-medium text-slate-300">
              Hero subtitle
            </label>
            <textarea
              id="design-hero-sub"
              rows={2}
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              placeholder="Direct from our studio to your doorstep across India."
              {...register("heroSubtitle")}
            />
          </div>

          <ImageUploadField
            id="design-banner-url"
            storeId={activeStore.id}
            purpose="banner"
            label="Hero Banner Image"
            hint="wide 16:9 recommended"
            value={heroBannerUrlValue}
            onChange={(url) => setValue("heroBannerUrl", url, { shouldDirty: true })}
            placeholder="https://images.unsplash.com/..."
            aspect="banner"
            disabled={!canEdit || saveThemeMutation.isPending}
          />
        </fieldset>

        {canEdit && (
          <div className="flex items-center justify-end">
            <button
              type="submit"
              disabled={saveThemeMutation.isPending}
              className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-6 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:opacity-50"
            >
              {saveThemeMutation.isPending ? "Saving design..." : "Save Store Design"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
