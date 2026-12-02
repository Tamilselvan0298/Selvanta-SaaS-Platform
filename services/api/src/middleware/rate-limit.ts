import type { NextFunction, Request, RequestHandler, Response } from "express";

export interface RateLimitDecision {
  count: number;
  resetAt: number;
}

/**
 * Pluggable async store interface so the API can swap in a distributed Redis / Memorystore
 * backend for multi-instance Cloud Run production deployments without changing route code.
 */
export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<RateLimitDecision> | RateLimitDecision;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  store?: RateLimitStore;
}

/**
 * Bounded in-memory rate-limit store for local development and single-instance testing ONLY.
 *
 * IMPORTANT PRODUCTION NOTE:
 * This in-memory store is NOT production distributed rate limiting. Across multiple Cloud Run
 * instances, each container holds separate memory buckets. Production multi-instance Cloud Run
 * deployments MUST inject a shared Redis / Cloud Memorystore RateLimitStore implementation
 * and/or enforce edge rate limiting via Google Cloud Armor.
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
 * `trust proxy` hop count (`TRUST_PROXY_HOPS`, default 0). Never manually parses raw
 * `X-Forwarded-For` headers so forged proxy headers cannot spoof or bypass rate limits.
 */
export function resolveRateLimitClientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const store = options.store ?? new InMemoryRateLimitStore();
  const prefix = options.keyPrefix ? `${options.keyPrefix}:` : "";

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
      next(error);
    }
  };
}
