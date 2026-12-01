import { pino } from "pino";
import { env } from "./env.js";

export const logger = pino({
  name: "selvanta-api",
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
});
