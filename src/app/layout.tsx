import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OpenEden — Creator discovery workspace",
  description: "Open-source, self-hostable outlier creator discovery workspace",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
