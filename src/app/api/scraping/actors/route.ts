import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { updateActorConfig } from "@/server/scraping/settings";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const PlatformEnum = z.enum(["x", "linkedin", "instagram", "youtube", "substack"]);

const EntrySchema = z
  .object({
    actor: z.string().trim().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

const Body = z
  .object({
    platform: PlatformEnum.optional(),
    actor: z.string().trim().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    actorConfig: z.record(z.string(), EntrySchema).optional(),
  })
  .strict()
  .refine((v) => v.platform !== undefined || v.actorConfig !== undefined, {
    message: "Provide a platform or actorConfig",
  });

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return badRequest("Invalid JSON body");
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return badRequest(issue?.message ?? "Invalid request body");
  }

  try {
    const actorConfig = await updateActorConfig(ctx.workspace.id, {
      platform: parsed.data.platform,
      actor: parsed.data.actor,
      enabled: parsed.data.enabled,
      actorConfig: parsed.data.actorConfig,
    });
    return NextResponse.json({ actorConfig });
  } catch (err) {
    return apiError(err);
  }
}
