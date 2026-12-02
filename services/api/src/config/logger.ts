import { pino } from "pino";
import { env } from "./env.js";

const SECRET_URI_PATTERN = /((?:postgres(?:ql)?|rediss?):\/\/[^:\s/]+:)([^@\s]+)(@)/gi;
const BEARER_TOKEN_PATTERN = /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi;
const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;

/**
 * Strips embedded credentials from connection strings, bearer headers, and PEM keys before logging.
 */
export function redactSensitiveString(input: string): string {
  return input
    .replace(SECRET_URI_PATTERN, "$1[REDACTED]$3")
    .replace(BEARER_TOKEN_PATTERN, "$1[REDACTED]")
    .replace(PRIVATE_KEY_PATTERN, "[REDACTED_PRIVATE_KEY]");
}

function sanitizeErrorForLog(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      type: err.name,
      message: redactSensitiveString(err.message),
      ...(err.stack ? { stack: redactSensitiveString(err.stack) } : {}),
    };
  }
  if (typeof err === "string") {
    return { message: redactSensitiveString(err) };
  }
  return { message: "Unknown error" };
}

export const LOG_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-razorpay-signature']",
  "req.headers['x-internal-job-token']",
  "req.headers['x-api-key']",
  "res.headers['set-cookie']",
  "password",
  "pass",
  "secret",
  "token",
  "accessToken",
  "refreshToken",
  "apiKey",
  "privateKey",
  "DATABASE_URL",
  "REDIS_URL",
  "FIREBASE_PRIVATE_KEY",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "SMTP_PASS",
  "RESEND_API_KEY",
  "INTERNAL_JOBS_AUTH_TOKEN",
  "*.password",
  "*.secret",
  "*.token",
  "*.privateKey",
  "*.authorization",
];

export const logger = pino({
  name: "selvanta-api",
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  redact: {
    paths: LOG_REDACT_PATHS,
    censor: "[REDACTED]",
  },
  serializers: {
    err: sanitizeErrorForLog,
    error: sanitizeErrorForLog,
  },
});
