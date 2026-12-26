import type { CSSProperties } from "react";

const STROKE: Record<string, string> = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>',
  sparkle:
    '<path d="M12 3l1.8 4.8L18.5 9.6l-4.7 1.8L12 16.2l-1.8-4.8L5.5 9.6l4.7-1.8L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14"/><path d="M12 5l7 7-7 7"/>',
  arrowUpRight: '<path d="M7 17L17 7"/><path d="M8 7h9v9"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  sliders:
    '<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>',
  refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1"/><path d="M20.5 4v5h-5"/>',
  bookmark: '<path d="M6.5 4h11v16.5l-5.5-3.7-5.5 3.7z"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  reply:
    '<path d="M21 11.5a8 8 0 0 1-8 8H8l-4.5 2.5V11.5a8 8 0 0 1 8-8H13a8 8 0 0 1 8 8z"/>',
  repost:
    '<path d="M17 2.5l4 4-4 4"/><path d="M3 11V9.5a3 3 0 0 1 3-3h15"/><path d="M7 21.5l-4-4 4-4"/><path d="M21 13v1.5a3 3 0 0 1-3 3H3"/>',
  eye: '<path d="M2.5 12s3.5-6.8 9.5-6.8 9.5 6.8 9.5 6.8-3.5 6.8-9.5 6.8S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.7"/>',
  rocket:
    '<path d="M5 15l-2 6 6-2"/><path d="M14 4c3 1 6 4 6 8-2 4-8 7-12 7l-3-3c0-4 3-10 7-12 1-.4 1.5-1 2-1z"/><circle cx="14.5" cy="9.5" r="1.5"/>',
  gem: '<path d="M6.5 3h11L22 9 12 21 2 9z"/><path d="M2 9h20"/><path d="M12 3L8 9l4 12 4-12-4-6z"/>',
  flame:
    '<path d="M12 22c4 0 6.5-2.7 6.5-6.2 0-2.6-1.6-4.5-3-6.3-.7 1.2-1.6 2-2.3 2.3.2-3.3-1.4-6.4-4.2-8.3.2 3-1.2 5-3 6.8A7.1 7.1 0 0 0 12 22z"/>',
  crown: '<path d="M3 7l4.5 4.5L12 5l4.5 6.5L21 7l-2 11H5L3 7z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  users:
    '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6"/><path d="M17.5 14.2a6 6 0 0 1 4 5.8"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
  folder:
    '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderPlus:
    '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v6"/><path d="M9 14h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M10 5H5v14h14v-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.2-8.56"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.5" r=".6" fill="currentColor"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 9v5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5L5 20"/>',
  filter: '<path d="M4 6h16"/><path d="M7 12h10"/><path d="M10 18h4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  quote:
    '<path d="M7 7h4v4c0 3-1.5 5-4 6"/><path d="M14 7h4v4c0 3-1.5 5-4 6"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
};

const FILL: Record<string, string> = {
  x: '<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>',
  youtube:
    '<path d="M23 12s0-3.8-.5-5.6a2.9 2.9 0 0 0-2-2C18.6 4 12 4 12 4s-6.6 0-8.5.4a2.9 2.9 0 0 0-2 2C1 8.2 1 12 1 12s0 3.8.5 5.6a2.9 2.9 0 0 0 2 2c1.9.4 8.5.4 8.5.4s6.6 0 8.5-.4a2.9 2.9 0 0 0 2-2C23 15.8 23 12 23 12zM9.8 15.5v-7l6 3.5z"/>',
  linkedin:
    '<path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9h4v12H3zM9 9h3.8v1.7c.6-1.1 2-2 3.9-2 3.5 0 4.3 2.2 4.3 5.3V21h-4v-6c0-1.6-.5-2.7-1.9-2.7-1.5 0-2.1 1.1-2.1 2.7v6H9z"/>',
  instagram:
    '<path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm5 3.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zm5.2-3.2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/>',
  tiktok:
    '<path d="M16.6 2c.4 2.2 1.8 3.7 4 4v3c-1.7 0-3.1-.5-4.4-1.4v6.7a6 6 0 1 1-5.2-5.9v3.1a3 3 0 1 0 2.2 2.9V2z"/>',
  substack:
    '<path d="M4 3h16v3H4zM4 8h16v3H4zM4 13h16v7l-8-4-8 4z"/>',
  bookmarkFilled: '<path d="M6.5 4h11v16.5l-5.5-3.7-5.5 3.7z"/>',
  leaf: '<path d="M20.5 3.5C12 3.5 5.5 7.5 5.5 14.5c0 1.4.3 2.7.9 3.8C7.6 14.9 10.5 11 15 8.8c-3.4 2.9-5.6 6.5-6.4 11 1 .4 2.1.7 3.3.7 6.5 0 8.6-8 8.6-17z"/>',
};

export type DiscoverIconName = keyof typeof STROKE | string;

export function DIcon({
  name,
  size = 16,
  strokeWidth = 1.8,
  className,
  style,
}: {
  name: DiscoverIconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: STROKE[name] ?? STROKE.sparkle ?? "" }}
    />
  );
}

export type BrandIconName = "x" | "linkedin" | "instagram" | "youtube" | "substack" | "tiktok" | "bookmarkFilled" | "leaf";

export function BrandIcon({
  name,
  size = 16,
  className,
  style,
}: {
  name: BrandIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: FILL[name] ?? "" }}
    />
  );
}

export function VerifiedBadge({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className="verified"
    >
      <path d="M12 1.8l2.6 2 3.2-.3 1.2 3 2.9 1.5-1 3.1 1 3.1-2.9 1.5-1.2 3-3.2-.3-2.6 2-2.6-2-3.2.3-1.2-3-2.9-1.5 1-3.1-1-3.1 2.9-1.5 1.2-3 3.2.3z" />
      <path
        d="M8.2 12.2l2.5 2.5 5-5"
        fill="none"
        stroke="#14161a"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function platformBrand(platform: string): BrandIconName {
  switch (platform.toLowerCase()) {
    case "linkedin":
      return "linkedin";
    case "instagram":
      return "instagram";
    case "youtube":
      return "youtube";
    case "substack":
      return "substack";
    default:
      return "x";
  }
}
