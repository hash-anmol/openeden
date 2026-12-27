export interface TitleFrameInput {
  title?: string | null;
  creatorHandle?: string | null;
  url?: string | null;
  platform?: string | null;
  multiple?: number | null;
  views?: number | null;
}

const COMMON_WORDS = new Set([
  "the","and","for","with","that","this","from","your","you","how","why","what","when",
  "who","which","where","are","was","were","will","can","could","should","would","have",
  "has","had","not","but","our","its","his","her","their","they","them","then","than",
  "into","onto","over","under","about","after","before","more","most","best","top","new",
  "get","got","make","made","grow","grew","build","built","use","used","using","learn",
  "learned","secret","secrets","way","ways","guide","step","steps","day","days","week",
  "weeks","month","months","year","years","i","my","me","we","us","a","an","to","in","on",
  "of","is","it","at","by","or","as","be","do","does","did","just","only","every","all",
]);

const SENTINEL_START = 0xe000;
const SENTINEL_END = 0xf8ff;

function hold(_value: string, label: string, store: string[]): string {
  const index = store.push(label) - 1;
  return String.fromCharCode(SENTINEL_START + index);
}

function restoreTokens(text: string, store: string[]): string {
  return text.replace(/[\ue000-\uf8ff]/g, (match) => {
    const index = match.charCodeAt(0) - SENTINEL_START;
    void SENTINEL_END;
    return store[index] ?? "";
  });
}

/**
 * Deterministically masks concrete title details (timeframes, numbers,
 * handles, links and title-case nouns) into a reusable packaging skeleton.
 * Pure string heuristics — never calls an LLM.
 */
export function buildTitleFrameSkeleton(rawTitle: string | null | undefined): string {
  let text = (rawTitle ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "[Title]";
  const tokens: string[] = [];

  text = text.replace(
    /\b(?:\d+\s*[-\u2013]?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|d|w|wk|mo|yr)\b|(?:19|20)\d{2}|(?:today|yesterday|tomorrow|this\s+(?:week|month|year|quarter)|last\s+(?:week|month|year|quarter)|next\s+(?:week|month|year|quarter)|every\s+day|daily|weekly|monthly|yearly))/gi,
    (match) => hold(match, "[Timeframe]", tokens),
  );

  text = text.replace(
    /(?:[$€£]\s?)?\b\d[\d,]*(?:\.\d+)?(?:[kKmMbB%xX])?\+?\b/g,
    (match) => hold(match, "[Number]", tokens),
  );

  text = text.replace(
    /(@[A-Za-z0-9_.-]+|https?:\/\/\S+|(?:www\.)[A-Za-z0-9.-]+\S*)/g,
    (match) => hold(match, "[Link]", tokens),
  );

  text = text.replace(/#[A-Za-z0-9_]+/g, (match) => hold(match, "[Topic]", tokens));

  text = text.replace(
    /\b[A-Z][a-zA-Z0-9]*(?:[A-Z][a-zA-Z0-9]*)+\b/g,
    (match) => hold(match, "[Noun]", tokens),
  );

  const words = text.split(" ");
  const maskedWords = words.map((word, index) => {
    if (/[\ue000-\uf8ff]/.test(word)) return word;
    const clean = word.replace(/^[^\w]+|[^\w]+$/g, "");
    if (!clean) return word;
    if (/^[A-Z][a-z]{2,}$/.test(clean)) {
      const lower = clean.toLowerCase();
      if (index > 0 && !COMMON_WORDS.has(lower) && !/^[A-Z]{2,}$/.test(clean)) {
        return hold(clean, "[Noun]", tokens);
      }
    }
    return word;
  });
  text = maskedWords.join(" ");

  const restored = restoreTokens(text, tokens)
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .trim();
  return restored || "[Title]";
}

export const extractTitleFrame = buildTitleFrameSkeleton;
export const deriveTitleFrameSkeleton = buildTitleFrameSkeleton;
export const extractTitleFrameSkeleton = buildTitleFrameSkeleton;

export function buildTitleFramePrompt(input: TitleFrameInput | string): string {
  const normalizedInput: TitleFrameInput =
    typeof input === "string" ? { title: input } : input ?? {};
  input = normalizedInput;
  const title = (input.title ?? "").replace(/\s+/g, " ").trim();
  const skeleton = buildTitleFrameSkeleton(title);
  const lines = ["Study this YouTube title frame (packaging analysis).", "", `Title frame: ${skeleton}`];
  if (title) lines.push(`Original title: ${title}`);
  const handle = (input.creatorHandle ?? "").trim().replace(/^@+/, "");
  if (handle) lines.push(`Creator: @${handle}`);
  if (typeof input.multiple === "number" && Number.isFinite(input.multiple)) {
    lines.push(`Outlier: ${Math.round(input.multiple * 100) / 100}× creator median`);
  }
  if (typeof input.views === "number" && Number.isFinite(input.views)) {
    lines.push(`Views: ${Math.round(input.views).toLocaleString("en-US")}`);
  }
  if (input.url?.trim()) lines.push(`Source: ${input.url.trim()}`);
  lines.push(
    "",
    "Break down:",
    "1. The curiosity gap and concrete promise in the frame.",
    "2. The exact viewer and pain point it speaks to.",
    "3. Why the structure earns the click (specificity, stakes, novelty).",
    "4. Five alternative titles using the same frame.",
    "5. Three thumbnail visual directions that reinforce the frame.",
    "",
    "Keep the frame structure; swap the topic, numbers, and nouns.",
  );
  return lines.join("\n");
}

export const buildTitleFrameAnalysisPrompt = buildTitleFramePrompt;
export const titleFramePromptFor = buildTitleFramePrompt;
