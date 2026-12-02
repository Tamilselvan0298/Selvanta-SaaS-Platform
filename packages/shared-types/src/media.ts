export type MediaUploadPurpose = "logo" | "favicon" | "banner" | "product" | "category";

export interface UploadedMediaAsset {
  url: string;
  filename: string;
  contentType: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  sizeBytes: number;
  purpose: MediaUploadPurpose;
}
