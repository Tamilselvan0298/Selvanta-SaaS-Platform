import type {
  AdminAuditLogPage,
  AdminPlatformOverview,
  AdminStoreRow,
  ApiErrorResponse,
  ApiResponse,
  AuthUser,
  AuthUserWithMemberships,
  CartView,
  Category,
  CheckoutOrderPayload,
  CheckoutResult,
  CreateCategoryPayload,
  CreateProductPayload,
  CreatePublicSubscriptionCheckoutPayload,
  HealthCheckResponse,
  MediaUploadPurpose,
  Order,
  OrderStatus,
  PermissionSummary,
  Product,
  ProvisionedClientResult,
  PublicPaymentMethodsConfig,
  PublicStoreSummary,
  PublicSubscriptionCheckoutSession,
  Store,
  StorePaymentMethodsConfig,
  StoreSettings,
  StoreSubscriptionSummary,
  StoreSubscriptionUpgradeSession,
  StoreThemeConfig,
  StoreWithRole,
  SubscriptionPlan,
  ThemeSummary,
  UpdateProductPayload,
  UpdateStorePaymentMethodsPayload,
  UpdateStoreSettingsPayload,
  UpdateStoreThemePayload,
  UploadedMediaAsset,
  VerifySubscriptionPaymentPayload,
} from "@selvanta/shared-types";

export interface SyncUserProfilePayload {
  name?: string;
  phone?: string;
}

export interface CreateStorePayload {
  businessName?: string;
  name: string;
  slug: string;
  businessCategory?: string;
  contactEmail?: string;
  contactPhone?: string;
  logoUrl?: string;
  currency?: string;
  timezone?: string;
}

export interface UpdateStorePayload {
  businessName?: string;
  name?: string;
  businessCategory?: string;
  contactEmail?: string;
  contactPhone?: string;
  logoUrl?: string | null;
}

export interface ApiClientConfig {
  baseUrl: string;
  getAuthToken?: () => Promise<string | null> | string | null;
  fetchImpl?: typeof fetch;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

export class SelvantaApiClient {
  private readonly baseUrl: string;
  private readonly getAuthToken?: ApiClientConfig["getAuthToken"];
  private readonly fetchImpl: typeof fetch;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.getAuthToken = config.getAuthToken;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    if (this.getAuthToken) {
      const token = await this.getAuthToken();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (!response.ok) {
      let code = "HTTP_ERROR";
      let message = `Request failed with status ${response.status}`;
      try {
        const errorBody = (await response.json()) as Partial<ApiErrorResponse>;
        if (errorBody.error) {
          code = errorBody.error.code ?? code;
          message = errorBody.error.message ?? message;
        }
      } catch {
        // Keep generic HTTP error details when response body is not JSON.
      }
      throw new ApiClientError(response.status, code, message);
    }

    return (await response.json()) as T;
  }

  public getHealth(): Promise<HealthCheckResponse> {
    return this.request<HealthCheckResponse>("/health");
  }

  public syncUserProfile(payload: SyncUserProfilePayload): Promise<ApiResponse<AuthUser>> {
    return this.request<ApiResponse<AuthUser>>("/api/v1/auth/profile", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  public getCurrentUser(): Promise<ApiResponse<AuthUserWithMemberships>> {
    return this.request<ApiResponse<AuthUserWithMemberships>>("/api/v1/auth/me");
  }

  public getPermissions(): Promise<ApiResponse<PermissionSummary[]>> {
    return this.request<ApiResponse<PermissionSummary[]>>("/api/v1/auth/permissions");
  }

  public logout(): Promise<ApiResponse<{ loggedOut: true }>> {
    return this.request<ApiResponse<{ loggedOut: true }>>("/api/v1/auth/logout", {
      method: "POST",
    });
  }

  public listStores(): Promise<ApiResponse<StoreWithRole[]>> {
    return this.request<ApiResponse<StoreWithRole[]>>("/api/v1/stores");
  }

  public createStore(payload: CreateStorePayload): Promise<ApiResponse<StoreWithRole>> {
    return this.request<ApiResponse<StoreWithRole>>("/api/v1/stores", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  public getStore(storeId: string): Promise<ApiResponse<StoreWithRole>> {
    return this.request<ApiResponse<StoreWithRole>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}`,
    );
  }

  public updateStore(storeId: string, payload: UpdateStorePayload): Promise<ApiResponse<Store>> {
    return this.request<ApiResponse<Store>>(`/api/v1/stores/${encodeURIComponent(storeId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  public getStoreSettings(storeId: string): Promise<ApiResponse<StoreSettings>> {
    return this.request<ApiResponse<StoreSettings>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/settings`,
    );
  }

  public updateStoreSettings(
    storeId: string,
    payload: UpdateStoreSettingsPayload,
  ): Promise<ApiResponse<StoreSettings>> {
    return this.request<ApiResponse<StoreSettings>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/settings`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  }

  public listThemes(): Promise<ApiResponse<ThemeSummary[]>> {
    return this.request<ApiResponse<ThemeSummary[]>>("/api/v1/themes");
  }

  public getStoreTheme(storeId: string): Promise<ApiResponse<StoreThemeConfig>> {
    return this.request<ApiResponse<StoreThemeConfig>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/theme`,
    );
  }

  public updateStoreTheme(
    storeId: string,
    payload: UpdateStoreThemePayload,
  ): Promise<ApiResponse<StoreThemeConfig>> {
    return this.request<ApiResponse<StoreThemeConfig>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/theme`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  }

  public publishStore(storeId: string): Promise<ApiResponse<Store>> {
    return this.request<ApiResponse<Store>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/publish`,
      { method: "POST" },
    );
  }

  public unpublishStore(storeId: string): Promise<ApiResponse<Store>> {
    return this.request<ApiResponse<Store>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/unpublish`,
      { method: "POST" },
    );
  }

  public listCategories(storeId: string): Promise<ApiResponse<Category[]>> {
    return this.request<ApiResponse<Category[]>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/categories`,
    );
  }

  public createCategory(
    storeId: string,
    payload: CreateCategoryPayload,
  ): Promise<ApiResponse<Category>> {
    return this.request<ApiResponse<Category>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/categories`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  public deleteCategory(
    storeId: string,
    categoryId: string,
  ): Promise<ApiResponse<{ deleted: true }>> {
    return this.request<ApiResponse<{ deleted: true }>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/categories/${encodeURIComponent(categoryId)}`,
      { method: "DELETE" },
    );
  }

  public listProducts(storeId: string): Promise<ApiResponse<Product[]>> {
    return this.request<ApiResponse<Product[]>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products`,
    );
  }

  public createProduct(
    storeId: string,
    payload: CreateProductPayload,
  ): Promise<ApiResponse<Product>> {
    return this.request<ApiResponse<Product>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  public updateProduct(
    storeId: string,
    productId: string,
    payload: UpdateProductPayload,
  ): Promise<ApiResponse<Product>> {
    return this.request<ApiResponse<Product>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  }

  public archiveProduct(storeId: string, productId: string): Promise<ApiResponse<Product>> {
    return this.request<ApiResponse<Product>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`,
      { method: "DELETE" },
    );
  }

  public getPublicStore(hostname: string): Promise<ApiResponse<PublicStoreSummary>> {
    return this.request<ApiResponse<PublicStoreSummary>>("/api/v1/public/store", {
      headers: { "x-forwarded-host": hostname },
    });
  }

  public getPublicCategories(hostname: string): Promise<ApiResponse<Category[]>> {
    return this.request<ApiResponse<Category[]>>("/api/v1/public/categories", {
      headers: { "x-forwarded-host": hostname },
    });
  }

  public getPublicProducts(
    hostname: string,
    params?: { category?: string; q?: string; sort?: string },
  ): Promise<ApiResponse<Product[]>> {
    const search = new URLSearchParams();
    if (params?.category) search.set("category", params.category);
    if (params?.q) search.set("q", params.q);
    if (params?.sort) search.set("sort", params.sort);
    const qs = search.toString();
    return this.request<ApiResponse<Product[]>>(`/api/v1/public/products${qs ? `?${qs}` : ""}`, {
      headers: { "x-forwarded-host": hostname },
    });
  }

  public getPublicProduct(hostname: string, slug: string): Promise<ApiResponse<Product>> {
    return this.request<ApiResponse<Product>>(
      `/api/v1/public/products/${encodeURIComponent(slug)}`,
      {
        headers: { "x-forwarded-host": hostname },
      },
    );
  }

  public getDevPublishedStores(): Promise<ApiResponse<Array<{ name: string; slug: string }>>> {
    return this.request<ApiResponse<Array<{ name: string; slug: string }>>>(
      "/api/v1/public/dev-stores",
    );
  }

  public createStorefrontCart(hostname?: string): Promise<ApiResponse<CartView>> {
    return this.request<ApiResponse<CartView>>("/api/v1/storefront/cart", {
      method: "POST",
      ...(hostname ? { headers: { "x-forwarded-host": hostname } } : {}),
    });
  }

  public getStorefrontCart(cartId: string, hostname?: string): Promise<ApiResponse<CartView>> {
    return this.request<ApiResponse<CartView>>(
      `/api/v1/storefront/cart/${encodeURIComponent(cartId)}`,
      hostname ? { headers: { "x-forwarded-host": hostname } } : {},
    );
  }

  public addStorefrontCartItem(
    cartId: string,
    variantId: string,
    quantity: number,
    hostname?: string,
  ): Promise<ApiResponse<CartView>> {
    return this.request<ApiResponse<CartView>>(
      `/api/v1/storefront/cart/${encodeURIComponent(cartId)}/items`,
      {
        method: "POST",
        body: JSON.stringify({ variantId, quantity }),
        ...(hostname ? { headers: { "x-forwarded-host": hostname } } : {}),
      },
    );
  }

  public updateStorefrontCartItem(
    cartId: string,
    itemId: string,
    quantity: number,
    hostname?: string,
  ): Promise<ApiResponse<CartView>> {
    return this.request<ApiResponse<CartView>>(
      `/api/v1/storefront/cart/${encodeURIComponent(cartId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ quantity }),
        ...(hostname ? { headers: { "x-forwarded-host": hostname } } : {}),
      },
    );
  }

  public removeStorefrontCartItem(
    cartId: string,
    itemId: string,
    hostname?: string,
  ): Promise<ApiResponse<CartView>> {
    return this.request<ApiResponse<CartView>>(
      `/api/v1/storefront/cart/${encodeURIComponent(cartId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: "DELETE",
        ...(hostname ? { headers: { "x-forwarded-host": hostname } } : {}),
      },
    );
  }

  /**
   * Executes storefront checkout with an explicit caller-managed Idempotency-Key.
   * Callers MUST persist and reuse the exact same key across retries of the same checkout
   * attempt so network retries reconcile/replay instead of creating duplicate orders.
   */
  public checkoutStorefrontOrder(
    payload: CheckoutOrderPayload,
    idempotencyKey: string,
    hostname?: string,
  ): Promise<ApiResponse<CheckoutResult>> {
    const trimmedKey = idempotencyKey.trim();
    if (trimmedKey.length < 8) {
      throw new Error(
        "checkoutStorefrontOrder requires a caller-supplied idempotencyKey (min 8 chars) reused across retries.",
      );
    }
    return this.request<ApiResponse<CheckoutResult>>("/api/v1/storefront/checkout", {
      method: "POST",
      body: JSON.stringify(payload),
      headers: {
        "Idempotency-Key": trimmedKey,
        ...(hostname ? { "x-forwarded-host": hostname } : {}),
      },
    });
  }

  public getPublicPaymentMethods(
    hostname: string,
  ): Promise<ApiResponse<PublicPaymentMethodsConfig>> {
    return this.request<ApiResponse<PublicPaymentMethodsConfig>>("/api/v1/public/payment-methods", {
      headers: { "x-forwarded-host": hostname },
    });
  }

  public getStorePaymentMethods(storeId: string): Promise<ApiResponse<StorePaymentMethodsConfig>> {
    return this.request<ApiResponse<StorePaymentMethodsConfig>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/payment-methods`,
    );
  }

  public updateStorePaymentMethods(
    storeId: string,
    payload: UpdateStorePaymentMethodsPayload,
  ): Promise<ApiResponse<StorePaymentMethodsConfig>> {
    return this.request<ApiResponse<StorePaymentMethodsConfig>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/payment-methods`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  }

  public listOrders(storeId: string): Promise<ApiResponse<Order[]>> {
    return this.request<ApiResponse<Order[]>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/orders`,
    );
  }

  public updateOrderStatus(
    storeId: string,
    orderId: string,
    status: OrderStatus,
    expectedStatus: OrderStatus,
    note?: string,
  ): Promise<ApiResponse<Order>> {
    return this.request<ApiResponse<Order>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status,
          expectedStatus,
          ...(note ? { note } : {}),
        }),
      },
    );
  }

  public uploadStoreImage(
    storeId: string,
    file: Blob,
    purpose: MediaUploadPurpose = "product",
  ): Promise<ApiResponse<UploadedMediaAsset>> {
    return this.request<ApiResponse<UploadedMediaAsset>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/uploads`,
      {
        method: "POST",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "x-upload-purpose": purpose,
        },
        body: file,
      },
    );
  }

  public listPublicPlans(): Promise<ApiResponse<SubscriptionPlan[]>> {
    return this.request<ApiResponse<SubscriptionPlan[]>>("/api/v1/public/plans");
  }

  public createPublicSubscriptionCheckout(
    payload: CreatePublicSubscriptionCheckoutPayload,
  ): Promise<ApiResponse<PublicSubscriptionCheckoutSession>> {
    return this.request<ApiResponse<PublicSubscriptionCheckoutSession>>(
      "/api/v1/public/subscriptions/checkout",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  public verifyPublicSubscriptionCheckout(
    checkoutId: string,
    payload: VerifySubscriptionPaymentPayload,
  ): Promise<ApiResponse<ProvisionedClientResult>> {
    return this.request<ApiResponse<ProvisionedClientResult>>(
      `/api/v1/public/subscriptions/checkout/${encodeURIComponent(checkoutId)}/verify`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  public getStoreSubscription(storeId: string): Promise<ApiResponse<StoreSubscriptionSummary>> {
    return this.request<ApiResponse<StoreSubscriptionSummary>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/subscription`,
    );
  }

  public createStoreSubscriptionUpgrade(
    storeId: string,
    payload: { planCode: string; billingCycle: "MONTHLY" | "YEARLY" },
  ): Promise<ApiResponse<StoreSubscriptionUpgradeSession>> {
    return this.request<ApiResponse<StoreSubscriptionUpgradeSession>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/subscription/upgrade`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  public verifyStoreSubscriptionUpgrade(
    storeId: string,
    checkoutId: string,
    payload: VerifySubscriptionPaymentPayload,
  ): Promise<ApiResponse<StoreSubscriptionSummary>> {
    return this.request<ApiResponse<StoreSubscriptionSummary>>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/subscription/upgrade/${encodeURIComponent(checkoutId)}/verify`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  }

  public getAdminOverview(): Promise<ApiResponse<AdminPlatformOverview>> {
    return this.request<ApiResponse<AdminPlatformOverview>>("/api/v1/admin/overview");
  }

  public listAdminStores(): Promise<ApiResponse<AdminStoreRow[]>> {
    return this.request<ApiResponse<AdminStoreRow[]>>("/api/v1/admin/stores");
  }

  public updateAdminStoreStatus(
    storeId: string,
    status: "DRAFT" | "ACTIVE" | "SUSPENDED",
  ): Promise<ApiResponse<AdminStoreRow>> {
    return this.request<ApiResponse<AdminStoreRow>>(
      `/api/v1/admin/stores/${encodeURIComponent(storeId)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status }),
      },
    );
  }

  public listAdminAuditLogs(params?: {
    limit?: number;
    cursor?: string;
    action?: string;
    actor?: string;
    targetStoreId?: string;
  }): Promise<ApiResponse<AdminAuditLogPage>> {
    const search = new URLSearchParams();
    if (params?.limit !== undefined) search.set("limit", String(params.limit));
    if (params?.cursor) search.set("cursor", params.cursor);
    if (params?.action) search.set("action", params.action);
    if (params?.actor) search.set("actor", params.actor);
    if (params?.targetStoreId) search.set("targetStoreId", params.targetStoreId);
    const qs = search.toString();
    return this.request<ApiResponse<AdminAuditLogPage>>(
      `/api/v1/admin/audit-logs${qs ? `?${qs}` : ""}`,
    );
  }
}

export function createApiClient(config: ApiClientConfig): SelvantaApiClient {
  return new SelvantaApiClient(config);
}
