import { z } from "zod";
import { indianPhoneSchema } from "./common.js";

export const syncUserProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: indianPhoneSchema.optional(),
});

export type SyncUserProfileInput = z.infer<typeof syncUserProfileSchema>;
