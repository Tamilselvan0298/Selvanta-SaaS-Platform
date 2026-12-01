import { Router } from "express";
import { authRouter } from "./auth/auth.routes.js";
import { storesRouter } from "./stores/stores.routes.js";

export const v1Router = Router();

v1Router.use("/auth", authRouter);
v1Router.use("/stores", storesRouter);
