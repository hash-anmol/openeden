import { z } from "zod";
import {
  LIBRARY_PLATFORMS,
  MAX_CONTRIBUTION_ITEMS,
  camelizeKeys,
  isPublicUrl,
  parseDate,
} from "./public";

export class ContributionValidationError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code = "invalid_payload", status = 400) {
    super(message);
    this.name = "ContributionValidationError";
    this.code = code;
    this.status = status;
  }
}

const platformSchema = z.enum(LIBRARY_PLATFORMS);

const nonNegInt = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);
const nonNegNumber = z.number().finite().min(0);

const publicUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => isPublicUrl(value), "Must be a public http(s) or relative URL");

const isoDateSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => parseDate(value) !== null, "Invalid ISO timestamp");

const metricsSchema = z
  .object({
    views: nonNegInt.nullable().optional(),
    likes: nonNegInt.nullable().optional(),
    replies: nonNegInt.nullable().optional(),
    comments: nonNegInt.nullable().optional(),
    reposts: nonNegInt.nullable().optional(),
    quotes: nonNegInt.nullable().optional(),
    bookmarks: nonNegInt.nullable().optional(),
    shares: nonNegInt.nullable().optional(),
    saves: nonNegInt.nullable().optional(),
  })
  .strict();

export type MetricsPayload = z.infer<typeof metricsSchema>;

const mediaObjectSchema = z
  .object({
    type: z.string().trim().max(32).optional(),
    src: publicUrlSchema.optional(),
    url: publicUrlSchema.optional(),
    thumbnailUrl: publicUrlSchema.optional(),
    thumbnail: publicUrlSchema.optional(),
    alt: z.string().max(500).optional(),
    width: nonNegInt.optional(),
    height: nonNegInt.optional(),
    durationMs: nonNegInt.optional(),
  })
  .strict()
  .refine(
    (value) =>
      !!value.src || !!value.url || !!value.thumbnailUrl || !!value.thumbnail,
    "Media must include a public URL",
  );

const mediaItemSchema = z.union([publicUrlSchema, mediaObjectSchema]);
const mediaSchema = z
  .union([mediaItemSchema, z.array(mediaItemSchema).max(20)])
  .nullable();

const creatorFieldsSchema = z
  .object({
    platform: platformSchema,
    handle: z.string().trim().min(1).max(200),
    platformUserId: z.string().trim().max(200).nullable().optional(),
    name: z.string().trim().min(1).max(200).optional(),
    bio: z.string().max(5000).nullable().optional(),
    avatarUrl: publicUrlSchema.nullable().optional(),
    profileUrl: publicUrlSchema.nullable().optional(),
    followers: nonNegInt.nullable().optional(),
    publicPostCount: nonNegInt.nullable().optional(),
    postsCount: nonNegInt.nullable().optional(),
    location: z.string().max(200).nullable().optional(),
    joined: z.string().max(100).nullable().optional(),
    verified: z.boolean().optional(),
    actor: z.string().trim().max(200).nullable().optional(),
    raw: z.record(z.string(), z.unknown()).nullable().optional(),
    profileSnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
    profile: z.record(z.string(), z.unknown()).nullable().optional(),
    collectedAt: isoDateSchema.optional(),
  })
  .strict();

export type CreatorFields = z.infer<typeof creatorFieldsSchema>;

const authorSchema = z
  .object({
    platform: platformSchema.optional(),
    handle: z.string().trim().min(1).max(200),
    platformUserId: z.string().trim().max(200).nullable().optional(),
    name: z.string().trim().min(1).max(200).optional(),
    bio: z.string().max(5000).nullable().optional(),
    avatarUrl: publicUrlSchema.nullable().optional(),
    profileUrl: publicUrlSchema.nullable().optional(),
    followers: nonNegInt.nullable().optional(),
    publicPostCount: nonNegInt.nullable().optional(),
    postsCount: nonNegInt.nullable().optional(),
    location: z.string().max(200).nullable().optional(),
    joined: z.string().max(100).nullable().optional(),
    verified: z.boolean().optional(),
    actor: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export type AuthorFields = z.infer<typeof authorSchema>;

const postFieldsSchema = z
  .object({
    platform: platformSchema,
    platformPostId: z.string().trim().min(1).max(300),
    url: publicUrlSchema.nullable().optional(),
    kind: z.enum(["post", "repost", "reply", "quote", "reel"]).optional(),
    text: z.string().max(100_000).optional(),
    language: z.string().trim().max(32).nullable().optional(),
    media: mediaSchema.optional(),
    mediaUrls: z.array(publicUrlSchema).max(20).optional(),
    postedAt: isoDateSchema,
    firstSeenAt: isoDateSchema.optional(),
    collectedAt: isoDateSchema.optional(),
    lastSeenAt: isoDateSchema.optional(),
    author: authorSchema.nullable().optional(),
    metrics: metricsSchema.nullable().optional(),
    metricsCapturedAt: isoDateSchema.optional(),
    actor: z.string().trim().max(200).nullable().optional(),
    raw: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict();

export type PostFields = z.infer<typeof postFieldsSchema>;

const metricFieldsSchema = z
  .object({
    platform: platformSchema,
    platformPostId: z.string().trim().min(1).max(300),
    capturedAt: isoDateSchema.optional(),
    collectedAt: isoDateSchema.optional(),
    metrics: metricsSchema,
    actor: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export type MetricFields = z.infer<typeof metricFieldsSchema>;

const tombstoneBaseSchema = z
  .object({
    entity: z.enum(["post", "creator", "library_creator"]),
    platform: platformSchema.optional(),
    platformPostId: z.string().trim().min(1).max(300).optional(),
    handle: z.string().trim().min(1).max(200).optional(),
    id: z.string().trim().min(1).max(200).optional(),
    deletedAt: isoDateSchema.optional(),
    collectedAt: isoDateSchema.optional(),
  })
  .strict();

function refineTombstone(
  value: {
    entity: "post" | "creator" | "library_creator";
    platform?: string;
    platformPostId?: string;
    handle?: string;
    id?: string;
  },
  ctx: z.RefinementCtx,
) {
  if (value.entity === "post") {
    if (!value.platform) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "platform is required for post tombstones" });
    }
    if (!value.platformPostId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "platformPostId is required for post tombstones",
      });
    }
  } else if (!value.handle && !value.id) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "handle or id is required for creator tombstones",
    });
  }
}

const tombstoneFieldsSchema = tombstoneBaseSchema.superRefine(refineTombstone);
export type TombstoneFields = z.infer<typeof tombstoneBaseSchema>;

export const creatorItemSchema = creatorFieldsSchema.extend({ type: z.literal("creator") });
export const postItemSchema = postFieldsSchema.extend({ type: z.literal("post") });
export const metricItemSchema = metricFieldsSchema.extend({ type: z.literal("metric") });
export const tombstoneItemSchema = tombstoneBaseSchema.extend({ type: z.literal("tombstone") });
export const contributionItemSchema = z.discriminatedUnion("type", [
  creatorItemSchema,
  postItemSchema,
  metricItemSchema,
  tombstoneItemSchema,
]);
export type ContributionItem = z.infer<typeof contributionItemSchema>;

const payloadSchema = z
  .object({
    schemaVersion: nonNegNumber.max(10).optional(),
    contributionId: z.string().trim().max(200).optional(),
    instanceId: z.string().trim().max(200).optional(),
    collectedAt: isoDateSchema.optional(),
    items: z.array(contributionItemSchema).optional(),
    creators: z.array(creatorFieldsSchema).optional(),
    posts: z.array(postFieldsSchema).optional(),
    metrics: z.array(metricFieldsSchema).optional(),
    tombstones: z.array(tombstoneFieldsSchema).optional(),
  })
  .strict();

export interface ParsedContributionPayload {
  items: ContributionItem[];
  collectedAt: Date | null;
  contributionId?: string;
  instanceId?: string;
}

function countTopLevelItems(value: unknown): number {
  if (!value || typeof value !== "object" || Array.isArray(value)) return 0;
  const record = value as Record<string, unknown>;
  let total = 0;
  for (const key of ["items", "creators", "posts", "metrics", "tombstones"]) {
    const arr = record[key];
    if (Array.isArray(arr)) total += arr.length;
    else if (arr !== undefined) return Number.POSITIVE_INFINITY;
  }
  return total;
}

export function parseContributionPayload(input: unknown): ParsedContributionPayload {
  const camelized = camelizeKeys(input);
  const count = countTopLevelItems(camelized);
  if (Number.isFinite(count) && count > MAX_CONTRIBUTION_ITEMS) {
    throw new ContributionValidationError(
      `Batch too large: maximum ${MAX_CONTRIBUTION_ITEMS} items per request`,
      "batch_too_large",
      400,
    );
  }
  const parsed = payloadSchema.parse(camelized);
  const items: ContributionItem[] = [];
  if (parsed.items) items.push(...parsed.items);
  if (parsed.creators) {
    for (const creator of parsed.creators) items.push({ ...creator, type: "creator" });
  }
  if (parsed.posts) {
    for (const post of parsed.posts) items.push({ ...post, type: "post" });
  }
  if (parsed.metrics) {
    for (const metric of parsed.metrics) items.push({ ...metric, type: "metric" });
  }
  if (parsed.tombstones) {
    for (const tombstone of parsed.tombstones) items.push({ ...tombstone, type: "tombstone" });
  }
  if (items.length > MAX_CONTRIBUTION_ITEMS) {
    throw new ContributionValidationError(
      `Batch too large: maximum ${MAX_CONTRIBUTION_ITEMS} items per request`,
      "batch_too_large",
      400,
    );
  }
  for (const item of items) {
    if (item.type !== "tombstone") continue;
    const ctxLike = {
      addIssue: (issue: { message?: string }) => {
        throw new ContributionValidationError(
          issue.message ?? "Invalid tombstone item",
          "invalid_payload",
          400,
        );
      },
    } as unknown as z.RefinementCtx;
    refineTombstone(item, ctxLike);
  }
  return {
    items,
    collectedAt: parsed.collectedAt ? parseDate(parsed.collectedAt) : null,
    contributionId: parsed.contributionId,
    instanceId: parsed.instanceId,
  };
}
