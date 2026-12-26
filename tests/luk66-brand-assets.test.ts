import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import nextConfig from "../next.config";

const root = process.cwd();
const p = (rel: string) => path.join(root, rel);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngDimensions(buf: Buffer): { width: number; height: number } {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("LUK-66 brand assets", () => {
  it("ships SVG brand marks with the OpenEden palette", () => {
    for (const rel of ["public/brand.svg", "src/app/icon.svg"]) {
      expect(existsSync(p(rel)), rel).toBe(true);
      const svg = readFileSync(p(rel), "utf8");
      expect(svg).toContain("<svg");
      expect(svg).toContain('viewBox="0 0 64 64"');
      expect(svg).toContain("#2a5a41");
      expect(svg).toContain("#183626");
      expect(svg).toContain("#9ae6bf");
    }
  });

  it("ships a real multi-size favicon.ico", () => {
    const ico = readFileSync(p("src/app/favicon.ico"));
    expect(ico.length).toBeGreaterThan(22);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    expect(count).toBeGreaterThanOrEqual(2);

    const sizes: number[] = [];
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16;
      const width = ico[entry] || 256;
      const height = ico[entry + 1] || 256;
      const bytesInRes = ico.readUInt32LE(entry + 8);
      const imageOffset = ico.readUInt32LE(entry + 12);
      expect(width).toBe(height);
      sizes.push(width);
      expect(imageOffset + bytesInRes).toBeLessThanOrEqual(ico.length);
      const blob = ico.subarray(imageOffset, imageOffset + bytesInRes);
      expect(blob.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
      expect(pngDimensions(blob)).toEqual({ width, height });
    }
    expect(sizes).toContain(16);
    expect(sizes).toContain(32);
  });

  it("ships PNG icons at the required dimensions", () => {
    const expected: Array<[string, number, number]> = [
      ["src/app/apple-icon.png", 180, 180],
      ["public/icon-192.png", 192, 192],
      ["public/icon-512.png", 512, 512],
      ["public/og-image.png", 1200, 630],
    ];

    for (const [rel, width, height] of expected) {
      expect(existsSync(p(rel)), rel).toBe(true);
      const buf = readFileSync(p(rel));
      expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${rel} PNG signature`).toBe(true);
      expect(pngDimensions(buf), rel).toEqual({ width, height });
    }
  });

  it("does not shadow favicon.ico from public/ and keeps the redirect removed", async () => {
    expect(existsSync(p("src/app/favicon.ico"))).toBe(true);
    expect(existsSync(p("public/favicon.ico"))).toBe(false);

    const redirectsFn = (
      nextConfig as { redirects?: () => Promise<Array<{ source?: string; destination?: string }>> }
    ).redirects;
    if (redirectsFn) {
      const redirects = await redirectsFn();
      expect(
        redirects.some((r) => r.source === "/favicon.ico" && r.destination === "/brand.svg"),
      ).toBe(false);
      expect(redirects.some((r) => r.source === "/favicon.ico")).toBe(false);
    }

    const configSource = readFileSync(p("next.config.ts"), "utf8");
    expect(configSource).not.toMatch(/source:\s*["']\/favicon\.ico["']/);
    expect(configSource).not.toMatch(/destination:\s*["']\/brand\.svg["']/);
  });

  it("exports valid web manifest metadata", () => {
    const m = manifest();
    expect(m.name).toBe("OpenEden");
    expect(m.short_name).toBe("OpenEden");
    expect(m.theme_color).toBe("#183626");
    expect(m.background_color).toBe("#0b0c0f");
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");

    const icons = m.icons ?? [];
    expect(
      icons.some((i) => i.src === "/icon-192.png" && i.sizes === "192x192" && i.type === "image/png"),
    ).toBe(true);
    expect(
      icons.some((i) => i.src === "/icon-512.png" && i.sizes === "512x512" && i.type === "image/png"),
    ).toBe(true);
    expect(icons.some((i) => i.src === "/brand.svg" && i.type === "image/svg+xml")).toBe(true);
  });

  it("declares icons, manifest, openGraph, and a separate viewport themeColor in layout metadata", () => {
    const layout = readFileSync(p("src/app/layout.tsx"), "utf8");
    expect(layout).toMatch(/import type\s+\{\s*Metadata,\s*Viewport\s*\}\s+from\s+["']next["']/);
    expect(layout).toContain("export const metadata: Metadata");
    expect(layout).toContain("export const viewport: Viewport");
    expect(layout).toMatch(/icons:\s*\{/);
    expect(layout).toMatch(/shortcut:\s*["']\/favicon\.ico["']/);
    expect(layout).toMatch(/apple:\s*\[/);
    expect(layout).toMatch(/url:\s*["']\/apple-icon\.png["']/);
    expect(layout).toMatch(/manifest:\s*["']\/manifest\.webmanifest["']/);
    expect(layout).toMatch(/openGraph:\s*\{/);
    expect(layout).toMatch(/url:\s*["']\/og-image\.png["']/);
    expect(layout).toMatch(/themeColor:\s*["']#183626["']/);
  });

  it("uses BrandMark in every brand header instead of placeholder icons or text", () => {
    const brandMark = readFileSync(p("src/components/BrandMark.tsx"), "utf8");
    expect(brandMark).toContain("export function BrandMark");
    expect(brandMark).toContain("viewBox=\"0 0 64 64\"");
    expect(brandMark).toContain("M50 10C31 10 13 19 13 37");

    for (const rel of [
      "src/components/AppShell.tsx",
      "src/app/login/page.tsx",
      "src/app/setup/page.tsx",
      "src/components/onboarding/OnboardingWizard.tsx",
    ]) {
      const source = readFileSync(p(rel), "utf8");
      expect(source, rel).toContain("BrandMark");
      expect(source, rel).toMatch(/sb-brand-mark[\s\S]{0,120}<BrandMark/);
      expect(source, rel).not.toMatch(/sb-brand-mark"><Icon name="sparkle"/);
      expect(source, rel).not.toContain("sb-brand-mark\">OE<");
    }
  });
});
