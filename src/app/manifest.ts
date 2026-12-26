import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "OpenEden",
    short_name: "OpenEden",
    description: "Open-source, self-hostable outlier creator discovery workspace",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0c0f",
    theme_color: "#183626",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
