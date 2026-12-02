import { env, resolveMediaStorageDriver } from "../../config/env.js";
import { GcsMediaStorageAdapter, type GcsBucketLike } from "./gcs-storage.js";
import { LocalFilesystemMediaStorage } from "./local-storage.js";
import type { MediaStorageAdapter } from "./types.js";

export * from "./media-validation.js";
export * from "./types.js";
export * from "./local-storage.js";
export * from "./gcs-storage.js";

export interface CreateMediaStorageOptions {
  driver?: "local" | "gcs";
  uploadsRootDir?: string;
  gcsBucketName?: string;
  gcpProjectId?: string;
  signedUrlTtlSeconds?: number;
  gcsBucket?: GcsBucketLike;
  nodeEnv?: string;
}

export function createMediaStorageAdapter(
  options: CreateMediaStorageOptions = {},
): MediaStorageAdapter {
  const nodeEnv = options.nodeEnv ?? env.NODE_ENV;
  const driver = options.driver ?? resolveMediaStorageDriver(env);

  if (nodeEnv === "production" && driver !== "gcs") {
    throw new Error(
      'Local filesystem media storage is forbidden in production. Configure MEDIA_STORAGE_DRIVER="gcs" and GOOGLE_CLOUD_STORAGE_BUCKET.',
    );
  }

  if (driver === "gcs") {
    const bucketName = options.gcsBucketName ?? env.GOOGLE_CLOUD_STORAGE_BUCKET?.trim() ?? "";
    if (!bucketName) {
      throw new Error(
        "GOOGLE_CLOUD_STORAGE_BUCKET is required when MEDIA_STORAGE_DRIVER is set to gcs.",
      );
    }
    return new GcsMediaStorageAdapter({
      bucketName,
      projectId: options.gcpProjectId ?? env.GOOGLE_CLOUD_PROJECT,
      signedUrlTtlSeconds: options.signedUrlTtlSeconds ?? env.GCS_SIGNED_URL_TTL_SECONDS,
      bucket: options.gcsBucket,
    });
  }

  return new LocalFilesystemMediaStorage(options.uploadsRootDir);
}
