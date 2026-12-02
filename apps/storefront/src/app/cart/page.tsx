import { StorefrontShell } from "@/components/StorefrontShell";
import { StoreNotFoundView } from "@/components/StoreNotFoundView";
import { getRequestHostname } from "@/lib/tenant";
import { resolveStoreTheme } from "@/lib/theme";
import { fetchDevPublishedStores, fetchPublicStore } from "@/services/storefront-api";
import { CartClient } from "./CartClient";

export const dynamic = "force-dynamic";

export default async function StorefrontCartPage() {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const theme = resolveStoreTheme(store);

  return (
    <StorefrontShell store={store}>
      <CartClient
        storeSlug={store.slug}
        primaryColor={theme.primary}
        cardBg={theme.cardBg}
        borderColor={theme.borderColor}
        mutedText={theme.mutedText}
      />
    </StorefrontShell>
  );
}
