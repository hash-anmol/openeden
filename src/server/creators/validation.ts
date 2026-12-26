import { z } from "zod";

const platformSchema = z.preprocess(
  (value) => {
    if (typeof value !== "string") return value;
    const key = value.trim().toLowerCase();
    if (key === "twitter" || key === "x (twitter)" || key === "x/twitter") return "x";
    return key;
  },
  z.enum(["x", "linkedin", "instagram", "youtube", "substack"]).optional(),
);

export const createCreatorSchema = z.object({
  platform: platformSchema,
  handle: z.string().max(500).optional(),
  profileUrl: z.string().max(500).optional(),
  name: z.string().max(120).optional(),
  type: z.string().max(80).optional(),
  track: z.boolean().optional(),
  frequency: z.string().max(40).optional(),
  maxPosts: z.union([z.number(), z.string()]).optional(),
  includeReplies: z.boolean().optional(),
  includeReposts: z.boolean().optional(),
  excludeFromFeed: z.boolean().optional(),
  baseline: z.string().max(40).optional(),
  syncMetadata: z.boolean().optional(),
  autoScrape: z.boolean().optional(),
  pinActive: z.boolean().optional(),
});

export const updateCreatorSchema = z.object({
  enabled: z.boolean().optional(),
  frequency: z.string().max(40).optional(),
  maxPosts: z.union([z.number(), z.string()]).optional(),
  includeReplies: z.boolean().optional(),
  includeReposts: z.boolean().optional(),
  excludeFromFeed: z.boolean().optional(),
  baseline: z.string().max(40).optional(),
  pinActive: z.boolean().optional(),
  type: z.string().max(80).optional(),
});

export const listIdSchema = z.object({
  listId: z.string().trim().min(1, "listId is required"),
});
