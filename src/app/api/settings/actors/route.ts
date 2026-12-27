import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { updateActorSettings } from "@/server/settings/service";
import {
  badRequest,
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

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
  .refine((value) => value.platform !== undefined || value.actorConfig !== undefined, {
    message: "Provide a platform or actorConfig.",
  });

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);
  if (
    parsed.data.platform === undefined &&
    (parsed.data.actor !== undefined || parsed.data.enabled !== undefined)
  ) {
    return badRequest("Platform is required when updating an actor or enabled state.");
  }

  try {
    const result = await updateActorSettings(ctx.workspace.id, {
      platform: parsed.data.platform,
      actor: parsed.data.actor,
      enabled: parsed.data.enabled,
      actorConfig: parsed.data.actorConfig,
    });
    return NextResponse.json({ ok: true, actorConfig: result.actorConfig });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
