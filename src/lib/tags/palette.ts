export const TAG_COLORS = [
  "gray",
  "amber",
  "orange",
  "red",
  "pink",
  "purple",
  "indigo",
  "blue",
  "teal",
  "green",
] as const;

export type TagColor = (typeof TAG_COLORS)[number];

export const TAG_SOURCES = ["user", "ai"] as const;

export type TagSource = (typeof TAG_SOURCES)[number];

export const TAG_COLOR_LABELS: Record<TagColor, string> = {
  gray: "Gray",
  amber: "Amber",
  orange: "Orange",
  red: "Red",
  pink: "Pink",
  purple: "Purple",
  indigo: "Indigo",
  blue: "Blue",
  teal: "Teal",
  green: "Green",
};

export function isTagColor(value: unknown): value is TagColor {
  return typeof value === "string" && (TAG_COLORS as readonly string[]).includes(value);
}

export function normalizeTagColor(value: unknown, fallback: TagColor = "gray"): TagColor {
  return isTagColor(value) ? value : fallback;
}

export function isTagSource(value: unknown): value is TagSource {
  return typeof value === "string" && (TAG_SOURCES as readonly string[]).includes(value);
}

export function normalizeTagSource(value: unknown, fallback: TagSource = "user"): TagSource {
  return isTagSource(value) ? value : fallback;
}

export function tagColorClass(color: string | null | undefined): string {
  const key = typeof color === "string" ? color.trim().toLowerCase() : "";
  if (!isTagColor(key)) return "t-muted";
  return `t-${key}`;
}

export function normalizeTagSlug(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "tag";
}

export function deterministicTagColor(value: string): TagColor {
  const slug = normalizeTagSlug(value);
  let sum = 0;
  for (let index = 0; index < slug.length; index += 1) {
    sum += slug.charCodeAt(index);
  }
  return TAG_COLORS[sum % TAG_COLORS.length] ?? "gray";
}

export function tagColorForName(name: string): TagColor {
  return deterministicTagColor(name);
}

export function tagChipClass(tag: {
  color?: string | null;
  name?: string | null;
  slug?: string | null;
}): string {
  const color = isTagColor(tag.color)
    ? tag.color
    : tag.name || tag.slug
      ? deterministicTagColor(tag.name ?? tag.slug ?? "")
      : "gray";
  return `type-tag ${tagColorClass(color)}`;
}
