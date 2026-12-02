import type {
  ApiResponse,
  Category,
  Product,
  PublicPaymentMethodsConfig,
  PublicStoreSummary,
} from "@selvanta/shared-types";

const API_BASE_URL = (process.env.API_BASE_URL ?? "http://localhost:8080").replace(/\/+$/, "");

async function serverFetch<T>(path: string, hostname: string): Promise<T | null> {
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      headers: {
        Accept: "application/json",
        "x-forwarded-host": hostname,
      },
      cache: "no-store",
    });
    if (!response.ok) {
      return null;
    }
    const json = (await response.json()) as ApiResponse<T>;
    return json.data;
  } catch {
    return null;
  }
}

export function fetchPublicStore(hostname: string): Promise<PublicStoreSummary | null> {
  return serverFetch<PublicStoreSummary>("/api/v1/public/store", hostname);
}

export function fetchPublicPaymentMethods(hostname: string): Promise<PublicPaymentMethodsConfig> {
  return serverFetch<PublicPaymentMethodsConfig>("/api/v1/public/payment-methods", hostname).then(
    (d) =>
      d ?? {
        codEnabled: true,
        razorpayEnabled: false,
        razorpayKeyId: null,
        supportedOnlineLabels: [],
      },
  );
}

export function fetchPublicCategories(hostname: string): Promise<Category[]> {
  return serverFetch<Category[]>("/api/v1/public/categories", hostname).then((d) => d ?? []);
}

export function fetchPublicProducts(
  hostname: string,
  params?: { category?: string; q?: string; sort?: string },
): Promise<Product[]> {
  const search = new URLSearchParams();
  if (params?.category) search.set("category", params.category);
  if (params?.q) search.set("q", params.q);
  if (params?.sort) search.set("sort", params.sort);
  const qs = search.toString();
  return serverFetch<Product[]>(`/api/v1/public/products${qs ? `?${qs}` : ""}`, hostname).then(
    (d) => d ?? [],
  );
}

export function fetchPublicProduct(hostname: string, slug: string): Promise<Product | null> {
  return serverFetch<Product>(`/api/v1/public/products/${encodeURIComponent(slug)}`, hostname);
}

export async function fetchDevPublishedStores(): Promise<Array<{ name: string; slug: string }>> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/public/dev-stores`, {
      cache: "no-store",
    });
    if (!response.ok) return [];
    const json = (await response.json()) as ApiResponse<Array<{ name: string; slug: string }>>;
    return json.data ?? [];
  } catch {
    return [];
  }
}
