import "dotenv/config";
import { z } from "zod";

const DEV_ONLY_DATABASE_PASSWORDS = new Set(["postgres", "postgres_dev_only", "password", "admin"]);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATABASE_URL: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  DB_LOCK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_AUTH_EMULATOR_HOST: z.string().optional(),
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_CLOUD_STORAGE_BUCKET: z.string().optional(),
  MEDIA_STORAGE_DRIVER: z.enum(["local", "gcs"]).optional(),
  GCS_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  MEDIA_PUBLIC_BASE_URL: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  APP_URL: z.string().default("http://localhost:3000"),
  MERCHANT_APP_URL: z.string().default("http://localhost:5173"),
  ADMIN_APP_URL: z.string().default("http://localhost:5174"),
  STOREFRONT_URL: z.string().default("http://localhost:3001"),
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  PLATFORM_ADMIN_EMAILS: z.string().optional(),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  RATE_LIMIT_STORE: z.enum(["memory", "redis"]).optional(),
  REDIS_URL: z.string().optional(),
  INTERNAL_JOBS_AUTH_TOKEN: z.string().optional(),
  INTERNAL_JOBS_OIDC_AUDIENCE: z.string().optional(),
  INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL: z.string().optional(),
  ENABLE_IN_PROCESS_SWEEPER: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.string().default("false"),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("SELVANTA Commerce <no-reply@selvanta.in>"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type RuntimeEnv = z.infer<typeof envSchema>;

export const env: RuntimeEnv = envSchema.parse(process.env);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GCS_BUCKET_PATTERN = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;

function isLocalhostUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

function isValidHttpsOrigin(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && !isLocalhostUrl(raw);
  } catch {
    return false;
  }
}

export function resolveMediaStorageDriver(runtimeEnv: RuntimeEnv = env): "local" | "gcs" {
  if (runtimeEnv.MEDIA_STORAGE_DRIVER) {
    return runtimeEnv.MEDIA_STORAGE_DRIVER;
  }
  return runtimeEnv.NODE_ENV === "production" ? "gcs" : "local";
}

export function resolveRateLimitStoreKind(runtimeEnv: RuntimeEnv = env): "memory" | "redis" {
  if (runtimeEnv.RATE_LIMIT_STORE) {
    return runtimeEnv.RATE_LIMIT_STORE;
  }
  return runtimeEnv.NODE_ENV === "production" ? "redis" : "memory";
}

export function shouldEnableInProcessSweeper(runtimeEnv: RuntimeEnv = env): boolean {
  if (runtimeEnv.ENABLE_IN_PROCESS_SWEEPER !== undefined) {
    return runtimeEnv.ENABLE_IN_PROCESS_SWEEPER.trim().toLowerCase() === "true";
  }
  // Never rely on unreliable in-process timers in staging/production Cloud Run or tests.
  return runtimeEnv.NODE_ENV === "development";
}

export interface EnvValidationResult {
  valid: boolean;
  errors: string[];
  env: RuntimeEnv;
}

/**
 * Pure, testable environment validator enforcing strict production and staging safety gates.
 * Fails fast on missing secrets, dev defaults, local storage/rate-limit fallbacks, or mode mismatches.
 */
export function validateRuntimeEnvironment(
  rawEnv: Record<string, string | undefined>,
): EnvValidationResult {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".") || "ENV"}: ${i.message}`),
      env,
    };
  }

  const cfg = parsed.data;
  const errors: string[] = [];

  if (cfg.NODE_ENV === "development" || cfg.NODE_ENV === "test") {
    return { valid: true, errors: [], env: cfg };
  }

  const isProd = cfg.NODE_ENV === "production";
  const envLabel = cfg.NODE_ENV.toUpperCase();

  // 1. DATABASE_URL (supports standard PostgreSQL URL or Cloud SQL Unix socket ?host=/cloudsql/...)
  const dbUrl = cfg.DATABASE_URL?.trim() ?? "";
  if (!dbUrl) {
    errors.push(`${envLabel}: DATABASE_URL is required.`);
  } else {
    try {
      const parsedDb = new URL(dbUrl);
      if (parsedDb.protocol !== "postgresql:" && parsedDb.protocol !== "postgres:") {
        errors.push(`${envLabel}: DATABASE_URL must use postgresql:// or postgres:// scheme.`);
      }
      const socketHost = parsedDb.searchParams.get("host") ?? "";
      const isCloudSqlSocket = socketHost.startsWith("/cloudsql/");
      if (!isCloudSqlSocket && isLocalhostUrl(dbUrl)) {
        errors.push(
          `${envLabel}: DATABASE_URL cannot point to localhost (use Cloud SQL socket or managed host).`,
        );
      }
      const decodedPass = decodeURIComponent(parsedDb.password ?? "");
      if (!decodedPass || DEV_ONLY_DATABASE_PASSWORDS.has(decodedPass)) {
        errors.push(`${envLabel}: DATABASE_URL must use a strong Secret Manager password.`);
      }
    } catch {
      errors.push(`${envLabel}: DATABASE_URL is not a valid PostgreSQL connection URI.`);
    }
  }

  // 2. Firebase Authentication configuration (never allow emulator in staging/prod)
  if (cfg.FIREBASE_AUTH_EMULATOR_HOST?.trim()) {
    errors.push(`${envLabel}: FIREBASE_AUTH_EMULATOR_HOST must not be set.`);
  }
  if (!cfg.FIREBASE_PROJECT_ID?.trim()) {
    errors.push(`${envLabel}: FIREBASE_PROJECT_ID is required.`);
  }
  const hasExplicitFirebaseEmail = Boolean(cfg.FIREBASE_CLIENT_EMAIL?.trim());
  const hasExplicitFirebaseKey = Boolean(cfg.FIREBASE_PRIVATE_KEY?.trim());
  if (hasExplicitFirebaseEmail !== hasExplicitFirebaseKey) {
    errors.push(
      `${envLabel}: FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must either both be set or both omitted (for Cloud Run ADC).`,
    );
  }

  // 3. Razorpay credentials & strict test/live mode alignment
  const rzpKeyId = cfg.RAZORPAY_KEY_ID?.trim() ?? "";
  const rzpSecret = cfg.RAZORPAY_KEY_SECRET?.trim() ?? "";
  const rzpWhSecret = cfg.RAZORPAY_WEBHOOK_SECRET?.trim() ?? "";
  if (!rzpKeyId) {
    errors.push(`${envLabel}: RAZORPAY_KEY_ID is required.`);
  } else if (isProd && !rzpKeyId.startsWith("rzp_live_")) {
    errors.push(`${envLabel}: RAZORPAY_KEY_ID must be a live key (rzp_live_*) in production.`);
  } else if (!isProd && !rzpKeyId.startsWith("rzp_test_")) {
    errors.push(`${envLabel}: RAZORPAY_KEY_ID must be a test key (rzp_test_*) in staging.`);
  }
  if (!rzpSecret) {
    errors.push(`${envLabel}: RAZORPAY_KEY_SECRET is required.`);
  }
  if (!rzpWhSecret) {
    errors.push(`${envLabel}: RAZORPAY_WEBHOOK_SECRET is required.`);
  }

  // 4. CORS & Application URLs (no dev localhost defaults in production/staging)
  const urlFields: Array<[string, string]> = [
    ["APP_URL", cfg.APP_URL],
    ["MERCHANT_APP_URL", cfg.MERCHANT_APP_URL],
    ["ADMIN_APP_URL", cfg.ADMIN_APP_URL],
    ["STOREFRONT_URL", cfg.STOREFRONT_URL],
  ];
  for (const [name, value] of urlFields) {
    if (!rawEnv[name]?.trim()) {
      errors.push(`${envLabel}: ${name} must be explicitly configured (no dev default).`);
    } else if (!isValidHttpsOrigin(value.trim())) {
      errors.push(`${envLabel}: ${name} must be a non-localhost https:// origin.`);
    }
  }
  if (cfg.CORS_ALLOWED_ORIGINS?.trim()) {
    for (const origin of cfg.CORS_ALLOWED_ORIGINS.split(",")
      .map((v) => v.trim())
      .filter(Boolean)) {
      if (!isValidHttpsOrigin(origin)) {
        errors.push(
          `${envLabel}: CORS_ALLOWED_ORIGINS contains invalid non-https origin "${origin}".`,
        );
      }
    }
  }

  // 5. Google Cloud Storage bucket configuration (no local filesystem uploads in production)
  const mediaDriver = resolveMediaStorageDriver(cfg);
  const gcsBucket = cfg.GOOGLE_CLOUD_STORAGE_BUCKET?.trim() ?? "";
  if (isProd && mediaDriver !== "gcs") {
    errors.push(
      `${envLabel}: MEDIA_STORAGE_DRIVER must be "gcs" in production (local uploads are unsafe on Cloud Run).`,
    );
  }
  if (mediaDriver === "gcs") {
    if (!gcsBucket || !GCS_BUCKET_PATTERN.test(gcsBucket)) {
      errors.push(
        `${envLabel}: GOOGLE_CLOUD_STORAGE_BUCKET must be a valid GCS bucket name when MEDIA_STORAGE_DRIVER=gcs.`,
      );
    }
  }

  // 6. Trusted proxy hops (Cloud Run ingress requires >= 1; never 0 in prod)
  if (!rawEnv.TRUST_PROXY_HOPS?.trim()) {
    errors.push(
      `${envLabel}: TRUST_PROXY_HOPS must be explicitly configured (recommended 1 for Cloud Run).`,
    );
  } else if (cfg.TRUST_PROXY_HOPS < 1) {
    errors.push(`${envLabel}: TRUST_PROXY_HOPS must be >= 1 behind Cloud Run load balancing.`);
  }

  // 7. Super Admin email allowlist
  const adminEmails = (cfg.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (adminEmails.length === 0) {
    errors.push(
      `${envLabel}: PLATFORM_ADMIN_EMAILS must contain at least one verified admin email.`,
    );
  } else {
    for (const email of adminEmails) {
      if (!EMAIL_PATTERN.test(email)) {
        errors.push(`${envLabel}: PLATFORM_ADMIN_EMAILS contains invalid email "${email}".`);
      }
    }
  }

  // 8. Distributed rate limiting (Redis / Cloud Memorystore required in production)
  const rateLimitKind = resolveRateLimitStoreKind(cfg);
  const redisUrl = cfg.REDIS_URL?.trim() ?? "";
  if (isProd && rateLimitKind !== "redis") {
    errors.push(
      `${envLabel}: RATE_LIMIT_STORE must be "redis" in production (in-memory rate limiting is unsafe across Cloud Run instances).`,
    );
  }
  if (rateLimitKind === "redis") {
    if (!redisUrl) {
      errors.push(`${envLabel}: REDIS_URL is required when RATE_LIMIT_STORE=redis.`);
    } else {
      try {
        const parsedRedis = new URL(redisUrl);
        if (parsedRedis.protocol !== "redis:" && parsedRedis.protocol !== "rediss:") {
          errors.push(`${envLabel}: REDIS_URL must use redis:// or rediss:// scheme.`);
        }
        if (isProd && isLocalhostUrl(redisUrl)) {
          errors.push(`${envLabel}: REDIS_URL cannot point to localhost in production.`);
        }
      } catch {
        errors.push(`${envLabel}: REDIS_URL is not a valid Redis URI.`);
      }
    }
  }

  // 9. Authenticated internal scheduled jobs (Cloud Scheduler OIDC or Secret Manager bearer token)
  const hasJobToken = Boolean(
    cfg.INTERNAL_JOBS_AUTH_TOKEN && cfg.INTERNAL_JOBS_AUTH_TOKEN.trim().length >= 32,
  );
  const hasJobOidc = Boolean(
    cfg.INTERNAL_JOBS_OIDC_AUDIENCE?.trim() && cfg.INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL?.trim(),
  );
  if (!hasJobToken && !hasJobOidc) {
    errors.push(
      `${envLabel}: Configure either INTERNAL_JOBS_OIDC_AUDIENCE + INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL (Cloud Scheduler OIDC) or INTERNAL_JOBS_AUTH_TOKEN (>= 32 chars).`,
    );
  }

  // 10. Disallow in-process sweeper in production Cloud Run
  if (isProd && shouldEnableInProcessSweeper(cfg)) {
    errors.push(
      `${envLabel}: ENABLE_IN_PROCESS_SWEEPER must be false in production; use Cloud Scheduler -> /api/v1/internal/jobs/expire-reservations.`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    env: cfg,
  };
}

/**
 * Throws a detailed startup error if production/staging environment configuration is incomplete or unsafe.
 * Safe no-op in development and test environments.
 */
export function assertProductionEnvironmentValid(
  rawEnv: Record<string, string | undefined> = process.env,
): RuntimeEnv {
  const result = validateRuntimeEnvironment(rawEnv);
  if (!result.valid) {
    throw new Error(
      `Invalid ${result.env.NODE_ENV} environment configuration:\n- ${result.errors.join("\n- ")}`,
    );
  }
  return result.env;
}

export function isEmailConfigured(): boolean {
  const hasSmtp = Boolean(env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS?.trim());
  const hasResend = Boolean(env.RESEND_API_KEY?.trim());
  return hasSmtp || hasResend;
}

export function getPlatformAdminEmails(): Set<string> {
  const raw = env.PLATFORM_ADMIN_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0),
  );
}

export function isDatabaseConfigured(): boolean {
  return Boolean(env.DATABASE_URL && env.DATABASE_URL.trim().length > 0);
}

export function isFirebaseAuthConfigured(): boolean {
  if (!env.FIREBASE_PROJECT_ID?.trim()) {
    return false;
  }
  // Supports either explicit service account credentials OR Cloud Run ADC (when neither clientEmail nor privateKey is passed)
  const hasExplicitPair = Boolean(
    env.FIREBASE_CLIENT_EMAIL?.trim() && env.FIREBASE_PRIVATE_KEY?.trim(),
  );
  const usingAdc =
    !env.FIREBASE_CLIENT_EMAIL?.trim() &&
    !env.FIREBASE_PRIVATE_KEY?.trim() &&
    (env.NODE_ENV === "staging" || env.NODE_ENV === "production" || Boolean(process.env.K_SERVICE));
  return hasExplicitPair || usingAdc;
}
