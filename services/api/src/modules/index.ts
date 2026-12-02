import type { PrismaClient } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import { createAuthRouter } from "./auth/auth.routes.js";
import { createStorefrontRouter } from "./carts/storefront-cart.routes.js";
import { createPublicRouter } from "./public/public.routes.js";
import { createStoresRouter } from "./stores/stores.routes.js";
import { createThemesRouter } from "./themes/themes.routes.js";

export function createV1Router(db: PrismaClient, authenticate: RequestHandler): Router {
  const router = Router();

  router.use("/auth", createAuthRouter(db, authenticate));
  router.use("/stores", createStoresRouter(db, authenticate));
  router.use("/themes", createThemesRouter(db, authenticate));
  router.use("/public", createPublicRouter(db));
  router.use("/storefront", createStorefrontRouter(db));

  return router;
}
