import { StorefrontShell } from "@/components/StorefrontShell";
import { StoreNotFoundView } from "@/components/StoreNotFoundView";
import { getRequestHostname } from "@/lib/tenant";
import { resolveStoreTheme } from "@/lib/theme";
import { fetchDevPublishedStores, fetchPublicStore } from "@/services/storefront-api";
import { ContactStoreForm } from "./ContactStoreForm";

export const dynamic = "force-dynamic";

export default async function StorefrontPoliciesPage() {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const theme = resolveStoreTheme(store);
  const settings = store.settings;

  return (
    <StorefrontShell store={store}>
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-3xl font-bold">Contact &amp; Store Policies</h1>

        <section
          className="space-y-2 rounded-2xl border p-6 text-sm"
          style={{ borderColor: theme.borderColor, backgroundColor: theme.cardBg }}
        >
          <h2 className="font-bold">Business &amp; Support Details</h2>
          <p>{settings?.legalBusinessName || store.name}</p>
          {settings?.gstin && (
            <p className="font-mono text-xs" style={{ color: theme.mutedText }}>
              GSTIN: {settings.gstin}
            </p>
          )}
          {settings?.supportEmail && (
            <p style={{ color: theme.mutedText }}>Support Email: {settings.supportEmail}</p>
          )}
          {settings?.supportPhone && (
            <p style={{ color: theme.mutedText }}>Support Phone: {settings.supportPhone}</p>
          )}
          {settings?.whatsappNumber && (
            <p style={{ color: theme.mutedText }}>WhatsApp: {settings.whatsappNumber}</p>
          )}
          {(settings?.addressLine1 || settings?.city) && (
            <p style={{ color: theme.mutedText }}>
              Address:{" "}
              {[
                settings?.addressLine1,
                settings?.addressLine2,
                settings?.city,
                settings?.state,
                settings?.postalCode,
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
          )}
        </section>

        <section
          className="space-y-2 rounded-2xl border p-6 text-sm"
          style={{ borderColor: theme.borderColor, backgroundColor: theme.cardBg }}
        >
          <h2 className="font-bold">Shipping, Returns &amp; Privacy</h2>
          <p style={{ color: theme.mutedText }}>
            Orders are processed directly by {store.name} and delivered across India. Cash on
            Delivery (COD) and Razorpay Online orders are confirmed with automatic email updates.
            For return or exchange requests, please message the store support desk below with your
            order number.
          </p>
        </section>

        <ContactStoreForm
          storeName={store.name}
          primaryColor={theme.primary}
          borderColor={theme.borderColor}
          cardBg={theme.cardBg}
          mutedText={theme.mutedText}
          textColor={theme.text}
        />
      </div>
    </StorefrontShell>
  );
}
