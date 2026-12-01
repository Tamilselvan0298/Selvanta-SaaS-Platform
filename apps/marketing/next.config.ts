import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@selvanta/ui", "@selvanta/configuration", "@selvanta/shared-types"],
};

export default nextConfig;
