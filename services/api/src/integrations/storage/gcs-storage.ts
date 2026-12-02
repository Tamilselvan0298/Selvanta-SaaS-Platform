import { Storage } from "@google-cloud/storage";
import type { UploadedMediaAsset } from "@selvanta/shared-types";
import { validateImageUpload, validateMediaPathParams } from "./media-validation.js";
import type { MediaStorageAdapter, StoredMediaDownload, UploadStoreImageInput } from "./types.js";

export interface GcsFileLike {
  save(
    data: Buffer,
    options?: {
      resumable?: boolean;
      contentType?: string;
      metadata?: {
        cacheControl?: string;
        metadata?: Record<string, string>;
      };
    },
  ): Promise<void>;
  download(): Promise<[Buffer]>;
  exists(): Promise<[boolean]>;
  delete(options?: { ignoreNotFound?: boolean }): Promise<unknown>;
  getSignedUrl(config: { version: "v4"; action: "read"; expires: number }): Promise<[string]>;
}

export interface GcsBucketLike {
  file(objectKey: string): GcsFileLike;
}

export interface GcsMediaStorageOptions {
  bucketName: string;
  projectId?: string;
  signedUrlTtlSeconds?: number;
  /**
   * Optional injected bucket client for deterministic offline testing without a paid GCS bucket.
   * In production Cloud Run, leave omitted so `@google-cloud/storage` uses Application Default Credentials.
   */
  bucket?: GcsBucketLike;
}

/**
 * Google Cloud Storage media adapter for staging/production Cloud Run deployments.
 *
 * Security design:
 * - Authenticates strictly via Cloud Run Service Identity / Application Default Credentials (no static JSON keys).
 * - Never grants public bucket/object ACLs (compatible with Uniform Bucket-Level Access).
 * - Returns non-expiring API media URLs (`/api/v1/media/:storeId/:filename`) which serve objects via
 *   short-lived V4 signed URL redirects or authenticated API streaming without exposing private bucket credentials.
 */
export class GcsMediaStorageAdapter implements MediaStorageAdapter {
  public readonly driver = "gcs" as const;
  private readonly bucket: GcsBucketLike;
  private readonly defaultTtlSeconds: number;

  constructor(options: GcsMediaStorageOptions) {
    if (!options.bucketName?.trim()) {
      throw new Error("GcsMediaStorageAdapter requires a non-empty bucketName.");
    }
    this.defaultTtlSeconds = Math.max(60, Math.min(86400, options.signedUrlTtlSeconds ?? 3600));
    if (options.bucket) {
      this.bucket = options.bucket;
    } else {
      const storage = new Storage({
        ...(options.projectId?.trim() ? { projectId: options.projectId.trim() } : {}),
      });
      this.bucket = storage.bucket(options.bucketName.trim()) as unknown as GcsBucketLike;
    }
  }

  public async upload(input: UploadStoreImageInput): Promise<UploadedMediaAsset> {
    const validated = validateImageUpload({
      storeId: input.storeId,
      buffer: input.buffer,
      purpose: input.purpose,
      claimedContentType: input.claimedContentType,
      originalFilename: input.originalFilename,
    });

    const file = this.bucket.file(validated.objectKey);
    await file.save(input.buffer, {
      resumable: false,
      contentType: validated.contentType,
      metadata: {
        cacheControl: "private, max-age=3600",
        metadata: {
          storeId: validated.storeId,
          purpose: validated.purpose,
        },
      },
    });

    const normalizedBase = input.publicBaseUrl.replace(/\/+$/, "");
    return {
      url: `${normalizedBase}/api/v1/media/${encodeURIComponent(validated.storeId)}/${encodeURIComponent(validated.filename)}`,
      filename: validated.filename,
      contentType: validated.contentType,
      sizeBytes: validated.sizeBytes,
      purpose: validated.purpose,
    };
  }

  public async readObject(storeId: string, filename: string): Promise<StoredMediaDownload | null> {
    const parsed = validateMediaPathParams(storeId, filename);
    const file = this.bucket.file(parsed.objectKey);
    const [present] = await file.exists();
    if (!present) {
      return null;
    }
    const [buffer] = await file.download();
    return {
      buffer,
      contentType: parsed.contentType,
      sizeBytes: buffer.length,
    };
  }

  public async getSignedReadUrl(
    storeId: string,
    filename: string,
    options?: { ttlSeconds?: number },
  ): Promise<string | null> {
    const parsed = validateMediaPathParams(storeId, filename);
    const file = this.bucket.file(parsed.objectKey);
    const [present] = await file.exists();
    if (!present) {
      return null;
    }
    const ttlSeconds = Math.max(60, Math.min(86400, options?.ttlSeconds ?? this.defaultTtlSeconds));
    const [signedUrl] = await file.getSignedUrl({
      version: "v4",
      action: "read",
      expires: Date.now() + ttlSeconds * 1000,
    });
    return signedUrl;
  }

  public async deleteObject(storeId: string, filename: string): Promise<boolean> {
    const parsed = validateMediaPathParams(storeId, filename);
    const file = this.bucket.file(parsed.objectKey);
    const [present] = await file.exists();
    if (!present) {
      return false;
    }
    await file.delete({ ignoreNotFound: true });
    return true;
  }

  public async exists(storeId: string, filename: string): Promise<boolean> {
    const parsed = validateMediaPathParams(storeId, filename);
    const [present] = await this.bucket.file(parsed.objectKey).exists();
    return present;
  }
}
