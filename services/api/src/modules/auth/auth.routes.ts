import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";

export const authRouter = Router();

authRouter.get("/me", authenticate, (_req, res) => {
  res.status(501).json({
    success: false,
    error: {
      code: "NOT_IMPLEMENTED",
      message: "GET /api/v1/auth/me will be implemented in Sprint 1 (Day 4).",
    },
  });
});

authRouter.post("/profile", authenticate, (_req, res) => {
  res.status(501).json({
    success: false,
    error: {
      code: "NOT_IMPLEMENTED",
      message: "POST /api/v1/auth/profile will be implemented in Sprint 1 (Day 4).",
    },
  });
});

authRouter.get("/permissions", authenticate, (_req, res) => {
  res.status(501).json({
    success: false,
    error: {
      code: "NOT_IMPLEMENTED",
      message: "GET /api/v1/auth/permissions will be implemented in Sprint 1.",
    },
  });
});
