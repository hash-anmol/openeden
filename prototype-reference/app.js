/* OpenEden Discover — UI-only clickable prototype (LUK-32)
   Real snapshot data from Tara's Dec 18 X export; every action is simulated in-page. */
(function () {
  "use strict";

  const DATA = window.OPENEDEN_DATA;
  if (!DATA) { document.getElementById("app").textContent = "Data fixture missing"; return; }
  const AS_OF = new Date(DATA.meta.asOfISO);
  const SNAPSHOT = new Date(DATA.meta.snapshotISO);

  // ---------- tiny icon set (inline SVG, no external calls) ----------
  const STROKE = {
    search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>',
    sparkle: '<path d="M12 3l1.8 4.8L18.5 9.6l-4.7 1.8L12 16.2l-1.8-4.8L5.5 9.6l4.7-1.8L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
    chevronDown: '<path d="M6 9l6 6 6-6"/>',
    chevronRight: '<path d="M9 6l6 6-6 6"/>',
    arrowLeft: '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
    arrowRight: '<path d="M5 12h14"/><path d="M12 5l7 7-7 7"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    x: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    sliders: '<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>',
    refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1"/><path d="M20.5 4v5h-5"/>',
    bookmark: '<path d="M6.5 4h11v16.5l-5.5-3.7-5.5 3.7z"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    reply: '<path d="M21 11.5a8 8 0 0 1-8 8H8l-4.5 2.5V11.5a8 8 0 0 1 8-8H13a8 8 0 0 1 8 8z"/>',
    repost: '<path d="M17 2.5l4 4-4 4"/><path d="M3 11V9.5a3 3 0 0 1 3-3h15"/><path d="M7 21.5l-4-4 4-4"/><path d="M21 13v1.5a3 3 0 0 1-3 3H3"/>',
    eye: '<path d="M2.5 12s3.5-6.8 9.5-6.8 9.5 6.8 9.5 6.8-3.5 6.8-9.5 6.8S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.7"/>',
    rocket: '<path d="M5 15l-2 6 6-2"/><path d="M14 4c3 1 6 4 6 8-2 4-8 7-12 7l-3-3c0-4 3-10 7-12 1-.4 1.5-1 2-1z"/><circle cx="14.5" cy="9.5" r="1.5"/>',
    gem: '<path d="M6.5 3h11L22 9 12 21 2 9z"/><path d="M2 9h20"/><path d="M12 3L8 9l4 12 4-12-4-6z"/>',
    flame: '<path d="M12 22c4 0 6.5-2.7 6.5-6.2 0-2.6-1.6-4.5-3-6.3-.7 1.2-1.6 2-2.3 2.3.2-3.3-1.4-6.4-4.2-8.3.2 3-1.2 5-3 6.8A7.1 7.1 0 0 0 12 22z"/>',
    crown: '<path d="M3 7l4.5 4.5L12 5l4.5 6.5L21 7l-2 11H5L3 7z"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6"/><path d="M17.5 14.2a6 6 0 0 1 4 5.8"/>',
    user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3 10h18"/>',
    zap: '<path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M10 5H5v14h14v-5"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/><path d="M9 12l2.2 2.2L15 10"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6.5 7l1 13h9l1-13"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.5" r=".6" fill="currentColor"/>',
    alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 9v5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
    rotate: '<path d="M3 12a9 9 0 1 0 2.7-6.4"/><path d="M3 4v5h5"/>',
    bar: '<path d="M5 20V10"/><path d="M12 20V4"/><path d="M19 20v-7"/>',
    bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
    folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v6"/><path d="M9 14h6"/>',
    library: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/><path d="M8 7.5h8"/><path d="M8 11h5"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01"/><path d="M7 16.5h.01"/><path d="M11 7.5h6"/><path d="M11 16.5h6"/>',
    database: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/><path d="M4 11.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5"/><path d="M16 7l2.5 2.5"/><path d="M13.5 9.5l2 2"/>',
    terminal: '<path d="M5 7l5 5-5 5"/><path d="M12 17h7"/>',
    activity: '<path d="M3 12h4l2.5-7 4 14 2.5-7h5"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.2A10.9 10.9 0 0 1 12 6c6 0 9.5 6 9.5 6a16.6 16.6 0 0 1-3.2 4"/><path d="M6.5 7.8A16 16 0 0 0 2.5 12s3.5 6 9.5 6a9.7 9.7 0 0 0 3.6-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5L5 20"/>',
    filter: '<path d="M4 6h16"/><path d="M7 12h10"/><path d="M10 18h4"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/>',
    cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1 .5 8.5z"/>',
    arrowUpRight: '<path d="M7 17L17 7"/><path d="M8 7h9v9"/>',
    loader: '<path d="M12 3v3"/><path d="M12 18v3"/><path d="M5.6 5.6l2.1 2.1"/><path d="M16.3 16.3l2.1 2.1"/><path d="M3 12h3"/><path d="M18 12h3"/><path d="M5.6 18.4l2.1-2.1"/><path d="M16.3 7.7l2.1-2.1"/>',
    spinner: '<path d="M21 12a9 9 0 1 1-6.2-8.56"/>',
    crown2: '<path d="M4 8l4 4 4-7 4 7 4-4-1.5 10h-13z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/>',
    minus: '<path d="M5 12h14"/>',
    chevronUp: '<path d="M6 15l6-6 6 6"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
    playCircle: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5.5 3.5-5.5 3.5z" fill="currentColor" stroke="none"/>',
    bolt: '<path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/>',
  };
  const FILL = {
    x: '<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>',
    youtube: '<path d="M23 12s0-3.8-.5-5.6a2.9 2.9 0 0 0-2-2C18.6 4 12 4 12 4s-6.6 0-8.5.4a2.9 2.9 0 0 0-2 2C1 8.2 1 12 1 12s0 3.8.5 5.6a2.9 2.9 0 0 0 2 2c1.9.4 8.5.4 8.5.4s6.6 0 8.5-.4a2.9 2.9 0 0 0 2-2C23 15.8 23 12 23 12zM9.8 15.5v-7l6 3.5z"/>',
    linkedin: '<path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9h4v12H3zM9 9h3.8v1.7c.6-1.1 2-2 3.9-2 3.5 0 4.3 2.2 4.3 5.3V21h-4v-6c0-1.6-.5-2.7-1.9-2.7-1.5 0-2.1 1.1-2.1 2.7v6H9z"/>',
    instagram: '<path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm5 3.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zm5.2-3.2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/>',
    tiktok: '<path d="M16.6 2c.4 2.2 1.8 3.7 4 4v3c-1.7 0-3.1-.5-4.4-1.4v6.7a6 6 0 1 1-5.2-5.9v3.1a3 3 0 1 0 2.2 2.9V2z"/>',
    bookmarkFilled: '<path d="M6.5 4h11v16.5l-5.5-3.7-5.5 3.7z"/>',
    leaf: '<path d="M20.5 3.5C12 3.5 5.5 7.5 5.5 14.5c0 1.4.3 2.7.9 3.8C7.6 14.9 10.5 11 15 8.8c-3.4 2.9-5.6 6.5-6.4 11 1 .4 2.1.7 3.3.7 6.5 0 8.6-8 8.6-17z"/>',
  };
  function ico(name, size = 18, sw = 1.8) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${STROKE[name] || ""}</svg>`;
  }
  function brandIco(name, size = 18, cls = "") {
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${FILL[name] || ""}</svg>`;
  }
  const VERIFIED = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.8l2.6 2 3.2-.3 1.2 3 2.9 1.5-1 3.1 1 3.1-2.9 1.5-1.2 3-3.2-.3-2.6 2-2.6-2-3.2.3-1.2-3-2.9-1.5 1-3.1-1-3.1 2.9-1.5 1.2-3 3.2.3z"/><path d="M8.2 12.2l2.5 2.5 5-5" fill="none" stroke="#14161a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  // ---------- helpers ----------
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function fmtNum(n) {
    if (n === null || n === undefined) return "—";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0+$/, "") + "M";
    if (n >= 1e5) return Math.round(n / 1e3) + "K";
    if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(n);
  }
  function fmtInt(n) { return (n === null || n === undefined) ? "—" : Number(n).toLocaleString("en-US"); }
  function fmtRatio(r) {
    if (r === null || r === undefined) return "—";
    if (r >= 10) return Math.round(r).toLocaleString("en-US") + "×";
    return (Math.round(r * 100) / 100).toString() + "×";
  }
  function pctLabel(pct) {
    if (pct === null || pct === undefined) return null;
    if (pct <= 0.1) return "Top 0.1%";
    if (pct <= 1) return "Top 1%";
    if (pct <= 3) return "Top 3%";
    return null;
  }
  function ratioClass(r) { return !r ? "" : r >= 50 ? "top" : r >= 10 ? "mid" : "low"; }
  function pctClass(pct) { return pct <= 1 ? "p1" : "p3"; }
  function relTime(iso) {
    const d = new Date(iso);
    const diff = Math.max(0, AS_OF - d);
    const days = diff / 86400000;
    if (days < 1) { const h = Math.max(1, Math.round(days * 24)); return h + "h"; }
    if (days < 14) return Math.round(days) + "d";
    if (days < 60) return Math.round(days / 7) + "w";
    if (days < 365) return Math.round(days / 30) + "mo";
    return Math.round(days / 365) + "y";
  }
  function fmtDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }
  function fmtDateTime(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + ", " +
      d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
  }
  function linkify(escaped) {
    return escaped.replace(/https?:\/\/[^\s<]+/g, (m) => `<span class="tco">${m}</span>`);
  }
  function typeClass(t) {
    return ({ "GTM Engineer": "t-gtm", "Founder": "t-founder", "Content & Creative": "t-content", "AI & Automation": "t-ai" })[t] || "t-muted";
  }
  function statusPill(text, kind) { return `<span class="pill ${kind}">${esc(text)}</span>`; }
  function byId(id) { return document.getElementById(id); }

  // ---------- state ----------
  const DEFAULTS = {
    scheduleEnabled: true, time: "06:00", timezone: "Asia/Kolkata (IST)",
    maxPosts: 200, includeReplies: true, includeReposts: false, includeQuotes: true,
    baseline: "all", breakoutX: 5, hiddenFollowers: 10000, viralDays: 14, greatPct: 1, minViews: 0,
    actor: "Scweet", budget: 5, budgetUsed: 0.78, stopAtCap: true,
    digest: true, digestTime: "06:30", failureAlerts: true,
  };
  // ---------- platform integrations (Apify actors; demo picks, see README sources) ----------
  const PLATFORMS = {
    x: { key: "x", name: "X (Twitter)", short: "X", icon: "x", actor: "altimis/scweet", fallback: "xquik/x-tweet-scraper", price: "$0.30", unit: "1,000 results", note: "Pay per result + $0.006 start · posts, replies, quotes, views & media", handleHint: "@handle or x.com/handle", creators: 19, posts: 2031 },
    linkedin: { key: "linkedin", name: "LinkedIn", short: "LinkedIn", icon: "linkedin", actor: "harvestapi/linkedin-profile-posts", fallback: "supreme_coder/linkedin-post", price: "$2.00", unit: "1,000 posts", note: "Pay per result · profiles & company pages; reactions/comments extra $0.002 each", handleHint: "linkedin.com/in/… or company URL", creators: 0, posts: 0 },
    instagram: { key: "instagram", name: "Instagram", short: "Instagram", icon: "instagram", actor: "sones/instagram-posts-scraper-lowcost", fallback: "apify/instagram-post-scraper", price: "$0.30", unit: "1,000 posts", note: "Pay per result + $0.005 start · no login; views, likes, comments, media", handleHint: "@handle or instagram.com/handle", creators: 0, posts: 0 },
    youtube: { key: "youtube", name: "YouTube", short: "YouTube", icon: "youtube", actor: "streamers/youtube-channel-scraper", fallback: "apidojo/youtube-scraper", price: "$1.00", unit: "1,000 videos", note: "Pay per result · channel uploads, Shorts, views; likes on fallback actor", handleHint: "@handle or youtube.com/@handle", creators: 0, posts: 0 },
  };
  const PLATFORM_ORDER = ["x", "linkedin", "instagram", "youtube"];

  // ---------- OpenEden Library demo entries for onboarding pull (fixtures; demo only) ----------
  const LIBRARY_CREATORS = [
    { id: "lib-1", platform: "linkedin", name: "Maya Chen", handle: "maya-chen-gtm", followers: 28400, posts: 312, contributors: 12, updated: "2h ago" },
    { id: "lib-2", platform: "instagram", name: "Lena Ortiz", handle: "lena.codes", followers: 41200, posts: 486, contributors: 8, updated: "5h ago" },
    { id: "lib-3", platform: "youtube", name: "Sam Whitfield", handle: "SystemsWithSam", followers: 19800, posts: 142, contributors: 5, updated: "1d ago" },
    { id: "lib-4", platform: "x", name: "Ops Daily", handle: "opsdaily", followers: 12600, posts: 1204, contributors: 21, updated: "3h ago" },
    { id: "lib-5", platform: "linkedin", name: "Priya Nair", handle: "priya-nair-ai", followers: 9800, posts: 97, contributors: 4, updated: "6h ago" },
    { id: "lib-6", platform: "instagram", name: "Marco Silva", handle: "marco.builds", followers: 7350, posts: 203, contributors: 3, updated: "2d ago" },
  ];

  // ---------- demo scrape runs (fixture; real runs hit Apify with the workspace key) ----------
  const RUNS_SEED = [
    { id: "RUN-1008", started: "23 Dec, 06:00 IST", trigger: "Scheduled", duration: "3m 41s", status: "succeeded", posts: 64, fresh: 64, cost: 0.02, creators: 19, contributed: 64, platforms: ["x"] },
    { id: "RUN-1007", started: "22 Dec, 06:00 IST", trigger: "Scheduled", duration: "3m 12s", status: "succeeded", posts: 51, fresh: 51, cost: 0.02, creators: 19, contributed: 51, platforms: ["x"] },
    { id: "RUN-1006", started: "21 Dec, 06:00 IST", trigger: "Scheduled", duration: "2m 58s", status: "succeeded", posts: 38, fresh: 38, cost: 0.01, creators: 19, contributed: 38, platforms: ["x"] },
    { id: "RUN-1005", started: "20 Dec, 06:00 IST", trigger: "Scheduled", duration: "3m 05s", status: "partial", posts: 43, fresh: 43, cost: 0.02, creators: 19, contributed: 43, platforms: ["x"], note: "2 creators returned fewer posts than requested; 17 completed" },
    { id: "RUN-1004", started: "18 Dec, 16:28 IST", trigger: "Import", duration: "41m 20s", status: "partial", posts: 2031, fresh: 2031, cost: 0.72, creators: 19, contributed: 2031, platforms: ["x"], note: "Tara's Dec 18 export · some creators hit the scrape cap; 175 posts had unverified media" },
  ];

  const state = {
    view: "discover",
    filter: "all",
    q: "",
    mediaFilter: "all",
    includeReplies: false,
    sort: "outlier",
    discoverLayout: "masonry",
    feedLimit: 36,
    openMenu: null,
    // creators
    creatorQuery: "",
    creatorType: "all",
    creatorSort: "outlier",
    creatorDir: "desc",
    creatorLayout: "list",
    // creator profile
    activeCreator: null,
    creatorTab: "top",
    creatorPostSort: "ratio",
    creatorPostDir: "desc",
    // lists
    activeList: null,
    listTab: "posts",
    listSort: "outlier",
    listLayout: "grid",
    // settings
    settings: clone(DEFAULTS),
    settingsDraft: clone(DEFAULTS),
    // modals & overlays
    modal: null,
    modalPostId: null,
    showSavePicker: false,
    newCreator: { handle: "tomblomfield", type: "GTM Engineer", replies: true, reposts: false, frequency: "Daily", error: "" },
    newList: { name: "", description: "", error: "" },
    newListForPost: "",
    modalCreatorHandle: null,
    newListForCreator: "",
    drawer: null,
    drawerHandle: null,
    creatorDraft: null,
    // v2: onboarding, scraping console, advanced filters, actor config
    onboarded: false,
    ob: {
      step: 1, workspace: "Anmol's workspace", role: "Founder / GTM", goal: "Find outlier posts",
      token: "", tokenShown: false, tokenError: "", tested: false, account: null, keySkipped: false, budget: 5,
      platforms: { x: true, linkedin: true, instagram: true, youtube: true },
      selected: DATA.creators.filter((c) => !c.pending).map((c) => c.handle),
      addHandle: "", creatorsError: "", time: "06:00", timezone: "Asia/Kolkata (IST)", maxPosts: 200, contribute: true,
      libraryAdded: [], libraryPlatform: "all", libraryQuery: "",
    },
    adv: { minOutlier: 0, maxFollowers: 0, withinDays: 0, pctTop: 0 },
    runs: RUNS_SEED.map((r) => ({ ...r })),
    runSeq: 1009,
    activeRun: null,
    actorConfig: { platform: "x", actor: "altimis/scweet" },
    // data
    creators: DATA.creators.map((c) => ({ ...c })),
    posts: DATA.posts,
    lists: DATA.lists.map((l) => ({ ...l, creators: [...l.creators], posts: [...l.posts] })),
  };
  let creatorMap = {};
  function refreshMaps() { creatorMap = {}; state.creators.forEach((c) => { creatorMap[c.handle] = c; }); }
  refreshMaps();

  // ---------- derived queries ----------
  function catFlags(post) {
    const s = state.settings;
    const cr = creatorMap[post.handle] || {};
    const r = post.ratio || 0;
    const days = (AS_OF - new Date(post.postedAt)) / 86400000;
    return {
      breakout: r >= s.breakoutX,
      hidden: r >= 3 && (cr.followers || 0) <= s.hiddenFollowers,
      viral: days >= 0 && days <= s.viralDays && r >= 3,
      great: post.topPct !== null && post.topPct !== undefined && post.topPct <= s.greatPct,
    };
  }
  function isReadable(p) {
    const t = (p.text || "").replace(/https?:\/\/\S+/g, "").trim();
    return t.length >= 12 || !!p.media;
  }
  function savedList() { return state.lists.find((l) => l.id === "saved"); }
  function isSaved(id) { const l = savedList(); return !!l && l.posts.includes(id); }
  function getPost(id) { return state.posts.find((p) => p.id === id); }

  function baseFeed(includeSavedReplies) {
    const s = state.settings;
    let arr = state.posts.filter((p) => (state.includeReplies || !p.isReply) && isReadable(p));
    if (s.minViews > 0) arr = arr.filter((p) => (p.views || 0) >= s.minViews);
    if (state.mediaFilter === "media") arr = arr.filter((p) => !!p.media);
    if (state.mediaFilter === "video") arr = arr.filter((p) => p.media && p.media.type === "video");
    if (state.mediaFilter === "text") arr = arr.filter((p) => !p.hasMedia);
    return arr;
  }
  function filterCounts() {
    const base = baseFeed();
    const counts = { all: base.length, breakouts: 0, hidden: 0, viral: 0, greats: 0, saved: savedList() ? savedList().posts.filter((id) => { const p = getPost(id); return p; }).length : 0 };
    for (const p of base) {
      const f = catFlags(p);
      if (f.breakout) counts.breakouts++;
      if (f.hidden) counts.hidden++;
      if (f.viral) counts.viral++;
      if (f.great) counts.greats++;
    }
    return counts;
  }
  function sortPosts(arr, mode) {
    const a = [...arr];
    if (mode === "views") a.sort((x, y) => (y.views || 0) - (x.views || 0));
    else if (mode === "likes") a.sort((x, y) => (y.likes || 0) - (x.likes || 0));
    else if (mode === "newest") a.sort((x, y) => new Date(y.postedAt) - new Date(x.postedAt));
    else if (mode === "oldest") a.sort((x, y) => new Date(x.postedAt) - new Date(y.postedAt));
    else a.sort((x, y) => (y.ratio || 0) - (x.ratio || 0) || (y.views || 0) - (x.views || 0));
    return a;
  }
  function discoverFiltered() {
    let arr = baseFeed();
    if (state.filter === "saved") {
      const ids = savedList().posts;
      arr = state.posts.filter((p) => ids.includes(p.id));
    } else if (state.filter !== "all") {
      const key = { breakouts: "breakout", hidden: "hidden", viral: "viral", greats: "great" }[state.filter];
      arr = arr.filter((p) => catFlags(p)[key]);
    }
    const adv = state.adv;
    if (adv.minOutlier) arr = arr.filter((p) => (p.ratio || 0) >= adv.minOutlier);
    if (adv.maxFollowers) arr = arr.filter((p) => { const cr = creatorMap[p.handle] || {}; return cr.followers && cr.followers <= adv.maxFollowers; });
    if (adv.withinDays) arr = arr.filter((p) => (AS_OF - new Date(p.postedAt)) / 86400000 <= adv.withinDays);
    if (adv.pctTop) arr = arr.filter((p) => p.topPct !== null && p.topPct !== undefined && p.topPct <= adv.pctTop);
    const q = state.q.trim().toLowerCase();
    if (q) {
      const toks = q.split(/\s+/);
      arr = arr.filter((p) => {
        const cr = creatorMap[p.handle] || {};
        const hay = (p.text + " " + (p.creatorName || "") + " " + cr.handle + " " + (cr.type || "") + " " + (cr.bio || "")).toLowerCase();
        return toks.every((t) => hay.includes(t));
      });
    }
    return sortPosts(arr, state.sort);
  }
  function creatorBestRatio(handle) {
    let best = 0;
    for (const p of state.posts) if (p.handle === handle && p.ratio && p.ratio > best) best = p.ratio;
    return best;
  }
  function creatorBreakouts(handle) {
    const s = state.settings; let n = 0;
    for (const p of state.posts) if (p.handle === handle && !p.isReply && (p.ratio || 0) >= s.breakoutX) n++;
    return n;
  }
  function filteredCreators() {
    const q = state.creatorQuery.trim().toLowerCase();
    const s = state.settings;
    let arr = state.creators.filter((c) => {
      if (state.creatorType !== "all" && c.type !== state.creatorType) return false;
      if (q && !((c.name + " " + c.handle + " " + (c.bio || "") + " " + c.type).toLowerCase().includes(q))) return false;
      return true;
    });
    const dir = state.creatorDir === "asc" ? 1 : -1;
    const pendingWeight = (c) => (c.pending ? 1 : 0);
    if (state.creatorSort === "name") arr.sort((a, b) => a.name.localeCompare(b.name) * (state.creatorDir === "asc" ? 1 : -1));
    else if (state.creatorSort === "followers") arr.sort((a, b) => ((a.followers || 0) - (b.followers || 0)) * (state.creatorDir === "asc" ? 1 : -1));
    else if (state.creatorSort === "posts") arr.sort((a, b) => ((a.postsScraped || 0) - (b.postsScraped || 0)) * (state.creatorDir === "asc" ? 1 : -1));
    else if (state.creatorSort === "median") arr.sort((a, b) => ((a.medianViews || 0) - (b.medianViews || 0)) * (state.creatorDir === "asc" ? 1 : -1));
    else arr.sort((a, b) => (pendingWeight(b) - pendingWeight(a)) || ((creatorBestRatio(a.handle) - creatorBestRatio(b.handle)) * dir));
    return arr;
  }

  // ---------- toast ----------
  function toast(msg) {
    const root = byId("toast-root");
    if (!root) return;
    root.innerHTML = `<div class="toast"><span class="toast-check">${ico("check", 12, 2.6)}</span>${esc(msg)}</div>`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => {
      const t = root.querySelector(".toast");
      if (t) { t.classList.add("out"); setTimeout(() => { if (root.firstChild) root.innerHTML = ""; }, 220); }
    }, 3000);
  }

  // ---------- shell: Eden-style sidebar + top tabs ----------
  function renderTabsBar() {
    const tab = (id, label, active) => `<button class="top-tab ${active ? "active" : ""}" data-action="nav" data-view="${id}" id="nav-${id}">${label}</button>`;
    return `<div class="tabs-bar"><div class="tabs-inner">
      <div class="tabs-left">
        ${tab("discover", "Discover", state.view === "discover")}
        ${tab("creators", "Creators", state.view === "creators" || state.view === "creator")}
        ${tab("lists", "Lists", state.view === "lists" || state.view === "list")}
      </div>
      <div class="tabs-right">
        <span class="demo-pill" id="demo-pill"><span class="dot"></span>Demo · UI only</span>
        <button class="tab-ico-btn" data-action="soon" title="Hidden creators (demo)">${ico("eyeOff", 18)}</button>
        <button class="tab-ico-btn" data-action="toggle-media-only" title="Media only" id="btn-media-only">${ico("image", 18)}</button>
        <button class="tab-ico-btn" data-action="refresh" title="Refresh feed (simulated)">${ico("refresh", 18)}</button>
        <span class="user-avatar" title="Anmol (demo)">A</span>
      </div>
    </div></div>`;
  }
  function renderHeader() {
    const active = (v) => state.view === v || (v === "creators" && state.view === "creator") || (v === "lists" && state.view === "list");
    const item = (view, label, icon, extra = "") => `<button class="sb-item ${active(view) ? "active" : ""}" data-action="nav" data-view="${view}" id="sb-${view}">${ico(icon, 17)}<span>${label}</span>${extra}</button>`;
    return `<div class="app-shell">
      <aside class="sidebar" id="sidebar">
        <div class="sb-top">
          <button class="sb-brand" data-action="nav" data-view="discover" id="brand"><span class="sb-brand-mark">${brandIco("leaf", 15)}</span><span class="sb-brand-name">OpenEden</span></button>
          <div class="sb-top-actions">
            <button class="sb-icon-btn" data-action="nav" data-view="discover" title="Search Discover">${ico("search", 14)}</button>
            <button class="sb-icon-btn" data-action="open-add-creator" title="Add creator">${ico("plus", 14)}</button>
          </div>
        </div>
        <button class="sb-new" data-action="open-add-creator">${ico("plus", 16)} New</button>
        <nav class="sb-nav" aria-label="Main">
          ${item("discover", "Discover", "sparkle", `<span class="sb-item-count">2,031</span>`)}
          ${item("creators", "Creators", "users", `<span class="sb-item-count">${state.creators.length}</span>`)}
          ${item("lists", "Lists", "folder", `<span class="sb-item-count">${state.lists.length}</span>`)}
          ${item("scraping", "Scraping", "activity", `<span class="sb-item-live"><i></i>Live</span>`)}
        </nav>
        <div class="sb-label">Workspace</div>
        <nav class="sb-nav">
          ${item("settings", "Settings", "sliders")}
        </nav>
        <div class="sb-label">Your access</div>
        <button class="sb-sub" data-action="nav" data-view="scraping">${ico("key", 14)} Apify · connected<span class="dot-ok"></span></button>
        <button class="sb-sub" data-action="nav" data-view="scraping">${ico("globe", 14)} Shared library · on<span class="dot-ok"></span></button>
        <div class="sb-account">
          <span class="sb-account-avatar">A</span>
          <div><div class="sb-account-name">Anmolmalik Oss</div><div class="sb-account-sub">Self-hosted · Admin (demo)</div></div>
          <button class="sb-icon-btn sb-account-btn" data-action="nav" data-view="settings" title="Settings">${ico("sliders", 13)}</button>
        </div>
      </aside>`;
  }

  // ---------- discover ----------
  function renderFiltersPopover(matchCount) {
    const adv = state.adv;
    const opt = (key, val, label, cur, suffix = "") => `<button class="fp-opt ${String(cur) === String(val) ? "active" : ""}" data-action="adv-set" data-key="${key}" data-value="${val}"><span class="fp-radio"></span>${label}${suffix}</button>`;
    const sortOpt = (key, label, cur) => `<button class="fp-opt ${cur === key ? "active" : ""}" data-action="set-sort" data-value="${key}"><span class="fp-radio"></span>${label}</button>`;
    const mediaOpt = (val, label, cur) => `<button class="fp-opt ${cur === val ? "active" : ""}" data-action="media-filter" data-value="${val}"><span class="fp-radio"></span>${label}</button>`;
    return `<div class="filters-pop" id="filters-pop">
      <div class="fp-col">
        <div class="fp-title">Platforms</div>
        <div class="fp-group">
          ${["x", "linkedin", "instagram", "youtube"].map((k) => { const pl = PLATFORMS[k]; return `<div class="fp-opt active" style="cursor:default"><span class="fp-platform-dot"></span>${pl.name}<span class="fp-opt-note">via Apify</span></div>`; }).join("")}
        </div>
        <div class="fp-group">
          <div class="fp-title">Format</div>
          ${mediaOpt("all", "All posts", state.mediaFilter)}
          ${mediaOpt("media", "With media", state.mediaFilter)}
          ${mediaOpt("video", "Videos only", state.mediaFilter)}
          ${mediaOpt("text", "Text only", state.mediaFilter)}
        </div>
        <div class="fp-group">
          <div class="fp-title">Replies</div>
          <button class="fp-opt ${state.includeReplies ? "active" : ""}" data-action="toggle-replies-render"><span class="fp-radio"></span>Include authored replies</button>
          <div class="fp-hint">Replies stay in the library and count toward each creator's median; they are hidden from Discover by default.</div>
        </div>
      </div>
      <div class="fp-col">
        <div class="fp-group">
          <div class="fp-title">Followers</div>
          ${[[0, "Any size"], [10000, "Under 10K"], [100000, "Under 100K"], [1000000, "Under 1M"]].map(([v, l]) => opt("maxFollowers", v, l, adv.maxFollowers)).join("")}
          <div class="fp-hint">Max creator followers, to hide big accounts. Leave on Any for no bound.</div>
        </div>
        <div class="fp-group">
          <div class="fp-title">Min outlier score</div>
          ${[[0, "Any"], [3, "3× or more"], [5, "5× or more"], [10, "10× or more"], [20, "20× or more"]].map(([v, l]) => opt("minOutlier", v, l, adv.minOutlier)).join("")}
        </div>
        <div class="fp-group">
          <div class="fp-title">Creator percentile</div>
          ${[[0, "Any"], [10, "Top 10%"], [5, "Top 5%"], [1, "Top 1%"]].map(([v, l]) => opt("pctTop", v, l, adv.pctTop)).join("")}
        </div>
      </div>
      <div class="fp-col">
        <div class="fp-group">
          <div class="fp-title">Posted within</div>
          ${[[0, "All time"], [7, "Week"], [30, "Month"], [90, "3 months"], [180, "6 months"]].map(([v, l]) => opt("withinDays", v, l, adv.withinDays)).join("")}
        </div>
        <div class="fp-group">
          <div class="fp-title">Sort by</div>
          ${sortOpt("outlier", "Outlier score", state.sort)}
          ${sortOpt("views", "Most viewed", state.sort)}
          ${sortOpt("likes", "Most liked", state.sort)}
          ${sortOpt("newest", "Newest", state.sort)}
        </div>
      </div>
      <div class="fp-foot">
        <span class="fp-count"><b style="color:#ECEEEC;font-weight:500">${fmtInt(matchCount)}</b> posts match these filters</span>
        <div class="fp-actions">
          <button class="btn sm ghost" data-action="adv-reset" id="filters-reset">Reset to defaults</button>
          <button class="btn sm primary" data-action="close-filters" id="filters-done">Show ${fmtInt(matchCount)} posts</button>
        </div>
      </div>
    </div>`;
  }
  function chipCount(n) { return `<span class="chip-count">${n}</span>`; }
  function renderDiscover() {
    const counts = filterCounts();
    const s = state.settings;
    const chipDefs = [
      ["breakouts", "Breakouts", "rocket", "active-breakout", counts.breakouts],
      ["hidden", "Hidden gems", "gem", "active-hidden", counts.hidden],
      ["viral", "Viral now", "flame", "active-viral", counts.viral],
      ["greats", "All-time greats", "crown", "active-greats", counts.greats],
      ["saved", "Saved", "bookmark", "active-saved", counts.saved],
    ];
    const mediaLabels = { all: "Posts", media: "With media", video: "Videos", text: "Text only" };
    const sortLabels = { outlier: "Outlier score", views: "Views", likes: "Likes", newest: "Newest" };
    const filtered = discoverFiltered();
    const shown = filtered.slice(0, state.feedLimit);
    const hasMediaMap = { all: true };

    const advCount = [state.adv.minOutlier, state.adv.maxFollowers, state.adv.withinDays, state.adv.pctTop].filter(Boolean).length + (state.mediaFilter !== "all" ? 1 : 0) + (state.includeReplies ? 1 : 0);
    let platformMenu = "";
    if (state.openMenu === "filters") platformMenu = renderFiltersPopover(filtered.length);
    let postsMenu = "";
    if (state.openMenu === "posts") {
      const mf = state.mediaFilter;
      postsMenu = `<div class="menu" id="posts-menu">
        <div class="menu-label">Show in feed</div>
        <button class="menu-item ${mf === "all" ? "active" : ""}" data-action="media-filter" data-value="all">All posts${mf === "all" ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>
        <button class="menu-item ${mf === "media" ? "active" : ""}" data-action="media-filter" data-value="media">With media${mf === "media" ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>
        <button class="menu-item ${mf === "video" ? "active" : ""}" data-action="media-filter" data-value="video">Videos only${mf === "video" ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>
        <button class="menu-item ${mf === "text" ? "active" : ""}" data-action="media-filter" data-value="text">Text only${mf === "text" ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>
        <div class="menu-sep"></div>
        <button class="menu-item ${state.includeReplies ? "active" : ""}" data-action="toggle-replies">Include replies (${fmtInt(DATA.meta.totalPostsAll)} scraped)${state.includeReplies ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>
        <div class="menu-hint">Replies are hidden from the feed by default, but count toward each creator's median.</div>
      </div>`;
    }
    let sortMenu = "";
    if (state.openMenu === "sort") {
      sortMenu = `<div class="menu right" id="sort-menu">
        <div class="menu-label">Sort posts by</div>
        ${Object.entries(sortLabels).map(([k, v]) => `<button class="menu-item ${state.sort === k ? "active" : ""}" data-action="set-sort" data-value="${k}">${v}${state.sort === k ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>`).join("")}
      </div>`;
    }

    let feedHtml = "";
    if (state.discoverLayout === "list") {
      feedHtml = renderPostsTable(shown, { context: "discover", sortKey: state.sort, sortDir: state.sort === "newest" ? "desc" : "desc" });
    } else if (!shown.length) {
      feedHtml = `<div class="empty-state">${ico("search", 30)}<h3>No posts match these filters</h3><p>Try clearing the search, switching to All posts, or changing the Breakouts threshold in Settings.</p></div>`;
    } else {
      feedHtml = renderMasonry(shown);
    }

    let metaLeft;
    if (state.filter === "saved") metaLeft = `<b>${shown.length}</b> saved post${shown.length === 1 ? "" : "s"}`;
    else {
      const label = { all: "posts", breakouts: "breakouts", hidden: "hidden gems", viral: "viral posts", greats: "all-time greats" }[state.filter];
      metaLeft = `<b>${fmtInt(filtered.length)}</b> ${label}${state.q ? ` matching “${esc(state.q)}”` : ""} · ${state.creators.filter((c) => !c.pending).length} tracked creators`;
    }
    const activeSettings = s;

    return `<main class="page" id="page-discover">
      <div class="search-row">
        <div class="search-wrap">
          <span class="search-ico">${ico("search", 21)}</span>
          <input class="search-input" id="discover-search" data-input="q" value="${esc(state.q)}" placeholder="Search posts, creators, hooks…" autocomplete="off" spellcheck="false">
          ${state.q ? `<button class="search-clear" data-action="clear-search" title="Clear search">${ico("x", 12, 2.4)}</button>` : ""}
          <button class="search-spark" title="Natural-language search (coming soon)">${ico("sparkle", 19)}</button>
          <span class="search-divider"></span>
          <div class="menu-wrap">
            <button class="platform-btn" id="filters-btn" data-action="menu" data-menu="filters" aria-label="Open feed filters">${ico("sliders", 14)} Free filters${advCount ? ` <span class="fp-cnt">${advCount}</span>` : ""} ${ico("chevronDown", 13)}</button>
          </div>
        </div>
        ${platformMenu}
      </div>
      <div class="chips-row" id="chips-row">
        <div class="menu-wrap">
          <button class="chip dropdown" id="posts-chip" data-action="menu" data-menu="posts">${ico("list", 16)} ${mediaLabels[state.mediaFilter]}</button>
          ${postsMenu}
        </div>
        ${chipDefs.map(([key, label, icon, activeCls, count]) => `<button class="chip ${state.filter === key ? activeCls : ""}" id="chip-${key}" data-action="set-filter" data-value="${key}"><span class="chip-ico ico-${key}">${ico(icon, 16)}</span>${label}${chipCount(count)}</button>`).join("")}
        <span class="chips-spacer"></span>
        <div class="menu-wrap">
          <button class="sort-chip" id="sort-chip" data-action="menu" data-menu="sort">Sort: <b>${sortLabels[state.sort]}</b> ${ico("chevronDown", 14)}</button>
          ${sortMenu}
        </div>
        <div class="seg" id="discover-layout">
          <button class="${state.discoverLayout === "masonry" ? "active" : ""}" data-action="discover-layout" data-value="masonry" title="Card grid" id="layout-masonry">${ico("grid", 15)}</button>
          <button class="${state.discoverLayout === "list" ? "active" : ""}" data-action="discover-layout" data-value="list" title="Sortable list" id="layout-list">${ico("list", 15)}</button>
        </div>
      </div>
      <div class="feed-meta" id="feed-meta">
        <span>${metaLeft} · snapshot 18 Dec 2026</span>
        <span class="fm-right">
          <span>Breakout ≥ ${activeSettings.breakoutX}× creator median</span>
          <span>·</span>
          <span>Last scrape 18 Dec, 16:28 UTC</span>
        </span>
      </div>
      <div id="feed-results">${feedHtml}</div>
      ${state.discoverLayout === "masonry" && shown.length < filtered.length ? `<div class="show-more-row"><button class="btn" data-action="show-more" id="show-more">Show ${Math.min(30, filtered.length - shown.length)} more posts</button></div>` : ""}
      ${state.discoverLayout === "masonry" && shown.length >= filtered.length && filtered.length > 0 ? `<div class="show-more-row" style="color:#6f747e;font-size:12.5px">Showing ${shown.length} of ${fmtInt(filtered.length)} matching posts · demo fixture from the 2,031-post snapshot</div>` : ""}
    </main>`;
  }

  function mediaHtml(p, inModal) {
    if (!p.media) return "";
    return `<div class="post-media">
      <img src="${p.media.src}" alt="">
      ${p.media.type === "video" ? `<div class="media-pill">Video</div><div class="play-overlay"><span class="play-circle">${ico("play", 22)}</span></div>` : ""}
    </div>`;
  }
  function postCard(p) {
    const cr = creatorMap[p.handle] || {};
    const f = catFlags(p);
    const saved = isSaved(p.id);
    const showRatio = p.ratio !== null && p.ratio !== undefined && p.ratio >= 1.5;
    const pct = pctLabel(p.topPct);
    return `<article class="post-card ${p.media ? "media-card" : ""}" data-action="open-post" data-id="${p.id}" id="post-${p.id}">
      ${p.isReply ? `<div class="post-reply-tag">${ico("reply", 12)} Reply to @${esc(p.replyTo || "…")}${f.breakout ? " · breakout" : ""}</div>` : ""}
      <div class="post-head">
        <img class="avatar" src="${cr.avatar}" alt="">
        <div class="post-who">
          <button class="post-name" data-action="open-creator" data-handle="${cr.handle}" id="creator-link-${p.id}">${esc(cr.name || p.creatorName)}${cr.verified ? `<span class="verified">${VERIFIED}</span>` : ""}</button>
          <div class="post-sub">@${esc(cr.handle)} · ${relTime(p.postedAt)}${p.isQuote ? " · quoted" : ""}</div>
        </div>
        <div class="post-head-right">
          <button class="save-btn ${saved ? "saved" : ""}" data-action="toggle-save" data-id="${p.id}" title="${saved ? "Remove from Saved" : "Save post"}" id="save-${p.id}">${saved ? brandIco("bookmarkFilled", 17) : ico("bookmark", 17)}</button>
          <span class="platform-mark" title="X (Twitter)">${brandIco("x", 15)}</span>
        </div>
      </div>
      <div class="post-text">${linkify(esc(p.text))}</div>
      ${mediaHtml(p)}
      <div class="post-foot">
        <span class="metric">${ico("heart", 15)} ${fmtNum(p.likes)}</span>
        <span class="metric">${ico("reply", 15)} ${fmtNum(p.replies)}</span>
        <span class="metric">${ico("eye", 15)} ${fmtNum(p.views)}</span>
        <span class="badges">
          ${showRatio ? `<span class="badge ratio ${ratioClass(p.ratio)}">${fmtRatio(p.ratio)}</span>` : ""}
          ${pct ? `<span class="badge pct ${pctClass(p.topPct)}">${pct}</span>` : ""}
        </span>
      </div>
    </article>`;
  }
  function renderMasonry(posts) {
    if (!posts.length) return `<div class="empty-state">${ico("search", 30)}<h3>No posts yet</h3><p>Posts saved to this list will appear here.</p></div>`;
    const cols = [[], [], [], []];
    const heights = [0, 0, 0, 0];
    for (const p of posts) {
      const lines = Math.min(p.media ? 5 : 8, Math.ceil((p.text || "").length / 38));
      const h = 118 + lines * 21 + (p.media ? 250 : 0) + (p.isReply ? 22 : 0);
      let best = 0;
      for (let i = 1; i < 4; i++) if (heights[i] < heights[best]) best = i;
      cols[best].push(p); heights[best] += h;
    }
    return `<div class="masonry">${cols.map((col) => `<div class="m-col">${col.map(postCard).join("")}</div>`).join("")}</div>`;
  }

  function renderPostsTable(posts, opts = {}) {
    let sortKey = opts.sortKey || "views";
    if (sortKey === "outlier" || sortKey === "breakouts") sortKey = "ratio";
    if (sortKey === "newest" || sortKey === "oldest") sortKey = "date";
    const sortDir = opts.sortDir || "desc";
    const th = (label, key) => `<th class="${sortKey === key ? "sorted" : ""}" data-action="discover-table-sort" data-key="${key}">${label}${sortKey === key ? `<span class="sort-arrow">${sortDir === "asc" ? "▲" : "▼"}</span>` : ""}</th>`;
    return `<div class="table-card"><div class="table-scroll"><table class="tbl" id="posts-table">
      <thead><tr>
        <th>Post</th>
        <th>Creator</th>
        ${th("Date", "date")}
        ${th("Views", "views")}
        ${th("Likes", "likes")}
        ${th("Outlier", "ratio")}
        <th>Top %</th>
      </tr></thead>
      <tbody>
        ${posts.map((p) => {
          const cr = creatorMap[p.handle] || {};
          const pct = pctLabel(p.topPct);
          const f = catFlags(p);
          return `<tr data-action="open-post" data-id="${p.id}">
            <td><div class="tbl-post"><span class="tbl-text">${esc(p.text.replace(/\s+/g, " ").slice(0, 170))}</span><span class="tbl-meta">${f.breakout ? "Breakout" : p.isReply ? "Reply" : "Post"}${p.media ? " · Video" : ""}</span></div></td>
            <td><span class="tbl-creator"><img class="avatar sm" src="${cr.avatar}" alt=""><span><span class="tc-name">${esc(cr.name || p.creatorName)}</span><span class="tc-sub">@${esc(cr.handle)}</span></span></span></td>
            <td class="num-cell">${fmtDate(p.postedAt)}</td>
            <td class="num-cell">${fmtInt(p.views)}</td>
            <td class="num-cell">${p.likes === null ? "—" : fmtInt(p.likes)}</td>
            <td class="num-cell"><span class="badge ratio ${ratioClass(p.ratio)}">${fmtRatio(p.ratio)}</span></td>
            <td class="num-cell">${pct ? `<span class="badge pct ${pctClass(p.topPct)}">${pct}</span>` : "—"}</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table></div></div>`;
  }

  // ---------- creators ----------
  function creatorsHeaderStats() {
    const s = state.settings;
    let breakouts = 0;
    for (const p of state.posts) if (!p.isReply && (p.ratio || 0) >= s.breakoutX) breakouts++;
    return `<div class="stat-strip" id="creator-stats">
      <div class="stat-card"><div class="stat-label">Creators tracked</div><div class="stat-value">${state.creators.filter((c) => c.tracking).length}</div><div class="stat-sub">${state.creators.filter((c) => c.pending).length ? "1 pending first scrape" : "All on X (Twitter)"}</div></div>
      <div class="stat-card"><div class="stat-label">Posts stored</div><div class="stat-value">${fmtInt(DATA.meta.totalPostsAll)}</div><div class="stat-sub">${fmtInt(state.posts.filter((p) => !p.isReply).length)} posts · ${fmtInt(state.posts.filter((p) => p.isReply).length)} replies</div></div>
      <div class="stat-card"><div class="stat-label">Breakouts (≥ ${s.breakoutX}× median)</div><div class="stat-value">${breakouts}</div><div class="stat-sub">${Math.round((breakouts / state.posts.filter((p) => !p.isReply).length) * 100)}% of top-level posts</div></div>
      <div class="stat-card"><div class="stat-label">Last scrape</div><div class="stat-value" style="font-size:22px">18 Dec, 16:28</div><div class="stat-sub">19 creators · completed with notes</div></div>
    </div>`;
  }
  function renderCreators() {
    const list = filteredCreators();
    const typeLabels = ["All types", "GTM Engineer", "Founder", "Content & Creative", "AI & Automation"];
    const sortLabels = { outlier: "Best outlier", followers: "Followers", posts: "Posts scraped", median: "Median views", name: "Name A–Z" };
    let typeMenu = "";
    if (state.openMenu === "creatorType") {
      typeMenu = `<div class="menu" id="creator-type-menu">
        <div class="menu-label">Creator type</div>
        ${typeLabels.map((t) => { const val = t === "All types" ? "all" : t; return `<button class="menu-item ${state.creatorType === val ? "active" : ""}" data-action="creator-type" data-value="${esc(val)}">${esc(t)}${state.creatorType === val ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>`; }).join("")}
      </div>`;
    }
    let sortMenu = "";
    if (state.openMenu === "creatorSort") {
      sortMenu = `<div class="menu right" id="creator-sort-menu">
        <div class="menu-label">Sort creators by</div>
        ${Object.entries(sortLabels).map(([k, v]) => `<button class="menu-item ${state.creatorSort === k ? "active" : ""}" data-action="creator-sort" data-value="${k}">${v}${state.creatorSort === k ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>`).join("")}
      </div>`;
    }
    let body;
    if (state.creatorLayout === "list") {
      const th = (label, key) => `<th class="${state.creatorSort === key ? "sorted" : ""}" data-action="creator-sort" data-key="${key}">${label}<span class="sort-arrow">${state.creatorSort === key ? (state.creatorDir === "asc" ? "▲" : "▼") : ""}</span></th>`;
      body = `<div class="table-card"><div class="table-scroll"><table class="tbl" id="creators-table">
        <thead><tr>${th("Creator", "name")}<th>Type</th>${th("Followers", "followers")}${th("Posts", "posts")}${th("Median views", "median")}${th("Breakouts", "breakout")}${th("Best outlier", "outlier")}<th>Status</th><th></th></tr></thead>
        <tbody>${list.map((c) => {
          const outlets = creatorOutlets(c);
          return `<tr data-action="open-creator" data-handle="${c.handle}" id="creator-row-${c.handle}">
            <td><span class="tbl-creator"><img class="avatar sm" src="${c.avatar}" alt=""><span><span class="tc-name">${esc(c.name)}</span>${c.verified ? `<span class="verified" style="display:inline-flex;color:#6fb4f5;vertical-align:-2px;margin-left:3px">${VERIFIED}</span>` : ""}<span class="tc-sub">@${esc(c.handle)}</span></span></span></td>
            <td><span class="type-tag ${typeClass(c.type)}">${esc(c.type)}</span></td>
            <td class="num-cell">${c.pending ? "—" : fmtNum(c.followers)}</td>
            <td class="num-cell">${c.pending ? "0" : c.postsScraped}</td>
            <td class="num-cell">${c.pending ? "—" : fmtInt(c.medianViews)}</td>
            <td class="num-cell">${c.pending ? "—" : outlets.breakouts}</td>
            <td class="num-cell">${c.pending ? "—" : fmtRatio(outlets.best)}</td>
            <td>${c.tracking ? `<span class="track-state"><span class="ts-dot"></span>${c.pending ? "Pending" : "Tracking"}</span>` : `<span class="track-state paused"><span class="ts-dot"></span>Paused</span>`}</td>
            <td><button class="btn xs" data-action="open-configure" data-handle="${c.handle}">Configure</button></td>
          </tr>`;
        }).join("")}</tbody>
      </table></div></div>`;
    } else {
      body = `<div class="creator-grid" id="creator-grid">${list.map(creatorCard).join("")}</div>`;
      if (!list.length) body = `<div class="empty-state">${ico("users", 30)}<h3>No creators found</h3><p>Try another search or type filter.</p></div>`;
    }
    return `<main class="page" id="page-creators">
      <div class="page-head">
        <div><h1 class="page-title">Creators</h1><p class="page-sub">Everyone we've scraped on X. Click a creator to see their posts or configure tracking.</p></div>
        <div class="page-head-actions">
          <button class="btn" data-action="nav" data-view="settings" id="creators-settings-btn">${ico("sliders", 16)} Scrape settings</button>
          <button class="btn primary" data-action="open-add-creator" id="add-creator-btn">${ico("plus", 17)} Add creator</button>
        </div>
      </div>
      ${creatorsHeaderStats()}
      <div class="toolbar">
        <div class="input-wrap">${ico("search", 16)}<input id="creators-search" data-input="creatorQuery" value="${esc(state.creatorQuery)}" placeholder="Search creators, handles, bios…" autocomplete="off"></div>
        <div class="menu-wrap">
          <button class="btn-select" id="creator-type-btn" data-action="menu" data-menu="creatorType">Type: <b>${esc(state.creatorType === "all" ? "All types" : state.creatorType)}</b> ${ico("chevronDown", 14)}</button>
          ${typeMenu}
        </div>
        <div class="seg tiny" id="creator-platform-seg">
          <button class="active" data-action="noop" style="background:#23372c;color:#a9eed0;box-shadow:none">${brandIco("x", 12)} X (Twitter) · connected</button>
          <button data-action="soon" title="YouTube — coming soon">${brandIco("youtube", 12)} YouTube · soon</button>
          <button data-action="soon" title="LinkedIn — coming soon">${brandIco("linkedin", 11)} LinkedIn · soon</button>
        </div>
        <div class="toolbar-right">
          <div class="menu-wrap">
            <button class="btn-select" id="creator-sort-btn" data-action="menu" data-menu="creatorSort">Sort: <b>${sortLabels[state.creatorSort]}</b> ${ico("chevronDown", 14)}</button>
            ${sortMenu}
          </div>
          <div class="seg" id="creator-layout">
            <button class="${state.creatorLayout === "grid" ? "active" : ""}" data-action="creator-layout" data-value="grid" id="creator-layout-grid" title="Card grid">${ico("grid", 15)}</button>
            <button class="${state.creatorLayout === "list" ? "active" : ""}" data-action="creator-layout" data-value="list" id="creator-layout-list" title="Sortable list">${ico("list", 15)}</button>
          </div>
        </div>
      </div>
      <div id="creators-results">${body}</div>
    </main>`;
  }
  function creatorOutlets(c) {
    if (c.pending) return { breakouts: 0, best: 0 };
    return { breakouts: creatorBreakouts(c.handle), best: creatorBestRatio(c.handle) };
  }
  function creatorCard(c) {
    const outlets = creatorOutlets(c);
    return `<article class="creator-card" data-action="open-creator" data-handle="${c.handle}" id="creator-card-${c.handle}">
      <div class="creator-top">
        <img class="avatar lg" src="${c.avatar}" alt="">
        <div class="creator-top-main">
          <button class="creator-name" data-action="open-creator" data-handle="${c.handle}">${esc(c.name)}${c.verified ? `<span class="verified" style="display:inline-flex;color:#6fb4f5">${VERIFIED}</span>` : ""}</button>
          <div class="creator-handle">@${esc(c.handle)}${c.pending ? "" : ` · ${fmtNum(c.followers)} followers`}</div>
          <div class="creator-tags"><span class="type-tag ${typeClass(c.type)}">${esc(c.type)}</span>${c.pending ? `<span class="pill amber">Pending first scrape</span>` : (c.coverageNote && c.accountPosts > c.postsScraped ? `<span class="pill gray">Partial coverage</span>` : "")}</div>
        </div>
      </div>
      <div class="creator-bio">${esc(c.bio || (c.pending ? "Added from Creators. The next daily X scrape will collect their posts (demo)." : "No bio captured in the snapshot."))}</div>
      <div class="creator-stats">
        <div><div class="cs-val">${c.pending ? "—" : fmtNum(c.followers)}</div><div class="cs-label">Followers</div></div>
        <div><div class="cs-val">${c.pending ? "0" : c.postsScraped}</div><div class="cs-label">Posts</div></div>
        <div><div class="cs-val">${c.pending ? "—" : fmtNum(c.medianViews)}</div><div class="cs-label">Median views</div></div>
        <div><div class="cs-val">${c.pending ? "—" : fmtRatio(outlets.best)}</div><div class="cs-label">Best outlier</div></div>
      </div>
      <div class="creator-foot">
        <span class="track-state ${c.tracking ? "" : "paused"}"><span class="ts-dot"></span>${c.pending ? "Pending" : (c.tracking ? "Tracking daily" : "Paused")}</span>
        <div class="creator-actions">
          <button class="btn xs" data-action="open-configure" data-handle="${c.handle}" id="configure-${c.handle}">Configure</button>
          <button class="btn xs" data-action="open-creator" data-handle="${c.handle}">Posts ${ico("arrowRight", 13)}</button>
        </div>
      </div>
    </article>`;
  }

  // ---------- creator profile ----------
  function creatorSettingsForm(prefix) {
    const d = state.creatorDraft;
    if (!d) return "";
    const seg = (key, opts) => `<div class="seg tiny">${opts.map(([val, label]) => `<button class="${String(d[key]) === String(val) ? "active" : ""}" data-action="cdraft-set" data-key="${key}" data-val="${val}">${label}</button>`).join("")}</div>`;
    const tgl = (key) => `<button class="toggle ${d[key] ? "on" : ""}" data-action="cdraft-toggle" data-key="${key}" aria-pressed="${d[key] ? "true" : "false"}"><span class="knob"></span></button>`;
    return `<div id="${prefix}">
      <div class="form-row"><div><div class="form-label">Track this creator</div><div class="form-help">When on, the daily X scrape refreshes their posts.</div></div><div class="form-control">${tgl("tracking")}</div></div>
      <div class="form-row"><div><div class="form-label">Scrape frequency</div><div class="form-help">How often their posts are collected.</div></div><div class="form-control">${seg("frequency", [["Daily", "Daily"], ["Every 12h", "12h"], ["Weekly", "Weekly"]])}</div></div>
      <div class="form-row"><div><div class="form-label">Max posts per run</div><div class="form-help">Newest posts to check on each scrape.</div></div><div class="form-control">${seg("maxPosts", [[50, "50"], [100, "100"], [200, "200"], [500, "500"]])}</div></div>
      <div class="form-row"><div><div class="form-label">Include replies</div><div class="form-help">Authored replies stay in the library but are hidden from Discover by default.</div></div><div class="form-control">${tgl("includeReplies")}</div></div>
      <div class="form-row"><div><div class="form-label">Include reposts</div><div class="form-help">Off by default — we want original posts, not reposts.</div></div><div class="form-control">${tgl("includeReposts")}</div></div>
      <div class="form-row"><div><div class="form-label">Outlier baseline</div><div class="form-help">What a post's views are compared against.</div></div><div class="form-control">${seg("baseline", [["all", "All scraped posts"], ["last30", "Last 30 posts"]])}</div></div>
      <div class="form-row"><div><div class="form-label">Hide from Discover</div><div class="form-help">Keep collecting posts, but leave them out of the Discover feed.</div></div><div class="form-control">${tgl("excludeFromFeed")}</div></div>
      <div class="form-row"><div><div class="form-label">Run scrape now</div><div class="form-help">Demo only — no Apify call is made.</div></div><div class="form-control"><button class="btn sm" data-action="run-scrape-creator">${ico("refresh", 14)} Run now</button></div></div>
    </div>`;
  }
  function renderCreatorProfile() {
    const c = creatorMap[state.activeCreator];
    if (!c) return renderCreators();
    const crPosts = state.posts.filter((p) => p.handle === c.handle);
    const nonReply = crPosts.filter((p) => { const t = (p.text || "").replace(/https?:\/\/\S+/g, "").trim(); return !p.isReply && (t.length >= 12 || p.media); });
    const outlets = creatorOutlets(c);
    const topPosts = sortPosts(nonReply, "outlier").slice(0, 18);
    let tabContent;
    if (state.creatorTab === "top") {
      if (c.pending || !crPosts.length) {
        tabContent = `<div class="empty-state">${ico("clock", 30)}<h3>No posts scraped yet</h3><p>@${esc(c.handle)} is queued for the next daily scrape at ${state.settings.time} IST. Nothing was fetched in this demo.</p></div>`;
      } else {
        tabContent = `<div class="feed-meta"><span><b>${nonReply.length}</b> top-level posts · sorted by outlier score${state.creatorTab === "top" ? " · showing top " + topPosts.length : ""}</span><span class="fm-right"><span>Median ${fmtInt(c.medianViews)} views</span></span></div>${renderMasonry(topPosts)}`;
      }
    } else if (state.creatorTab === "all") {
      const dir = state.creatorPostDir === "asc" ? 1 : -1;
      const rows = [...crPosts].sort((a, b) => {
        const k = state.creatorPostSort;
        if (k === "date") return (new Date(a.postedAt) - new Date(b.postedAt)) * dir;
        if (k === "likes") return ((a.likes || 0) - (b.likes || 0)) * dir;
        if (k === "views") return ((a.views || 0) - (b.views || 0)) * dir;
        return ((a.ratio || 0) - (b.ratio || 0)) * dir;
      });
      const th = (label, key) => `<th class="${state.creatorPostSort === key ? "sorted" : ""}" data-action="creator-post-sort" data-key="${key}">${label}${state.creatorPostSort === key ? `<span class="sort-arrow">${state.creatorPostDir === "asc" ? "▲" : "▼"}</span>` : ""}</th>`;
      tabContent = `<div class="table-card"><div class="table-scroll"><table class="tbl" id="creator-posts-table">
        <thead><tr><th>Post</th>${th("Date", "date")}${th("Views", "views")}${th("Likes", "likes")}${th("Outlier", "ratio")}<th>Top %</th><th>Type</th></tr></thead>
        <tbody>${rows.map((p) => `<tr data-action="open-post" data-id="${p.id}" id="crow-${p.id}">
          <td><div class="tbl-post"><span class="tbl-text">${esc(p.text.replace(/\s+/g, " ").slice(0, 150))}</span></div></td>
          <td class="num-cell">${fmtDate(p.postedAt)}</td>
          <td class="num-cell">${fmtInt(p.views)}</td>
          <td class="num-cell">${p.likes === null ? "—" : fmtInt(p.likes)}</td>
          <td class="num-cell"><span class="badge ratio ${ratioClass(p.ratio)}">${fmtRatio(p.ratio)}</span></td>
          <td class="num-cell">${pctLabel(p.topPct) ? `<span class="badge pct ${pctClass(p.topPct)}">${pctLabel(p.topPct)}</span>` : "—"}</td>
          <td>${p.isReply ? "Reply" : p.isQuote ? "Quote" : "Post"}</td>
        </tr>`).join("")}</tbody>
      </table></div></div>`;
    } else {
      tabContent = `<div class="panel" id="creator-settings-panel">
        <h3 class="panel-title">${ico("sliders", 18)} Tracking settings <span class="pill gray">Demo</span></h3>
        <p class="panel-sub">Shown for @${esc(c.handle)}. Saved per creator; nothing is sent to Apify in this prototype.</p>
        ${creatorSettingsForm("creator-settings-form")}
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px"><button class="btn sm" data-action="cdraft-reset">Cancel</button><button class="btn sm primary" data-action="cdraft-save" id="creator-settings-save">Save settings</button></div>
      </div>`;
    }
    const sortMenu = state.openMenu === "profileSort" ? `<div class="menu right">
      <div class="menu-label">Sort top posts</div>
      ${[["outlier", "Outlier score"], ["views", "Views"], ["likes", "Likes"], ["newest", "Newest"]].map(([k, v]) => `<button class="menu-item ${state.sort === k ? "active" : ""}" data-action="set-sort" data-value="${k}">${v}${state.sort === k ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>`).join("")}
    </div>` : "";
    return `<main class="page" id="page-creator">
      <button class="back-link" data-action="nav" data-view="creators" id="back-creators">${ico("arrowLeft", 15)} All creators</button>
      <div class="profile-head">
        <img class="avatar xl" src="${c.avatar}" alt="">
        <div class="profile-main">
          <div class="profile-name-row"><h1 class="profile-name">${esc(c.name)}</h1>${c.verified ? `<span class="verified" style="display:inline-flex;color:#6fb4f5">${VERIFIED}</span>` : ""}<span class="type-tag ${typeClass(c.type)}">${esc(c.type)}</span>${c.pending ? `<span class="pill amber">Pending first scrape</span>` : (c.tracking ? `<span class="pill green">Tracking daily</span>` : `<span class="pill gray">Paused</span>`)}</div>
          <div class="profile-handle">@${esc(c.handle)}</div>
          <div class="profile-bio">${esc(c.bio || "No bio captured in the snapshot.")}</div>
          <div class="profile-meta">
            <span><b>${c.pending ? "—" : fmtNum(c.followers)}</b> followers</span>
            <span><b>${c.pending ? "0" : c.postsScraped}</b> posts scraped</span>
            <span><b>${c.pending ? "—" : fmtInt(c.medianViews)}</b> median views</span>
            <span>Last scrape ${c.pending ? "pending" : "18 Dec 2026, 16:28 UTC"}</span>
          </div>
        </div>
        <div class="profile-actions">
          <div class="profile-actions-row">
            <a class="btn sm" href="${esc(c.profileUrl || "#")}" target="_blank" rel="noopener" onclick="return false" title="Demo — external link disabled">${brandIco("x", 13)} Open on X</a>
            <button class="btn sm" data-action="open-creator-lists" data-handle="${c.handle}" id="profile-add-list">${ico("folderPlus", 15)} Add to list</button>
            <button class="btn sm" data-action="open-configure" data-handle="${c.handle}" id="profile-configure">${ico("sliders", 15)} Configure</button>
            <button class="btn sm primary" data-action="run-scrape-creator" id="profile-run-scrape">${ico("refresh", 14)} Run scrape</button>
          </div>
          <span style="font-size:12px;color:#7f848e">Demo data · X snapshot 18 Dec</span>
        </div>
      </div>
      <div class="stat-strip" id="profile-stats">
        <div class="stat-card"><div class="stat-label">Posts scraped</div><div class="stat-value">${c.pending ? "0" : c.postsScraped}</div><div class="stat-sub">${c.pending ? "queued for next run" : `${fmtInt(c.repliesScraped || 0)} are replies`}</div></div>
        <div class="stat-card"><div class="stat-label">Median views</div><div class="stat-value">${c.pending ? "—" : fmtInt(c.medianViews)}</div><div class="stat-sub">baseline for outlier multiples</div></div>
        <div class="stat-card"><div class="stat-label">Breakouts (≥ ${state.settings.breakoutX}×)</div><div class="stat-value">${c.pending ? "—" : outlets.breakouts}</div><div class="stat-sub">${c.pending ? "—" : Math.round((outlets.breakouts / Math.max(1, crPosts.filter((p) => !p.isReply).length)) * 100) + "% of top-level posts"}</div></div>
        <div class="stat-card"><div class="stat-label">Best outlier</div><div class="stat-value">${c.pending ? "—" : fmtRatio(outlets.best)}</div><div class="stat-sub">${c.pending ? "—" : fmtNum(c.maxViews) + " peak views"}</div></div>
      </div>
      <div class="tabs-line" id="profile-tabs">
        <button class="tab-btn ${state.creatorTab === "top" ? "active" : ""}" data-action="creator-tab" data-tab="top" id="tab-top">${ico("grid", 15)} Top posts <span class="tab-n">${nonReply.length}</span></button>
        <button class="tab-btn ${state.creatorTab === "all" ? "active" : ""}" data-action="creator-tab" data-tab="all" id="tab-all">${ico("list", 15)} All posts · sortable list <span class="tab-n">${crPosts.length}</span></button>
        <button class="tab-btn ${state.creatorTab === "settings" ? "active" : ""}" data-action="creator-tab" data-tab="settings" id="tab-settings">${ico("sliders", 15)} Tracking settings</button>
        <div class="tabs-right">
          ${state.creatorTab === "top" ? `<div class="menu-wrap"><button class="sort-chip" id="profile-sort-chip" data-action="menu" data-menu="profileSort" style="height:34px">Sort: <b>${{ outlier: "Outlier score", views: "Views", likes: "Likes", newest: "Newest" }[state.sort]}</b> ${ico("chevronDown", 14)}</button>${sortMenu}</div>` : ""}
        </div>
      </div>
      ${tabContent}
    </main>`;
  }

  // ---------- lists ----------
  function listStats(l) {
    return { posts: l.posts.length, creators: l.creators.length };
  }
  function renderLists() {
    return `<main class="page" id="page-lists">
      <div class="page-head">
        <div><h1 class="page-title">Lists</h1><p class="page-sub">Curated creators and posts for content planning. Saving a post adds it to Saved posts; put it in more lists from the post view.</p></div>
        <div class="page-head-actions"><button class="btn primary" data-action="open-new-list" id="new-list-btn">${ico("plus", 17)} New list</button></div>
      </div>
      <div class="list-grid" id="lists-grid">
        ${state.lists.map((l) => {
          const st = listStats(l);
          const avatars = l.creators.map((h) => creatorMap[h]).filter(Boolean).slice(0, 5);
          return `<article class="list-card" data-action="open-list" data-id="${l.id}" id="list-card-${l.id}">
            <div class="list-card-top">
              <span class="list-icon ${l.id === "saved" ? "saved" : ""}">${ico(l.id === "saved" ? "bookmark" : "folder", 19)}</span>
              <span class="pill ${l.builtin ? "amber" : "gray"}">${st.posts} posts · ${st.creators} creators</span>
            </div>
            <div>
              <h3 class="list-name">${esc(l.name)}</h3>
              <p class="list-desc">${esc(l.description || "No description yet.")}</p>
            </div>
            <div class="list-avatars">
              ${avatars.map((c) => `<img src="${c.avatar}" alt="">`).join("")}
              ${st.creators > 5 ? `<span class="more">+${st.creators - 5}</span>` : ""}
              ${st.creators === 0 && l.posts.length ? `<span style="margin-left:0;font-size:12.5px;color:#8c919b">Posts only</span>` : ""}
              ${st.creators === 0 && !l.posts.length ? `<span style="margin-left:0;font-size:12.5px;color:#8c919b">Empty list</span>` : ""}
            </div>
            <div class="list-foot"><span>Updated ${fmtDate(l.updatedAt || "2026-12-18T17:10:00Z")}</span><span class="open-link">Open list ${ico("arrowRight", 13)}</span></div>
          </article>`;
        }).join("")}
      </div>
    </main>`;
  }
  function renderListDetail() {
    const l = state.lists.find((x) => x.id === state.activeList);
    if (!l) return renderLists();
    const st = listStats(l);
    const sortLabels = { outlier: "Outlier score", views: "Views", likes: "Likes", newest: "Newest" };
    let sortMenu = "";
    if (state.openMenu === "listSort") {
      sortMenu = `<div class="menu right"><div class="menu-label">Sort posts by</div>${Object.entries(sortLabels).map(([k, v]) => `<button class="menu-item ${state.listSort === k ? "active" : ""}" data-action="list-sort" data-value="${k}">${v}${state.listSort === k ? `<span class="mi-check">${ico("check", 15)}</span>` : ""}</button>`).join("")}</div>`;
    }
    let body;
    if (state.listTab === "creators") {
      const cs = l.creators.map((h) => creatorMap[h]).filter(Boolean);
      body = cs.length ? `<div class="creator-grid">${cs.map((c) => `<div style="position:relative">${creatorCard(c)}<button class="btn xs" data-action="remove-from-list" data-list="${l.id}" data-handle="${c.handle}" id="remove-creator-${c.handle}" style="position:absolute;top:12px;right:12px;z-index:2">Remove</button></div>`).join("")}</div>` : `<div class="empty-state">${ico("users", 30)}<h3>No creators in this list yet</h3><p>Open a creator from Creators and save them to this list.</p><div style="margin-top:14px"><button class="btn" data-action="nav" data-view="creators">Browse creators</button></div></div>`;
    } else {
      let posts = l.posts.map((id) => getPost(id)).filter(Boolean);
      if (state.listSort === "views") posts.sort((a, b) => (b.views || 0) - (a.views || 0));
      else if (state.listSort === "likes") posts.sort((a, b) => (b.likes || 0) - (a.likes || 0));
      else if (state.listSort === "newest") posts.sort((a, b) => new Date(b.postedAt) - new Date(a.postedAt));
      else posts.sort((a, b) => (b.ratio || 0) - (a.ratio || 0));
      if (!posts.length) {
        body = `<div class="empty-state">${ico("bookmark", 30)}<h3>No posts in this list yet</h3><p>Save posts from Discover to see them here.</p><div style="margin-top:14px"><button class="btn" data-action="nav" data-view="discover">Browse Discover</button></div></div>`;
      } else if (state.listLayout === "list") {
        body = `<div class="table-card"><div class="table-scroll"><table class="tbl" id="list-posts-table">
          <thead><tr><th>Post</th><th>Creator</th><th>Date</th><th>Views</th><th>Outlier</th><th>Top %</th><th></th></tr></thead>
          <tbody>${posts.map((p) => { const cr = creatorMap[p.handle] || {}; const pct = pctLabel(p.topPct); return `<tr data-action="open-post" data-id="${p.id}">
            <td><div class="tbl-post"><span class="tbl-text">${esc(p.text.replace(/\s+/g, " ").slice(0, 160))}</span></div></td>
            <td><span class="tbl-creator"><img class="avatar sm" src="${cr.avatar}" alt=""><span class="tc-name">${esc(cr.name || p.creatorName)}</span></span></td>
            <td class="num-cell">${fmtDate(p.postedAt)}</td><td class="num-cell">${fmtInt(p.views)}</td>
            <td class="num-cell"><span class="badge ratio ${ratioClass(p.ratio)}">${fmtRatio(p.ratio)}</span></td>
            <td class="num-cell">${pct ? `<span class="badge pct ${pctClass(p.topPct)}">${pct}</span>` : "—"}</td>
            <td><button class="btn xs" data-action="remove-from-list" data-list="${l.id}" data-post="${p.id}">Remove</button></td>
          </tr>`; }).join("")}</tbody>
        </table></div></div>`;
      } else {
        body = `<div class="masonry">${renderMasonryInner(posts, l.id)}</div>`;
      }
    }
    return `<main class="page" id="page-list">
      <button class="back-link" data-action="nav" data-view="lists" id="back-lists">${ico("arrowLeft", 15)} All lists</button>
      <div class="page-head">
        <div>
          <h1 class="page-title" style="display:flex;align-items:center;gap:10px"><span class="list-icon ${l.id === "saved" ? "saved" : ""}" style="width:38px;height:38px">${ico(l.id === "saved" ? "bookmark" : "folder", 19)}</span>${esc(l.name)}</h1>
          <p class="page-sub">${esc(l.description || "No description yet.")} · ${st.posts} posts · ${st.creators} creators</p>
        </div>
        <div class="page-head-actions">
          <button class="btn" data-action="nav" data-view="creators" id="list-add-creators">${ico("plus", 16)} Add creators</button>
          <button class="btn" data-action="nav" data-view="discover" id="list-add-posts">${ico("plus", 16)} Add posts</button>
        </div>
      </div>
      <div class="tabs-line" id="list-tabs">
        <button class="tab-btn ${state.listTab === "posts" ? "active" : ""}" data-action="list-tab" data-tab="posts" id="list-tab-posts">${ico("list", 15)} Posts <span class="tab-n">${st.posts}</span></button>
        <button class="tab-btn ${state.listTab === "creators" ? "active" : ""}" data-action="list-tab" data-tab="creators" id="list-tab-creators">${ico("users", 15)} Creators <span class="tab-n">${st.creators}</span></button>
        <div class="tabs-right">
          ${state.listTab === "posts" ? `<div class="menu-wrap"><button class="sort-chip" id="list-sort-chip" data-action="menu" data-menu="listSort" style="height:34px">Sort: <b>${sortLabels[state.listSort]}</b> ${ico("chevronDown", 14)}</button>${sortMenu}</div>
          <div class="seg" id="list-layout">
            <button class="${state.listLayout === "grid" ? "active" : ""}" data-action="list-layout" data-value="grid" id="list-layout-grid">${ico("grid", 15)}</button>
            <button class="${state.listLayout === "list" ? "active" : ""}" data-action="list-layout" data-value="list" id="list-layout-list">${ico("list", 15)}</button>
          </div>` : ""}
        </div>
      </div>
      ${body}
    </main>`;
  }
  function renderMasonryInner(posts, listId) {
    const cols = [[], [], []]; const heights = [0, 0, 0];
    for (const p of posts) {
      const lines = Math.min(p.media ? 5 : 8, Math.ceil((p.text || "").length / 46));
      const h = 120 + lines * 23 + (p.media ? 250 : 0);
      let best = 0; if (heights[1] < heights[best]) best = 1; if (heights[2] < heights[best]) best = 2;
      cols[best].push(p); heights[best] += h;
    }
    return cols.map((col) => `<div class="m-col">${col.map((p) => `<div class="list-card-wrap" style="position:relative">${postCard(p)}<button class="btn xs remove-btn" data-action="remove-from-list" data-list="${listId}" data-post="${p.id}" style="position:absolute;top:13px;right:12px;z-index:2">Remove</button></div>`).join("")}</div>`).join("");
  }

  // ---------- settings ----------
  function renderSettings() {
    const d = state.settingsDraft;
    const unsaved = JSON.stringify(d) !== JSON.stringify(state.settings);
    const seg = (key, opts) => `<div class="seg tiny">${opts.map(([val, label]) => `<button class="${String(d[key]) === String(val) ? "active" : ""}" data-action="draft-set" data-key="${key}" data-val="${val}">${label}</button>`).join("")}</div>`;
    const tgl = (key) => `<button class="toggle ${d[key] ? "on" : ""}" data-action="draft-toggle" data-key="${key}" aria-pressed="${d[key] ? "true" : "false"}"><span class="knob"></span></button>`;
    const step = (key, min, max, stepv, fmt) => `<div class="stepper"><button data-action="draft-step" data-key="${key}" data-delta="${-stepv}" data-min="${min}" data-max="${max}">−</button><span class="val">${fmt(d[key])}</span><button data-action="draft-step" data-key="${key}" data-delta="${stepv}" data-min="${min}" data-max="${max}">+</button></div>`;
    const last30Note = d.baseline === "last30" ? "Applies on the next scrape; current demo badges still use the snapshot median." : "Each post's views ÷ the creator's median views across all scraped posts.";
    return `<main class="page" id="page-settings">
      <button class="back-link" data-action="nav" data-view="discover" id="back-from-settings">${ico("arrowLeft", 15)} Back to Discover</button>
      <div class="page-head">
        <div><h1 class="page-title">Settings</h1><p class="page-sub">Configure scraping behavior, outlier rules and alerts. Saved settings apply to this demo immediately.</p></div>
      </div>
      <div class="settings-layout">
        <div>
          <section class="settings-card" id="set-platforms">
            <div class="sc-head"><span class="sc-icon">${ico("zap", 16)}</span><h2 class="sc-title">Platforms</h2></div>
            <p class="sc-sub">All four platforms are built in. Each runs through its own Apify actor on your workspace key.</p>
            ${PLATFORM_ORDER.map((k) => { const p = PLATFORMS[k]; const on = !!state.ob.platforms[k]; return `<div class="platform-row"><span class="platform-logo ${k === "x" ? "x" : ""}">${brandIco(p.icon, 17)}</span><div><div class="platform-name">${p.name}</div><div class="platform-sub">${p.actor} · ${p.price} / ${p.unit}</div></div><div class="platform-right">${on ? statusPill("Connected", "green") : statusPill("Paused", "gray")}<button class="toggle sm ${on ? "on" : ""}" data-action="sc-toggle-platform" data-key="${k}" aria-label="Toggle ${p.name}"><span class="knob"></span></button></div></div>`; }).join("")}
            <div style="margin-top:10px"><button class="btn sm dark" data-action="nav" data-view="scraping" id="settings-to-scraping">${ico("activity", 14)} Open Scraping console</button></div>
          </section>

          <section class="settings-card" id="set-schedule">
            <div class="sc-head"><span class="sc-icon">${ico("calendar", 16)}</span><h2 class="sc-title">Schedule &amp; collection</h2></div>
            <p class="sc-sub">When and how much OpenEden collects from each tracked creator.</p>
            <div class="field-grid" style="margin-bottom:6px">
              <div class="field"><label>Daily scrape time</label>${seg("time", [["05:00", "05:00"], ["06:00", "06:00"], ["07:00", "07:00"], ["09:00", "09:00"]])}</div>
              <div class="field"><label>Timezone</label><div class="input" style="display:flex;align-items:center;color:#cfd3da">Asia/Kolkata (IST)</div></div>
              <div class="field"><label>Max posts per creator / run</label>${seg("maxPosts", [[100, "100"], [200, "200"], [500, "500"]])}</div>
              <div class="field"><label>Next run</label><div class="input" style="display:flex;align-items:center;color:#cfd3da">Tomorrow, ${d.time || "06:00"} IST <span class="pill green" style="margin-left:8px">Queued</span></div></div>
            </div>
            <div class="form-row"><div><div class="form-label">Include replies</div><div class="form-help">Keep authored replies in the library and in the creator baseline; Discover hides them by default.</div></div><div class="form-control">${tgl("includeReplies")}</div></div>
            <div class="form-row"><div><div class="form-label">Include reposts</div><div class="form-help">Off by default — reposts aren't the creator's own content.</div></div><div class="form-control">${tgl("includeReposts")}</div></div>
            <div class="form-row"><div><div class="form-label">Include quote posts</div><div class="form-help">Track quote posts as their own card with the quoted context.</div></div><div class="form-control">${tgl("includeQuotes")}</div></div>
          </section>

          <section class="settings-card" id="set-outliers">
            <div class="sc-head"><span class="sc-icon">${ico("flame", 16)}</span><h2 class="sc-title">Outlier rules</h2></div>
            <p class="sc-sub">These power the outlier badges, percentile tags and Discover chips.</p>
            <div class="form-row"><div><div class="form-label">Creator baseline</div><div class="form-help">${last30Note}</div></div><div class="form-control">${seg("baseline", [["all", "All scraped posts"], ["last30", "Last 30 posts"]])}</div></div>
            <div class="form-row"><div><div class="form-label">Breakout threshold</div><div class="form-help">A post is a breakout when views reach this multiple of the creator's median.</div></div><div class="form-control">${step("breakoutX", 2, 25, 1, (v) => v + "×")}</div></div>
            <div class="form-row"><div><div class="form-label">Hidden gems: max followers</div><div class="form-help">Outlier ≥ 3× from creators under this follower count.</div></div><div class="form-control">${seg("hiddenFollowers", [[5000, "5K"], [10000, "10K"], [25000, "25K"]])}</div></div>
            <div class="form-row"><div><div class="form-label">Viral now window</div><div class="form-help">Posted within this many days and at least 3× the creator median.</div></div><div class="form-control">${seg("viralDays", [[7, "7 days"], [14, "14 days"], [30, "30 days"]])}</div></div>
            <div class="form-row"><div><div class="form-label">All-time greats</div><div class="form-help">Top percentage of all scraped posts by views.</div></div><div class="form-control">${seg("greatPct", [[1, "Top 1%"], [3, "Top 3%"], [5, "Top 5%"]])}</div></div>
            <div class="form-row"><div><div class="form-label">Minimum views</div><div class="form-help">Hide feed posts below this view count.</div></div><div class="form-control">${step("minViews", 0, 5000, 500, (v) => fmtInt(v))}</div></div>
          </section>

          <section class="settings-card" id="set-source">
            <div class="sc-head"><span class="sc-icon">${ico("link", 16)}</span><h2 class="sc-title">Apify source &amp; budget</h2></div>
            <p class="sc-sub">Where the daily X scrape runs and how much it may spend.</p>
            <div class="form-row"><div><div class="form-label">Actors by platform</div><div class="form-help">Chosen from Apify Store for price and reliability: X <b>altimis/scweet</b> · LinkedIn <b>harvestapi/linkedin-profile-posts</b> · Instagram <b>sones/instagram-posts-scraper-lowcost</b> · YouTube <b>streamers/youtube-channel-scraper</b>. Change each one in the Scraping console.</div></div><div class="form-control">${statusPill("4 connected", "green")}</div></div>
            <div class="form-row"><div><div class="form-label">Apify API token</div><div class="form-help">Your own key, encrypted at rest on this instance with AES-256-GCM. Demo shows a connected key ending 9c21; the real key is never shown again after saving.</div></div><div class="form-control">${statusPill("Connected · ••••9c21", "green")}<button class="btn xs dark" data-action="open-apify-key" id="set-replace-key">Replace key</button></div></div>
            <div class="form-row"><div><div class="form-label">Monthly budget cap</div><div class="form-help">Stop running new scrapes when the cap is reached. Demo usage: $0.78 used in Dec (Tara's $0.72 import plus demo daily runs).</div><div class="usage-bar" style="max-width:360px"><div class="usage-fill" style="width:${Math.min(100, Math.round((d.budgetUsed / Math.max(1, d.budget)) * 100))}%"></div></div><div style="font-size:12.5px;color:#8f949e">$${d.budgetUsed.toFixed(2)} of $${d.budget.toFixed(2)} used this month</div></div><div class="form-control">${step("budget", 1, 50, 1, (v) => "$" + v)}</div></div>
            <div class="form-row"><div><div class="form-label">Stop scraping at cap</div><div class="form-help">When off, a cap only warns — not recommended.</div></div><div class="form-control">${tgl("stopAtCap")}</div></div>
          </section>

          <section class="settings-card" id="set-notify">
            <div class="sc-head"><span class="sc-icon">${ico("bell", 16) || ""}</span><h2 class="sc-title">Notifications</h2></div>
            <p class="sc-sub">Keep the team informed without checking the page.</p>
            <div class="form-row"><div><div class="form-label">Daily summary in OpenBot chat</div><div class="form-help">New posts, top breakouts and any partial coverage after each run.</div></div><div class="form-control">${tgl("digest")}</div></div>
            <div class="form-row"><div><div class="form-label">Alert on partial or failed scrape</div><div class="form-help">Flags creators that hit a cap or returned fewer posts than requested.</div></div><div class="form-control">${tgl("failureAlerts")}</div></div>
          </section>

          <div class="save-bar" id="settings-save-bar">
            <span class="sb-text">${unsaved ? "<b>Unsaved changes</b> · not applied to this demo yet" : "<b>All changes saved</b> · demo settings are in sync"}</span>
            <div class="sb-actions">
              <button class="btn sm ghost" data-action="draft-reset" id="reset-settings">Reset to defaults</button>
              <button class="btn sm primary" data-action="save-settings" id="save-settings">${ico("check", 15)} Save changes</button>
            </div>
          </div>
        </div>
        <aside>
          <div class="rail-card" id="rail-last-run">
            <div class="rail-title">Last scrape</div>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><b style="font-size:15px">18 Dec 2026, 16:28 UTC</b>${statusPill("Completed with notes", "amber")}</div>
            <div class="run-row"><span>Creators</span><b>19 / 19</b></div>
            <div class="run-row"><span>Posts in snapshot</span><b>2,031</b></div>
            <div class="run-row"><span>Replies included</span><b>830</b></div>
            <div class="run-row"><span>Media verified</span><b>922 images · 116 MP4s</b></div>
            <div class="rail-note">Some creators hit the scrape cap (for example @EXM7777 returned 180 of 500 requested posts). 175 posts have unverified media; missing metrics stay blank.</div>
          </div>
          <div class="rail-card">
            <div class="rail-title">Next run</div>
            <div class="run-row"><span>Daily scrape</span><b>${d.scheduleEnabled ? (d.time || "06:00") + " IST" : "Paused"}</b></div>
            <div class="run-row"><span>Creators queued</span><b>${state.creators.filter((c) => c.tracking).length}</b></div>
            <div class="run-row"><span>Source</span><b>Apify · ${esc(d.actor)}</b></div>
            <div style="margin-top:10px"><button class="btn sm" data-action="run-scrape" id="run-scrape-btn" style="width:100%">${ico("refresh", 14)} Run scrape now (demo)</button></div>
          </div>
          <div class="rail-card" id="rail-deploy">
            <div class="rail-title">Self-hosting</div>
            <div class="run-row"><span>Deploy</span><b>Docker Compose</b></div>
            <div class="run-row"><span>Services</span><b>web · worker · postgres (+ caddy)</b></div>
            <div class="run-row"><span>Licence</span><b>AGPL-3.0</b></div>
            <div style="margin-top:10px"><button class="btn sm dark" style="width:100%" data-action="nav" data-view="architecture" id="rail-arch-btn">${ico("box", 14)} View architecture</button></div>
          </div>
          <div class="rail-card" id="rail-demo">
            <div class="rail-title">About this demo</div>
            <div class="rail-note" style="border-top:none;padding-top:0;margin-top:0">UI-only prototype for LUK-32, expanded after Anmol's video comments. Post data is the real X snapshot from Tara's 18 Dec export (2,031 posts, 19 creators). Onboarding, BYO Apify key, scraping console, four platform integrations, shared library and Docker architecture are simulated: no Apify call, no database write, no secret stored and no message sent.</div>
          </div>
        </aside>
      </div>
    </main>`;
  }

  // =====================================================================
  // v2 additions: onboarding, scraping console, run drawer, architecture
  // =====================================================================
  function obNext() {
    const o = state.ob;
    if (o.step === 2 && !(o.tested || o.keySkipped)) { o.tokenError = "Test your key first, or skip for now."; render(); return; }
    if (o.step >= 4) { finishOnboarding(); return; }
    o.step = Math.min(4, o.step + 1); o.tokenError = ""; render({ scroll: "top" });
  }
  function obBack() { if (state.ob.step > 1) { state.ob.step -= 1; state.ob.tokenError = ""; render({ scroll: "top" }); } }
  function finishOnboarding() {
    state.onboarded = true;
    state.settings.budget = state.ob.budget;
    state.settings.time = state.ob.time;
    state.settings.maxPosts = state.ob.maxPosts;
    state.view = "scraping";
    toast("Workspace ready · first scrape queued (demo)");
    startDemoRun("Setup");
    render({ scroll: "top" });
  }
  function renderOnboarding() {
    const o = state.ob;
    const steps = [
      ["Welcome", "Your own creator discovery engine."],
      ["Connect Apify", "Bring your own Apify key."],
      ["Platforms & creators", "Every platform in one workspace."],
      ["Schedule & library", "Fresh posts every morning."],
    ];
    const subs = [
      "OpenEden finds the posts beating each creator's own median, across X, LinkedIn, Instagram and YouTube. Self-host it, own your data, bring your own Apify key.",
      "OpenEden runs on your Apify account, so you only pay for what you scrape. Paste a personal API token to connect the platform actors.",
      "Turn on the platforms you care about and pick the creators to track. X starts with the 19 creators already in your library.",
      "Pick a daily scrape time and a monthly cap, and decide whether to share public posts with the OpenEden Library. Everything can be changed later.",
    ];
    const points = [
      ["Outliers, not noise.", "Every post is scored against that creator's own median."],
      ["Open source, self-hosted.", "One docker compose up runs the web app, worker containers and Postgres."],
      ["Your keys stay yours.", "Apify tokens are encrypted on your instance; sharing public posts is opt-in."],
    ];
    let body = "";
    let foot = "";
    if (o.step === 1) {
      const roles = ["Founder / GTM", "Marketer", "Creator", "Engineer", "Investor / VC", "Other"];
      const goals = ["Find outlier posts", "Track competitors", "Source content ideas", "Grow my own account"];
      body = `<div class="ob-fields">
          <div><label class="ob-field-label" for="ob-workspace">Workspace name</label><input class="ob-input" id="ob-workspace" data-ob="workspace" value="${esc(o.workspace)}" placeholder="Your workspace" autocomplete="off"></div>
          <div><span class="ob-field-label">What describes you best?</span><div class="ob-choices" id="ob-roles">${roles.map((r) => `<button class="ob-choice ${o.role === r ? "active" : ""}" data-action="ob-choice" data-field="role" data-value="${esc(r)}">${esc(r)}</button>`).join("")}</div></div>
          <div><span class="ob-field-label">What do you want to do first?</span><div class="ob-choices" id="ob-goals">${goals.map((g) => `<button class="ob-choice ${o.goal === g ? "active" : ""}" data-action="ob-choice" data-field="goal" data-value="${esc(g)}">${o.goal === g ? ico("check", 13, 2.2) : ""}${esc(g)}</button>`).join("")}</div></div>
          <div class="ob-note-box">${ico("shield", 16)}<div><b style="color:rgba(255,255,255,.76);font-weight:500">Nothing is created until you finish.</b> This takes about two minutes. You can skip steps and edit everything later in Settings.</div></div>
        </div>`;
      foot = `<div class="foot-note">Step 1 of 4 · Workspace</div><div class="foot-left"><button class="ob-btn primary" data-action="ob-next" id="ob-next">Continue ${ico("arrowRight", 16)}</button></div>`;
    } else if (o.step === 2) {
      const tested = o.tested;
      const tokenVal = tested ? "apify_api_" + "•".repeat(18) + (o.token.slice(-4) || "9c21") : o.token;
      body = `<div class="ob-fields">
          <div>
            <label class="ob-field-label" for="ob-token">Apify API token</label>
            <div class="ob-input-wrap">
              <input class="ob-input" id="ob-token" type="${tested || !o.tokenShown ? "password" : "text"}" data-ob="token" value="${esc(tested ? tokenVal : o.token)}" placeholder="apify_api_…" autocomplete="off" spellcheck="false" ${tested ? "readonly" : ""}>
              <div class="ob-input-trail">${!tested ? `<button class="ob-mini-btn" data-action="ob-toggle-keyvis" id="ob-keyvis" title="Show or hide key">${ico(o.tokenShown ? "eyeOff" : "eye", 14)}</button>` : `<button class="ob-mini-btn" data-action="ob-replace-key" id="ob-replace-key">Replace</button>`}</div>
            </div>
            <div class="ob-help">Where to find it: <b style="color:rgba(255,255,255,.66);font-weight:500">Apify Console → Settings → API &amp; Integrations → Personal API token</b>. Create a token and paste it here.</div>
            ${o.tokenError ? `<div class="validation" style="color:#ffb0a0;font-size:12.5px;margin-top:8px;display:flex;align-items:center;gap:6px">${ico("alert", 14)} ${esc(o.tokenError)}</div>` : ""}
          </div>
          <div class="ob-connect-row">
            <button class="ob-btn outline" data-action="ob-test-token" id="ob-test">${tested ? ico("rotate", 15) + "Test again" : ico("zap", 15) + "Test connection"}</button>
            <span class="ob-help" style="margin:0">${tested ? "Connected to Apify · demo account" : "Checks the token with Apify before saving. Demo: any value works."}</span>
          </div>
          ${tested ? `<div class="ob-result ok" id="ob-test-result"><span class="ob-result-ico">${ico("check", 16, 2.4)}</span><div><div class="ob-result-title">Connected · ${esc(o.account || "@anmol-demo · Apify Free plan")}</div><div class="ob-result-sub">Key ${esc("••••" + (o.token.slice(-4) || "9c21"))} verified. Stored encrypted on this instance.</div></div></div>` : ""}
          <div><span class="ob-field-label">Monthly budget cap</span><div class="ob-budget-row"><div class="stepper" style="height:40px"><button data-action="ob-budget-step" data-delta="-1">−</button><span class="val">$${o.budget}</span><button data-action="ob-budget-step" data-delta="1">+</button></div><span class="ob-help" style="margin:0">Runs stop before they exceed this cap, using Apify's reported run cost. Demo default: $5.</span></div></div>
          <div class="ob-note-box">${ico("lock", 16)}<div><b style="color:rgba(255,255,255,.76);font-weight:500">Encrypted at rest.</b> Your token is sealed with AES-256-GCM on your own instance and only decrypted inside a worker when a run starts. It never reaches the shared library, your lists or another workspace.</div></div>
        </div>`;
      foot = `<div class="foot-left"><button class="ob-btn ghost" data-action="ob-back" id="ob-back">Back</button></div><div class="foot-left"><button class="ob-btn ghost" data-action="ob-skip-key" id="ob-skip">Skip for now</button><button class="ob-btn primary" data-action="ob-next" id="ob-next" ${tested || o.keySkipped ? "" : "disabled"}>Continue ${ico("arrowRight", 16)}</button></div>`;
    } else if (o.step === 3) {
      const platformCards = PLATFORM_ORDER.map((k) => {
        const p = PLATFORMS[k]; const on = !!o.platforms[k];
        return `<button class="ob-platform ${on ? "on" : ""}" data-action="ob-toggle-platform" data-key="${k}" id="ob-platform-${k}">
          <div class="ob-platform-top"><span class="ob-platform-logo">${brandIco(p.icon, 17)}</span><div><div class="ob-platform-name">${p.name}</div><div class="ob-platform-meta">${on ? "Tracked via Apify · connected" : "Off"}</div></div><span class="ob-checkbox">${ico("check", 13, 2.8)}</span></div>
          <div class="ob-platform-actor"><span>${p.actor}</span><b>${p.price}/1k</b></div>
        </button>`;
      }).join("");
      const chips = state.creators.map((c) => {
        const on = o.selected.includes(c.handle);
        return `<button class="ob-creator-chip ${on ? "on" : ""}" data-action="ob-toggle-creator" data-handle="${esc(c.handle)}"><img src="${c.avatar}" alt="">@${esc(c.handle)}${on ? ico("check", 11, 2.4) : ""}</button>`;
      }).join("");
      const allOn = o.selected.length === state.creators.length;
      const addedLib = LIBRARY_CREATORS.filter((l) => o.libraryAdded.includes(l.id));
      body = `<div class="ob-fields ob-step3">
          <div><div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><span class="ob-field-label" style="margin:0">Platforms</span><span class="ob-help" style="margin:0">All four integrations ship together · Apify actor prices per 1,000 results</span></div><div class="ob-platform-grid" id="ob-platforms">${platformCards}</div></div>
          <div>
            <div class="ob-creators-head"><span class="lbl">Creators to track on X</span><span class="cnt"><b style="color:#ECEEEC;font-weight:500">${o.selected.length}</b> of ${state.creators.length} selected · <button class="int-link" data-action="ob-select-creators" data-value="${allOn ? "none" : "all"}" id="ob-select-all" style="font-size:12px">${allOn ? "Clear all" : "Select all"}</button></span></div>
            <div class="ob-creator-chips" id="ob-creator-chips">${chips}</div>
            <div class="ob-add-row"><input class="ob-input" id="ob-add-handle" data-ob="addHandle" value="${esc(o.addHandle)}" placeholder="Add a creator: @handle or profile URL" autocomplete="off"><button class="ob-btn outline" data-action="ob-add-handle" id="ob-add-handle-btn">${ico("plus", 15)} Add</button></div>
            ${o.creatorsError ? `<div class="validation" style="color:#ffb0a0;font-size:12.5px;margin-top:8px;display:flex;align-items:center;gap:6px">${ico("alert", 14)} ${esc(o.creatorsError)}</div>` : ""}
          </div>
          <div class="ob-lib-strip" id="ob-library-strip">
            <div class="ob-lib-strip-left">
              <span class="ob-lib-strip-ico">${ico("globe", 16)}</span>
              <div><div class="ob-lib-strip-title">Or pull creators from the OpenEden Library</div><div class="ob-lib-strip-sub">Add public posts and metrics other instances already collected. Demo index: ${LIBRARY_CREATORS.length} sample creators across X, LinkedIn, Instagram and YouTube.</div></div>
            </div>
            <button class="ob-btn outline" data-action="ob-open-library" id="ob-open-library">${ico("search", 14)} Browse library</button>
          </div>
          ${addedLib.length ? `<div class="ob-lib-added" id="ob-lib-added">
            <span class="ob-lib-added-lbl">Added from Library</span>
            ${addedLib.map((l) => `<span class="ob-lib-chip" id="ob-lib-chip-${l.id}">${brandIco(PLATFORMS[l.platform].icon, 12)} ${esc(l.name)} · ${esc(PLATFORMS[l.platform].short)} <button data-action="ob-remove-library" data-id="${l.id}" aria-label="Remove ${esc(l.name)}">×</button></span>`).join("")}
          </div>` : ""}
          <div class="ob-note-box">${ico("info", 16)}<div>Creating an account on another platform is easy: after setup, paste its profile URL in Creators. OpenEden picks the matching Apify actor for that platform and adds it to the same daily queue.</div></div>
        </div>`;
      foot = `<div class="foot-left"><button class="ob-btn ghost" data-action="ob-back" id="ob-back">Back</button></div><div class="foot-left"><button class="ob-btn primary" data-action="ob-next" id="ob-next">Continue ${ico("arrowRight", 16)}</button></div>`;
    } else {
      const onNames = PLATFORM_ORDER.filter((k) => o.platforms[k]).map((k) => PLATFORMS[k].short);
      const segBtn = (field, val, label) => `<button class="ob-choice ${String(o[field]) === String(val) ? "active" : ""}" data-action="ob-set" data-field="${field}" data-value="${val}">${label}</button>`;
      const keyLabel = o.tested ? `Connected · key ••••${esc(o.token.slice(-4) || "9c21")}` : (o.keySkipped ? "Skipped · connect later in Scraping" : "Not tested");
      const firstRunPosts = o.selected.length * o.maxPosts;
      const firstRunCost = (firstRunPosts * 0.0003 + 0.006).toFixed(2);
      body = `<div class="ob-fields">
          <div class="ob-time-grid">
            <div><span class="ob-field-label">Daily scrape time</span><div class="ob-choices" id="ob-times">${["05:00", "06:00", "07:00", "09:00"].map((t) => segBtn("time", t, t)).join("")}</div></div>
            <div><span class="ob-field-label">Max new posts per creator / run</span><div class="ob-choices" id="ob-maxposts">${[[100, "100"], [200, "200"], [500, "500"]].map(([v, l]) => segBtn("maxPosts", v, l)).join("")}</div></div>
          </div>
          <div class="ob-note-box" style="padding:10px 13px">${ico("clock", 15)}<div>Timezone <b style="color:rgba(255,255,255,.74);font-weight:500">Asia/Kolkata (IST)</b> · first run starts as soon as you finish. Only new posts are fetched after that.</div></div>
          <div class="ob-toggle-row" id="ob-library-row">
            <div><div class="tt">Contribute public posts to the OpenEden Library</div><div class="ts">Share only public post text, metrics, media links, author info and timestamps, tagged with the scraper actor. No keys, lists, notes or workspace data. Every instance can read the shared index, so creator coverage grows for everyone.</div></div>
            <button class="toggle ${o.contribute ? "on" : ""}" data-action="ob-toggle-contribute" id="ob-contribute-toggle" aria-pressed="${o.contribute ? "true" : "false"}"><span class="knob"></span></button>
          </div>
          <div class="ob-summary" id="ob-summary">
            <div class="ob-sum-row"><span>Platforms</span><b>${onNames.length ? onNames.join(", ") : "None selected"} · via Apify</b></div>
            <div class="ob-sum-row"><span>Creators</span><b>${o.selected.length} on X${o.libraryAdded.length ? ` · ${o.libraryAdded.length} from OpenEden Library` : ""}${onNames.length > 1 ? ` · other platforms ready` : ""}</b></div>
            <div class="ob-sum-row"><span>Apify key</span><b>${keyLabel}</b></div>
            <div class="ob-sum-row"><span>Schedule</span><b>${o.time} IST daily · up to ${o.maxPosts} posts per creator</b></div>
            <div class="ob-sum-row"><span>Monthly cap</span><b>$${o.budget}.00 · stop at cap</b></div>
            <div class="ob-sum-row"><span>Shared library</span><b>${o.contribute ? "Contributing public posts" : "Off"}</b></div>
          </div>
          <div class="ob-help" style="margin-top:2px">First X run: up to ${fmtInt(firstRunPosts)} posts, about $${firstRunCost} at $0.30 per 1,000 + $0.006 start. Later runs only fetch new posts. Demo estimate, not a bill.</div>
        </div>`;
      foot = `<div class="foot-left"><button class="ob-btn ghost" data-action="ob-back" id="ob-back">Back</button></div><div class="foot-left"><button class="ob-btn primary" data-action="ob-finish" id="ob-finish">${ico("zap", 15)} Start first scrape</button></div>`;
    }
    return `<div class="onboard" id="onboarding">
      <div class="ob-top">
        <div class="ob-brand"><span class="sb-brand-mark">${brandIco("leaf", 16)}</span><span class="ob-brand-name">OpenEden</span><span class="ob-brand-tag">Open source · self-hosted</span></div>
        <div class="ob-top-right"><span>Already set up? <button class="ob-skip" data-action="ob-skip-all" id="ob-skip-all" style="display:inline;padding:4px 6px;color:#a9c8f3">Skip to app</button></span></div>
      </div>
      <div class="ob-wrap">
        <div class="ob-left">
          <div class="ob-eyebrow">Step ${o.step} of 4 · ${steps[o.step - 1][0]}</div>
          <h1 class="ob-title">${steps[o.step - 1][1]}</h1>
          <p class="ob-sub">${subs[o.step - 1]}</p>
          <div class="ob-steps" id="ob-steps">
            ${steps.map((s, i) => { const n = i + 1; const cls = n === o.step ? "active" : (n < o.step ? "done" : ""); return `<div class="ob-step ${cls}"><span class="ob-step-num">${n < o.step ? ico("check", 12, 2.6) : n}</span>${s[0]}</div>`; }).join("")}
          </div>
          <div class="ob-points">${points.map(([b, t]) => `<div class="ob-point">${ico("check", 14, 2.2)}<div><b>${b}</b> ${t}</div></div>`).join("")}</div>
        </div>
        <div class="ob-card" id="ob-card">
          <div class="ob-card-head"><div class="ob-card-kicker">${steps[o.step - 1][0]}</div><h2 class="ob-card-title">${["Welcome to OpenEden", "Connect your Apify account", "Choose platforms and creators", "Set your schedule"][o.step - 1]}</h2><p class="ob-card-sub">${[
            "A clean workspace for the creators you track and the posts that break out. Tell us a little about you first.",
            "OpenEden uses Apify actors to collect public posts. Your token is stored encrypted on this instance and only used for runs you start.",
            "All four platform integrations are built in. Toggle what you want on and pick the creators to track on X.",
            "OpenEden wakes up on your schedule and brings back only new posts. Choose how much it can spend and whether to share public posts."
          ][o.step - 1]}</p></div>
          ${body}
          <div class="ob-card-foot">${foot}</div>
        </div>
      </div>
    </div>`;
  }

  // ---------- scraping console ----------
  function demoSpend() { return state.runs.reduce((a, r) => a + (r.cost || 0), 0); }
  function runPill(r) {
    if (r.status === "running") return `<span class="run-pill run"><span class="sp">${ico("spinner", 11, 2.4)}</span>Running ${r.progress || 0}%</span>`;
    if (r.status === "failed") return `<span class="run-pill err">${ico("alert", 11)} Failed</span>`;
    if (r.status === "partial") return `<span class="run-pill warn">${ico("alert", 11)} Completed with notes</span>`;
    return `<span class="run-pill ok">${ico("check", 11, 2.6)} Succeeded</span>`;
  }
  function runTimeline(r) {
    const lines = [];
    const t = (lvl, text) => lines.push({ lvl, text });
    if (r.status === "running") {
      t("info", "Worker-1 picked up job · token decrypted in memory only");
      t("info", "Apify actor started · altimis/scweet · max 200 posts per creator");
      t("info", r.progress >= 50 ? "Normalizing posts · scoring against creator medians" : "Waiting for first dataset items…");
    } else if (r.trigger === "Import") {
      t("info", "Imported Tara's Dec 18 X export · 2,031 posts · 19 creators");
      t("info", "Verified media URLs · 922 images, 116 MP4s; 175 posts flagged missing media");
      t("info", "Outlier scores computed · views ÷ creator median views");
      t("warn", "830 replies kept in library but hidden from Discover");
      t("ok", "Done · 2,031 posts · $0.72 · 41m 20s");
    } else {
      t("info", "Scheduler fired · worker-1 · daily 06:00 IST");
      t("info", "Apify actor started · altimis/scweet · 200 posts max per creator");
      t("info", "Resolved 19 X handles · fetching newest posts since last run");
      if (r.status === "partial") t("warn", "2 of 19 creators returned fewer posts than requested · retried once");
      t("info", "Normalized posts · recomputed medians and outlier scores");
      t("ok", `Done · ${r.fresh || r.posts} new posts · $${(r.cost || 0).toFixed(2)} · ${r.duration}`);
      if (state.ob.contribute) t("info", `${r.contributed || r.fresh || 0} public posts contributed to OpenEden Library`);
    }
    return lines;
  }
  function renderRunDrawer() {
    const r = state.runs.find((x) => x.id === state.activeRun);
    if (!r) return "";
    const running = r.status === "running";
    const p = PLATFORMS.x;
    const stageState = running ? "running" : (r.status === "failed" ? "failed" : "done");
    return `<div class="overlay drawer-overlay" id="drawer-overlay"><aside class="drawer run-drawer" id="run-drawer">
      <div class="drawer-head">
        <div><h2 class="drawer-title">Run ${esc(r.id)}</h2><div class="rd-top">${runPill(r)}<span class="pill gray">${esc(r.trigger)}</span><span class="rd-id">${esc(r.started)}</span></div></div>
        <button class="close-x" data-action="close-drawer" title="Close">${ico("x", 16)}</button>
      </div>
      <div class="drawer-body">
        <div class="rd-stats">
          <div class="rd-stat"><div class="v">${fmtInt(r.creators)}</div><div class="k">Creators</div></div>
          <div class="rd-stat"><div class="v">${r.posts ? fmtInt(r.posts) : "…"}</div><div class="k">Posts fetched</div></div>
          <div class="rd-stat"><div class="v">${r.fresh ? fmtInt(r.fresh) : "…"}</div><div class="k">New posts</div></div>
          <div class="rd-stat"><div class="v">$${(r.cost || 0).toFixed(2)}</div><div class="k">Apify spend</div></div>
        </div>
        ${running ? `<div class="rd-progress"><div class="lbl"><span>${esc(r.stage || "Running…")}</span><span>${r.progress || 0}%</span></div><div class="bar"><i style="width:${r.progress || 5}%"></i></div></div>` : ""}
        <div class="drawer-section-title">Platforms</div>
        <div class="rd-step"><span class="int-logo" style="width:30px;height:30px">${brandIco(p.icon, 15)}</span><div><div class="nm">${p.name}</div><div class="sub">${p.actor} · ${r.creators} creators</div></div><div class="right">${fmtInt(r.posts)} posts<br>$${(r.cost || 0).toFixed(2)}</div>${running ? `<span class="sp" style="margin-left:8px;color:#b6d1f6">${ico("spinner", 15, 2.2)}</span>` : `<span style="margin-left:8px;color:#8fe2b8">${ico("check", 15, 2.4)}</span>`}</div>
        ${r.note ? `<div class="rail-note" style="border-top:none;padding-top:4px;margin-top:2px">${esc(r.note)}</div>` : ""}
        ${state.ob.contribute ? `<div class="rd-step"><span class="int-logo" style="width:30px;height:30px;color:#8fe2b8">${ico("globe", 15)}</span><div><div class="nm">OpenEden Library</div><div class="sub">Opt-in · public posts + metrics only</div></div><div class="right">${r.contributed ? fmtInt(r.contributed) + " contributed" : "waiting"}</div></div>` : ""}
        <div class="drawer-section-title">Live log</div>
        <div class="rd-log" id="run-log">${runTimeline(r).map((l) => `<div><span class="t">${running ? "now" : "log"}</span><span class="${l.lvl}">${esc(l.text)}</span></div>`).join("")}</div>
        <div class="rail-note">Demo run detail. Real runs poll Apify's actor run status, store dataset items idempotently by post ID and record Apify's usageTotalUsd as the cost.</div>
      </div>
      <div class="drawer-foot"><div class="rd-actions"><button class="btn sm dark" data-action="close-drawer">Close</button><button class="btn sm primary" data-action="run-scrape" ${running ? "disabled" : ""}>${ico("refresh", 14)} Run again</button></div></div>
    </aside></div>`;
  }
  function renderScraping() {
    const runs = state.runs;
    const spend = demoSpend();
    const budget = state.settings.budget || 5;
    const pct = Math.min(100, Math.round(spend / budget * 100));
    const tracked = state.creators.filter((c) => !c.pending && c.tracking).length;
    const anyRunning = runs.some((r) => r.status === "running");
    const cards = PLATFORM_ORDER.map((k) => {
      const p = PLATFORMS[k]; const on = !!state.ob.platforms[k];
      const creators = k === "x" ? tracked : p.creators;
      const posts = k === "x" ? state.posts.length : p.posts;
      return `<article class="int-card ${on ? "" : "off"}" id="int-card-${k}">
        <div class="int-top"><span class="int-logo">${brandIco(p.icon, 17)}</span><div><div class="int-name">${p.name}</div><div class="int-status ${on ? "" : "off"}"><i></i>${on ? "Connected" : "Off"}</div></div><button class="toggle sm ${on ? "on" : ""}" data-action="sc-toggle-platform" data-key="${k}" aria-label="Toggle ${p.name}"><span class="knob"></span></button></div>
        <div class="int-actor" title="${p.actor}">${p.actor}</div>
        <div class="int-meta"><span><b>${p.price}</b> / ${p.unit}</span></div>
        <div class="int-meta" style="margin-top:4px"><span><b>${creators}</b> creators · <b>${fmtInt(posts)}</b> posts</span></div>
        <div class="int-foot"><span title="Fallback: ${p.fallback}">${on ? "Daily" : "Paused"}</span><button class="int-link" data-action="open-actor-config" data-platform="${k}" id="configure-actor-${k}">Configure ${ico("chevronRight", 12)}</button></div>
      </article>`;
    }).join("");
    const rows = runs.map((r) => `<tr data-action="open-run" data-id="${r.id}" id="run-row-${r.id}">
      <td><span class="rid">${esc(r.id)}</span><div class="sub">${r.trigger === "Import" ? "Snapshot import" : r.trigger === "Setup" ? "First run" : "Daily refresh"}</div></td>
      <td>${esc(r.started)}${r.status === "running" ? `<div class="run-progress"><i style="width:${r.progress || 5}%"></i></div>` : ""}</td>
      <td>${esc(r.trigger)}</td>
      <td><span style="display:inline-flex;gap:5px;align-items:center">${r.platforms.map((k) => `<span title="${PLATFORMS[k].name}" style="display:inline-flex;color:rgba(255,255,255,.72)">${brandIco(PLATFORMS[k].icon, 14)}</span>`).join("")}</span></td>
      <td class="num">${fmtInt(r.creators)}</td>
      <td class="num">${r.status === "running" && !r.posts ? "…" : fmtInt(r.posts)}</td>
      <td class="num">$${(r.cost || 0).toFixed(2)}</td>
      <td class="num">${esc(r.duration)}</td>
      <td>${runPill(r)}</td>
    </tr>`).join("");
    return `<main class="page" id="page-scraping">
      <div class="scrape-head">
        <div><h1>Scraping</h1><p>Real runs on your own Apify account: four platform integrations, one daily queue, every cost in view.</p></div>
        <div class="scrape-head-actions"><span class="arch-badge" style="height:34px">${ico("server", 14)} Worker online</span><button class="btn sm dark" data-action="nav" data-view="architecture" id="scrape-arch-link">${ico("box", 15)} Architecture</button><button class="btn sm primary" data-action="run-scrape" id="run-now-btn" ${anyRunning ? "disabled" : ""}>${ico("refresh", 15)} ${anyRunning ? "Run in progress…" : "Run now"}</button></div>
      </div>
      <div class="scrape-stats">
        <div class="scrape-stat"><div class="k">${ico("users", 13)} Tracked creators</div><div class="v">${tracked}</div><div class="s">X · ${tracked} tracked · 3 more platforms ready</div></div>
        <div class="scrape-stat"><div class="k">${ico("database", 13)} Posts in this workspace</div><div class="v">${fmtInt(state.posts.length)}</div><div class="s">Real 18 Dec snapshot · deduped by post ID</div></div>
        <div class="scrape-stat"><div class="k">${ico("zap", 13)} Spend this month</div><div class="v">$${spend.toFixed(2)} <span style="font-size:13px;font-weight:450;color:rgba(255,255,255,.4)">of $${budget.toFixed(2)}</span></div><div class="usage-bar"><div class="usage-fill" style="width:${Math.max(4, pct)}%"></div></div><div class="s">${pct}% of cap · demo usage · stop at cap on</div></div>
        <div class="scrape-stat"><div class="k"><span class="live-dot"></span> Next run</div><div class="v">${state.settings.time} <span style="font-size:15px;font-weight:450;color:rgba(255,255,255,.45)">IST</span></div><div class="s">Tomorrow · daily · worker containers ready</div></div>
      </div>
      <div class="scrape-section-head"><h2>Platform integrations</h2><span class="hint">Apify actors · pay per result · billed to your key</span></div>
      <div class="int-grid" id="int-grid">${cards}</div>
      <div class="scrape-section-head"><h2>Runs</h2><span class="hint">Click a run for the live log, per-creator steps and cost</span></div>
      <div class="runs-card" id="runs-card"><table class="runs-table" id="runs-table">
        <thead><tr><th>Run</th><th>Started</th><th>Trigger</th><th>Platform</th><th>Creators</th><th>Posts</th><th>Spend</th><th>Duration</th><th>Status</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="scrape-bottom">
        <section class="scrape-panel" id="scrape-connection">
          <div class="sp-head"><span class="ico">${ico("key", 15)}</span><h3>Apify connection</h3><span class="pill green" style="margin-left:auto">${state.ob.tested || state.ob.keySkipped ? "Encrypted · connected" : "Demo key"}</span></div>
          <p class="sp-sub">Your workspace's own token. Encrypted at rest, only decrypted in the worker when a run starts.</p>
          <div class="key-line">${ico("lock", 13)} <span>apify_api_••••••••••••${esc((state.ob.token || "demo7f3a9c21").slice(-4))}</span><span class="last4">demo</span><span class="spacer"></span><button class="btn xs dark" data-action="test-apify" id="test-apify-btn">Test</button><button class="btn xs dark" data-action="open-apify-key" id="replace-key-btn">Replace key</button></div>
          <div class="sp-row" style="margin-top:10px"><span>Monthly cap</span><b>$${budget.toFixed(2)} · stop when reached</b></div>
          <div class="sp-row"><span>Primary actors</span><b>Scweet · HarvestAPI · sones · YouTube channel scraper</b></div>
          <div class="sp-row"><span>Apify usage source</span><b>usageTotalUsd per actor run</b></div>
        </section>
        <section class="scrape-panel" id="scrape-library">
          <div class="sp-head"><span class="ico">${ico("globe", 15)}</span><h3>Shared library contribution</h3><button class="toggle sm ${state.ob.contribute ? "on" : ""}" data-action="sc-toggle-contribute" id="library-toggle" style="margin-left:auto"><span class="knob"></span></button></div>
          <p class="sp-sub">Opt-in. Public posts and metrics are upserted into the OpenEden Library so every instance sees creators sooner.</p>
          <div class="lib-stat-row"><div class="lib-stat"><div class="v">${fmtInt(state.posts.length)}</div><div class="k">posts contributed from here (demo)</div></div><div class="lib-stat"><div class="v">${state.ob.contribute ? "On" : "Off"}</div><div class="k">contribution</div></div></div>
          <div class="lib-note">Keyed by platform + post ID. Latest metrics win, first-seen is kept. Only public post data, author profile snapshot and actor provenance leave your instance, never keys, lists, notes or emails.</div>
        </section>
      </div>
      <div class="demo-note-line">${ico("info", 14)} <span>Demo console: runs, costs, keys and worker progress are simulated from fixture data. No Apify call is made and no data leaves this page.</span></div>
    </main>`;
  }
  function startDemoRun(trigger) {
    const id = "RUN-" + (state.runSeq++);
    const n = state.creators.filter((c) => !c.pending).length || 19;
    const run = { id, started: "Just now", trigger: trigger || "Manual", duration: "—", status: "running", posts: 0, fresh: 0, cost: 0, creators: n, contributed: 0, platforms: ["x"], progress: 8, stage: "Queued on worker-1" };
    state.runs.unshift(run);
    const tick = () => { if (state.view === "scraping" || (state.drawer === "run" && state.activeRun === id)) render(); };
    setTimeout(() => { if (run.status === "running") { run.progress = 62; run.posts = 31; run.stage = "Fetching newest posts · 19 creators via altimis/scweet"; tick(); } }, 1200);
    setTimeout(() => {
      if (run.status === "running") {
        run.status = "succeeded"; run.progress = 100; run.posts = 47; run.fresh = 47; run.cost = 0.02; run.duration = "2m 48s"; run.contributed = state.ob.contribute ? 47 : 0; run.stage = "Finished";
        tick(); if (state.view === "scraping") toast("Run finished · 47 new posts · $0.02 (demo)");
      }
    }, 2800);
    return run;
  }

  // ---------- actor config modal ----------
  function renderActorConfigModal() {
    const a = state.actorConfig; const p = PLATFORMS[a.platform]; if (!p) return "";
    const row = (slug, label, desc, price) => `<div class="ac-actor-row ${a.actor === slug ? "on" : ""}" data-action="actor-pick" data-slug="${slug}" id="actor-${slug.replace(/[^a-z0-9]+/gi, "-")}"><span class="ac-radio"></span><div><div class="ac-actor-name">${slug}</div><div class="ac-actor-meta"><b style="color:rgba(255,255,255,.72);font-weight:500">${label}</b> · ${desc}</div></div><span class="ac-actor-price">${price}</span></div>`;
    return `<div class="overlay" id="modal-overlay"><div class="modal medium" id="actor-config-modal" role="dialog" aria-modal="true">
      <div class="modal-head"><div><h2 class="modal-title">${p.name} integration</h2><div class="modal-sub">Choose which Apify actor the worker calls for this platform.</div></div><button class="close-x" data-action="close-modal">${ico("x", 16)}</button></div>
      <div class="modal-body">
        <div class="field-block"><label>Primary actor</label>
          ${row(p.actor, "Recommended", p.note, p.price + " / " + p.unit)}
          ${row(p.fallback, "Fallback", "Same normalized fields; switch if the primary is rate-limited or you prefer it.", "—")}
        </div>
        <div class="field-block"><label>Handle format</label><div class="text-input" style="display:flex;align-items:center;color:#aeb3bc;font-size:13px">${p.handleHint}</div></div>
        <div class="ob-note-box">${ico("info", 16)}<div>The worker resolves each tracked creator to this platform, runs the actor with your encrypted token, then maps the dataset into the canonical post + metrics tables so outlier scoring is identical across platforms.</div></div>
      </div>
      <div class="modal-foot"><span class="modal-sub" style="margin:0">Stored per workspace · demo only</span><div class="mf-right"><button class="btn sm ghost" data-action="close-modal">Cancel</button><button class="btn sm primary" data-action="actor-save" id="actor-save">Save actor</button></div></div>
    </div></div>`;
  }

  // ---------- OpenEden Library pull modal (onboarding) ----------
  function renderLibraryModal() {
    const o = state.ob;
    const q = (o.libraryQuery || "").trim().toLowerCase();
    const plat = o.libraryPlatform || "all";
    const rows = LIBRARY_CREATORS.filter((l) => (plat === "all" || l.platform === plat) && (!q || (l.name + " " + l.handle + " " + PLATFORMS[l.platform].short).toLowerCase().includes(q)));
    const tabs = ["all", "x", "linkedin", "instagram", "youtube"].map((k) => `<button class="lib-tab ${plat === k ? "active" : ""}" data-action="ob-lib-platform" data-platform="${k}" id="lib-tab-${k}">${k === "all" ? "All" : esc(PLATFORMS[k].short)}</button>`).join("");
    const list = rows.length ? rows.map((l) => {
      const on = o.libraryAdded.includes(l.id); const p = PLATFORMS[l.platform];
      return `<div class="lib-row" data-lib-row="${l.id}" id="lib-row-${l.id}">
        <span class="lib-plat lib-plat-${l.platform}">${brandIco(p.icon, 17)}</span>
        <div class="lib-who"><div class="lib-name">${esc(l.name)}</div><div class="lib-handle">@${esc(l.handle)} · ${esc(p.short)} · ${esc(p.actor)}</div></div>
        <div class="lib-stat"><b>${fmtNum(l.followers)}</b><span>followers</span></div>
        <div class="lib-stat"><b>${fmtInt(l.posts)}</b><span>public posts</span></div>
        <div class="lib-stat lib-stat-contrib"><b>${l.contributors} instances</b><span>contributed · ${esc(l.updated)}</span></div>
        <button class="btn sm ${on ? "" : "primary"}" data-action="ob-lib-toggle" data-id="${l.id}" id="lib-add-${l.id}">${on ? ico("check", 13) + " Added" : ico("plus", 13) + " Add"}</button>
      </div>`;
    }).join("") : `<div class="lib-empty" id="lib-empty">${ico("search", 18)}<div>No demo Library creators match that filter.</div><span>Clear the search or pick another platform to see the ${LIBRARY_CREATORS.length} sample entries.</span></div>`;
    const n = o.libraryAdded.length;
    return `<div class="overlay" id="modal-overlay"><div class="modal wide" id="library-modal" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div><h2 class="modal-title">Pull from the OpenEden Library</h2><div class="modal-sub">Demo entries only. In production this reads real creators and public posts contributed by opted-in instances; no Apify run is needed for history already in the Library.</div></div>
        <button class="close-x" data-action="close-modal" id="library-modal-close">${ico("x", 17)}</button>
      </div>
      <div class="modal-body">
        <div class="lib-toolbar">
          <div class="lib-search"><span>${ico("search", 14)}</span><input id="lib-search" data-input="obLibraryQuery" value="${esc(o.libraryQuery || "")}" placeholder="Search Library creators, handles or platforms…" autocomplete="off" spellcheck="false"></div>
          <div class="lib-tabs" id="lib-tabs">${tabs}</div>
        </div>
        <div class="lib-list" id="lib-list">${list}</div>
        <div class="ob-note-box" style="margin-top:12px">${ico("shield", 16)}<div><b style="color:rgba(255,255,255,.76);font-weight:500">Public data only.</b> Library rows include public posts, metrics and public profile info with provider provenance. Keys, lists, notes, emails and private workspace data never enter the Library.</div></div>
      </div>
      <div class="modal-foot">
        <span class="modal-sub" style="margin:0" id="lib-added-count">${n ? `${n} creator${n === 1 ? "" : "s"} selected for scraping` : "Pick creators to add to your scraping queue"}</span>
        <div class="mf-right"><button class="btn sm ghost" data-action="close-modal">Cancel</button><button class="btn sm primary" data-action="ob-lib-done" id="lib-add-done">${n ? `${ico("plus", 13)} Add ${n} to scraping` : "Done"}</button></div>
      </div>
    </div></div>`;
  }

  // ---------- architecture ----------
  function renderArchitecture() {
    const actorRows = PLATFORM_ORDER.map((k) => `<div class="arch-actor">${brandIco(PLATFORMS[k].icon, 13)}<span class="slug">${PLATFORMS[k].actor}</span><span class="pr">${PLATFORMS[k].price}/1k</span></div>`).join("");
    const why = [
      ["database", "Postgres for everything", "One database holds <b>creators, posts, metrics, outlier scores, lists, runs and the job queue</b>. JSONB keeps each platform's raw payload, full-text search needs no extra service and pgvector is ready for semantic search later."],
      ["server", "Workers wait, Postgres queues", "Scrapes take minutes, so the web app only <b>queues a pg-boss job in Postgres</b>. Worker containers own retries, backoff, daily cron and one-active-run locks. No Redis to operate, and scale with <b>docker compose up --scale worker=3</b>."],
      ["key", "Bring your own Apify key", "Each workspace pastes its own token. It is <b>encrypted with AES-256-GCM</b> from an instance master key, tested on save, and decrypted only inside the worker. Before a run the worker <b>reserves budget under a lock</b> and passes maxTotalChargeUsd, then settles from Apify's usageTotalUsd."],
      ["globe", "Opt-in shared library", "Public posts and metrics are upserted to the hosted library by <b>platform + post ID</b>: latest metrics win, first-seen is kept. Instances pull changes since a cursor. Keys, lists, notes and emails never leave your instance; turn contribution off and it still reads."],
      ["box", "One command to self-host", "<b>docker compose up</b> pulls web, worker, Postgres and optional Caddy. No managed services, no cloud account: a laptop, a VPS or a homelab works. The app is <b>AGPL-3.0</b>; the SDK and schema are Apache-2.0."],
      ["layers", "Thin adapters, one schema", "X, LinkedIn, Instagram and YouTube each have one versioned adapter: resolve handle, call the chosen Apify actor, normalize. Everything downstream reads the <b>same post and metrics tables</b>, so a cheaper actor or a new platform is a small, contained change."],
    ].map(([i, t, b]) => `<article class="why-card"><div class="why-top"><span class="why-ico">${ico(i, 15)}</span><div class="why-title">${t}</div></div><div class="why-body">${b}</div></article>`).join("");
    return `<main class="page" id="page-architecture">
      <div class="arch-head">
        <h1>Architecture</h1>
        <p>How OpenEden becomes a real open-source product: one Docker Compose bundle, your Apify key, an optional shared library.</p>
        <div class="arch-badges"><span class="arch-badge">${ico("box", 13)} Next.js 15 · TypeScript</span><span class="arch-badge">${ico("database", 13)} Postgres 18 + pgvector</span><span class="arch-badge">${ico("activity", 13)} pg-boss job queue</span><span class="arch-badge">${ico("key", 13)} BYO Apify token</span><span class="arch-badge">${ico("shield", 13)} AGPL-3.0 · self-hostable</span></div>
      </div>
      <section class="arch-diagram" id="arch-diagram">
        <div class="arch-col">
          <div class="arch-stack">
            <div class="arch-stack-head"><span class="arch-svc-ico box" style="border-radius:8px">${ico("server", 15)}</span><span class="arch-stack-title">Your instance</span><span class="arch-stack-tag">docker compose up -d</span></div>
            <div class="arch-services">
              <div class="arch-svc web-svc"><div class="arch-svc-top"><span class="arch-svc-ico web">${ico("layers", 13)}</span><span class="arch-svc-name">web</span><span class="arch-svc-kind">:3000 · Next.js + API</span></div><div class="arch-svc-desc">UI, onboarding, feed, lists, settings and <b>/api/v1</b>. Better Auth with workspaces. Runs Drizzle migrations on boot.</div></div>
              <div class="arch-svc"><div class="arch-svc-top"><span class="arch-svc-ico worker">${ico("activity", 13)}</span><span class="arch-svc-name">worker</span><span class="arch-svc-kind">same image ×N</span></div><div class="arch-svc-desc">pg-boss jobs: daily scrape, Apify polling, normalization, outlier scoring, library sync.</div></div>
              <div class="arch-svc"><div class="arch-svc-top"><span class="arch-svc-ico db">${ico("database", 13)}</span><span class="arch-svc-name">postgres</span><span class="arch-svc-kind">:5432</span></div><div class="arch-svc-desc">Data + queue + full-text search + JSONB raw payloads + pgvector later. One store to back up.</div></div>
            </div>
            <div class="arch-stack-foot">${ico("box", 13)} volumes: pgdata · optional Caddy container for TLS · no Redis needed</div>
          </div>
        </div>
        <div class="arch-conn">
          <div class="arch-conn-group"><div class="arch-conn-label">HTTPS · encrypted token<br>per-workspace run</div><div class="arch-conn-line"></div></div>
          <div class="arch-conn-group"><div class="arch-conn-line"></div><div class="arch-conn-label">opt-in contribute<br>reads shared index</div></div>
        </div>
        <div class="arch-col">
          <div class="arch-box apify">
            <div class="arch-box-head"><span class="arch-svc-ico" style="color:#f0c986;background:rgba(232,194,109,.12)">${ico("cloud", 14)}</span><span class="arch-box-title">Apify Cloud · your account</span></div>
            <div class="arch-box-sub">Actors run on Apify's proxies with your token. Pay per result. The worker polls status and pulls dataset items.</div>
            <div class="arch-actor-list">${actorRows}</div>
            <div class="arch-stack-foot" style="margin-top:8px">${ico("key", 12)} token AES-256-GCM · cap from usageTotalUsd</div>
          </div>
          <div class="arch-box library">
            <div class="arch-box-head"><span class="arch-svc-ico" style="color:#8fe2b8;background:rgba(78,213,139,.12)">${ico("globe", 14)}</span><span class="arch-box-title">OpenEden Library · hosted</span></div>
            <div class="arch-box-sub">Shared public index that grows as instances scrape their own creators. No private workspace data.</div>
            <div class="arch-lib-stats">
              <div class="arch-lib-stat"><div class="v">Contribute</div><div class="k">opt-in outbox → POST /v1/contributions</div></div>
              <div class="arch-lib-stat"><div class="v">Pull</div><div class="k">GET /v1/changes?since= cursor</div></div>
            </div>
          </div>
        </div>
        <div class="arch-flow-note">${ico("refresh", 14)}<span><b>Daily flow:</b> scheduler → worker claims 19 creators → reserves budget under a lock → calls Apify with the workspace token → normalizes into Postgres → recomputes medians and outlier multiples → contributes public posts if opted in → Discover and badges update.</span></div>
      </section>
      <div class="scrape-section-head"><h2>Why these choices</h2><span class="hint">Built to self-host, scale and explain</span></div>
      <div class="why-grid" id="why-grid">${why}</div>
      <div class="deploy-strip" id="deploy-strip">
        <div class="deploy-code"><span class="c"># self-host in one command</span>
git clone https://github.com/<span class="g">openeden</span>/openeden &amp;&amp; cd openeden
cp .env.example .env   <span class="c"># set POSTGRES_PASSWORD, OPENEDEN_MASTER_KEY</span>
docker compose up -d   <span class="c"># web · worker · postgres · optional caddy</span></div>
        <div class="deploy-right"><b>AGPL-3.0 app · Apache-2.0 SDK + schema</b>Next.js + TypeScript · Postgres 18 · pg-boss · Better Auth<br>One repo, one lockfile, one compose file</div>
      </div>
      <div class="demo-note-line">${ico("info", 14)} <span>Architecture proposal for review, not built yet. This page is a UI mockup; the prototype has no backend, containers, database or real scraping.</span></div>
    </main>`;
  }


  // ---------- overlays: post modal, add creator, new list, configure drawer ----------
  function renderPostModal() {
    const p = getPost(state.modalPostId);
    if (!p) return "";
    const cr = creatorMap[p.handle] || {};
    const pct = pctLabel(p.topPct);
    const saved = isSaved(p.id);
    const picker = state.showSavePicker ? `<div class="save-picker" id="save-picker">
      <div class="pd-side-title" style="margin-top:0">Save to list</div>
      ${state.lists.map((l) => `<label class="save-list-row"><input type="checkbox" data-action="picker-toggle" data-list="${l.id}" data-post="${p.id}" ${l.posts.includes(p.id) ? "checked" : ""}><span>${esc(l.name)}${l.builtin ? " (built in)" : ""}</span><span class="slr-count">${l.posts.length}</span></label>`).join("")}
      <div class="new-list-inline"><input id="picker-new-list" data-input="newListForPost" value="${esc(state.newListForPost || "")}" placeholder="New list name…"><button class="btn xs" data-action="picker-create-list" data-post="${p.id}">Create &amp; add</button></div>
    </div>` : "";
    return `<div class="overlay" id="modal-overlay">
      <div class="modal wide" id="post-modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <div><h2 class="modal-title">Post detail</h2><div class="modal-sub">X (Twitter) · collected in the 18 Dec 2026 snapshot</div></div>
          <button class="close-x" data-action="close-modal" id="post-modal-close">${ico("x", 17)}</button>
        </div>
        <div class="modal-body">
          <div class="pd-grid">
            <div class="pd-left">
              <div class="pd-post-head">
                <img class="avatar lg" src="${cr.avatar}" alt="">
                <div><button class="post-name" style="font-size:17px" data-action="open-creator" data-handle="${cr.handle}">${esc(cr.name || p.creatorName)}${cr.verified ? `<span class="verified">${VERIFIED}</span>` : ""}</button><div class="post-sub" style="font-size:13.5px">@${esc(cr.handle)} · ${fmtDate(p.postedAt)} · ${relTime(p.postedAt)} ago</div></div>
                <span class="platform-mark" style="margin-left:auto">${brandIco("x", 18)}</span>
              </div>
              <div class="post-text" id="pd-text">${linkify(esc(p.text))}</div>
              ${p.media ? `<div style="margin-top:14px">${mediaHtml(p)}</div>` : ""}
              <div class="pd-source"><span>Source link</span><a href="${esc(p.url)}" target="_blank" rel="noopener" onclick="return false">${esc(p.url.replace("https://x.com/", "x.com/"))}</a><span>· metric snapshot 18 Dec 2026</span></div>
              <div class="pd-actions">
                <button class="btn ${saved ? "green" : ""}" data-action="toggle-save" data-id="${p.id}" id="pd-save-btn">${saved ? brandIco("bookmarkFilled", 15) : ico("bookmark", 15)} ${saved ? "Saved" : "Save post"}</button>
                <button class="btn" data-action="toggle-save-picker" id="pd-open-picker">${ico("folder", 16)} Save to list</button>
                <button class="btn" data-action="open-creator" data-handle="${cr.handle}" id="pd-open-creator">${ico("user", 16)} Open creator</button>
                <button class="btn disabled" disabled title="Draft generation comes later (LUK-9)">${ico("sparkle", 15)} Generate draft · soon</button>
              </div>
              ${picker}
            </div>
            <div class="pd-right">
              <div class="pd-metrics">
                <div class="pd-metric"><div class="pd-mv">${fmtNum(p.views)}</div><div class="pd-ml">Views</div></div>
                <div class="pd-metric"><div class="pd-mv">${p.likes === null ? "—" : fmtNum(p.likes)}</div><div class="pd-ml">Likes</div></div>
                <div class="pd-metric"><div class="pd-mv">${fmtNum(p.replies)}</div><div class="pd-ml">Replies</div></div>
                <div class="pd-metric"><div class="pd-mv">${fmtNum(p.reposts)}</div><div class="pd-ml">Reposts</div></div>
                <div class="pd-metric"><div class="pd-mv">${fmtNum(p.quotes)}</div><div class="pd-ml">Quotes</div></div>
                <div class="pd-metric"><div class="pd-mv">${fmtNum(p.bookmarks)}</div><div class="pd-ml">Bookmarks</div></div>
              </div>
              <div class="outlier-box" id="pd-outlier-box">
                <div class="ob-num">${fmtRatio(p.ratio)}</div>
                <div class="ob-label">creator's median views</div>
                <div class="ob-note">${p.views !== null ? `${fmtInt(p.views)} views vs @${esc(cr.handle)}'s median of ${fmtInt(cr.medianViews)} views across ${cr.postsScraped} scraped posts.${pct ? ` That's ${pct.toLowerCase()} of all 2,031 posts by views.` : ""}` : "No view count captured for this post in the snapshot."}</div>
              </div>
              <div class="pd-side-title">Flags</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${catFlags(p).breakout ? `<span class="pill green">Breakout</span>` : ""}
                ${catFlags(p).hidden ? `<span class="pill blue">Hidden gem</span>` : ""}
                ${catFlags(p).viral ? `<span class="pill amber">Viral now</span>` : ""}
                ${catFlags(p).great ? `<span class="pill purple">All-time great</span>` : ""}
                ${p.isReply ? `<span class="pill gray">Reply</span>` : ""}
                ${p.isQuote ? `<span class="pill gray">Quote</span>` : ""}
              </div>
              <div class="pd-side-title">Creator</div>
              <div style="display:flex;align-items:center;gap:9px"><img class="avatar sm" src="${cr.avatar}" alt=""><div><div style="font-size:13.5px;font-weight:650">${esc(cr.name)}</div><div style="font-size:12px;color:#858a94">@${esc(cr.handle)} · ${fmtNum(cr.followers)} followers</div></div></div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }
  function renderAddCreatorModal() {
    const n = state.newCreator;
    const types = ["GTM Engineer", "Founder", "Content & Creative", "AI & Automation"];
    return `<div class="overlay" id="modal-overlay">
      <div class="modal medium" id="add-creator-modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <div><h2 class="modal-title">Add creator</h2><div class="modal-sub">Track a creator on X. Their posts join the next daily scrape.</div></div>
          <button class="close-x" data-action="close-modal" id="add-modal-close">${ico("x", 17)}</button>
        </div>
        <div class="modal-body">
          <div class="field-block">
            <label>X handle or profile URL</label>
            <input class="text-input" id="add-handle" data-input="newCreator.handle" value="${esc(n.handle)}" placeholder="@handle or https://x.com/handle" autocomplete="off" spellcheck="false">
            <div class="help-line">Demo example handle — nothing is scraped in this prototype.</div>
          </div>
          <div class="field-block">
            <label>Platform</label>
            <div class="choice-row" id="add-platform-row">
              <button class="choice-btn active" data-action="noop">${brandIco("x", 13)} X (Twitter)</button>
              <button class="choice-btn disabled" disabled>${brandIco("youtube", 14)} YouTube · soon</button>
              <button class="choice-btn disabled" disabled>${brandIco("linkedin", 12)} LinkedIn · soon</button>
              <button class="choice-btn disabled" disabled>${brandIco("instagram", 13)} Instagram · soon</button>
            </div>
          </div>
          <div class="field-block">
            <label>Creator type</label>
            <div class="choice-row" id="add-type-row">
              ${types.map((t) => `<button class="choice-btn ${n.type === t ? "active" : ""}" data-action="new-creator-type" data-value="${esc(t)}">${esc(t)}</button>`).join("")}
            </div>
          </div>
          <div class="field-block" style="margin-bottom:4px">
            <label>What to collect</label>
            <div class="inline-toggle-row"><span style="font-size:14px;color:#d9dce2">Include replies <span style="display:block;font-size:12px;color:#7f848e">Hidden from Discover by default</span></span><button class="toggle sm ${n.replies ? "on" : ""}" data-action="new-creator-toggle" data-key="replies"><span class="knob"></span></button></div>
            <div class="inline-toggle-row"><span style="font-size:14px;color:#d9dce2">Include reposts <span style="display:block;font-size:12px;color:#7f848e">Off keeps the feed to original posts</span></span><button class="toggle sm ${n.reposts ? "on" : ""}" data-action="new-creator-toggle" data-key="reposts"><span class="knob"></span></button></div>
          </div>
          <div class="field-block" style="margin-bottom:0">
            <label>Frequency</label>
            <div class="seg tiny">${["Daily", "Every 12h", "Weekly"].map((f) => `<button class="${n.frequency === f ? "active" : ""}" data-action="new-creator-frequency" data-value="${f}">${f}</button>`).join("")}</div>
          </div>
          ${n.error ? `<div class="validation">${ico("alert", 14)} ${esc(n.error)}</div>` : ""}
        </div>
        <div class="modal-foot">
          <div class="mf-right"><button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" data-action="submit-add-creator" id="add-creator-submit">${ico("plus", 16)} Add creator</button></div>
        </div>
      </div>
    </div>`;
  }
  function renderNewListModal() {
    const n = state.newList;
    return `<div class="overlay" id="modal-overlay">
      <div class="modal medium" id="new-list-modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <div><h2 class="modal-title">New list</h2><div class="modal-sub">Group creators and posts around a theme.</div></div>
          <button class="close-x" data-action="close-modal">${ico("x", 17)}</button>
        </div>
        <div class="modal-body">
          <div class="field-block"><label>List name</label><input class="text-input" id="new-list-name" data-input="newList.name" value="${esc(n.name)}" placeholder="e.g. AI GTM experiments"><div class="help-line">Make it clear enough to find in the Lists tab later.</div></div>
          <div class="field-block" style="margin-bottom:0"><label>Description (optional)</label><input class="text-input" id="new-list-desc" data-input="newList.description" value="${esc(n.description)}" placeholder="What belongs in this list?"></div>
          ${n.error ? `<div class="validation">${ico("alert", 14)} ${esc(n.error)}</div>` : ""}
        </div>
        <div class="modal-foot"><div class="mf-right"><button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" data-action="submit-new-list" id="create-list-submit">Create list</button></div></div>
      </div>
    </div>`;
  }
  function renderDrawer() {
    const c = creatorMap[state.drawerHandle];
    if (!c) return "";
    return `<div class="overlay drawer-overlay" id="drawer-overlay">
      <aside class="drawer" id="configure-drawer" role="dialog" aria-modal="true">
        <div class="drawer-head">
          <div>
            <h2 class="drawer-title">Tracking settings</h2>
            <div class="drawer-sub"><img class="avatar sm" src="${c.avatar}" alt="" style="width:24px;height:24px"> ${esc(c.name)} <span style="color:#6f747e">@${esc(c.handle)}</span></div>
          </div>
          <button class="close-x" data-action="close-drawer">${ico("x", 17)}</button>
        </div>
        <div class="drawer-body">
          <div class="drawer-section-title">Collection</div>
          ${creatorSettingsForm("drawer-settings-form")}
          <div style="margin-top:14px" class="rail-note" style="border-top:1px solid #22252b">Demo only — no Apify request is sent. In the real build, Run now queues one scrape for this creator and updates the last-scraped time.</div>
        </div>
        <div class="drawer-foot">
          <button class="btn" data-action="close-drawer">Cancel</button>
          <button class="btn primary" data-action="cdraft-save" id="drawer-save">Save changes</button>
        </div>
      </aside>
    </div>`;
  }
  function renderCreatorListsModal() {
    const h = state.modalCreatorHandle;
    const c = creatorMap[h];
    if (!c) return "";
    const custom = state.lists.filter((l) => !l.builtin);
    return `<div class="overlay" id="modal-overlay">
      <div class="modal medium" id="creator-lists-modal" role="dialog" aria-modal="true" style="width:520px">
        <div class="modal-head">
          <div><h2 class="modal-title">Add to list</h2><div class="modal-sub">Pick lists for @${esc(c.handle)}. Click as many as you like.</div></div>
          <button class="close-x" data-action="close-modal">${ico("x", 17)}</button>
        </div>
        <div class="modal-body">
          ${custom.length ? custom.map((l) => `<label class="save-list-row" style="padding:8px 0;border-bottom:1px solid #22252b"><input type="checkbox" data-action="creator-list-toggle" data-list="${l.id}" data-handle="${c.handle}" ${l.creators.includes(c.handle) ? "checked" : ""}><span>${esc(l.name)}</span><span class="slr-count">${l.creators.length} creators · ${l.posts.length} posts</span></label>`).join("") : `<div class="empty-state" style="padding:22px;margin-bottom:12px"><p style="margin:0">No lists yet. Name your first list below and @${esc(c.handle)} will be added to it.</p></div>`}
          <div class="new-list-inline" style="margin-top:12px"><input id="creator-new-list" data-input="newListForCreator" value="${esc(state.newListForCreator || "")}" placeholder="Name your first list…"><button class="btn sm" data-action="creator-list-create" data-handle="${c.handle}" id="creator-list-create-btn">${custom.length ? "Create & add" : "Create & add"}</button></div>
        </div>
        <div class="modal-foot"><div class="mf-right"><button class="btn primary" data-action="close-modal">Done</button></div></div>
      </div>
    </div>`;
  }
  function renderOverlays() {
    const root = byId("overlay-root");
    let html = "";
    if (state.modal === "post") html += renderPostModal();
    else if (state.modal === "add-creator") html += renderAddCreatorModal();
    else if (state.modal === "new-list") html += renderNewListModal();
    else if (state.modal === "creator-lists") html += renderCreatorListsModal();
    else if (state.modal === "actor-config") html += renderActorConfigModal();
    else if (state.modal === "library") html += renderLibraryModal();
    if (state.drawer === "configure") html += renderDrawer();
    else if (state.drawer === "run") html += renderRunDrawer();
    root.innerHTML = html;
  }

  // ---------- root render ----------
  function currentViewHtml() {
    if (state.view === "discover") return renderDiscover();
    if (state.view === "creators") return renderCreators();
    if (state.view === "creator") return renderCreatorProfile();
    if (state.view === "lists") return renderLists();
    if (state.view === "list") return renderListDetail();
    if (state.view === "settings") return renderSettings();
    if (state.view === "scraping") return renderScraping();
    if (state.view === "architecture") return renderArchitecture();
    return renderDiscover();
  }
  function render(opts = {}) {
    const scrollMode = opts.scroll || "keep";
    const y = window.scrollY;
    const app = byId("app");
    if (state.view === "onboarding") {
      app.innerHTML = renderOnboarding();
      renderOverlays();
      if (state.refocus) {
        const el = byId(state.refocus);
        if (el) { el.focus(); if (el.tagName === "INPUT" && el.type !== "checkbox" && el.setSelectionRange) { const v = el.value; el.setSelectionRange(v.length, v.length); } }
        state.refocus = null;
      }
      if (scrollMode === "top") window.scrollTo(0, 0); else window.scrollTo(0, y);
      return;
    }
    app.innerHTML = renderHeader() + `<div class="main-col">` + renderTabsBar() + currentViewHtml() + `</div></div>`;
    renderOverlays();
    if (scrollMode === "top") window.scrollTo(0, 0);
    else window.scrollTo(0, y);
    if (state.refocus) {
      const el = byId(state.refocus);
      if (el) { el.focus(); if (el.setSelectionRange && el.tagName === "INPUT" && el.type !== "checkbox") { const v = el.value; el.setSelectionRange(v.length, v.length); } }
      state.refocus = null;
    }
  }
  function go(patch) {
    Object.assign(state, patch);
    state.openMenu = null;
    render({ scroll: "top" });
  }

  // ---------- actions ----------
  function initCreatorDraft(handle) {
    const c = creatorMap[handle];
    if (!c) { state.creatorDraft = null; return; }
    state.creatorDraft = {
      tracking: !!c.tracking, frequency: c.frequency || "Daily", maxPosts: c.maxPosts || 200,
      includeReplies: c.includeReplies !== false, includeReposts: !!c.includeReposts,
      baseline: c.baseline || "all", excludeFromFeed: !!c.excludeFromFeed,
    };
  }
  function applyCreatorDraft() {
    const c = creatorMap[state.drawerHandle || state.activeCreator];
    if (!c || !state.creatorDraft) return false;
    Object.assign(c, state.creatorDraft);
    return true;
  }
  function openCreator(handle) {
    if (!creatorMap[handle]) return;
    state.modal = null; state.drawer = null;
    state.activeCreator = handle;
    state.creatorTab = "top";
    state.view = "creator";
    initCreatorDraft(handle);
    go({});
  }
  function openConfigure(handle) {
    if (!creatorMap[handle]) return;
    state.drawerHandle = handle;
    initCreatorDraft(handle);
    state.drawer = "configure";
    render();
  }
  function currentModalOverlayId() {
    if (state.modal === "post") return "post-modal";
    if (state.modal === "add-creator") return "add-creator-modal";
    if (state.modal === "new-list") return "new-list-modal";
    return null;
  }
  function closeModal() {
    state.modal = null; state.modalPostId = null; state.showSavePicker = false;
    state.newCreator.error = ""; state.newList.error = "";
    render();
  }
  function closeDrawer() { state.drawer = null; state.drawerHandle = null; render(); }

  function handleAction(action, el, e) {
    const ds = el.dataset;
    switch (action) {
      case "noop": return;
      case "nav": {
        const v = ds.view;
        if (v === "discover") { if (state.view === "discover") go({}); else go({ view: "discover" }); }
        else if (v === "creators") go({ view: "creators" });
        else if (v === "lists") go({ view: "lists" });
        else if (v === "settings") { state.view = "settings"; state.settingsDraft = clone(state.settings); render({ scroll: "top" }); }
        else if (v === "scraping") go({ view: "scraping" });
        else if (v === "architecture") go({ view: "architecture" });
        return;
      }
      case "menu": {
        const m = ds.menu;
        state.openMenu = state.openMenu === m ? null : m;
        render();
        return;
      }
      case "set-filter": state.filter = state.filter === ds.value ? "all" : ds.value; state.feedLimit = 36; state.openMenu = null; render(); return;
      case "media-filter": state.mediaFilter = ds.value; state.feedLimit = 36; state.openMenu = null; render(); return;
      case "toggle-replies": state.includeReplies = !state.includeReplies; state.openMenu = null; state.feedLimit = 36; render(); return;
      case "set-sort": state.sort = ds.value; state.openMenu = null; render(); return;
      case "discover-layout": state.discoverLayout = ds.value; render(); return;
      case "show-more": state.feedLimit += 30; render(); return;
      case "clear-search": state.q = ""; state.refocus = "discover-search"; render(); return;
      case "discover-table-sort": {
        const key = ds.key;
        if (key === "date") state.sort = state.sort === "newest" ? "oldest" : "newest";
        else state.sort = key === "ratio" ? "outlier" : key;
        render(); return;
      }
      case "refresh": toast("Feed is up to date · snapshot 18 Dec 2026 (demo refresh)"); return;
      case "soon": toast("Coming soon — X is the only connected platform for now"); return;
      case "open-post": state.modal = "post"; state.modalPostId = ds.id; state.showSavePicker = false; render(); return;
      case "close-modal": closeModal(); return;
      case "open-creator": closeModal(); openCreator(ds.handle); return;
      case "open-creator-lists": state.modal = "creator-lists"; state.modalCreatorHandle = ds.handle; state.newListForCreator = ""; render(); return;
      case "creator-list-toggle": {
        const l = state.lists.find((x) => x.id === ds.list);
        if (l) {
          const i = l.creators.indexOf(ds.handle);
          if (el.checked && i < 0) { l.creators.push(ds.handle); toast("Added @" + ds.handle + " to " + l.name); }
          if (!el.checked && i >= 0) { l.creators.splice(i, 1); toast("Removed @" + ds.handle + " from " + l.name); }
          l.updatedAt = new Date().toISOString();
        }
        render(); return;
      }
      case "creator-list-create": {
        const name = (state.newListForCreator || "").trim();
        if (!name) { toast("Type a list name first"); return; }
        let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "list-" + Date.now();
        if (state.lists.some((l) => l.id === id)) id += "-" + (state.lists.length + 1);
        state.lists.push({ id, name, description: "Custom list", builtin: false, creators: [ds.handle], posts: [], updatedAt: new Date().toISOString() });
        state.newListForCreator = "";
        toast("Created “" + name + "” and added @" + ds.handle);
        render(); return;
      }
      case "toggle-save": {
        const l = savedList(); const id = ds.id;
        const i = l.posts.indexOf(id);
        if (i >= 0) { l.posts.splice(i, 1); toast("Removed from Saved posts"); }
        else { l.posts.unshift(id); l.updatedAt = new Date().toISOString(); toast("Saved to Saved posts"); }
        render(); return;
      }
      case "toggle-save-picker": state.showSavePicker = !state.showSavePicker; render(); return;
      case "picker-toggle": {
        const l = state.lists.find((x) => x.id === ds.list);
        if (l) {
          const id = ds.post; const i = l.posts.indexOf(id);
          if (el.checked && i < 0) { l.posts.unshift(id); toast("Saved to " + l.name); }
          if (!el.checked && i >= 0) { l.posts.splice(i, 1); toast("Removed from " + l.name); }
          l.updatedAt = new Date().toISOString();
        }
        render(); return;
      }
      case "picker-create-list": {
        const name = (state.newListForPost || "").trim();
        if (!name) { toast("Type a list name first"); return; }
        let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "list-" + Date.now();
        if (state.lists.some((l) => l.id === id)) id += "-" + (state.lists.length + 1);
        state.lists.push({ id, name, description: "Custom list", builtin: false, creators: [], posts: [ds.post], updatedAt: new Date().toISOString() });
        state.newListForPost = "";
        toast("Created list “" + name + "” and added post");
        render(); return;
      }
      case "open-add-creator": state.modal = "add-creator"; state.newCreator.error = ""; state.newCreator.handle = state.newCreator.handle || "tomblomfield"; render(); return;
      case "new-creator-type": state.newCreator.type = ds.value; render(); return;
      case "new-creator-toggle": state.newCreator[ds.key] = !state.newCreator[ds.key]; render(); return;
      case "new-creator-frequency": state.newCreator.frequency = ds.value; render(); return;
      case "submit-add-creator": {
        let raw = (state.newCreator.handle || "").trim().replace(/^https?:\/\/(x|twitter)\.com\//i, "").replace(/^@/, "").replace(/\/.*$/, "");
        if (!raw) { state.newCreator.error = "Enter an X handle or profile URL."; render(); return; }
        if (state.creators.some((c) => c.handle.toLowerCase() === raw.toLowerCase())) { state.newCreator.error = "@" + raw + " is already tracked."; render(); return; }
        const n = state.newCreator;
        state.creators.unshift({
          handle: raw, name: "@" + raw, bio: "", followers: null, verified: false, location: "", joined: "", profileUrl: "https://x.com/" + raw,
          avatar: "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='96' height='96'><rect width='96' height='96' rx='48' fill='#2a3038'/><text x='48' y='57' font-family='Arial' font-size='34' font-weight='700' fill='#cfd4dc' text-anchor='middle'>${raw.slice(0,1).toUpperCase()}</text></svg>`),
          type: n.type, postsScraped: 0, repliesScraped: 0, medianViews: 0, maxViews: 0, medianLikes: 0, accountPosts: 0,
          tracking: true, frequency: n.frequency, maxPosts: 200, includeReplies: n.replies, includeReposts: n.reposts, lastScraped: null, pending: true,
          coverageNote: "Pending first scrape",
        });
        refreshMaps();
        state.modal = null;
        state.newCreator = { handle: "tomblomfield", type: "GTM Engineer", replies: true, reposts: false, frequency: "Daily", error: "" };
        toast("@" + raw + " added · first scrape at next daily run (demo)");
        render(); return;
      }
      case "creator-type": state.creatorType = ds.value; state.openMenu = null; render(); return;
      case "creator-sort": {
        const key = ds.value || ds.key;
        if (ds.key) { if (state.creatorSort === key) state.creatorDir = state.creatorDir === "asc" ? "desc" : "asc"; else { state.creatorDir = (key === "name") ? "asc" : "desc"; } }
        else state.creatorDir = "desc";
        state.creatorSort = key; state.openMenu = null; render(); return;
      }
      case "creator-layout": state.creatorLayout = ds.value; render(); return;
      case "open-configure": openConfigure(ds.handle); return;
      case "close-drawer": closeDrawer(); return;
      case "creator-tab": state.creatorTab = ds.tab; initCreatorDraft(state.activeCreator); render(); return;
      case "creator-post-sort": {
        const key = ds.key;
        if (state.creatorPostSort === key) state.creatorPostDir = state.creatorPostDir === "asc" ? "desc" : "asc";
        else { state.creatorPostSort = key; state.creatorPostDir = "desc"; }
        render(); return;
      }
      case "cdraft-toggle": {
        if (!state.creatorDraft) return;
        state.creatorDraft[ds.key] = !state.creatorDraft[ds.key]; render(); return;
      }
      case "cdraft-set": {
        if (!state.creatorDraft) return;
        const raw = ds.val; state.creatorDraft[ds.key] = /^\d+$/.test(raw) ? Number(raw) : raw; render(); return;
      }
      case "cdraft-reset": initCreatorDraft(state.activeCreator); toast("Changes discarded"); render(); return;
      case "cdraft-save": {
        const c = creatorMap[state.drawerHandle || state.activeCreator];
        if (applyCreatorDraft() && c) {
          state.drawer = null; state.drawerHandle = null;
          if (state.view === "creator") initCreatorDraft(state.activeCreator);
          toast("Tracking updated for @" + c.handle + " (demo)");
        }
        render(); return;
      }
      case "open-new-list": state.modal = "new-list"; state.newList = { name: "", description: "", error: "" }; state.refocus = "new-list-name"; render(); return;
      case "submit-new-list": {
        const name = (state.newList.name || "").trim();
        if (!name) { state.newList.error = "Give the list a name."; state.refocus = "new-list-name"; render(); return; }
        let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "list-" + Date.now();
        if (state.lists.some((l) => l.id === id)) id += "-" + (state.lists.length + 1);
        state.lists.push({ id, name, description: (state.newList.description || "").trim(), builtin: false, creators: [], posts: [], updatedAt: new Date().toISOString() });
        state.modal = null; state.activeList = id; state.listTab = "posts"; state.listSort = "outlier"; state.listLayout = "grid"; state.view = "list";
        toast("List “" + name + "” created (demo)");
        go({}); return;
      }
      case "open-list": { state.activeList = ds.id; state.view = "list"; state.listTab = "posts"; state.listSort = "outlier"; state.listLayout = "grid"; go({}); return; }
      case "list-tab": state.listTab = ds.tab; render(); return;
      case "list-sort": state.listSort = ds.value; state.openMenu = null; render(); return;
      case "list-layout": state.listLayout = ds.value; render(); return;
      case "remove-from-list": {
        const l = state.lists.find((x) => x.id === ds.list);
        if (!l) return;
        if (ds.post) { const i = l.posts.indexOf(ds.post); if (i >= 0) l.posts.splice(i, 1); toast("Removed from " + l.name); }
        if (ds.handle) { const i = l.creators.indexOf(ds.handle); if (i >= 0) l.creators.splice(i, 1); toast("Removed @" + ds.handle + " from " + l.name); }
        render(); return;
      }
      case "draft-toggle": {
        state.settingsDraft[ds.key] = !state.settingsDraft[ds.key]; render(); return;
      }
      case "draft-set": {
        const raw = ds.val;
        state.settingsDraft[ds.key] = /^\d+$/.test(raw) ? Number(raw) : raw; render(); return;
      }
      case "draft-step": {
        const k = ds.key; const delta = Number(ds.delta); const min = Number(ds.min); const max = Number(ds.max);
        state.settingsDraft[k] = Math.min(max, Math.max(min, (Number(state.settingsDraft[k]) || 0) + delta)); render(); return;
      }
      case "draft-reset": state.settingsDraft = clone(DEFAULTS); toast("Defaults restored — click Save changes to apply"); render(); return;
      case "save-settings": {
        const prev = state.settings;
        state.settings = clone(state.settingsDraft);
        state.feedLimit = 36;
        toast("Settings saved · outlier rules applied to this demo");
        render(); return;
      }
      case "run-scrape": {
        if (state.runs.some((r) => r.status === "running")) { toast("A run is already in progress (demo)"); return; }
        startDemoRun("Manual"); toast("Run queued · worker-1 picked it up (demo)"); render(); return;
      }
      case "run-scrape-creator": {
        const c = creatorMap[state.drawerHandle || state.activeCreator];
        toast("Queued @ " + (c ? c.handle : "creator") + " for the next run · simulated");
        return;
      }
      // ---------- v2 actions: onboarding ----------
      case "open-onboarding": state.view = "onboarding"; state.ob.step = 1; render({ scroll: "top" }); return;
      case "ob-next": obNext(); return;
      case "ob-back": obBack(); return;
      case "ob-finish": finishOnboarding(); return;
      case "ob-choice": state.ob[ds.field] = ds.value; render(); return;
      case "ob-set": state.ob[ds.field] = ds.field === "maxPosts" ? Number(ds.value) : ds.value; render(); return;
      case "ob-budget-step": state.ob.budget = Math.min(100, Math.max(1, state.ob.budget + Number(ds.delta))); render(); return;
      case "ob-toggle-keyvis": state.ob.tokenShown = !state.ob.tokenShown; render(); return;
      case "ob-replace-key": state.ob.tested = false; state.ob.keySkipped = false; state.ob.token = ""; state.ob.tokenShown = false; state.ob.tokenError = ""; render(); return;
      case "ob-test-token": {
        const t = (state.ob.token || "").trim();
        if (t.length < 6) { state.ob.tokenError = "Paste an Apify API token first (demo: any 6+ characters works)."; render(); return; }
        state.ob.token = t; state.ob.tested = true; state.ob.keySkipped = false; state.ob.tokenError = ""; state.ob.account = "Demo connection · workspace key";
        render(); return;
      }
      case "ob-skip-key": state.ob.keySkipped = true; state.ob.tested = false; state.ob.step = 3; state.ob.tokenError = ""; render({ scroll: "top" }); return;
      case "ob-skip-all": state.onboarded = true; state.view = "discover"; render({ scroll: "top" }); return;
      case "ob-toggle-platform": state.ob.platforms[ds.key] = !state.ob.platforms[ds.key]; render(); return;
      case "ob-toggle-creator": { const h = ds.handle; const i = state.ob.selected.indexOf(h); if (i >= 0) state.ob.selected.splice(i, 1); else state.ob.selected.push(h); render(); return; }
      case "ob-select-creators": state.ob.selected = ds.value === "all" ? state.creators.map((c) => c.handle) : []; render(); return;
      case "ob-add-handle": {
        let raw = (state.ob.addHandle || "").trim().replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/^@/, "").replace(/\/.*$/, "");
        if (!raw) { state.ob.creatorsError = "Type an X handle or profile URL first."; render(); return; }
        const found = state.creators.find((c) => c.handle.toLowerCase() === raw.toLowerCase());
        if (found) { if (!state.ob.selected.includes(found.handle)) state.ob.selected.push(found.handle); toast("@" + found.handle + " selected"); }
        else {
          state.creators.unshift({
            handle: raw, name: "@" + raw, bio: "", followers: null, verified: false, location: "", joined: "", profileUrl: "https://x.com/" + raw,
            avatar: "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='96' height='96'><rect width='96' height='96' rx='48' fill='#2a3038'/><text x='48' y='57' font-family='Arial' font-size='34' font-weight='700' fill='#cfd4dc' text-anchor='middle'>${raw.slice(0, 1).toUpperCase()}</text></svg>`),
            type: "Founder", postsScraped: 0, repliesScraped: 0, medianViews: 0, maxViews: 0, medianLikes: 0, accountPosts: 0,
            tracking: true, frequency: "Daily", maxPosts: 200, includeReplies: true, includeReposts: false, lastScraped: null, pending: true, coverageNote: "Pending first scrape",
          });
          refreshMaps(); state.ob.selected.push(raw); toast("@" + raw + " added to tracking (demo)");
        }
        state.ob.addHandle = ""; state.ob.creatorsError = ""; render(); return;
      }
      case "ob-toggle-contribute": state.ob.contribute = !state.ob.contribute; render(); return;
      case "ob-open-library": state.modal = "library"; state.ob.libraryQuery = ""; render(); return;
      case "ob-lib-platform": state.ob.libraryPlatform = ds.platform; render(); return;
      case "ob-lib-toggle": {
        const id = ds.id; const i = state.ob.libraryAdded.indexOf(id);
        if (i >= 0) state.ob.libraryAdded.splice(i, 1); else state.ob.libraryAdded.push(id);
        render(); return;
      }
      case "ob-remove-library": { const i = state.ob.libraryAdded.indexOf(ds.id); if (i >= 0) state.ob.libraryAdded.splice(i, 1); render(); return; }
      case "ob-lib-done": {
        const n = state.ob.libraryAdded.length;
        state.modal = null;
        if (n) toast(`${n} creator${n === 1 ? "" : "s"} added from the OpenEden Library (demo)`);
        render(); return;
      }
      // ---------- v2 actions: scraping console ----------
      case "open-run": state.drawer = "run"; state.activeRun = ds.id; render(); return;
      case "sc-toggle-platform": state.ob.platforms[ds.key] = !state.ob.platforms[ds.key]; toast(PLATFORMS[ds.key].name + (state.ob.platforms[ds.key] ? " integration on" : " integration paused") + " (demo)"); render(); return;
      case "sc-toggle-contribute": state.ob.contribute = !state.ob.contribute; toast(state.ob.contribute ? "Contributing public posts to OpenEden Library (demo)" : "Library contribution off (demo)"); render(); return;
      case "test-apify": toast("Apify connection OK · demo mode, no request sent"); return;
      case "open-apify-key": state.view = "onboarding"; state.ob.step = 2; state.ob.tested = false; state.ob.keySkipped = false; state.ob.token = ""; state.ob.tokenShown = false; state.ob.tokenError = ""; render({ scroll: "top" }); return;
      case "open-actor-config": { const k = ds.platform || "x"; state.actorConfig = { platform: k, actor: PLATFORMS[k].actor }; state.modal = "actor-config"; render(); return; }
      case "actor-pick": state.actorConfig.actor = ds.slug; render(); return;
      case "actor-save": { const pl = PLATFORMS[state.actorConfig.platform]; toast(pl.name + " actor set to " + state.actorConfig.actor + " (demo)"); state.modal = null; render(); return; }
      // ---------- v2 actions: filters ----------
      case "adv-set": {
        const k = ds.key; const numeric = ["minOutlier", "maxFollowers", "withinDays", "pctTop"].includes(k);
        state.adv[k] = numeric ? Number(ds.value) : ds.value;
        state.feedLimit = 36; render(); return;
      }
      case "adv-reset": state.adv = { minOutlier: 0, maxFollowers: 0, withinDays: 0, pctTop: 0 }; state.mediaFilter = "all"; state.includeReplies = false; state.feedLimit = 36; render(); return;
      case "close-filters": state.openMenu = null; render(); return;
      case "toggle-replies-render": state.includeReplies = !state.includeReplies; state.feedLimit = 36; render(); return;
      case "toggle-media-only": state.mediaFilter = state.mediaFilter === "all" ? "media" : "all"; state.feedLimit = 36; toast(state.mediaFilter === "media" ? "Showing posts with media" : "Showing all posts"); render(); return;
      default: return;
    }
  }

  // ---------- global listeners ----------
  document.addEventListener("click", (e) => {
    if (e.target && e.target.classList && e.target.classList.contains("overlay")) {
      if (e.target.id === "modal-overlay") closeModal();
      else if (e.target.id === "drawer-overlay") closeDrawer();
      return;
    }
    const el = e.target.closest("[data-action]");
    if (!el) {
      if (state.openMenu) { state.openMenu = null; render(); }
      return;
    }
    if (el.tagName === "INPUT" && el.type === "checkbox") return;
    const action = el.dataset.action;
    if (action !== "menu" && state.openMenu && !el.closest(".menu")) {
      // keep openMenu logic simple: most actions close menus; menu items handle it in their action
    }
    if (action !== "menu" && action !== "cdraft-toggle" && action !== "cdraft-set" && action !== "new-creator-type" && action !== "new-creator-toggle" && action !== "new-creator-frequency") {
      if (action !== "open-post" && action !== "open-add-creator" && action !== "open-new-list" && action !== "toggle-save" && action !== "toggle-save-picker" && action !== "draft-step" && action !== "draft-set" && action !== "draft-toggle" && action !== "creator-post-sort" && action !== "discover-table-sort" && action !== "cdraft-set") { /* menu handled per action */ }
    }
    handleAction(action, el, e);
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset && (t.dataset.action === "picker-toggle" || t.dataset.action === "creator-list-toggle")) {
      handleAction(t.dataset.action, t, e);
    }
  });
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.ob) {
      const ok = t.dataset.ob; state.ob[ok] = t.value;
      if (ok === "addHandle") state.ob.creatorsError = "";
      return;
    }
    const key = t.dataset && t.dataset.input;
    if (!key) return;
    if (key === "q") { state.q = t.value; state.feedLimit = 36; state.refocus = "discover-search"; render(); }
    else if (key === "creatorQuery") { state.creatorQuery = t.value; state.refocus = "creators-search"; render(); }
    else if (key === "newListForPost") { state.newListForPost = t.value; /* don't re-render, keeps typing smooth */ }
    else if (key === "newListForCreator") { state.newListForCreator = t.value; }
    else if (key === "newCreator.handle") { state.newCreator.handle = t.value; }
    else if (key === "newList.name") { state.newList.name = t.value; }
    else if (key === "newList.description") { state.newList.description = t.value; }
    else if (key === "obLibraryQuery") { state.ob.libraryQuery = t.value; state.refocus = "lib-search"; render(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (state.drawer) closeDrawer();
      else if (state.modal) closeModal();
      else if (state.openMenu) { state.openMenu = null; render(); }
      return;
    }
    if (e.key === "Enter" && e.target && e.target.id === "add-handle") {
      e.preventDefault(); handleAction("submit-add-creator", byId("add-creator-submit"), e);
    }
    if (e.key === "Enter" && e.target && e.target.id === "new-list-name") {
      e.preventDefault(); handleAction("submit-new-list", byId("create-list-submit"), e);
    }
  });

  // ---------- initial state from URL (for recording / deep links) ----------
  (function initFromUrl() {
    const p = new URLSearchParams(location.search);
    if (p.get("view")) state.view = p.get("view");
    if (p.get("filter")) state.filter = p.get("filter");
    if (p.get("q")) state.q = p.get("q");
    if (p.get("sort")) state.sort = p.get("sort");
    if (p.get("media")) state.mediaFilter = p.get("media");
    if (p.get("layout")) state.discoverLayout = p.get("layout");
    if (p.get("tab")) { state.creatorTab = p.get("tab"); state.listTab = p.get("tab"); }
    if (p.get("handle")) { state.activeCreator = p.get("handle"); initCreatorDraft(state.activeCreator); }
    if (p.get("creator") ) { state.activeCreator = p.get("creator"); initCreatorDraft(state.activeCreator); }
    if (p.get("list")) state.activeList = p.get("list");
    if (p.get("modal") === "post") { state.view = p.get("view") || "discover"; state.modal = "post"; state.modalPostId = p.get("post"); }
    if (p.get("modal") === "add-creator") { state.modal = "add-creator"; }
    if (p.get("modal") === "new-list") { state.modal = "new-list"; }
    if (p.get("drawer") === "configure") {
      const h = p.get("handle") || "itsjacobbreton";
      state.drawerHandle = h; state.view = p.get("view") || "creators"; initCreatorDraft(h); state.drawer = "configure";
    }
    if (p.get("creatorLayout")) state.creatorLayout = p.get("creatorLayout");
    if (p.get("listLayout")) state.listLayout = p.get("listLayout");
    if (p.get("creatorType")) state.creatorType = p.get("creatorType");
    if (p.get("creatorSort")) state.creatorSort = p.get("creatorSort");
    if (p.get("listSort")) state.listSort = p.get("listSort");
    if (p.get("pickers")) state.showSavePicker = p.get("pickers") === "1";
    if (p.get("menu")) state.openMenu = p.get("menu");
    if (p.get("view") === "onboarding") {
      state.view = "onboarding";
      const st = Number(p.get("step") || 1);
      state.ob.step = Math.max(1, Math.min(4, st || 1));
      if (p.get("tested") === "1") { state.ob.tested = true; state.ob.token = "demo_key_7f3a9c21"; state.ob.account = "Demo connection · workspace key"; }
      if (p.get("token")) { state.ob.token = p.get("token"); }
      if (p.get("skipkey") === "1") { state.ob.keySkipped = true; }
      if (p.get("library") === "1") {
        state.modal = "library";
        state.ob.libraryPlatform = p.get("libplat") || "all";
        state.ob.libraryAdded = (p.get("added") || "").split(",").filter(Boolean);
      }
      if (p.get("platforms") === "x") { state.ob.platforms = { x: true, linkedin: false, instagram: false, youtube: false }; }
    }
    if (p.get("drawer") === "run" || p.get("run")) { state.drawer = "run"; state.activeRun = p.get("run") || state.runs[0].id; }
  })();

  render({ scroll: "top" });
})();
