import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";

export const storesRouter = Router();

storesRouter.get("/", authenticate, (_req, res) => {
  res.status(501).json({
    success: false,
    error: {
      code: "NOT_IMPLEMENTED",
      message: "GET /api/v1/stores will be implemented in Sprint 1 (Day 5).",
    },
  });
});

storesRouter.post("/", authenticate, (_req, res) => {
  res.status(501).json({
    success: false,
    error: {
      code: "NOT_IMPLEMENTED",
      message: "POST /api/v1/stores will be implemented in Sprint 1 (Day 5).",
    },
  });
});
