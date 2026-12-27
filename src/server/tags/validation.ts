import { z } from "zod";
import { TAG_COLORS, TAG_SOURCES } from "@/lib/tags";

const controlChars = /[\u0000-\u001f\u007f]/;

export const tagNameSchema = z
  .string()
  .trim()
  .min(1, "Tag name is required.")
  .max(80, "Tag name must be 80 characters or fewer.")
  .refine((value) => !controlChars.test(value), {
    message: "Tag names cannot contain control characters.",
  });

export const tagColorSchema = z.enum(TAG_COLORS);
export const tagSourceSchema = z.enum(TAG_SOURCES);

export const createTagSchema = z
  .object({
    name: tagNameSchema,
    color: tagColorSchema.optional(),
    source: tagSourceSchema.optional(),
  })
  .strict();

const tagObjectSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    name: tagNameSchema.optional(),
  })
  .strict();

export const replaceTagsSchema = z
  .object({
    tagIds: z.array(z.string().trim().min(1)).optional(),
    ids: z.array(z.string().trim().min(1)).optional(),
    tagNames: z.array(tagNameSchema).optional(),
    names: z.array(tagNameSchema).optional(),
    tags: z.array(z.union([z.string().trim().min(1), tagObjectSchema])).optional(),
    source: z.union([tagSourceSchema, z.literal("all")]).optional(),
    sources: z.array(tagSourceSchema).optional(),
    includeAi: z.boolean().optional(),
    replaceAll: z.boolean().optional(),
  })
  .strict();

export const patchTagSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    tagId: z.string().trim().min(1).optional(),
    name: tagNameSchema.optional(),
    color: tagColorSchema.optional(),
    action: z.literal("merge").optional(),
    mergeInto: z.string().trim().min(1).nullable().optional(),
    mergeIntoId: z.string().trim().min(1).nullable().optional(),
    mergeTargetId: z.string().trim().min(1).nullable().optional(),
    mergeTarget: z.string().trim().min(1).nullable().optional(),
    into: z.string().trim().min(1).nullable().optional(),
    targetId: z.string().trim().min(1).nullable().optional(),
    targetTagId: z.string().trim().min(1).nullable().optional(),
    sourceId: z.string().trim().min(1).nullable().optional(),
    sourceTagId: z.string().trim().min(1).nullable().optional(),
    sourceIds: z.array(z.string().trim().min(1)).optional(),
    ids: z.array(z.string().trim().min(1)).optional(),
  })
  .strict();

export const mergeTagsSchema = z
  .object({
    sourceIds: z.array(z.string().trim().min(1)).optional(),
    ids: z.array(z.string().trim().min(1)).optional(),
    sourceId: z.string().trim().min(1).optional(),
    sourceTagId: z.string().trim().min(1).optional(),
    id: z.string().trim().min(1).optional(),
    targetId: z.string().trim().min(1).optional(),
    targetTagId: z.string().trim().min(1).optional(),
    mergeInto: z.string().trim().min(1).optional(),
    mergeIntoId: z.string().trim().min(1).optional(),
    mergeTarget: z.string().trim().min(1).optional(),
    into: z.string().trim().min(1).optional(),
  })
  .strict();
