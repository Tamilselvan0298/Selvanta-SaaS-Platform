import type { MediaUploadPurpose } from "@selvanta/shared-types";
import { useRef, useState, type DragEvent } from "react";
import { merchantApiClient } from "../services/api";

interface ImageUploadFieldProps {
  id: string;
  storeId: string;
  purpose: MediaUploadPurpose;
  label: string;
  hint?: string;
  value: string;
  onChange: (nextUrl: string) => void;
  placeholder?: string;
  aspect?: "square" | "banner";
  disabled?: boolean;
  error?: string;
}

const ACCEPTED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
const MAX_CLIENT_BYTES = 5 * 1024 * 1024;

export function ImageUploadField({
  id,
  storeId,
  purpose,
  label,
  hint,
  value,
  onChange,
  placeholder = "https://example.com/photo.jpg",
  aspect = "square",
  disabled = false,
  error,
}: ImageUploadFieldProps) {
  const [mode, setMode] = useState<"upload" | "url">("upload");
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file || disabled) return;
    setUploadError(null);

    if (!ACCEPTED_MIME_TYPES.has(file.type)) {
      setUploadError("Please select a JPG, PNG, WebP, or AVIF image file.");
      return;
    }

    if (file.size > MAX_CLIENT_BYTES) {
      setUploadError("File is larger than 5 MB. Please choose a smaller photo.");
      return;
    }

    setIsUploading(true);
    try {
      const response = await merchantApiClient.uploadStoreImage(storeId, file, purpose);
      onChange(response.data.url);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to upload photo.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (disabled || isUploading) return;
    const file = event.dataTransfer.files[0];
    void handleFile(file);
  };

  const previewClass =
    aspect === "banner"
      ? "h-36 w-full rounded-xl object-cover"
      : "h-24 w-24 rounded-xl object-cover";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="block text-xs font-medium text-slate-300">
          {label} {hint && <span className="text-slate-500">({hint})</span>}
        </label>

        <div
          className="inline-flex rounded-lg border border-violet-500/25 bg-[#0b051d] p-0.5 text-[11px]"
          role="tablist"
          aria-label={`${label} source`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "upload"}
            disabled={disabled}
            onClick={() => setMode("upload")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              mode === "upload"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Upload Photo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "url"}
            disabled={disabled}
            onClick={() => setMode("url")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              mode === "url"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Image URL
          </button>
        </div>
      </div>

      {mode === "upload" ? (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl border border-dashed p-4 transition ${
            isDragging
              ? "border-violet-400 bg-violet-500/15"
              : "border-violet-500/30 bg-[#0b051d]/80"
          }`}
        >
          <input
            ref={fileInputRef}
            id={id}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            disabled={disabled || isUploading}
            onChange={(event) => void handleFile(event.target.files?.[0])}
            className="hidden"
          />

          {value ? (
            <div
              className={aspect === "banner" ? "space-y-3" : "flex flex-wrap items-center gap-4"}
            >
              <img
                src={value}
                alt={label}
                className={`${previewClass} border border-violet-500/25 bg-black/30`}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={disabled || isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg border border-violet-400/40 bg-violet-600/20 px-3 py-1.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-600/30 disabled:opacity-50"
                >
                  {isUploading ? "Uploading..." : "Replace Photo"}
                </button>
                <button
                  type="button"
                  disabled={disabled || isUploading}
                  onClick={() => onChange("")}
                  className="rounded-lg border border-rose-400/30 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50"
                >
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-3 text-center">
              <p className="text-xs font-medium text-slate-200">
                {isUploading
                  ? "Uploading photo..."
                  : "Drag & drop a photo here, or choose from your device"}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">JPG, PNG, WebP or AVIF · Max 5 MB</p>
              <button
                type="button"
                disabled={disabled || isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="mt-3 rounded-lg bg-violet-600/90 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
              >
                {isUploading ? "Uploading..." : "Choose Photo"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          <input
            id={id}
            type="url"
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none disabled:opacity-60"
          />
          {value && /^https?:\/\//i.test(value) && (
            <img
              src={value}
              alt={`${label} preview`}
              className={`${previewClass} border border-violet-500/25 bg-black/30`}
            />
          )}
        </div>
      )}

      {(uploadError || error) && <p className="text-xs text-rose-300">{uploadError ?? error}</p>}
    </div>
  );
}
