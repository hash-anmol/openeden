import {
  containsUnsafeXmlDeclarations,
  decodeXmlEntities,
  readXmlAttr,
  readXmlTag,
} from "@/lib/youtube/xml";
import { canonicalizePostUrl } from "@/lib/scraping/canonical-url";
import { isUnsafeHostLiteral } from "./url";

export interface SubstackArticle {
  guid: string;
  title: string;
  subtitle: string;
  excerpt: string;
  readerText: string;
  url: string;
  author: string | null;
  imageUrl: string | null;
  postedAt: string;
  readingTimeMinutes: number;
  feedUrl?: string | null;
}

export interface SubstackFeed {
  title: string;
  subtitle: string;
  coverImageUrl: string | null;
  siteUrl: string | null;
  articles: SubstackArticle[];
}

const MAX_READER_TEXT = 12_000;
const MAX_EXCERPT = 480;
const MAX_SUBTITLE = 300;

function removeDangerousBlocks(value: string): string {
  let out = value;
  let previous = "";
  let guard = 0;
  while (out !== previous && guard < 4) {
    previous = out;
    out = out.replace(
      /<(script|style|noscript|template|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      " ",
    );
    out = out.replace(
      /<(script|style|noscript|template|iframe|object|embed|svg|math)\b[^>]*\/>/gi,
      " ",
    );
    guard += 1;
  }
  return out;
}

function stripResidualDangerousText(value: string): string {
  return value
    .replace(/<(script|style|noscript|template|iframe|object|embed|svg|math)\b[^>]*>/gi, " ")
    .replace(/<\/(script|style|noscript|template|iframe|object|embed|svg|math)\s*>/gi, " ")
    .replace(/\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, " ")
    .replace(/javascript:/gi, " ");
}

export function sanitizeHtmlToText(input: string, opts: { preserveBreaks?: boolean } = {}): string {
  if (typeof input !== "string" || !input) return "";
  const preserveBreaks = Boolean(opts.preserveBreaks);
  let text = input.replace(/<!--[\s\S]*?-->/g, " ");
  text = removeDangerousBlocks(text);
  text = decodeXmlEntities(text);
  text = removeDangerousBlocks(text);
  text = stripResidualDangerousText(text);

  if (preserveBreaks) {
    text = text
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|section|article|header|footer|h[1-6]|li|blockquote|pre|tr)\s*>/gi, "\n\n")
      .replace(/<li\b[^>]*>/gi, "\n• ");
  } else {
    text = text.replace(/<[^>]*>/g, " ");
  }

  text = text.replace(/<[^>]*>/g, " ");
  text = stripResidualDangerousText(text);
  text = decodeXmlEntities(text);
  text = stripResidualDangerousText(text);
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");

  if (preserveBreaks) {
    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return text.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maxLength: number): string {
  const clean = value.trim();
  if (clean.length <= maxLength) return clean;
  const sliced = clean.slice(0, Math.max(0, maxLength - 1)).trimEnd();
  const lastSpace = sliced.lastIndexOf(" ");
  const base = lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${base.trimEnd()}…`;
}

export function estimateReadingTimeMinutes(text: string): number {
  const clean = (text ?? "").trim();
  if (!clean) return 1;
  const words = clean.split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word)).length;
  if (words === 0) return 1;
  return Math.max(1, Math.ceil(words / 200));
}

export function sanitizeSubstackImageUrl(
  value: string | null | undefined,
  baseUrl?: string | null,
): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const decoded = decodeXmlEntities(raw);
  if (/^data:/i.test(decoded) || /^javascript:/i.test(decoded)) return null;
  let candidate = decoded;
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  let url: URL;
  try {
    url = baseUrl ? new URL(candidate, baseUrl) : new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  if (isUnsafeHostLiteral(url.hostname)) return null;
  url.hash = "";
  return url.toString();
}

function extractSafeLink(value: string | null, baseUrl?: string | null): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (isUnsafeHostLiteral(url.hostname)) return null;
  url.protocol = "https:";
  url.hash = "";
  return canonicalizePostUrl(url.toString());
}

function extractArticleCover(
  block: string,
  baseUrl: string | null,
  contentHtml: string,
  descriptionHtml: string,
): string | null {
  const tags = block.match(/<(?:enclosure|media:content|media:thumbnail|itunes:image)\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const rawUrl = readXmlAttr(tag, "url") ?? readXmlAttr(tag, "href");
    const type = (readXmlAttr(tag, "type") ?? "").toLowerCase();
    const medium = (readXmlAttr(tag, "medium") ?? "").toLowerCase();
    if (tag.toLowerCase().startsWith("<enclosure") && type && !type.startsWith("image/")) continue;
    if (medium && medium !== "image") continue;
    const safe = sanitizeSubstackImageUrl(rawUrl, baseUrl);
    if (safe) return safe;
  }
  const htmlSources = [contentHtml, descriptionHtml];
  for (const html of htmlSources) {
    if (!html) continue;
    const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
    for (const tag of imgTags) {
      const rawUrl = readXmlAttr(tag, "src") ?? readXmlAttr(tag, "data-src");
      const safe = sanitizeSubstackImageUrl(rawUrl, baseUrl);
      if (safe) return safe;
    }
  }
  return null;
}

function parseDateOrNull(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function extractItemLink(block: string, baseUrl: string | null): string | null {
  const textLink = readXmlTag(block, "link");
  const fromText = extractSafeLink(textLink, baseUrl);
  if (fromText) return fromText;
  const atomLinks = block.match(/<link\b[^>]*\/?>/gi) ?? [];
  for (const tag of atomLinks) {
    const href = readXmlAttr(tag, "href");
    const rel = readXmlAttr(tag, "rel");
    if (rel && rel !== "alternate" && rel !== "self") continue;
    const link = extractSafeLink(href, baseUrl);
    if (link) return link;
  }
  const guid = readXmlTag(block, "guid");
  if (guid && /^https?:\/\//i.test(guid.trim())) return extractSafeLink(guid, baseUrl);
  return null;
}

export function parseSubstackRssFeed(
  xml: string,
  options: { feedUrl?: string | null } = {},
): SubstackFeed {
  const empty: SubstackFeed = {
    title: "",
    subtitle: "",
    coverImageUrl: null,
    siteUrl: null,
    articles: [],
  };
  if (typeof xml !== "string" || !xml.trim()) return empty;
  if (containsUnsafeXmlDeclarations(xml)) return empty;
  if (!/<(?:rss|feed|channel|item)\b/i.test(xml)) return empty;

  const baseUrl = options.feedUrl ?? null;
  const itemBlocks = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) ?? [];
  const headerXml = xml.replace(/<item\b[^>]*>[\s\S]*?<\/item>/gi, "");
  const feedTitle = sanitizeHtmlToText(readXmlTag(headerXml, "title") ?? "");
  const feedSubtitle = sanitizeHtmlToText(
    readXmlTag(headerXml, "description") ?? readXmlTag(headerXml, "subtitle") ?? "",
  );
  const feedLink = extractSafeLink(readXmlTag(headerXml, "link"), baseUrl);
  const feedImage = (() => {
    const imageBlock = headerXml.match(/<image\b[^>]*>[\s\S]*?<\/image>/i)?.[0] ?? "";
    if (imageBlock) {
      const url = sanitizeSubstackImageUrl(readXmlTag(imageBlock, "url"), baseUrl);
      if (url) return url;
    }
    const itunes = headerXml.match(/<itunes:image\b[^>]*>/i)?.[0] ?? "";
    return itunes ? sanitizeSubstackImageUrl(readXmlAttr(itunes, "href"), baseUrl) : null;
  })();

  const articles: SubstackArticle[] = [];
  const seenGuids = new Set<string>();
  const seenUrls = new Set<string>();

  for (const block of itemBlocks) {
    const title = sanitizeHtmlToText(readXmlTag(block, "title") ?? "") || "Untitled";
    const link = extractItemLink(block, baseUrl);
    const rawGuid = (readXmlTag(block, "guid") ?? "").trim();
    const guid = truncateText(rawGuid, 500) || (link ? truncateText(link, 500) : "");
    if (!guid) continue;
    const resolvedUrl = link ?? (/^https?:\/\//i.test(rawGuid) ? extractSafeLink(rawGuid, baseUrl) : null);
    const postedAt = parseDateOrNull(
      readXmlTag(block, "pubDate") ??
        readXmlTag(block, "published") ??
        readXmlTag(block, "date") ??
        readXmlTag(block, "updated"),
    );
    if (!postedAt) continue;

    const descriptionHtml = readXmlTag(block, "description") ?? "";
    const contentHtml =
      readXmlTag(block, "content:encoded") ??
      readXmlTag(block, "encoded") ??
      readXmlTag(block, "content") ??
      "";
    const descriptionText = sanitizeHtmlToText(descriptionHtml);
    const contentText = sanitizeHtmlToText(contentHtml, { preserveBreaks: true });

    const subtitle = truncateText(descriptionText || contentText.split("\n")[0] || title, MAX_SUBTITLE);
    const readerSource = contentText || descriptionText;
    const readerText = truncateText(readerSource, MAX_READER_TEXT);
    const excerpt = truncateText(contentText || descriptionText, MAX_EXCERPT);
    const rawAuthor =
      readXmlTag(block, "creator") ??
      readXmlTag(block, "author") ??
      readXmlTag(block, "author_name") ??
      null;
    const author = rawAuthor ? sanitizeHtmlToText(rawAuthor) || null : null;
    const imageUrl = extractArticleCover(block, baseUrl, contentHtml, descriptionHtml);
    const readingTimeMinutes = estimateReadingTimeMinutes(readerSource || subtitle);

    if (seenGuids.has(guid)) continue;
    if (resolvedUrl && seenUrls.has(resolvedUrl)) continue;
    seenGuids.add(guid);
    if (resolvedUrl) seenUrls.add(resolvedUrl);

    articles.push({
      guid,
      title,
      subtitle,
      excerpt,
      readerText,
      url: resolvedUrl ?? "",
      author,
      imageUrl,
      postedAt,
      readingTimeMinutes,
      feedUrl: baseUrl,
    });
  }

  return {
    title: feedTitle,
    subtitle: feedSubtitle,
    coverImageUrl: feedImage,
    siteUrl: feedLink,
    articles,
  };
}

export function buildDemoSubstackFeed(input: {
  handle: string;
  name?: string | null;
  now?: Date;
  count?: number;
}): SubstackFeed {
  const handle = (input.handle || "demo").trim().replace(/^@+/, "").toLowerCase();
  const publication = (input.name || "").trim() || `${handle} newsletter`;
  const now = input.now ?? new Date();
  const count = Math.max(1, Math.min(5, Math.floor(input.count ?? 2)));
  const titles = [
    "The long-form distribution playbook",
    "Field notes on building a compounding newsletter",
    "What we learned shipping a research product",
  ];
  const subtitles = [
    "Why durable newsletters win on trust, cadence and a sharp point of view.",
    "A practical teardown of the systems behind consistent publishing.",
    "Notes from the build log: fewer moving parts, clearer feedback loops.",
  ];
  const bodyParagraphs = [
    "Newsletter growth compounds when every issue earns the next open. Start with one clear promise, keep the structure familiar, and publish the kind of piece readers bookmark instead of skim.",
    "The most useful operating rhythm is simple: collect raw observations during the week, outline the argument before drafting, and edit for a single takeaway. That keeps the archive coherent and makes each new piece easier to write.",
    "Measure what the format can actually support. RSS gives you the canonical article, author, publish date and reading context without engagement noise, which makes it a clean foundation for discovery and research.",
  ];

  const articles: SubstackArticle[] = Array.from({ length: count }, (_, index) => {
    const postedAt = new Date(now.getTime() - (index + 1) * 26 * 60 * 60 * 1000 - index * 45 * 60 * 1000);
    const title = titles[index % titles.length];
    const subtitle = subtitles[index % subtitles.length];
    const readerText = bodyParagraphs.join("\n\n");
    const guid = `substack-demo-${handle}-${index + 1}`;
    const url = `https://${handle}.substack.com/p/demo-article-${index + 1}`;
    const imageUrl = `https://example.com/demo/openeden-substack-${index + 1}.jpg`;
    return {
      guid,
      title,
      subtitle,
      excerpt: truncateText(readerText, MAX_EXCERPT),
      readerText: truncateText(readerText, MAX_READER_TEXT),
      url,
      author: publication,
      imageUrl,
      postedAt: postedAt.toISOString(),
      readingTimeMinutes: estimateReadingTimeMinutes(readerText),
      feedUrl: `https://${handle}.substack.com/feed`,
    };
  });

  return {
    title: publication,
    subtitle: `Deterministic demo newsletter for @${handle}`,
    coverImageUrl: "https://example.com/demo/openeden-substack-cover.jpg",
    siteUrl: `https://${handle}.substack.com`,
    articles,
  };
}
