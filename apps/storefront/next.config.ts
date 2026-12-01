import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Enable standalone SSR bundle for Linux container/Cloud Run builds (NEXT_STANDALONE=true).
  // Avoids Windows non-admin symlink EPERM errors during local builds while keeping full SSR.
  ...(process.env.NEXT_STANDALONE === "true" ? { output: "standalone" as const } : {}),
  transpilePackages: [
    "@selvanta/ui",
    "@selvanta/configuration",
    "@selvanta/shared-types",
    "@selvanta/api-client",
  ],
};

export default nextConfig;
