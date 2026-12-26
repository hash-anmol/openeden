import type { Metadata, Viewport } from "next";
import "./globals.css";

const description = "Open-source, self-hostable outlier creator discovery workspace";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "http://localhost:3000"),
  title: "OpenEden — Creator discovery workspace",
  description,
  applicationName: "OpenEden",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: "OpenEden — Creator discovery workspace",
    description,
    type: "website",
    siteName: "OpenEden",
    url: "/",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "OpenEden — Creator discovery workspace",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "OpenEden — Creator discovery workspace",
    description,
    images: ["/og-image.png"],
  },
};

export const viewport: Viewport = {
  themeColor: "#183626",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
