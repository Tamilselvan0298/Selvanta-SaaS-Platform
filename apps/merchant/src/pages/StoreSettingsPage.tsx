import { StatusBadge } from "@selvanta/ui";
import { updateStoreSettingsSchema } from "@selvanta/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { INDIAN_STATES, STORE_BUSINESS_CATEGORIES } from "../features/store-settings/constants";
import { MERCHANT_STORES_QUERY_KEY, useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";

interface StoreSettingsFormValues {
  legalBusinessName: string;
  businessCategory: string;
  storeDescription: string;
  gstin: string;
  supportEmail: string;
  supportPhone: string;
  whatsappNumber: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  logoUrl: string;
  faviconUrl: string;
  primaryColor: string;
  accentColor: string;
  instagramUrl: string;
  facebookUrl: string;
  youtubeUrl: string;
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function StoreSettingsPage() {
  const { stores, activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const canEdit = activeStore?.role === "OWNER" || activeStore?.role === "ADMIN";

  const settingsQuery = useQuery({
    queryKey: ["merchant", "store-settings", activeStore?.id],
    queryFn: async () => {
      if (!activeStore) return null;
      const response = await merchantApiClient.getStoreSettings(activeStore.id);
      return response.data;
    },
    enabled: Boolean(activeStore?.id),
  });

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    setError,
    formState: { errors, isDirty },
  } = useForm<StoreSettingsFormValues>({
    defaultValues: {
      legalBusinessName: "",
      businessCategory: "",
      storeDescription: "",
      gstin: "",
      supportEmail: "",
      supportPhone: "",
      whatsappNumber: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      state: "",
      postalCode: "",
      country: "IN",
      logoUrl: "",
      faviconUrl: "",
      primaryColor: "",
      accentColor: "",
      instagramUrl: "",
      facebookUrl: "",
      youtubeUrl: "",
    },
  });

  useEffect(() => {
    const data = settingsQuery.data;
    if (!data) return;
    reset({
      legalBusinessName: data.legalBusinessName ?? "",
      businessCategory: data.businessCategory ?? "",
      storeDescription: data.storeDescription ?? "",
      gstin: data.gstin ?? "",
      supportEmail: data.supportEmail ?? "",
      supportPhone: data.supportPhone ?? "",
      whatsappNumber: data.whatsappNumber ?? "",
      addressLine1: data.addressLine1 ?? "",
      addressLine2: data.addressLine2 ?? "",
      city: data.city ?? "",
      state: data.state ?? "",
      postalCode: data.postalCode ?? "",
      country: data.country || "IN",
      logoUrl: data.logoUrl ?? "",
      faviconUrl: data.faviconUrl ?? "",
      primaryColor: data.primaryColor ?? "",
      accentColor: data.accentColor ?? "",
      instagramUrl: data.instagramUrl ?? "",
      facebookUrl: data.facebookUrl ?? "",
      youtubeUrl: data.youtubeUrl ?? "",
    });
    setSaveMessage(null);
    setSubmitError(null);
  }, [settingsQuery.data, activeStore?.id, reset]);

  const mutation = useMutation({
    mutationFn: async (values: StoreSettingsFormValues) => {
      if (!activeStore) {
        throw new Error("No active store selected.");
      }

      const payload = {
        legalBusinessName: emptyToNull(values.legalBusinessName),
        businessCategory: emptyToNull(values.businessCategory),
        storeDescription: emptyToNull(values.storeDescription),
        gstin: emptyToNull(values.gstin),
        supportEmail: emptyToNull(values.supportEmail),
        supportPhone: emptyToNull(values.supportPhone),
        whatsappNumber: emptyToNull(values.whatsappNumber),
        addressLine1: emptyToNull(values.addressLine1),
        addressLine2: emptyToNull(values.addressLine2),
        city: emptyToNull(values.city),
        state: emptyToNull(values.state),
        postalCode: emptyToNull(values.postalCode),
        country: values.country.trim().toUpperCase() || "IN",
        logoUrl: emptyToNull(values.logoUrl),
        faviconUrl: emptyToNull(values.faviconUrl),
        primaryColor: emptyToNull(values.primaryColor),
        accentColor: emptyToNull(values.accentColor),
        instagramUrl: emptyToNull(values.instagramUrl),
        facebookUrl: emptyToNull(values.facebookUrl),
        youtubeUrl: emptyToNull(values.youtubeUrl),
      };

      const parsed = updateStoreSettingsSchema.safeParse(payload);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = issue.path[0];
          if (typeof field === "string" && field in values) {
            setError(field as keyof StoreSettingsFormValues, { message: issue.message });
          }
        }
        throw new Error("Please fix the highlighted validation errors before saving.");
      }

      const response = await merchantApiClient.updateStoreSettings(activeStore.id, parsed.data);
      return response.data;
    },
    onSuccess: async (updated) => {
      setSubmitError(null);
      setSaveMessage("Store settings saved to PostgreSQL.");
      if (activeStore) {
        queryClient.setQueryData(["merchant", "store-settings", activeStore.id], updated);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: MERCHANT_STORES_QUERY_KEY }),
          queryClient.invalidateQueries({ queryKey: ["merchant", "store", activeStore.id] }),
        ]);
      }
    },
    onError: (error) => {
      setSaveMessage(null);
      setSubmitError(error instanceof Error ? error.message : "Failed to save store settings.");
    },
  });

  if (storesLoading || settingsQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading store settings...
      </div>
    );
  }

  if (stores.length === 0 || !activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center">
        <StatusBadge tone="violet">Store Settings</StatusBadge>
        <h1 className="mt-4 text-xl font-bold text-white">No store selected</h1>
        <p className="mt-2 text-sm text-slate-300">
          Create a store first to configure business information, contact details, and branding.
        </p>
        <Link
          to="/onboarding"
          className="mt-5 inline-flex rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Create Store
        </Link>
      </section>
    );
  }

  if (settingsQuery.isError) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6 text-sm text-rose-200"
      >
        Unable to load store settings:{" "}
        {settingsQuery.error instanceof Error ? settingsQuery.error.message : "Unknown error"}
      </div>
    );
  }

  const primaryColorValue = watch("primaryColor");
  const accentColorValue = watch("accentColor");

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <StatusBadge tone="violet">Store Settings</StatusBadge>
            <StatusBadge tone={canEdit ? "emerald" : "slate"}>Role: {activeStore.role}</StatusBadge>
          </div>
          <h1 className="mt-3 text-2xl font-bold text-white">{activeStore.name}</h1>
          <p className="mt-1 text-sm text-slate-400">
            Configure your business information, Indian contact details, address, branding basics,
            and social links.
          </p>
        </div>
      </div>

      {!canEdit && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Read-only view: only <strong className="text-white">OWNER</strong> and{" "}
          <strong className="text-white">ADMIN</strong> store members can modify store settings.
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {submitError}
        </div>
      )}

      {saveMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {saveMessage}
        </div>
      )}

      <form
        onSubmit={handleSubmit((values) => {
          setSaveMessage(null);
          setSubmitError(null);
          mutation.mutate(values);
        })}
        className="space-y-6"
        noValidate
      >
        {/* 1. Business Information */}
        <fieldset
          disabled={!canEdit || mutation.isPending}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 disabled:opacity-80"
        >
          <legend className="px-1 text-sm font-semibold text-white">Business Information</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-legal-name"
                className="block text-xs font-medium text-slate-300"
              >
                Legal / Business name
              </label>
              <input
                id="settings-legal-name"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Tas Creations Pvt Ltd"
                {...register("legalBusinessName")}
              />
              {errors.legalBusinessName && (
                <p className="text-xs text-rose-300">{errors.legalBusinessName.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-category"
                className="block text-xs font-medium text-slate-300"
              >
                Business category
              </label>
              <select
                id="settings-category"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                {...register("businessCategory")}
              >
                <option value="">Select category</option>
                {STORE_BUSINESS_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              {errors.businessCategory && (
                <p className="text-xs text-rose-300">{errors.businessCategory.message}</p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="settings-gstin" className="block text-xs font-medium text-slate-300">
              GSTIN <span className="text-slate-500">(optional, 15-character Indian GSTIN)</span>
            </label>
            <input
              id="settings-gstin"
              type="text"
              maxLength={15}
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm uppercase text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none sm:max-w-xs"
              placeholder="33AABCU9603R1ZM"
              {...register("gstin")}
            />
            {errors.gstin && <p className="text-xs text-rose-300">{errors.gstin.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="settings-description"
              className="block text-xs font-medium text-slate-300"
            >
              Store description
            </label>
            <textarea
              id="settings-description"
              rows={3}
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              placeholder="Describe your products, craft, or brand story for shoppers..."
              {...register("storeDescription")}
            />
            {errors.storeDescription && (
              <p className="text-xs text-rose-300">{errors.storeDescription.message}</p>
            )}
          </div>
        </fieldset>

        {/* 2. Contact & Support */}
        <fieldset
          disabled={!canEdit || mutation.isPending}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 disabled:opacity-80"
        >
          <legend className="px-1 text-sm font-semibold text-white">Contact &amp; Support</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="settings-email" className="block text-xs font-medium text-slate-300">
                Support email
              </label>
              <input
                id="settings-email"
                type="email"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="support@yourstore.in"
                {...register("supportEmail")}
              />
              {errors.supportEmail && (
                <p className="text-xs text-rose-300">{errors.supportEmail.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-phone" className="block text-xs font-medium text-slate-300">
                Support phone (India)
              </label>
              <input
                id="settings-phone"
                type="tel"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="+919876543210"
                {...register("supportPhone")}
              />
              {errors.supportPhone && (
                <p className="text-xs text-rose-300">{errors.supportPhone.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-whatsapp"
                className="block text-xs font-medium text-slate-300"
              >
                WhatsApp number <span className="text-slate-500">(display only)</span>
              </label>
              <input
                id="settings-whatsapp"
                type="tel"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="+919876543210"
                {...register("whatsappNumber")}
              />
              {errors.whatsappNumber && (
                <p className="text-xs text-rose-300">{errors.whatsappNumber.message}</p>
              )}
            </div>
          </div>
        </fieldset>

        {/* 3. Business Address (India) */}
        <fieldset
          disabled={!canEdit || mutation.isPending}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 disabled:opacity-80"
        >
          <legend className="px-1 text-sm font-semibold text-white">Business Address</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="settings-addr1" className="block text-xs font-medium text-slate-300">
                Address line 1
              </label>
              <input
                id="settings-addr1"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Shop / Street address"
                {...register("addressLine1")}
              />
              {errors.addressLine1 && (
                <p className="text-xs text-rose-300">{errors.addressLine1.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-addr2" className="block text-xs font-medium text-slate-300">
                Address line 2 <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="settings-addr2"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Area / Landmark"
                {...register("addressLine2")}
              />
              {errors.addressLine2 && (
                <p className="text-xs text-rose-300">{errors.addressLine2.message}</p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-1.5">
              <label htmlFor="settings-city" className="block text-xs font-medium text-slate-300">
                City
              </label>
              <input
                id="settings-city"
                type="text"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="Chennai"
                {...register("city")}
              />
              {errors.city && <p className="text-xs text-rose-300">{errors.city.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-state" className="block text-xs font-medium text-slate-300">
                State
              </label>
              <select
                id="settings-state"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                {...register("state")}
              >
                <option value="">Select state</option>
                {INDIAN_STATES.map((stateName) => (
                  <option key={stateName} value={stateName}>
                    {stateName}
                  </option>
                ))}
              </select>
              {errors.state && <p className="text-xs text-rose-300">{errors.state.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-pin" className="block text-xs font-medium text-slate-300">
                PIN code
              </label>
              <input
                id="settings-pin"
                type="text"
                maxLength={6}
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="600001"
                {...register("postalCode")}
              />
              {errors.postalCode && (
                <p className="text-xs text-rose-300">{errors.postalCode.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-country"
                className="block text-xs font-medium text-slate-300"
              >
                Country
              </label>
              <input
                id="settings-country"
                type="text"
                readOnly
                className="w-full cursor-not-allowed rounded-xl border border-violet-500/15 bg-[#0b051d]/70 px-3.5 py-2.5 text-sm text-slate-300"
                {...register("country")}
              />
            </div>
          </div>
        </fieldset>

        {/* 4. Branding Basics */}
        <fieldset
          disabled={!canEdit || mutation.isPending}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 disabled:opacity-80"
        >
          <legend className="px-1 text-sm font-semibold text-white">Branding Basics</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-primary-color"
                className="block text-xs font-medium text-slate-300"
              >
                Primary brand color
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Primary color picker"
                  value={
                    /^#[0-9A-Fa-f]{6}$/.test(primaryColorValue) ? primaryColorValue : "#7C3AED"
                  }
                  onChange={(event) =>
                    setValue("primaryColor", event.target.value.toUpperCase(), {
                      shouldDirty: true,
                    })
                  }
                  className="h-10 w-12 cursor-pointer rounded-lg border border-violet-500/25 bg-[#0b051d] p-1"
                />
                <input
                  id="settings-primary-color"
                  type="text"
                  maxLength={7}
                  className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                  placeholder="#7C3AED"
                  {...register("primaryColor")}
                />
              </div>
              {errors.primaryColor && (
                <p className="text-xs text-rose-300">{errors.primaryColor.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-accent-color"
                className="block text-xs font-medium text-slate-300"
              >
                Accent color
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Accent color picker"
                  value={/^#[0-9A-Fa-f]{6}$/.test(accentColorValue) ? accentColorValue : "#A855F7"}
                  onChange={(event) =>
                    setValue("accentColor", event.target.value.toUpperCase(), {
                      shouldDirty: true,
                    })
                  }
                  className="h-10 w-12 cursor-pointer rounded-lg border border-violet-500/25 bg-[#0b051d] p-1"
                />
                <input
                  id="settings-accent-color"
                  type="text"
                  maxLength={7}
                  className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                  placeholder="#A855F7"
                  {...register("accentColor")}
                />
              </div>
              {errors.accentColor && (
                <p className="text-xs text-rose-300">{errors.accentColor.message}</p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="settings-logo" className="block text-xs font-medium text-slate-300">
                Logo URL{" "}
                <span className="text-slate-500">(https:// — file upload in Sprint 3)</span>
              </label>
              <input
                id="settings-logo"
                type="url"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="https://example.com/logo.png"
                {...register("logoUrl")}
              />
              {errors.logoUrl && <p className="text-xs text-rose-300">{errors.logoUrl.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-favicon"
                className="block text-xs font-medium text-slate-300"
              >
                Favicon URL <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="settings-favicon"
                type="url"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="https://example.com/favicon.ico"
                {...register("faviconUrl")}
              />
              {errors.faviconUrl && (
                <p className="text-xs text-rose-300">{errors.faviconUrl.message}</p>
              )}
            </div>
          </div>
        </fieldset>

        {/* 5. Social Links */}
        <fieldset
          disabled={!canEdit || mutation.isPending}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 disabled:opacity-80"
        >
          <legend className="px-1 text-sm font-semibold text-white">Social Links</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-instagram"
                className="block text-xs font-medium text-slate-300"
              >
                Instagram URL
              </label>
              <input
                id="settings-instagram"
                type="url"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="https://instagram.com/yourstore"
                {...register("instagramUrl")}
              />
              {errors.instagramUrl && (
                <p className="text-xs text-rose-300">{errors.instagramUrl.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-facebook"
                className="block text-xs font-medium text-slate-300"
              >
                Facebook URL
              </label>
              <input
                id="settings-facebook"
                type="url"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="https://facebook.com/yourstore"
                {...register("facebookUrl")}
              />
              {errors.facebookUrl && (
                <p className="text-xs text-rose-300">{errors.facebookUrl.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-youtube"
                className="block text-xs font-medium text-slate-300"
              >
                YouTube URL
              </label>
              <input
                id="settings-youtube"
                type="url"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                placeholder="https://youtube.com/@yourstore"
                {...register("youtubeUrl")}
              />
              {errors.youtubeUrl && (
                <p className="text-xs text-rose-300">{errors.youtubeUrl.message}</p>
              )}
            </div>
          </div>
        </fieldset>

        {canEdit && (
          <div className="flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={mutation.isPending || !isDirty}
              className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-6 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {mutation.isPending ? "Saving settings..." : "Save Store Settings"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
