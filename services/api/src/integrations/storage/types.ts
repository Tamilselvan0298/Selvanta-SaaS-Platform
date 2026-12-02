import type { MediaUploadPurpose, UploadedMediaAsset } from "@selvanta/shared-types";
import type { AllowedImageMime } from "./media-validation.js";

export interface UploadStoreImageInput {
  storeId: string;
  buffer: Buffer;
  purpose: MediaUploadPurpose;
  publicBaseUrl: string;
  claimedContentType?: string;
  originalFilename?: string;
}

export interface StoredMediaDownload {
  buffer: Buffer;
  contentType: AllowedImageMime;
  sizeBytes: number;
}

export interface MediaStorageAdapter {
  readonly driver: "local" | "gcs";
  upload(input: UploadStoreImageInput): Promise<UploadedMediaAsset>;
  readObject(storeId: string, filename: string): Promise<StoredMediaDownload | null>;
  getSignedReadUrl(
    storeId: string,
    filename: string,
    options?: { ttlSeconds?: number; publicBaseUrl?: string },
  ): Promise<string | null>;
  deleteObject(storeId: string, filename: string): Promise<boolean>;
  exists(storeId: string, filename: string): Promise<boolean>;
}
