export const STORE_SLUG_COOKIE = "selvanta_store_slug";
export const STORE_HOST_HEADER = "x-selvanta-store-host";

const STORE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidStoreSlug(value: string | undefined | null): value is string {
  if (!value) return false;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length >= 2 && trimmed.length <= 63 && STORE_SLUG_PATTERN.test(trimmed);
}

/**
 * Shared single-host preview/hub deployments (Cloud Run *.run.app, Firebase *.web.app,
 * store.selvanta.in, or bare localhost) cannot use wildcard subdomains. On these hosts only,
 * /s/<slug> sets a storefront slug cookie so internal links and /api/storefront/* proxy calls
 * stay scoped to the selected store. Custom merchant domains and <slug>.selvanta.in never use cookies.
 */
export function isSharedPreviewHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  const extraHosts = (process.env.STOREFRONT_SHARED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "store.selvanta.in" ||
    normalized.endsWith(".run.app") ||
    normalized.endsWith(".web.app") ||
    normalized.endsWith(".firebaseapp.com") ||
    extraHosts.includes(normalized)
  );
}

export function buildSlugHostname(slug: string): string {
  return `${slug.trim().toLowerCase()}.selvanta.in`;
}

export function parseStoreSlugPath(
  pathname: string,
): { slug: string; rewrittenPathname: string } | null {
  if (!pathname.startsWith("/s/")) {
    return null;
  }

  const withoutPrefix = pathname.slice(3);
  const slashIdx = withoutPrefix.indexOf("/");
  const rawSlug = slashIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, slashIdx);
  const rest = slashIdx === -1 ? "" : withoutPrefix.slice(slashIdx);

  const normalizedSlug = rawSlug.trim().toLowerCase();
  if (!isValidStoreSlug(normalizedSlug)) {
    return null;
  }

  return {
    slug: normalizedSlug,
    rewrittenPathname: rest.length > 0 ? rest : "/",
  };
}
