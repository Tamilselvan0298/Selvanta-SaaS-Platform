import type { NextFunction, Request, RequestHandler, Response } from "express";
import { logger } from "../config/logger.js";

export interface RateLimitDecision {
  count: number;
  resetAt: number;
}

/**
 * Pluggable async store interface so the API uses Redis / Google Cloud Memorystore in
 * multi-instance Cloud Run production deployments without changing route code.
 */
export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<RateLimitDecision> | RateLimitDecision;
  healthCheck?(): Promise<boolean>;
  close?(): Promise<void>;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  store?: RateLimitStore;
  /**
   * When true (required in production), returns 503 RATE_LIMIT_BACKEND_UNAVAILABLE if the
   * distributed rate-limit backend is unreachable instead of silently bypassing protection.
   */
  failClosed?: boolean;
}

/**
 * Bounded in-memory rate-limit store for local development and testing ONLY.
 * Production Cloud Run MUST use RedisRateLimitStore backed by Cloud Memorystore.
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, RateLimitDecision>();
  private readonly maxKeys: number;

  constructor(maxKeys = 10_000) {
    this.maxKeys = maxKeys;
  }

  public increment(key: string, windowMs: number): RateLimitDecision {
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      if (this.buckets.size >= this.maxKeys) {
        this.evictExpired(now);
      }
      if (this.buckets.size >= this.maxKeys) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
      const fresh: RateLimitDecision = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, fresh);
      return fresh;
    }

    existing.count += 1;
    return existing;
  }

  public async healthCheck(): Promise<boolean> {
    return true;
  }

  private evictExpired(now: number): void {
    for (const [k, v] of this.buckets.entries()) {
      if (v.resetAt <= now) {
        this.buckets.delete(k);
      }
    }
  }
}

/**
 * Resolves the client IP strictly from Express's `req.ip`, which respects the configured
 * `trust proxy` hop count (`TRUST_PROXY_HOPS`, default 0 locally, 1 on Cloud Run).
 * Never manually parses raw `X-Forwarded-For` headers so forged proxy headers cannot spoof IPs.
 */
export function resolveRateLimitClientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const store = options.store ?? new InMemoryRateLimitStore();
  const prefix = options.keyPrefix ? `${options.keyPrefix}:` : "";
  const failClosed = options.failClosed ?? false;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const now = Date.now();
      const key = `${prefix}${resolveRateLimitClientIp(req)}`;
      const decision = await store.increment(key, options.windowMs);

      if (decision.count > options.maxRequests) {
        const retryAfterSeconds = Math.max(1, Math.ceil((decision.resetAt - now) / 1000));
        res.setHeader("Retry-After", String(retryAfterSeconds));
        res.status(429).json({
          success: false,
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests. Please try again shortly.",
          },
        });
        return;
      }

      next();
    } catch (error) {
      if (failClosed) {
        logger.error(
          { keyPrefix: options.keyPrefix ?? "default", err: error },
          "Distributed rate-limit backend unavailable; failing closed with 503",
        );
        res.status(503).json({
          success: false,
          error: {
            code: "RATE_LIMIT_BACKEND_UNAVAILABLE",
            message: "Service temporarily unavailable. Please retry shortly.",
          },
        });
        return;
      }
      next(error);
    }
  };
}
