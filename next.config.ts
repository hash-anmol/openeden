import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["pg", "pg-boss"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
