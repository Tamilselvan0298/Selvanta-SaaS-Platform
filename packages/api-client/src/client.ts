import type {
  ApiErrorResponse,
  ApiResponse,
  AuthUser,
  HealthCheckResponse,
  PublicStoreSummary,
  Store,
} from "@selvanta/shared-types";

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
    this.fetchImpl = config.fetchImpl ?? fetch;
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

  public getCurrentUser(): Promise<ApiResponse<AuthUser>> {
    return this.request<ApiResponse<AuthUser>>("/api/v1/auth/me");
  }

  public listStores(): Promise<ApiResponse<Store[]>> {
    return this.request<ApiResponse<Store[]>>("/api/v1/stores");
  }

  public getPublicStore(hostname: string): Promise<ApiResponse<PublicStoreSummary>> {
    return this.request<ApiResponse<PublicStoreSummary>>("/api/v1/public/store", {
      headers: {
        "x-forwarded-host": hostname,
      },
    });
  }
}

export function createApiClient(config: ApiClientConfig): SelvantaApiClient {
  return new SelvantaApiClient(config);
}
