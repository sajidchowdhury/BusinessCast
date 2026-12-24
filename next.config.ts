import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The preview gateway sends a rewritten Host header; allow it in dev.
  allowedDevOrigins: ["*"],
};

export default nextConfig;
