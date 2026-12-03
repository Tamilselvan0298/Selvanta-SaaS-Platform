const configuredBaseUrl = (import.meta.env.VITE_STOREFRONT_BASE_URL as string | undefined)
  ?.trim()
  .replace(/\/+$/, "");

const configuredDomain = (import.meta.env.VITE_STOREFRONT_DOMAIN as string | undefined)
  ?.trim()
  .replace(/^\.+/, "");

/**
 * Builds the live storefront URL for a merchant store.
 * - Staging / single-host Cloud Run (`VITE_STOREFRONT_BASE_URL`): `<base>/s/<slug>`
 * - Production wildcard domain (`VITE_STOREFRONT_DOMAIN`): `https://<slug>.<domain>`
 * - Local development fallback: `http://<slug>.localhost:3001`
 */
export function buildStorefrontUrl(slug: string): string {
  const cleanSlug = slug.trim().toLowerCase();
  if (configuredBaseUrl) {
    return `${configuredBaseUrl}/s/${encodeURIComponent(cleanSlug)}`;
  }
  if (configuredDomain) {
    return `https://${cleanSlug}.${configuredDomain}`;
  }
  return `http://${cleanSlug}.localhost:3001`;
}

export function formatStorefrontDisplay(slug: string): string {
  return buildStorefrontUrl(slug).replace(/^https?:\/\//, "");
}
