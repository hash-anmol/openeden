export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0+$/, "") + "M";
  if (n >= 1e5) return Math.round(n / 1e3) + "K";
  if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return Number(n).toLocaleString("en-US");
}

export function fmtRatio(r: number | null | undefined): string {
  if (r === null || r === undefined) return "—";
  if (r >= 10) return Math.round(r).toLocaleString("en-US") + "×";
  return (Math.round(r * 100) / 100).toString() + "×";
}

export function topPctFromPercentile(percentile: number | null | undefined): number | null {
  if (percentile === null || percentile === undefined) return null;
  return Math.max(0, (1 - percentile) * 100);
}

export function pctLabel(pct: number | null | undefined): string | null {
  if (pct === null || pct === undefined) return null;
  if (pct <= 0.1) return "Top 0.1%";
  if (pct <= 1) return "Top 1%";
  if (pct <= 3) return "Top 3%";
  return null;
}

export function ratioClass(r: number | null | undefined): string {
  if (!r) return "";
  return r >= 50 ? "top" : r >= 10 ? "mid" : "low";
}

export function pctClass(pct: number): string {
  return pct <= 1 ? "p1" : "p3";
}

export function fmtDate(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function relTime(iso: string, now: number = Date.now()): string {
  const d = new Date(iso);
  const diff = Math.max(0, now - d.getTime());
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

export function typeClass(type: string | null | undefined): string {
  return (
    {
      "GTM Engineer": "t-gtm",
      Founder: "t-founder",
      "Content & Creative": "t-content",
      "AI & Automation": "t-ai",
    }[type ?? ""] ?? "t-muted"
  );
}

export function initialOf(name: string): string {
  return (name || "?").trim().slice(0, 1).toUpperCase() || "?";
}

export function truncateText(text: string, max = 160): string {
  const flat = (text || "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return flat.slice(0, max - 1) + "…";
}

export function mediaLabel(type: string | undefined): string {
  return type === "video" ? "Video" : "Image";
}
