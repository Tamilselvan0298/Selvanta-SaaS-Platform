import fs from "node:fs/promises";
import path from "node:path";
import type { MediaUploadPurpose, UploadedMediaAsset } from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";
import {
  detectImageMagicBytes,
  MAX_IMAGE_UPLOAD_BYTES,
  sanitizeUploadPurpose,
  validateImageUpload,
  validateMediaPathParams,
  type AllowedImageMime,
} from "./media-validation.js";
import type { MediaStorageAdapter, StoredMediaDownload, UploadStoreImageInput } from "./types.js";

export { detectImageMagicBytes, MAX_IMAGE_UPLOAD_BYTES, sanitizeUploadPurpose };
export type { AllowedImageMime };

export function resolveUploadsRootDir(customRoot?: string): string {
  return customRoot ? path.resolve(customRoot) : path.resolve(process.cwd(), "uploads");
}

/**
 * Local filesystem media adapter strictly for local development and automated testing.
 * Never used in Cloud Run production where container filesystems are ephemeral.
 */
export class LocalFilesystemMediaStorage implements MediaStorageAdapter {
  public readonly driver = "local" as const;
  private readonly uploadsRoot: string;

  constructor(customRootDir?: string) {
    this.uploadsRoot = resolveUploadsRootDir(customRootDir);
  }

  private resolveSafePaths(
    storeId: string,
    filename: string,
  ): { storeFolder: string; fullPath: string } {
    const storeFolder = path.resolve(this.uploadsRoot, storeId);
    if (!storeFolder.startsWith(this.uploadsRoot + path.sep)) {
      throw new AppError(400, "INVALID_STORE_PATH", "Invalid store upload directory.");
    }
    const fullPath = path.resolve(storeFolder, filename);
    if (!fullPath.startsWith(storeFolder + path.sep)) {
      throw new AppError(400, "INVALID_MEDIA_KEY", "Path traversal rejected.");
    }
    return { storeFolder, fullPath };
  }

  public async upload(input: UploadStoreImageInput): Promise<UploadedMediaAsset> {
    const validated = validateImageUpload({
      storeId: input.storeId,
      buffer: input.buffer,
      purpose: input.purpose,
      claimedContentType: input.claimedContentType,
      originalFilename: input.originalFilename,
    });

    const { storeFolder, fullPath } = this.resolveSafePaths(validated.storeId, validated.filename);
    await fs.mkdir(storeFolder, { recursive: true });
    await fs.writeFile(fullPath, input.buffer);

    const normalizedBase = input.publicBaseUrl.replace(/\/+$/, "");
    return {
      url: `${normalizedBase}/uploads/${encodeURIComponent(validated.storeId)}/${encodeURIComponent(validated.filename)}`,
      filename: validated.filename,
      contentType: validated.contentType,
      sizeBytes: validated.sizeBytes,
      purpose: validated.purpose,
    };
  }

  public async readObject(storeId: string, filename: string): Promise<StoredMediaDownload | null> {
    const parsed = validateMediaPathParams(storeId, filename);
    const { fullPath } = this.resolveSafePaths(parsed.storeId, parsed.filename);
    try {
      const buffer = await fs.readFile(fullPath);
      return {
        buffer,
        contentType: parsed.contentType,
        sizeBytes: buffer.length,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  public async getSignedReadUrl(
    storeId: string,
    filename: string,
    options?: { ttlSeconds?: number; publicBaseUrl?: string },
  ): Promise<string | null> {
    const parsed = validateMediaPathParams(storeId, filename);
    const present = await this.exists(parsed.storeId, parsed.filename);
    if (!present) {
      return null;
    }
    const base = (options?.publicBaseUrl ?? "").replace(/\/+$/, "");
    return `${base}/uploads/${encodeURIComponent(parsed.storeId)}/${encodeURIComponent(parsed.filename)}`;
  }

  public async deleteObject(storeId: string, filename: string): Promise<boolean> {
    const parsed = validateMediaPathParams(storeId, filename);
    const { fullPath } = this.resolveSafePaths(parsed.storeId, parsed.filename);
    try {
      await fs.unlink(fullPath);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return false;
      }
      throw error;
    }
  }

  public async exists(storeId: string, filename: string): Promise<boolean> {
    const parsed = validateMediaPathParams(storeId, filename);
    const { fullPath } = this.resolveSafePaths(parsed.storeId, parsed.filename);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Backward-compatible helper retained for existing local callers and tests.
 */
export async function saveStoreImageUpload(params: {
  storeId: string;
  buffer: Buffer;
  purpose: MediaUploadPurpose;
  publicBaseUrl: string;
  uploadsRootDir?: string;
  claimedContentType?: string;
  originalFilename?: string;
}): Promise<UploadedMediaAsset> {
  const adapter = new LocalFilesystemMediaStorage(params.uploadsRootDir);
  return adapter.upload(params);
}
