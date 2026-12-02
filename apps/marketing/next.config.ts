import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Enable standalone SSR bundle for Linux container/Cloud Run builds (NEXT_STANDALONE=true).
  // Preserves dynamic live-pricing SSR and /api/marketing/[...path] Route Handler cleanly.
  ...(process.env.NEXT_STANDALONE === "true" ? { output: "standalone" as const } : {}),
  transpilePackages: ["@selvanta/ui", "@selvanta/configuration", "@selvanta/shared-types"],
};

export default nextConfig;
