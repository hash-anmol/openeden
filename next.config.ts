import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["pg", "pg-boss"],
  images: {
    unoptimized: true,
  },
  async redirects() {
    return [{ source: "/favicon.ico", destination: "/brand.svg", permanent: false }];
  },
};

export default nextConfig;
