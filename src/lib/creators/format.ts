export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0+$/, "") + "M";
  if (n >= 1e5) return Math.round(n / 1e3) + "K";
  if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

export function fmtRatio(r: number | null | undefined): string {
  if (r === null || r === undefined || !Number.isFinite(r)) return "—";
  if (r >= 10) return Math.round(r).toLocaleString("en-US") + "×";
  return (Math.round(r * 100) / 100).toString() + "×";
}

export function ratioTone(r: number | null | undefined): "" | "low" | "mid" | "top" {
  if (!r || !Number.isFinite(r)) return "";
  if (r >= 50) return "top";
  if (r >= 10) return "mid";
  return "low";
}

export function typeTagClass(type: string | null | undefined): string {
  const map: Record<string, string> = {
    "GTM Engineer": "t-gtm",
    Founder: "t-founder",
    "Content & Creative": "t-content",
    "AI & Automation": "t-ai",
  };
  return map[type ?? ""] ?? "t-muted";
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const date = d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
  return `${date}, ${time}`;
}

export function fmtDayTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const date = d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
  return `${date}, ${time}`;
}

export function relTime(iso: string | null | undefined, asOfIso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const asOf = asOfIso ? new Date(asOfIso) : new Date();
  const diff = Math.max(0, (Number.isNaN(asOf.getTime()) ? Date.now() : asOf.getTime()) - d.getTime());
  const days = diff / 86400000;
  if (days < 1) {
    const h = Math.max(1, Math.round(days * 24));
    return h + "h";
  }
  if (days < 14) return Math.round(days) + "d";
  if (days < 60) return Math.round(days / 7) + "w";
  if (days < 365) return Math.round(days / 30) + "mo";
  return Math.round(days / 365) + "y";
}

export function percentileTone(label: string | null): string {
  if (!label) return "";
  return label === "Top 3%" ? "p3" : "p1";
}

export interface MediaItem {
  type: "image" | "video" | string;
  src: string;
}

export function mediaItem(media: unknown): MediaItem | null {
  if (!media) return null;
  const value = Array.isArray(media) ? media[0] : media;
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  const src =
    typeof obj.src === "string"
      ? obj.src
      : typeof obj.url === "string"
        ? obj.url
        : typeof obj.thumbnail === "string"
          ? obj.thumbnail
          : null;
  if (!src) return null;
  const type = typeof obj.type === "string" ? obj.type : "image";
  return { type, src };
}
