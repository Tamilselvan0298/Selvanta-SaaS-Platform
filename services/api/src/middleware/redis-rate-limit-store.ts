import { Redis } from "ioredis";
import type { RateLimitDecision, RateLimitStore } from "./rate-limit.js";

const ATOMIC_FIXED_WINDOW_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

export interface RedisLikeClient {
  eval(
    script: string,
    numkeys: number,
    key: string,
    windowMs: string,
  ): Promise<[number | string, number | string]>;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
}

export interface RedisRateLimitStoreOptions {
  redisUrl?: string;
  keyNamespace?: string;
  /** Optional injected Redis client for deterministic unit/integration testing without live Redis. */
  client?: RedisLikeClient;
}

/**
 * Distributed Redis / Google Cloud Memorystore RateLimitStore using an atomic Lua script
 * (`INCR` + `PEXPIRE` + `PTTL`) so counters remain consistent across all Cloud Run instances.
 */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly client: RedisLikeClient;
  private readonly namespace: string;
  private readonly ownsClient: boolean;

  constructor(options: RedisRateLimitStoreOptions) {
    this.namespace = (options.keyNamespace ?? "selvanta:rl").replace(/:+$/, "");
    if (options.client) {
      this.client = options.client;
      this.ownsClient = false;
    } else {
      const url = options.redisUrl?.trim();
      if (!url) {
        throw new Error("RedisRateLimitStore requires a valid REDIS_URL.");
      }
      const instance = new Redis(url, {
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        enableReadyCheck: true,
        connectTimeout: 5_000,
        commandTimeout: 3_000,
      });
      this.client = instance as unknown as RedisLikeClient;
      this.ownsClient = true;
    }
  }

  public async increment(key: string, windowMs: number): Promise<RateLimitDecision> {
    const namespacedKey = `${this.namespace}:${key}`;
    const result = await this.client.eval(
      ATOMIC_FIXED_WINDOW_LUA,
      1,
      namespacedKey,
      String(Math.max(1000, Math.floor(windowMs))),
    );
    const count = Number(result[0]);
    const pttlMs = Math.max(0, Number(result[1]));
    return {
      count,
      resetAt: Date.now() + pttlMs,
    };
  }

  public async healthCheck(): Promise<boolean> {
    try {
      const pong = await this.client.ping();
      return String(pong).toUpperCase() === "PONG";
    } catch {
      return false;
    }
  }

  public async close(): Promise<void> {
    if (this.ownsClient) {
      await this.client.quit();
    }
  }
}
