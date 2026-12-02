import { StorefrontShell } from "@/components/StorefrontShell";
import { StoreNotFoundView } from "@/components/StoreNotFoundView";
import { getRequestHostname } from "@/lib/tenant";
import { resolveStoreTheme } from "@/lib/theme";
import {
  fetchDevPublishedStores,
  fetchPublicPaymentMethods,
  fetchPublicStore,
} from "@/services/storefront-api";
import { CheckoutClient } from "./CheckoutClient";

export const dynamic = "force-dynamic";

export default async function StorefrontCheckoutPage() {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const paymentMethods = await fetchPublicPaymentMethods(hostname);
  const theme = resolveStoreTheme(store);

  return (
    <StorefrontShell store={store}>
      <CheckoutClient
        storeName={store.name}
        storeSlug={store.slug}
        paymentMethods={paymentMethods}
        primaryColor={theme.primary}
        cardBg={theme.cardBg}
        borderColor={theme.borderColor}
        mutedText={theme.mutedText}
        textColor={theme.text}
      />
    </StorefrontShell>
  );
}
