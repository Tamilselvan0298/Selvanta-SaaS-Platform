import type { Server } from "node:http";
import { createApp } from "./app.js";
import {
  assertProductionEnvironmentValid,
  env,
  resolveRateLimitStoreKind,
  shouldEnableInProcessSweeper,
} from "./config/env.js";
import { logger } from "./config/logger.js";
import { prisma } from "./config/prisma.js";
import { createMediaStorageAdapter } from "./integrations/storage/index.js";
import { InMemoryRateLimitStore, type RateLimitStore } from "./middleware/rate-limit.js";
import { RedisRateLimitStore } from "./middleware/redis-rate-limit-store.js";
import { startReservationExpirySweeper } from "./modules/inventory/reservations.service.js";

const SHUTDOWN_TIMEOUT_MS = 25_000;

let isDraining = false;
let httpServer: Server | null = null;
let sweeperTimer: NodeJS.Timeout | null = null;
let rateLimitStore: RateLimitStore | null = null;
let shutdownPromise: Promise<void> | null = null;

async function gracefulShutdown(signal: string): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise;
  }

  shutdownPromise = (async () => {
    isDraining = true;
    logger.info({ signal }, "Received shutdown signal; draining SELVANTA API server");

    const forceTimer = setTimeout(() => {
      logger.error({ signal }, "Graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    try {
      if (sweeperTimer) {
        clearInterval(sweeperTimer);
        sweeperTimer = null;
      }

      if (httpServer) {
        await new Promise<void>((resolve, reject) => {
          httpServer!.close((err) => (err ? reject(err) : resolve()));
        });
      }

      if (rateLimitStore?.close) {
        await rateLimitStore.close();
      }

      await prisma.$disconnect();
      clearTimeout(forceTimer);
      logger.info({ signal }, "SELVANTA API server shut down cleanly");
      process.exit(0);
    } catch (error) {
      clearTimeout(forceTimer);
      logger.error({ signal, err: error }, "Error during graceful shutdown");
      process.exit(1);
    }
  })();

  return shutdownPromise;
}

function bootstrap(): void {
  // 1. Fail fast if staging/production environment configuration is incomplete or unsafe
  assertProductionEnvironmentValid(process.env);

  // 2. Construct storage & rate-limit backends according to validated runtime environment
  const mediaStorage = createMediaStorageAdapter();
  const rateLimitKind = resolveRateLimitStoreKind(env);
  rateLimitStore =
    rateLimitKind === "redis"
      ? new RedisRateLimitStore({ redisUrl: env.REDIS_URL })
      : new InMemoryRateLimitStore();

  const app = createApp({
    db: prisma,
    rateLimitStore,
    isDraining: () => isDraining,
    paymentOptions: {
      mediaStorage,
    },
  });

  httpServer = app.listen(env.PORT, () => {
    if (shouldEnableInProcessSweeper(env)) {
      sweeperTimer = startReservationExpirySweeper(prisma);
    }
    logger.info(
      {
        port: env.PORT,
        environment: env.NODE_ENV,
        mediaStorageDriver: mediaStorage.driver,
        rateLimitStore: rateLimitKind,
        trustProxyHops: env.TRUST_PROXY_HOPS,
        inProcessSweeper: Boolean(sweeperTimer),
      },
      "SELVANTA API server listening",
    );
  });

  httpServer.on("error", (error) => {
    logger.fatal({ err: error }, "HTTP server failed to start");
    process.exit(1);
  });

  process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => void gracefulShutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection in API process");
  });
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "Uncaught exception in API process; shutting down");
    void gracefulShutdown("uncaughtException");
  });
}

try {
  bootstrap();
} catch (error) {
  logger.fatal({ err: error }, "SELVANTA API startup aborted due to invalid configuration");
  process.exit(1);
}
