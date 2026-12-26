export const API_TOKEN_SCOPES = [
  "read",
  "write",
  "transcripts",
  "scrape",
  "agents",
] as const;

export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const API_TOKEN_SCOPE_LABELS: Record<ApiTokenScope, string> = {
  read: "Read",
  write: "Write",
  transcripts: "Transcripts",
  scrape: "Scrape",
  agents: "Agents",
};

export const API_TOKEN_SCOPE_DESCRIPTIONS: Record<ApiTokenScope, string> = {
  read: "Search the outlier corpus, read posts, creators, titles, lists and tags.",
  write: "Save items to lists, add creators and update creator/post tags.",
  transcripts: "Fetch on-demand YouTube transcripts and read transcript payloads.",
  scrape: "Queue targeted scrape runs and inspect run status and cost.",
  agents: "Poll pending OpenBot agent requests and post replies.",
};

export function isApiTokenScope(value: unknown): value is ApiTokenScope {
  return typeof value === "string" && (API_TOKEN_SCOPES as readonly string[]).includes(value);
}

export function normalizeApiTokenScopes(input: unknown): ApiTokenScope[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<ApiTokenScope>();
  for (const value of input) {
    if (isApiTokenScope(value)) seen.add(value);
  }
  return API_TOKEN_SCOPES.filter((scope) => seen.has(scope));
}
