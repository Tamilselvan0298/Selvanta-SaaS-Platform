import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { MediaUploadPurpose, UploadedMediaAsset } from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export type AllowedImageMime = UploadedMediaAsset["contentType"];

interface DetectedImageType {
  contentType: AllowedImageMime;
  extension: string;
}

const VALID_PURPOSES = new Set<MediaUploadPurpose>([
  "logo",
  "favicon",
  "banner",
  "product",
  "category",
]);

export function sanitizeUploadPurpose(raw: string | undefined): MediaUploadPurpose {
  if (raw && VALID_PURPOSES.has(raw as MediaUploadPurpose)) {
    return raw as MediaUploadPurpose;
  }
  return "product";
}

/**
 * Inspects file magic bytes instead of trusting client Content-Type headers.
 * Explicitly blocks SVG, HTML, scripts, and non-image payloads to prevent stored XSS.
 */
export function detectImageMagicBytes(buffer: Buffer): DetectedImageType | null {
  if (buffer.length < 12) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { contentType: "image/png", extension: "png" };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { contentType: "image/webp", extension: "webp" };
  }

  // AVIF: ....ftypavif or ....ftypavis
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") {
      return { contentType: "image/avif", extension: "avif" };
    }
  }

  return null;
}

export function resolveUploadsRootDir(customRoot?: string): string {
  return customRoot ? path.resolve(customRoot) : path.resolve(process.cwd(), "uploads");
}

export async function saveStoreImageUpload(params: {
  storeId: string;
  buffer: Buffer;
  purpose: MediaUploadPurpose;
  publicBaseUrl: string;
  uploadsRootDir?: string;
}): Promise<UploadedMediaAsset> {
  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    throw new AppError(400, "EMPTY_UPLOAD", "Please select an image file to upload.");
  }

  if (params.buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    throw new AppError(413, "FILE_TOO_LARGE", "Image size must be 5 MB or smaller.");
  }

  const detected = detectImageMagicBytes(params.buffer);
  if (!detected) {
    throw new AppError(
      400,
      "INVALID_IMAGE",
      "Unsupported or invalid image file. Please upload a valid JPG, PNG, WebP, or AVIF photo.",
    );
  }

  const uploadsRoot = resolveUploadsRootDir(params.uploadsRootDir);
  const storeFolder = path.resolve(uploadsRoot, params.storeId);

  // Path containment guard
  if (!storeFolder.startsWith(uploadsRoot + path.sep)) {
    throw new AppError(400, "INVALID_STORE_PATH", "Invalid store upload directory.");
  }

  await fs.mkdir(storeFolder, { recursive: true });

  const filename = `${params.purpose}-${crypto.randomUUID()}.${detected.extension}`;
  const fullPath = path.resolve(storeFolder, filename);

  await fs.writeFile(fullPath, params.buffer);

  const normalizedBase = params.publicBaseUrl.replace(/\/+$/, "");
  return {
    url: `${normalizedBase}/uploads/${encodeURIComponent(params.storeId)}/${encodeURIComponent(filename)}`,
    filename,
    contentType: detected.contentType,
    sizeBytes: params.buffer.length,
    purpose: params.purpose,
  };
}
