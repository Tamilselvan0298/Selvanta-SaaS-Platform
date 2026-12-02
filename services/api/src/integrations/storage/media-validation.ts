import crypto from "node:crypto";
import path from "node:path";
import type { MediaUploadPurpose, UploadedMediaAsset } from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export type AllowedImageMime = UploadedMediaAsset["contentType"];

export interface DetectedImageType {
  contentType: AllowedImageMime;
  extension: "png" | "jpg" | "webp" | "avif";
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_MEDIA_FILENAME_PATTERN =
  /^(logo|favicon|banner|product|category)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|avif)$/i;

const VALID_PURPOSES = new Set<MediaUploadPurpose>([
  "logo",
  "favicon",
  "banner",
  "product",
  "category",
]);

const EXTENSION_TO_MIME: Record<string, AllowedImageMime> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
};

const MIME_ALIASES: Record<string, AllowedImageMime> = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/webp": "image/webp",
  "image/avif": "image/avif",
};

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

export function assertSafeStoreId(storeId: string): string {
  const clean = storeId.trim();
  if (!UUID_PATTERN.test(clean)) {
    throw new AppError(400, "INVALID_STORE_PATH", "Invalid store identifier for media storage.");
  }
  return clean;
}

export function validateMediaPathParams(
  storeId: string,
  filename: string,
): { storeId: string; filename: string; objectKey: string; contentType: AllowedImageMime } {
  const cleanStoreId = assertSafeStoreId(storeId);
  const cleanFilename = filename.trim();
  if (
    cleanFilename.includes("..") ||
    cleanFilename.includes("/") ||
    cleanFilename.includes("\\") ||
    cleanFilename.includes("\0") ||
    !SAFE_MEDIA_FILENAME_PATTERN.test(cleanFilename)
  ) {
    throw new AppError(400, "INVALID_MEDIA_KEY", "Invalid media filename.");
  }

  const ext = path.extname(cleanFilename).toLowerCase();
  const contentType = EXTENSION_TO_MIME[ext];
  if (!contentType) {
    throw new AppError(400, "INVALID_MEDIA_KEY", "Unsupported media extension.");
  }

  return {
    storeId: cleanStoreId,
    filename: cleanFilename,
    objectKey: `stores/${cleanStoreId}/${cleanFilename}`,
    contentType,
  };
}

export interface ValidatedImageUpload {
  storeId: string;
  purpose: MediaUploadPurpose;
  filename: string;
  objectKey: string;
  contentType: AllowedImageMime;
  extension: DetectedImageType["extension"];
  sizeBytes: number;
}

/**
 * Validates size, magic bytes, optional MIME header, and optional filename extension,
 * and generates a unique collision-free object key safe from path traversal.
 */
export function validateImageUpload(params: {
  storeId: string;
  buffer: Buffer;
  purpose: MediaUploadPurpose;
  claimedContentType?: string;
  originalFilename?: string;
}): ValidatedImageUpload {
  const storeId = assertSafeStoreId(params.storeId);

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

  if (params.claimedContentType) {
    const normalizedClaimed = params.claimedContentType.split(";")[0]?.trim().toLowerCase() ?? "";
    if (normalizedClaimed && normalizedClaimed !== "application/octet-stream") {
      const mappedClaimed = MIME_ALIASES[normalizedClaimed];
      if (!mappedClaimed || mappedClaimed !== detected.contentType) {
        throw new AppError(
          400,
          "MIME_TYPE_MISMATCH",
          `Uploaded file MIME type (${normalizedClaimed}) does not match detected image content (${detected.contentType}).`,
        );
      }
    }
  }

  if (params.originalFilename) {
    const rawName = params.originalFilename.trim();
    if (
      rawName.includes("..") ||
      rawName.includes("/") ||
      rawName.includes("\\") ||
      rawName.includes("\0")
    ) {
      throw new AppError(400, "INVALID_FILENAME", "Filename contains disallowed path characters.");
    }
    const ext = path.extname(rawName).toLowerCase();
    const mappedExt = EXTENSION_TO_MIME[ext];
    if (!mappedExt || mappedExt !== detected.contentType) {
      throw new AppError(
        400,
        "INVALID_FILE_EXTENSION",
        `File extension (${ext || "none"}) does not match detected image content (${detected.contentType}).`,
      );
    }
  }

  const filename = `${params.purpose}-${crypto.randomUUID()}.${detected.extension}`;
  return {
    storeId,
    purpose: params.purpose,
    filename,
    objectKey: `stores/${storeId}/${filename}`,
    contentType: detected.contentType,
    extension: detected.extension,
    sizeBytes: params.buffer.length,
  };
}
