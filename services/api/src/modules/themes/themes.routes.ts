import type { PrismaClient } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import { listActiveThemes } from "./themes.service.js";

export function createThemesRouter(db: PrismaClient, authenticate: RequestHandler): Router {
  const router = Router();

  router.get("/", authenticate, async (_req, res, next) => {
    try {
      const themes = await listActiveThemes(db);
      res.status(200).json({
        success: true,
        data: themes,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
