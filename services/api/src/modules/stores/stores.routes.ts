import type { PrismaClient } from "@prisma/client";
import {
  createStoreSchema,
  updateStoreSchema,
  updateStoreSettingsSchema,
  updateStoreThemeSchema,
  type CreateStoreInput,
  type UpdateStoreInput,
  type UpdateStoreSettingsInput,
  type UpdateStoreThemeInput,
} from "@selvanta/validation";
import { Router, type RequestHandler } from "express";
import {
  createRequireDbUser,
  createRequireStoreRole,
  type TenantRequest,
} from "../../middleware/tenant.js";
import { validateBody } from "../../middleware/validate.js";
import {
  createStoreForOwner,
  getAuthorizedStore,
  getAuthorizedStoreSettings,
  getAuthorizedStoreTheme,
  listAccessibleStores,
  publishAuthorizedStore,
  unpublishAuthorizedStore,
  updateAuthorizedStore,
  updateAuthorizedStoreSettings,
  updateAuthorizedStoreTheme,
} from "./stores.service.js";

export function createStoresRouter(db: PrismaClient, authenticate: RequestHandler): Router {
  const router = Router();
  const requireDbUser = createRequireDbUser(db);

  router.get("/", authenticate, requireDbUser, async (req: TenantRequest, res, next) => {
    try {
      const stores = await listAccessibleStores(db, req.dbUser!.id);
      res.status(200).json({
        success: true,
        data: stores,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/",
    authenticate,
    requireDbUser,
    validateBody(createStoreSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await createStoreForOwner(db, req.dbUser!.id, req.body as CreateStoreInput);
        res.status(201).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await getAuthorizedStore(db, req.tenant!.storeId, req.tenant!.role);
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStoreSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await updateAuthorizedStore(
          db,
          req.tenant!.storeId,
          req.body as UpdateStoreInput,
        );
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/settings",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const settings = await getAuthorizedStoreSettings(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: settings,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/settings",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStoreSettingsSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const settings = await updateAuthorizedStoreSettings(
          db,
          req.tenant!.storeId,
          req.body as UpdateStoreSettingsInput,
        );
        res.status(200).json({
          success: true,
          data: settings,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/theme",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const theme = await getAuthorizedStoreTheme(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: theme,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/theme",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStoreThemeSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const theme = await updateAuthorizedStoreTheme(
          db,
          req.tenant!.storeId,
          req.body as UpdateStoreThemeInput,
        );
        res.status(200).json({
          success: true,
          data: theme,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/publish",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await publishAuthorizedStore(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/unpublish",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await unpublishAuthorizedStore(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
