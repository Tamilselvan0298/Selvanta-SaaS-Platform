export interface ApiResponse<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HealthCheckResponse {
  status: "ok";
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  database: "configured" | "unconfigured";
  firebaseAuth: "configured" | "unconfigured";
}
